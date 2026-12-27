/**
 * One press of Send is one operation: one row in `outgoing`, frozen at that moment. Everything that happens to it later happens to this row, and each step first asks the row whether it still may.
 * So taking it back and sending it can never both win, and what was answered is never sent again. The database holds the same rules once more, see store/workspace.ts.
 */
import { setTimeout as pause } from 'node:timers/promises';
import type { z } from 'zod';
import { MANY_PEOPLE, type api } from '../../shared/api.ts';
import { nameOutside } from '../../shared/outside.ts';
import type { Address, Draft, Message, Outgoing } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { emailKey } from '../content/addresses.ts';
import { readAnewApart } from '../content/apart.ts';
import { buildMailApart, CannotBuild, messageIdFor, readForStoreApart, readOptionsFor, toAnswer, type BuiltMail, type View } from '../content/index.ts';
import { PATIENCE, rests } from '../content/serve.ts';
import { notFound, Refusal, stillMay, type Deps } from '../http.ts';
import { newId } from '../store/cipher.ts';
import { keepFile, readKept } from '../store/files.ts';
import type { Store } from '../store/index.ts';
import { mailboxOf } from '../store/names.ts';
import { outgoingOf, outgoingWhere } from '../store/outgoing.ts';
import { answeredBy } from '../store/owners.ts';
import { tellPages, together } from '../sync/changes.ts';
import { isFilling, whole } from '../sync/file.ts';
import { sentBy } from '../team/sender.ts';
import { archiveAnswered } from '../threads/mute.ts';
import { answered, follow, wishFor } from '../threads/remind.ts';
import { gone } from '../threads/sort.ts';
import { showAnswer } from './answers.ts';
import { copyInSent } from './ours.ts';
import { bodyOf, bringBack, copyDraft, draftOf, draftRow, filesOf, tellDraft } from './drafts.ts';

type Pressed = z.output<typeof api.send.in>;
export type OutgoingRow = {
  id: string; person: string; mailbox: string; key: string; draft: string; revision: number; thread: string | null; answers: string | null; again_of: string | null; kind: Outgoing['kind']; state: Outgoing['state']; hold: Outgoing['hold'];
  subject: string; goes_at: number; made_at: number; started_at: number | null; settled_at: number | null; closed_at: number | null; message_id: string; sender: string; mail: string | null; wire_at: number;
  copy: Outgoing['copy']; copy_ref: string | null; tries: number; next_at: number | null; text: string | null; fix: string | null; words: string | null; restored: number; /** The version of its thread up to which it is archived when this has gone. */ archive: number | null;
};
type PersonRow = { email: string; name: string; field: 'to' | 'cc' | 'bcc'; state: Outgoing['people'][number]['is'] };
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Pressed offline and sent much later: the person looks at it once more. */
const LATE = HOUR;
/** So long a person has to take a mail back at the most (`undoSeconds`). An hour after that is one they chose. */
export const UNDO = 30 * SECOND;
/** So many letters of a mail are kept to be read before it goes. The rest is in the mail itself. */
const WORDS = 100_000;
/** A mail that waits for its line is tried again quietly at first. After this long the person is told. */
export const QUIETLY = 2 * MINUTE;
/** Said while the copy of the draft lies in another mailbox, and nobody can look there. */
export const COPY_SHUT = 'Its copy lies in a mailbox that can not be opened now, so this waits.';
export const MAY_HAVE_GONE = 'This may have gone out already. Look in Sent before you send it.';
/** Said on a draft whose mail was found in Sent, and on a mail of which nobody knows which of its people have it. */
export const LIES_IN_SENT = 'This has gone out already: it lies in Sent. Sending it again sends a second one.';
export const NOT_TO_WHOM = 'This has gone out: it lies in Sent. Whether each of its people got it, nobody can say.', ASK_THEM = 'Ask them if it matters. Then say that it was sent.';
/** Somebody changed there to whom it goes, and it has not been found in Sent yet. */
export const WHOM_CHANGED = 'Somebody changed in Drafts to whom this goes, just as it went out. So nobody can say yet who got it.';
const warning = (row: Pick<OutgoingRow, 'text'>) => (row.text === NOT_TO_WHOM ? LIES_IN_SENT : MAY_HAVE_GONE);

export const outgoingTables = `
-- The database itself promises that the people a mail was refused for are offered again only once.
CREATE UNIQUE INDEX outgoing_again_once ON outgoing (again_of) WHERE again_of IS NOT NULL;
CREATE INDEX outgoing_answers ON outgoing (answers) WHERE answers IS NOT NULL;
-- Mail that left while the server stopped, or whose sender broke: what was said about single people is lost. That it lies in Sent then says only that it went, and not to whom.
CREATE TABLE unheard (outgoing TEXT PRIMARY KEY REFERENCES outgoing ON DELETE CASCADE) WITHOUT ROWID, STRICT;
-- The smallest mail that the server of a mailbox called too big.
CREATE TABLE too_big (mailbox TEXT PRIMARY KEY REFERENCES mailboxes ON DELETE CASCADE, bytes INTEGER NOT NULL) WITHOUT ROWID, STRICT;`;

export const outgoingRow = ({ store }: Pick<Deps, 'store'>, id: string) => store.db.prepare('SELECT * FROM outgoing WHERE id = ?').get(id) as OutgoingRow | undefined;
export const peopleOf = ({ store }: Pick<Deps, 'store'>, id: string) => store.db.prepare('SELECT email, name, field, state FROM outgoing_people WHERE outgoing = ? ORDER BY field DESC, email').all(id) as PersonRow[];

const NOTHING = { threads: [], gone: [], arrived: [] };
/** Tells the pages how it stands: the mail itself and the row of its thread. */
export function tellOutgoing(deps: Deps, id: string): void {
  const row = outgoingRow(deps, id);
  if (!row) return;
  const on = follow(deps, id);
  const file = deps.store.mail(row.mailbox), quiet = row.state === 'queued' && deps.store.now() - row.goes_at < QUIETLY;
  deps.events.say(row.closed_at === null ? { is: 'outgoing', outgoing: { ...outgoingOf(deps.store, id)!, ...(quiet ? { text: null, fix: null } : {}) } } : { is: 'outgoing-gone', id }, { mailbox: row.mailbox });
  archiveAnswered(deps, id);
  // A new mail has no thread of its own, but its copy can be here already.
  const thread = row.thread ?? on;
  if (!thread || !file.hasThread(thread)) return;
  // Its thread needs the person no longer from the moment in which it has gone, and not only when the copy lies in Sent.
  whole(deps, [row.mailbox], () => {
    // Nobody knew that it went, and somebody has answered it already.
    if (on) answered(deps, row.mailbox, [{ thread: on, name: '', names: [] }]);
    tellPages(deps, row.mailbox, together([row.kind === 'mail' && ['accepted', 'partly'].includes(row.state) ? gone(deps, row.mailbox, thread, row.settled_at ?? 0) : NOTHING, file.refresh([thread])]));
  });
}

/** All that is on its way or wants a word of the person, and the newest of what was sent in the last day. */
export const outgoing = ({ store, access }: Deps, who: Who): Outgoing[] => access.mailboxes(who).flatMap((mailbox) => outgoingWhere(store, `mailbox = ? AND closed_at IS NULL AND (state <> 'accepted'
  OR id IN (SELECT id FROM outgoing WHERE mailbox = ? AND closed_at IS NULL AND state = 'accepted' AND settled_at > ? ORDER BY made_at DESC LIMIT 500)) ORDER BY made_at DESC`, mailbox, mailbox, store.now() - DAY));

// ── One operation ───────────────────────────────────────────────
/** What a press is for: one draft, one mail, one kind, and with an invitation one answer. */
type For = Partial<Pick<OutgoingRow, 'kind' | 'draft' | 'answers' | 'again_of'> & { answer: string }>;
/** The mail that this press made, or got as its answer. A press that comes again, because its answer was lost, gets the same one. The key of a press for something else is refused. */
export function pressedBefore({ store, access }: Pick<Deps, 'store' | 'access'>, person: string, key: string, of: For): Outgoing | null {
  const row = store.db.prepare(`SELECT o.id, o.mailbox, o.state, o.closed_at, o.kind, o.draft, o.answers, o.again_of, a.answer FROM outgoing o LEFT JOIN invite_answers a ON a.outgoing = o.id
    WHERE (o.person = @person AND o.key = @key) OR o.id = (SELECT outgoing FROM presses WHERE person = @person AND key = @key)`).get({ person, key }) as (OutgoingRow & { answer: string | null }) | undefined;
  if (!row) return null;
  if (Object.entries(of).some(([name, value]) => row[name as keyof For] !== value)) throw new Refusal(409, 'not-understood', 'Not sent. This press belongs to another mail.', 'Load the page again, then send it.');
  if (access.right(person, row.mailbox) === null) throw notFound();
  if (row.closed_at !== null && ['held', 'scheduled', 'queued', 'on-hold'].includes(row.state)) throw new Refusal(409, 'taken-back', 'This was taken back, so it does not go out.', row.kind === 'mail' ? 'Look in Drafts.' : 'If it should go, press once more.');
  return outgoingOf(store, row.id);
}
/** This press got a mail that was there already. It keeps that answer, so that it never makes a mail of its own later. */
export function sameMail({ store }: Pick<Deps, 'store'>, person: string, key: string, id: string): Outgoing {
  store.db.prepare('INSERT OR IGNORE INTO presses (person, key, outgoing) VALUES (?, ?, ?)').run(person, key, id);
  return outgoingOf(store, id)!;
}
export const undoMs = ({ auth }: Pick<Deps, 'auth'>, person: string) => auth.settings(person).undoSeconds * SECOND;

export type One = {
  id: string; person: string; mailbox: string; key: string; kind: Outgoing['kind']; draft: string; revision: number; thread: string | null; answers: string | null; againOf?: string;
  subject: string; /** Left out: the time to take it back begins when it is written down. */ goesAt?: number; state?: 'held' | 'scheduled' | 'on-hold'; hold?: { hold: 'late' | 'newer-mail'; text: string; fix: string } | null;
  messageId: string; sender: string; bytes: Uint8Array; wireAt: number; /** What was written. */ words: string | null; people: Pick<PersonRow, 'email' | 'name' | 'field'>[]; archive?: number | null;
};
/**
 * Writes one operation down: the sender, everybody with Bcc, and the finished bytes, in one transaction. `also` runs in it, before anything else, and can still say no, or name a mail that is there already.
 * Building took time, so the key is asked for once more: the first press wins. What can have changed meanwhile, `also` gives as it is now.
 */
export async function begin(deps: Deps, given: One, of: For, also: (at: number) => Partial<One> | { instead: string }): Promise<Outgoing> {
  const { store } = deps, { db } = store;
  const out = await keepFile(deps, given.bytes, (mail) => {
    const known = pressedBefore(deps, given.person, given.key, of);
    if (known) return known;
    const at = store.now(), now = also(at);
    if ('instead' in now) return sameMail(deps, given.person, given.key, now.instead);
    const one = { goesAt: at + undoMs(deps, given.person), state: 'held', ...given, ...now };
    db.prepare(`INSERT INTO outgoing (id, person, mailbox, key, draft, revision, thread, answers, again_of, kind, state, hold, subject, goes_at, made_at, message_id, sender, mail, wire_at, text, fix, words, archive)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(one.id, one.person, one.mailbox, one.key, one.draft, one.revision, one.thread, one.answers, one.againOf ?? null, one.kind, one.state, one.hold?.hold ?? null,
      one.subject, one.goesAt, at, one.messageId, one.sender, mail, one.wireAt, one.hold?.text ?? null, one.hold?.fix ?? null, one.words?.slice(0, WORDS) ?? null, one.archive ?? null);
    const person = db.prepare('INSERT INTO outgoing_people (outgoing, email, name, field) VALUES (?, ?, ?, ?)');
    for (const { email, name, field } of one.people) person.run(one.id, email, name, field);
    return outgoingOf(store, one.id)!;
  });
  if (out.id === given.id) { tellOutgoing(deps, out.id); deps.inside.emit('outgoing', given.mailbox); }
  return out;
}
export const inWords = (error: unknown): unknown => (error instanceof CannotBuild ? new Refusal(409, error.code, error.text, error.fix) : error);

// ── Send ────────────────────────────────────────────────────────
export async function send(deps: Deps, who: Who, id: string, pressed: Pressed): Promise<Outgoing> {
  const { store } = deps, { db } = store, of = { kind: 'mail', draft: id, again_of: null } as const, known = pressedBefore(deps, who.person.id, pressed.key, of);
  if (known) return known;
  const check = () => {
    const row = draftRow(deps, id);
    if (!row || row.sent_at !== null) throw notFound();
    if (row.revision !== pressed.revision) throw new Refusal(409, 'newer-draft', 'Not sent. This draft was changed somewhere else.', 'Look at it, then send it.');
    if (row.may_have_gone !== null && !pressed.sureItDidNotGo) throw new Refusal(409, 'may-have-gone', row.may_have_gone, 'Send it all the same, if you are sure.');
    if (db.prepare("SELECT 1 FROM outgoing WHERE draft = ? AND state = 'unsure' AND closed_at IS NULL").get(id)) throw new Refusal(409, 'may-have-gone', 'This may have gone out already, and nobody can say it for sure.', 'Look in Sent and say what is true. Then it can be sent.');
    return row;
  };
  const row = check(), draft = draftOf(row), at = store.now(), operation = newId('o'), undo = undoMs(deps, who.person.id);
  const { built, sender } = await freeze(deps, draft, { writer: who.person.name, operation, date: Math.max(pressed.at ?? 0, at + undo), zone: pressed.zone, signature: pressed.signature });
  tooBig(deps, row.mailbox, built.wire.length);
  const count = built.people.length;
  if (count > MANY_PEOPLE && pressed.people !== count) throw new Refusal(409, 'many-people', `Not sent yet. This mail goes to ${count} people.`, 'If that is right, send it to all of them.', count);
  const out = await begin(deps, {
    id: operation, person: who.person.id, mailbox: row.mailbox, key: pressed.key, kind: 'mail', draft: id, revision: row.revision, thread: row.thread, answers: row.answers, subject: draft.subject,
    messageId: built.messageId, sender, bytes: built.copy, wireAt: built.copy.length - built.wire.length, words: built.words, people: built.people,
  }, of, (now) => {
    // Reading files and the answered mail took time. What is written down is what the person saw, or nothing. The time to take it back, and whether it still fits, count from now.
    stillMay(deps, who, 'reply', { draft: id });
    const { thread, answers } = check(), hold = fits(deps, thread, pressed, now), later = pressed.at !== undefined && pressed.at > now + undo;
    // An older try that the server refused has said all it had to say.
    db.prepare("UPDATE outgoing SET closed_at = ? WHERE draft = ? AND state = 'refused' AND closed_at IS NULL").run(now, id);
    db.prepare('UPDATE drafts SET sent_at = ?, asked_to_send = NULL WHERE id = ?').run(now, id);
    // The row of the mail comes right after this, in the same transaction.
    if (draft.remind) { db.pragma('defer_foreign_keys = ON'); wishFor(db, { outgoing: operation, person: who.person.id, mailbox: row.mailbox, thread }, draft.remind, pressed.zone, Math.max(later ? pressed.at! : 0, pressed.pressedAt ?? now)); }
    // One that waits for a word of the person has no hour of its own, if they chose none.
    // Only what the person saw goes with it. A page that does not say which that was means what is here now.
    const archive = pressed.archive && thread ? pressed.seen ?? store.mail(row.mailbox).row(thread)?.version ?? null : null;
    return { thread, answers, hold, archive, state: hold ? 'on-hold' : later ? 'scheduled' : 'held', goesAt: later ? pressed.at! : hold ? now : now + undo };
  });
  if (out.id === operation) tellDraft(deps, id);
  return out;
}

/** Pressed offline: does it still fit the world? */
function fits({ store }: Deps, thread: string | null, { pressedAt, seen }: Pressed, now: number): One['hold'] {
  if (pressedAt === undefined) return null;
  if (now - pressedAt > LATE) return { hold: 'late', text: 'You pressed Send more than an hour ago, while you were offline.', fix: 'Look at it again, then send it.' };
  const file = thread && store.mail(mailboxOf(thread));
  return file && seen !== undefined && file.messages(thread).some((one) => one.since > seen && !one.mine) ? { hold: 'newer-mail', text: 'New mail came to this thread after you pressed Send.', fix: 'Read it first, then send yours.' } : null;
}

/** What a server takes is known when it says so at the sign-in, or once it has refused one. The person hears it before anybody waits for it. */
function tooBig({ store }: Pick<Deps, 'store'>, mailbox: string, size: number): void {
  const { largest } = store.mailbox(mailbox)!, mb = (some: number) => (some / 1024 / 1024).toLocaleString('en-GB', { maximumFractionDigits: 1 });
  if (largest !== null && size > largest) throw new Refusal(409, 'mail-too-big', `This mail is ${mb(size)} MB. Your mail server takes ${mb(largest)} MB at the most.`, 'Take a file out, or put it online and send a link.');
}

async function freeze(deps: Deps, draft: Draft, more: { /** The name of the one who presses Send. */ writer: string; operation: string; date: number; zone?: string; /** The one that the person saw. */ signature?: string }): Promise<{ built: BuiltMail; sender: string }> {
  const { store } = deps, mailbox = store.mailbox(draft.mailbox)!, from = mailbox.sendAs.find((one) => one.email.toLowerCase() === draft.from.toLowerCase());
  if (!from) throw new Refusal(409, 'not-yours', `You can not send as ${draft.from} from this mailbox.`, 'Choose another address to send from.');
  if (draft.signature && more.signature !== undefined && more.signature !== mailbox.signature) throw new Refusal(409, 'other-signature', 'Not sent. The signature of this mailbox was changed after you pressed Send.', 'Look at it, then send it.');
  const answered = draft.answers ? store.mail(mailboxOf(draft.answers)).message(draft.answers) : null;
  if (draft.answers && !answered) throw isFilling(store, draft.mailbox) ? new Refusal(409, 'still-filling', 'The mail you answer is still being fetched.', 'Send it again in a few minutes.') : new Refusal(409, 'answered-gone', 'The mail you answer is not here any more.', 'Write a new message instead.');
  // One that is not here is left out, and `buildMailApart` says which: the mail does not go without it.
  const files = (await Promise.all(filesOf(deps, draft.id).map(async ({ id, name, type, file }) => { const bytes = await readKept(deps, file); return bytes && { id, name, type, bytes }; }))).filter((one) => one !== null);
  try {
    const old = answered && draft.mode !== 'new' ? await toAnswer(deps, answered, draft.mode === 'forward') : null;
    const built = await buildMailApart({
      draft: { ...draft, quote: draft.quote && (old?.quote ?? true) }, from: { name: nameOutside(mailbox, from.name, more.writer), email: from.email }, messageId: messageIdFor(more.operation, from.email), operation: more.operation, draftId: draft.id, date: more.date, signature: mailbox.signature, answers: old?.raw ?? null, ...(more.zone ? { zone: more.zone } : {}), files,
    });
    return { built, sender: from.email };
  } catch (error) { throw inWords(error); }
}

// ── Take back, and say what is true ─────────────────────────────
/** What comes back: the draft, for whoever wrote it. Anybody else is told who that is. An answer to an invitation and a mail to a list nobody wrote. */
type Back = { draft: Draft | null; writer?: string };
/**
 * The people a later try speaks for: the second try of this mail, its draft when that came back, and whatever became of the two. `has`: they have it. `goes`: it went to them, is about to, or asks something itself.
 * `draft`: they stand in a draft of their own. Somebody whose draft was thrown away stands nowhere, and is not named.
 */
function later({ store }: Pick<Deps, 'store'>, id: string): Map<string, 'has' | 'goes' | 'draft'> {
  const rows = store.db.prepare(`WITH RECURSIVE later (id, draft) AS (SELECT id, draft FROM outgoing WHERE again_of = ? UNION SELECT o.id, o.draft FROM later l JOIN outgoing o ON o.again_of = l.id OR o.draft = l.draft)
    SELECT p.email, CASE WHEN p.state = 'accepted' THEN 'has' WHEN o.closed_at IS NULL AND o.state <> 'refused' THEN 'goes' WHEN o.state IN ('accepted', 'partly') AND p.state <> 'refused' THEN 'goes' WHEN d.id IS NOT NULL THEN 'draft' END AS how
    FROM later l JOIN outgoing o ON o.id = l.id JOIN outgoing_people p ON p.outgoing = o.id LEFT JOIN drafts d ON d.id = o.draft AND d.sent_at IS NULL`).all(id) as { email: string; how: 'has' | 'goes' | 'draft' | null }[];
  const found = new Map<string, 'has' | 'goes' | 'draft'>();
  for (const how of ['draft', 'goes', 'has'] as const) for (const one of rows) if (one.how === how) found.set(one.email, how);
  return found;
}
/** A mail that reached somebody keeps its own draft: the database never lets that one go again. What comes back is another one. */
const draftBack = (row: OutgoingRow): string => (row.state === 'partly' ? row.id.replace(/^o/, 'd') : row.draft);
/** Ends the operation, but only when it has not begun to leave. The same row is what the dispatch claims before the first byte. */
function close(deps: Deps, who: Who, id: string, states: Outgoing['state'][], mayHaveGone: string | null): Back | null {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!, own = draftBack(row), done = db.transaction(() => {
    if (db.prepare(`UPDATE outgoing SET closed_at = ? WHERE id = ? AND closed_at IS NULL AND state IN (${states.map(() => '?').join(', ')})`).run(now(), id, ...states).changes === 0) return false;
    if (row.kind !== 'mail') return true;
    if (own !== row.draft) copyDraft(deps, row.draft, { id: own });
    bringBack(deps, own);
    db.prepare('UPDATE drafts SET may_have_gone = coalesce(?, may_have_gone) WHERE id = ?').run(mayHaveGone, own);
    // Whoever said yes has it, and whoever is in a second try is looked after there. The draft that comes back is only for the others.
    const others = later(deps, id), has = peopleOf(deps, id).filter((one) => one.state === 'accepted' || others.get(one.email) === 'has').map((one) => one.email), of = (how: 'goes' | 'draft') => [...others].filter(([email, is]) => is === how && !has.includes(email)).map(([email]) => email);
    const goes = of('goes'), stand = of('draft'), out = [...has, ...goes, ...stand], draft = out.length ? draftRow(deps, own) : null, are = (all: string[]) => `${all.join(', ')} ${all.length === 1 ? 'is' : 'are'}`;
    const words = [mayHaveGone ?? MAY_HAVE_GONE, ...(has.length ? [`It is no longer to ${has.join(', ')}, who got it.`] : []), ...(goes.length ? [`${are(goes)} in a second mail, so not in this one.`] : []), ...(stand.length ? [`${are(stand)} in another draft, so not in this one.`] : [])];
    if (draft) db.prepare('UPDATE drafts SET body = ?, revision = revision + 1, may_have_gone = ? WHERE id = ?').run(JSON.stringify(without(draft, out)), words.join(' '), draft.id);
    return true;
  }).immediate();
  if (done) { tellOutgoing(deps, id); if (row.kind === 'mail') tellDraft(deps, own); else if (row.answers) showAnswer(deps, row.answers); }
  if (row.kind !== 'mail') return done || (row.closed_at !== null && states.includes(row.state)) ? { draft: null } : null;
  const draft = draftRow(deps, own);
  // The same word once more, because the answer to the first was lost.
  if (!draft || draft.sent_at !== null || !(done || row.closed_at !== null)) return null;
  // It is back with the one who wrote it, whoever took it back.
  return draft.person === who.person.id ? { draft: draftOf(draft) } : { draft: null, writer: db.prepare('SELECT name FROM people WHERE id = ?').pluck().get(draft.person) as string };
}
/** The words of a draft without some of its people. */
function without(draft: Parameters<typeof bodyOf>[0], some: string[]) {
  const body = bodyOf(draft), not = new Set(some.map(emailKey)), rest = (all: Address[]) => all.filter((one) => !not.has(emailKey(one.email)));
  return { ...body, to: rest(body.to), cc: rest(body.cc), bcc: rest(body.bcc) };
}

/**
 * Another hour for a mail that waits for one. Without `at` it goes now, with the time to take it back, and saying so twice does no harm.
 * It stays the mail that was frozen, and only its date is another one: nothing that anybody has written since goes along, and whoever may send for this mailbox can do it for a mail somebody else wrote.
 */
export async function setHour(deps: Deps, who: Who, id: string, at?: number): Promise<Outgoing> {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!, undo = undoMs(deps, who.person.id);
  if (at === undefined && row.closed_at === null && ['held', 'queued', 'sending', 'accepted'].includes(row.state)) return outgoingOf(deps.store, id)!;
  const no = () => (outgoingRow(deps, id)!.closed_at === null ? new Refusal(409, 'too-late', 'This mail does not wait for its hour any more.', 'Look at how it stands now.') : new Refusal(409, 'taken-back', 'This was taken back, so it does not go out.', 'Look in Drafts.'));
  if (row.state !== 'scheduled' || row.closed_at !== null) throw no();
  const bytes = row.mail === null ? null : await readKept(deps, row.mail);
  if (!bytes) throw new Refusal(409, 'file-gone', 'This mail can not be read any more, so its hour stays.', 'Stop it, and send it again from Drafts.');
  await keepFile(deps, dated(bytes, Math.max(at ?? 0, now() + undo)), (mail) => {
    stillMay(deps, who, 'reply', { outgoing: id });
    const soonest = now() + undo, later = at !== undefined && at > soonest;
    // The same row is what the dispatch claims, and what a press of "Stop" closes: only one of them gets it.
    if (db.prepare("UPDATE outgoing SET state = ?, goes_at = ?, mail = ? WHERE id = ? AND closed_at IS NULL AND state = 'scheduled'").run(later ? 'scheduled' : 'held', later ? at : soonest, mail, id).changes === 0) throw no();
  });
  tellOutgoing(deps, id);
  deps.inside.emit('outgoing', row.mailbox);
  return outgoingOf(deps.store, id)!;
}
/** The same mail with another date. That line is always as long as before, so nothing else moves. */
function dated(mail: Buffer, at: number): Buffer {
  const head = mail.toString('latin1', 0, mail.indexOf('\r\n\r\n') + 2), line = /^Date: (.*)\r$/m.exec(head), date = new Date(at).toUTCString().replace('GMT', '+0000');
  if (line?.[1]!.length !== date.length) throw new Error('a mail of ours has no date of the usual length');
  const other = Buffer.from(mail);
  other.write(date, line.index + 'Date: '.length, 'latin1');
  return other;
}

export function takeBack(deps: Deps, who: Who, id: string): Back {
  const row = outgoingRow(deps, id)!, back = close(deps, who, id, ['held', 'scheduled', 'queued', 'on-hold', 'refused'], row.hold === 'restored' || row.text === COPY_SHUT ? warning(row) : null);
  if (!back) throw new Refusal(409, 'too-late', 'It is too late, this mail is on its way.', 'Write to the person if something was wrong.');
  return back;
}

export async function settle(deps: Deps, who: Who, id: string, { say, key }: z.output<typeof api.settle.in>): Promise<{ outgoing: Outgoing } | Back> {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!, no = () => new Refusal(409, 'not-allowed', 'That does not fit how this mail stands now.', 'Look at it again.');
  if (say === 'send-again') return { outgoing: await sendAgain(deps, who, row, key, no) };
  if (say === 'back-to-draft') {
    // From before a restore: the others may have been sent it again since, so they go back to a draft that warns.
    const back = close(deps, who, id, ['unsure', 'on-hold', ...(row.restored ? ['partly' as const] : [])], row.state === 'unsure' || row.state === 'partly' || row.hold === 'restored' ? warning(row) : null);
    if (!back) throw no();
    return back;
  }
  if (say === 'release') {
    // What came out of a backup may have gone. Nothing lets it go from here. One whose hour is still to come keeps it.
    const chosen = `goes_at > max(@now, made_at + ${UNDO})`;
    if (db.prepare(`UPDATE outgoing SET state = CASE WHEN ${chosen} THEN 'scheduled' ELSE 'queued' END, made_at = CASE WHEN ${chosen} THEN made_at ELSE @now END, goes_at = CASE WHEN ${chosen} THEN goes_at ELSE @now END, hold = NULL, text = NULL, fix = NULL
      WHERE id = @id AND state = 'on-hold' AND hold IN ('late', 'newer-mail') AND closed_at IS NULL`).run({ now: now(), id }).changes) { tellOutgoing(deps, id); deps.inside.emit('outgoing', row.mailbox); }
    // Released already, and it has gone on since.
    else if (row.closed_at !== null || !['scheduled', 'queued', 'sending', 'accepted'].includes(row.state)) throw no();
  } else {
    // The person says that it went. What the server answered about each one stays as it was, and somebody with a clear no still did not get it. For a mail that went to some, the word means: leave it so.
    const went = db.transaction(() => {
      const { changes } = db.prepare(`UPDATE outgoing SET closed_at = @now, settled_at = coalesce(settled_at, @now), text = NULL, fix = NULL, hold = NULL, tries = 0, next_at = NULL, state = CASE WHEN EXISTS (SELECT 1 FROM outgoing_people WHERE outgoing = @id AND state = 'refused') THEN 'partly' ELSE 'accepted' END
      WHERE id = @id AND closed_at IS NULL AND (state IN ('unsure', 'partly') OR hold = 'restored')`).run({ id, now: now() });
      if (changes && row.state !== 'partly') answeredBy(db, id, now());
      return changes;
    }).immediate();
    // The copy for Sent is still to come.
    if (went) { tellOutgoing(deps, id); deps.inside.emit('outgoing', row.mailbox); }
    else if (row.closed_at === null || !['accepted', 'partly'].includes(row.state)) throw no();
  }
  return { outgoing: outgoingOf(deps.store, id)! };
}

/**
 * The same mail once more, only for the people whose answer was a clear no. It is an operation of its own, with a draft of its own that names only them: taken back, it can be corrected and never goes to the others again.
 * The bytes are the frozen ones. Only the marks that say which operation this is are new.
 */
async function sendAgain(deps: Deps, who: Who, row: OutgoingRow, key: string, no: () => Refusal): Promise<Outgoing> {
  const { store } = deps, { db } = store, of = { kind: 'mail', again_of: row.id } as const, known = pressedBefore(deps, who.person.id, key, of);
  if (known) return known;
  const people = peopleOf(deps, row.id), refused = people.filter((one) => one.state === 'refused');
  const check = () => {
    const again = later(deps, row.id);
    if (db.prepare('SELECT 1 FROM outgoing WHERE again_of = ?').get(row.id)) {
      throw again.size && [...again.values()].every((how) => how === 'draft') ? new Refusal(409, 'taken-back', 'You have tried that already. The mail for them is a draft again.', 'Look in Drafts.')
        : again.size ? new Refusal(409, 'sent-again', 'You have sent it to them again already.', 'Look in Sent.') : new Refusal(409, 'taken-back', 'You have tried that already, and thrown its draft away.', 'Write a new message.');
    }
    const now = outgoingRow(deps, row.id)!;
    if (now.closed_at !== null || !['partly', 'unsure'].includes(now.state) || now.kind !== 'mail' || !refused.length) throw no();
    if (now.restored) throw new Refusal(409, 'may-have-gone', 'The server was set back to an earlier copy. You may have sent it to them again since.', 'Take it back as a draft. It warns.');
    return now;
  };
  check();
  const bytes = row.mail && await readKept(deps, row.mail), draft = draftRow(deps, row.draft);
  if (!bytes || !draft) throw new Refusal(409, 'mail-gone', 'This mail is not here any more, so it can not be sent again.', 'Write a new message.');
  const id = newId('o'), other = newId('d'), at = bytes.indexOf('\r\n\r\n'), head = bytes.toString('latin1', 0, at), marked = Buffer.from(head.replaceAll(row.id, id).replaceAll(row.draft, other), 'latin1');
  const messageId = row.message_id.replaceAll(row.id, id);
  if (messageId === row.message_id || !marked.includes(messageId)) throw new Error('the marks of this mail were not found');
  const out = await begin(deps, {
    id, person: who.person.id, mailbox: row.mailbox, key, kind: 'mail', draft: other, revision: 1, thread: row.thread, answers: row.answers, againOf: row.id, subject: row.subject,
    messageId, sender: row.sender, bytes: Buffer.concat([marked, bytes.subarray(at)]), wireAt: row.wire_at, words: row.words, people: refused,
  }, of, (now) => {
    stillMay(deps, who, 'reply', { outgoing: row.id });
    const { thread, answers, state } = check();
    // Its draft belongs to the one who wrote the first.
    copyDraft(deps, row.draft, { id: other, body: without(draft, people.filter((one) => one.state !== 'refused').map((one) => one.email)), sentAt: now });
    // From here on the new one speaks for them. One that is unsure about others still waits for its own word.
    if (state === 'partly') db.prepare('UPDATE outgoing SET closed_at = ?, archive = NULL WHERE id = ?').run(now, row.id);
    return { thread, answers, archive: row.archive };
  });
  if (out.id === id) tellOutgoing(deps, row.id);
  return out;
}

// ── In its thread before the mailbox has it ─────────────────────
type Read = { shown: Pick<Message, 'from' | 'to' | 'cc' | 'bcc' | 'replyTo' | 'html' | 'quoted' | 'text' | 'files' | 'pictures' | 'missing'>; stopped: View['stopped'] };
/** What stands in the finished bytes, read once: a page asks for the thread at every change. And what is read once more right now, because the last reading was stopped. */
const read = new WeakMap<Store, { known: Map<string, Read>; again: Map<string, Promise<void>> }>();
/** Our own mail to this thread that no copy in Sent stands for yet, read from the frozen bytes like any other mail. */
export async function onTheirWay(deps: Pick<Deps, 'store' | 'config' | 'events'>, thread: string, /** Who reads it. */ reader?: string): Promise<Message[]> {
  const { store } = deps, mailbox = mailboxOf(thread), { known, again } = read.get(store) ?? { known: new Map<string, Read>(), again: new Map<string, Promise<void>>() };
  read.set(store, { known, again });
  // One that went stays here until its copy lies in Sent, also when the person has said all there was to say about it. What we wrote to ourselves is in the inbox too, and that is no copy in Sent.
  const rows = () => (store.db.prepare("SELECT * FROM outgoing WHERE thread = ? AND kind = 'mail' AND (closed_at IS NULL OR state IN ('accepted', 'partly')) AND mail IS NOT NULL ORDER BY made_at").all(thread) as OutgoingRow[])
    .filter((row) => copyInSent(deps, row) === null);
  const open = async (row: OutgoingRow, before?: Read) => {
    const bytes = await readKept(deps, row.mail!), options = readOptionsFor(deps, mailbox);
    if (!bytes) return;
    const mail = before ? await readAnewApart(bytes, options, true) : await readForStoreApart({ raw: bytes, headers: null }, options);
    if (!mail) { known.set(row.id, { ...before!, stopped: { at: store.now(), times: before!.stopped!.times + 1 } }); return; }
    const { from, to, cc, bcc, replyTo, files } = mail, { html, quoted, text, pictures, unread, stopped } = mail.parts.view as View;
    if (!known.has(row.id) && known.size >= 100) known.delete(known.keys().next().value!);
    known.set(row.id, { shown: { from, to, cc, bcc, replyTo, html, quoted, text, files, pictures, missing: unread }, stopped: stopped && { at: store.now(), times: 1 } });
  };
  /** One whose reading was stopped is read once more after a while, like any other mail (`wholeMessage`). When that takes long, the rest is shown first, and the page is told when it is there. */
  const anew = async (row: OutgoingRow, before: Read) => {
    const one = again.get(row.id) ?? open(row, before).then(() => { const file = store.mail(mailbox); if (!known.get(row.id)!.stopped && file.hasThread(thread)) tellPages(deps, mailbox, file.refresh([thread])); }).catch(() => { /* The mailbox has gone, or the server stops. */ }).finally(() => again.delete(row.id));
    again.set(row.id, one);
    await Promise.race([one, pause(PATIENCE.ms, undefined, { ref: false })]);
  };
  await Promise.all(rows().map((row) => { const before = known.get(row.id); return !before ? open(row) : before.stopped && !rests(before.stopped, store.now()) ? anew(row, before) : undefined; }));
  // Reading took a moment. Meanwhile one may have been taken back, or lie in Sent.
  return rows().flatMap((row): Message[] => {
    const one = known.get(row.id);
    return !one ? [] : [{
      ...one.shown, id: `${mailbox}.${row.id}`, thread, place: 'sent', unread: false, at: row.goes_at, invite: null, unsubscribe: null, warning: null, mine: true, draftedBy: draftRow(deps, row.draft)?.written_by ?? null, outgoing: outgoingOf(store, row.id), sentBy: sentBy(deps, row.id, reader), copies: 1,
    }];
  });
}
