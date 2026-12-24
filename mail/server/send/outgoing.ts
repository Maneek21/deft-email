/**
 * One press of Send is one operation: one row in `outgoing`, frozen at that moment. Everything that happens to it later happens to this row, and each step first asks the row whether it still may.
 * So taking it back and sending it can never both win, and what was answered is never sent again. The database holds the same rules once more, see store/workspace.ts.
 */
import type { z } from 'zod';
import type { api } from '../../shared/api.ts';
import type { Address, Draft, Message, Outgoing } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { emailKey } from '../content/addresses.ts';
import { buildMailApart, CannotBuild, messageIdFor, rawOf, readMailApart, readOptionsFor, type BuiltMail } from '../content/index.ts';
import { notFound, Refusal, type Deps } from '../http.ts';
import { newId } from '../store/cipher.ts';
import { keepFile, readKept } from '../store/files.ts';
import type { Store } from '../store/index.ts';
import { mailboxOf } from '../store/names.ts';
import { outgoingOf, outgoingWhere } from '../store/outgoing.ts';
import { tellPages } from '../sync/changes.ts';
import { showAnswer } from './answers.ts';
import { bodyOf, copyDraft, draftOf, draftRow, filesOf, tellDraft } from './drafts.ts';

type Pressed = z.output<typeof api.send.in>;
export type OutgoingRow = {
  id: string; person: string; mailbox: string; key: string; draft: string; revision: number; thread: string | null; answers: string | null; again_of: string | null; kind: Outgoing['kind']; state: Outgoing['state']; hold: Outgoing['hold'];
  subject: string; goes_at: number; made_at: number; started_at: number | null; settled_at: number | null; closed_at: number | null; message_id: string; sender: string; mail: string | null; wire_at: number;
  copy: Outgoing['copy']; copy_ref: string | null; tries: number; next_at: number | null; text: string | null; fix: string | null;
};
type PersonRow = { email: string; name: string; field: 'to' | 'cc' | 'bcc'; state: Outgoing['people'][number]['is'] };
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Pressed offline and sent much later: the person looks at it once more. */
const LATE = HOUR;
/** A mail to more people than this is asked about once. */
export const MANY = 50;
/** A mail that waits for its line is tried again quietly at first. After this long the person is told. */
export const QUIETLY = 2 * MINUTE;
export const MAY_HAVE_GONE = 'This may have gone out already. Look in Sent before you send it.';
/** Said on a draft whose mail was found in Sent, and on a mail of which nobody knows which of its people have it. */
export const LIES_IN_SENT = 'This has gone out already: it lies in Sent. Sending it again sends a second one.';
export const NOT_TO_WHOM = 'This has gone out: it lies in Sent. Whether each of its people got it, nobody can say.';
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

/** Tells the pages how it stands: the mail itself and the row of its thread. */
export function tellOutgoing(deps: Pick<Deps, 'store' | 'events'>, id: string): void {
  const row = outgoingRow(deps, id);
  if (!row) return;
  const file = deps.store.mail(row.mailbox), quiet = row.state === 'queued' && deps.store.now() - row.goes_at < QUIETLY;
  deps.events.say(row.closed_at === null ? { is: 'outgoing', outgoing: { ...outgoingOf(deps.store, id)!, ...(quiet ? { text: null, fix: null } : {}) } } : { is: 'outgoing-gone', id }, { mailbox: row.mailbox });
  if (row.thread && file.hasThread(row.thread)) tellPages(deps, row.mailbox, file.refresh([row.thread]));
}

/** What is on its way or wants a word of the person, and what was sent in the last day. */
export const outgoing = ({ store, access }: Deps, who: Who): Outgoing[] => access.mailboxes(who).flatMap((mailbox) =>
  outgoingWhere(store, "mailbox = ? AND closed_at IS NULL AND (state <> 'accepted' OR settled_at > ?) ORDER BY made_at DESC LIMIT 500", mailbox, store.now() - DAY));

// ── One operation ───────────────────────────────────────────────
/** The mail that this press made. A press that comes again, because its answer was lost, gets the same one. */
export function pressedBefore({ store }: Pick<Deps, 'store'>, person: string, key: string): Outgoing | null {
  const row = store.db.prepare('SELECT id, state, closed_at FROM outgoing WHERE person = ? AND key = ?').get(person, key) as Pick<OutgoingRow, 'id' | 'state' | 'closed_at'> | undefined;
  if (!row) return null;
  if (row.closed_at !== null && ['held', 'scheduled', 'queued', 'on-hold'].includes(row.state)) throw new Refusal(409, 'taken-back', 'This was taken back, so it does not go out.', 'Look in Drafts.');
  return outgoingOf(store, row.id);
}
export const undoMs = ({ auth }: Pick<Deps, 'auth'>, person: string) => auth.settings(person).undoSeconds * SECOND;

export type One = {
  id: string; person: string; mailbox: string; key: string; kind: Outgoing['kind']; draft: string; revision: number; thread: string | null; answers: string | null; againOf?: string;
  subject: string; goesAt: number; state: 'held' | 'scheduled' | 'on-hold'; hold?: { hold: 'late' | 'newer-mail'; text: string; fix: string } | null;
  messageId: string; sender: string; bytes: Uint8Array; wireAt: number; people: Pick<PersonRow, 'email' | 'name' | 'field'>[];
};
/**
 * Writes one operation down: the sender, everybody with Bcc, and the finished bytes, in one transaction. `also` runs in it, before anything else, and can still say no.
 * Building took time, so the key is asked for once more: the first press wins.
 */
export async function begin(deps: Deps, one: One, also: (at: number) => void): Promise<Outgoing> {
  const { store } = deps, { db } = store, again = () => pressedBefore(deps, one.person, one.key);
  const out = await keepFile(deps, one.bytes, (mail) => {
    const known = again();
    if (known) return known;
    const at = store.now();
    also(at);
    db.prepare(`INSERT INTO outgoing (id, person, mailbox, key, draft, revision, thread, answers, again_of, kind, state, hold, subject, goes_at, made_at, message_id, sender, mail, wire_at, text, fix)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(one.id, one.person, one.mailbox, one.key, one.draft, one.revision, one.thread, one.answers, one.againOf ?? null, one.kind, one.state, one.hold?.hold ?? null,
      one.subject, one.goesAt, at, one.messageId, one.sender, mail, one.wireAt, one.hold?.text ?? null, one.hold?.fix ?? null);
    const person = db.prepare('INSERT INTO outgoing_people (outgoing, email, name, field) VALUES (?, ?, ?, ?)');
    for (const { email, name, field } of one.people) person.run(one.id, email, name, field);
    return outgoingOf(store, one.id)!;
  });
  if (out.id === one.id) { tellOutgoing(deps, out.id); deps.inside.emit('outgoing', one.mailbox); }
  return out;
}
export const inWords = (error: unknown): unknown => (error instanceof CannotBuild ? new Refusal(409, error.code, error.text, error.fix) : error);

// ── Send ────────────────────────────────────────────────────────
export async function send(deps: Deps, who: Who, id: string, pressed: Pressed): Promise<Outgoing> {
  const { store } = deps, { db } = store, known = pressedBefore(deps, who.person.id, pressed.key);
  if (known) return known;
  const check = () => {
    const row = draftRow(deps, id);
    if (!row || row.sent_at !== null) throw notFound();
    if (row.revision !== pressed.revision) throw new Refusal(409, 'newer-draft', 'Not sent. This draft was changed somewhere else.', 'Look at it, then send it.');
    if (row.may_have_gone !== null && !pressed.sureItDidNotGo) throw new Refusal(409, 'may-have-gone', row.may_have_gone, 'Send it all the same, if you are sure.');
    if (db.prepare("SELECT 1 FROM outgoing WHERE draft = ? AND state = 'unsure' AND closed_at IS NULL").get(id)) throw new Refusal(409, 'may-have-gone', 'This may have gone out already, and nobody can say it for sure.', 'Look in Sent and say what is true. Then it can be sent.');
    return row;
  };
  const row = check(), draft = draftOf(row), at = store.now(), operation = newId('o'), soonest = at + undoMs(deps, who.person.id);
  const hold = fits(deps, row.thread, pressed, at), later = pressed.at !== undefined && pressed.at > soonest, goesAt = later ? pressed.at! : soonest;
  const { built, sender } = await freeze(deps, draft, { operation, date: goesAt, zone: pressed.zone });
  tooBig(deps, row.mailbox, built.wire.length);
  askAboutMany(store, id, pressed, built.people.length, at);
  const out = await begin(deps, {
    id: operation, person: who.person.id, mailbox: row.mailbox, key: pressed.key, kind: 'mail', draft: id, revision: row.revision, thread: row.thread, answers: row.answers, subject: draft.subject, goesAt, state: hold ? 'on-hold' : later ? 'scheduled' : 'held', hold,
    messageId: built.messageId, sender, bytes: built.copy, wireAt: built.copy.length - built.wire.length, people: built.people,
  }, (now) => {
    // Reading files and the answered mail took time. What is written down is what the person saw, or nothing.
    check();
    // An older try that the server refused has said all it had to say.
    db.prepare("UPDATE outgoing SET closed_at = ? WHERE draft = ? AND state = 'refused' AND closed_at IS NULL").run(now, id);
    db.prepare('UPDATE drafts SET sent_at = ?, asked_to_send = NULL WHERE id = ?').run(now, id);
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

/** What each server takes is not known before it says no once. From then on a mail of that size is refused before anybody waits for it. */
function tooBig({ store }: Pick<Deps, 'store'>, mailbox: string, size: number): void {
  const bytes = store.db.prepare('SELECT bytes FROM too_big WHERE mailbox = ?').pluck().get(mailbox) as number | undefined, mb = (some: number) => Math.max(1, Math.round(some / 1024 / 1024));
  if (bytes !== undefined && size >= bytes) throw new Refusal(409, 'mail-too-big', `This mail is ${mb(size)} MB. Your mail server did not take one of ${mb(bytes)} MB.`, 'Take a file out, or put it online and send a link.');
}

/** The question for each draft, and the presses it was given to. It is asked again after a restart, which hurts nobody. */
const asked = new WeakMap<Store, Map<string, { revision: number; keys: Set<string>; at: number }>>();
/**
 * More than fifty people: the first press gets the question as its answer, and the next one is the yes. A press that only comes again, because its answer was lost, has the same key and is no yes. Neither is the second click of a double click.
 */
function askAboutMany(store: Store, draft: string, { revision, key }: Pressed, count: number, at: number): void {
  if (count <= MANY) return;
  const all = asked.get(store) ?? new Map<string, { revision: number; keys: Set<string>; at: number }>(), before = all.get(draft);
  if (before && before.revision === revision && !before.keys.has(key) && at - before.at >= SECOND) { all.delete(draft); return; }
  all.set(draft, { revision, at, keys: new Set([...(before?.revision === revision ? before.keys : []), key]) });
  asked.set(store, all);
  throw new Refusal(409, 'many-people', `Not sent yet. This mail goes to ${count} people.`, 'If that is right, press Send once more.');
}

async function freeze(deps: Deps, draft: Draft, more: { operation: string; date: number; zone?: string }): Promise<{ built: BuiltMail; sender: string }> {
  const { store } = deps, mailbox = store.mailbox(draft.mailbox)!, from = mailbox.sendAs.find((one) => one.email.toLowerCase() === draft.from.toLowerCase());
  if (!from) throw new Refusal(409, 'not-yours', `You can not send as ${draft.from} from this mailbox.`, 'Choose another address to send from.');
  const answered = draft.answers ? store.mail(mailboxOf(draft.answers)).message(draft.answers) : null;
  if (draft.answers && !answered) throw new Refusal(409, 'answered-gone', 'The mail you answer is not here any more.', 'Write a new message instead.');
  // One that is not here is left out, and `buildMailApart` says which: the mail does not go without it.
  const files = (await Promise.all(filesOf(deps, draft.id).map(async ({ id, name, type, file }) => { const bytes = await readKept(deps, file); return bytes && { id, name, type, bytes }; }))).filter((one) => one !== null);
  try {
    const built = await buildMailApart({
      draft, from: { name: from.name, email: from.email }, messageId: messageIdFor(more.operation, from.email), operation: more.operation, draftId: draft.id, date: more.date, signature: mailbox.signature, answers: answered && await rawOf(deps, answered), ...(more.zone ? { zone: more.zone } : {}), files,
    });
    return { built, sender: from.email };
  } catch (error) { throw inWords(error); }
}

// ── Take back, and say what is true ─────────────────────────────
/** An answer to an invitation or a mail to a list was never a draft. When it is taken back, the page still gets one, but nothing lies in Drafts. */
const asDraft = (deps: Pick<Deps, 'store'>, row: OutgoingRow, mayHaveGone: string | null): Draft => ({
  id: row.draft, mode: 'new', mailbox: row.mailbox, from: row.sender, thread: null, answers: null, to: peopleOf(deps, row.id).map(({ name, email }) => ({ name, email })), cc: [], bcc: [], subject: row.subject, html: '', files: [], signature: false,
  revision: row.revision, savedAt: row.made_at, startedAt: row.made_at, writtenBy: null, edited: false, mayHaveGone, askedToSend: null,
});
/** Ends the operation, but only when it has not begun to leave. The same row is what the dispatch claims before the first byte. */
function close(deps: Deps, id: string, states: Outgoing['state'][], mayHaveGone: string | null): Draft | null {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!, done = db.transaction(() => {
    if (db.prepare(`UPDATE outgoing SET closed_at = ? WHERE id = ? AND closed_at IS NULL AND state IN (${states.map(() => '?').join(', ')})`).run(now(), id, ...states).changes === 0) return false;
    if (row.kind !== 'mail') return true;
    db.prepare('UPDATE drafts SET sent_at = NULL, may_have_gone = coalesce(?, may_have_gone) WHERE id = ?').run(mayHaveGone, row.draft);
    // Whoever said yes has it. The draft that comes back is only for the others.
    const has = peopleOf(deps, id).filter((one) => one.state === 'accepted'), draft = has.length ? draftRow(deps, row.draft) : null;
    if (draft) db.prepare('UPDATE drafts SET body = ?, revision = revision + 1, may_have_gone = ? WHERE id = ?').run(JSON.stringify(without(draft, has)), `${mayHaveGone ?? MAY_HAVE_GONE} It is no longer to ${has.map((one) => one.email).join(', ')}, who got it.`, draft.id);
    return true;
  }).immediate();
  if (done) { tellOutgoing(deps, id); if (row.kind === 'mail') tellDraft(deps, row.draft); else if (row.answers) showAnswer(deps, row.answers); }
  if (row.kind !== 'mail') return done || (row.closed_at !== null && states.includes(row.state)) ? asDraft(deps, row, mayHaveGone) : null;
  const draft = draftRow(deps, row.draft);
  // The same word once more, because the answer to the first was lost.
  return draft && draft.sent_at === null && (done || row.closed_at !== null) ? draftOf(draft) : null;
}
/** The words of a draft without some of its people. */
function without(draft: Parameters<typeof bodyOf>[0], some: { email: string }[]) {
  const body = bodyOf(draft), not = new Set(some.map((one) => emailKey(one.email))), rest = (all: Address[]) => all.filter((one) => !not.has(emailKey(one.email)));
  return { ...body, to: rest(body.to), cc: rest(body.cc), bcc: rest(body.bcc) };
}

export function takeBack(deps: Deps, id: string): Draft {
  const row = outgoingRow(deps, id)!, draft = close(deps, id, ['held', 'scheduled', 'queued', 'on-hold', 'refused'], row.hold === 'restored' ? warning(row) : null);
  if (!draft) throw new Refusal(409, 'too-late', 'It is too late, this mail is on its way.', 'Write to the person if something was wrong.');
  return draft;
}

export async function settle(deps: Deps, who: Who, id: string, { say, key }: z.output<typeof api.settle.in>): Promise<{ outgoing: Outgoing } | { draft: Draft }> {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!, no = () => new Refusal(409, 'not-allowed', 'That does not fit how this mail stands now.', 'Look at it again.');
  if (say === 'send-again') return { outgoing: await sendAgain(deps, who, row, key, no) };
  if (say === 'back-to-draft') {
    const draft = close(deps, id, ['unsure', 'on-hold'], row.state === 'unsure' || row.hold === 'restored' ? warning(row) : null);
    if (!draft) throw no();
    return { draft };
  }
  if (say === 'release') {
    // What came out of a backup may have gone. Nothing lets it go from here.
    if (db.prepare("UPDATE outgoing SET state = 'queued', hold = NULL, text = NULL, fix = NULL, goes_at = ? WHERE id = ? AND state = 'on-hold' AND hold IN ('late', 'newer-mail') AND closed_at IS NULL").run(now(), id).changes) { tellOutgoing(deps, id); deps.inside.emit('outgoing', row.mailbox); }
    // Released already, and it has gone on since.
    else if (row.closed_at !== null || !['queued', 'sending', 'accepted'].includes(row.state)) throw no();
  } else {
    // The person says that it went. What the server answered about each one stays as it was. For a mail that went to some, the word means: leave it so.
    const went = db.prepare(`UPDATE outgoing SET closed_at = @now, settled_at = coalesce(settled_at, @now), text = NULL, fix = NULL, hold = NULL, tries = 0, next_at = NULL, state = CASE state WHEN 'partly' THEN 'partly' ELSE 'accepted' END
      WHERE id = @id AND closed_at IS NULL AND (state IN ('unsure', 'partly') OR hold = 'restored')`).run({ id, now: now() }).changes;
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
  const { store } = deps, { db } = store, known = pressedBefore(deps, who.person.id, key);
  if (known) return known;
  const people = peopleOf(deps, row.id), refused = people.filter((one) => one.state === 'refused');
  const check = () => {
    if (db.prepare('SELECT 1 FROM outgoing WHERE again_of = ?').get(row.id)) throw new Refusal(409, 'sent-again', 'You have sent it to them again already.', 'Look in Sent.');
    const now = outgoingRow(deps, row.id)!;
    if (now.closed_at !== null || !['partly', 'unsure'].includes(now.state) || now.kind !== 'mail' || !refused.length) throw no();
  };
  check();
  const bytes = row.mail && await readKept(deps, row.mail), draft = draftRow(deps, row.draft);
  if (!bytes || !draft) throw new Refusal(409, 'mail-gone', 'This mail is not here any more, so it can not be sent again.', 'Write a new message.');
  const id = newId('o'), other = newId('d'), at = bytes.indexOf('\r\n\r\n'), head = bytes.toString('latin1', 0, at), marked = Buffer.from(head.replaceAll(row.id, id).replaceAll(row.draft, other), 'latin1');
  const messageId = row.message_id.replaceAll(row.id, id);
  if (messageId === row.message_id || !marked.includes(messageId)) throw new Error('the marks of this mail were not found');
  const out = await begin(deps, {
    id, person: who.person.id, mailbox: row.mailbox, key, kind: 'mail', draft: other, revision: 1, thread: row.thread, answers: row.answers, againOf: row.id, subject: row.subject, goesAt: store.now() + undoMs(deps, who.person.id), state: 'held',
    messageId, sender: row.sender, bytes: Buffer.concat([marked, bytes.subarray(at)]), wireAt: row.wire_at, people: refused,
  }, (now) => {
    check();
    copyDraft(deps, row.draft, { id: other, person: who.person.id, body: without(draft, people.filter((one) => one.state !== 'refused')), sentAt: now });
    // From here on the new one speaks for them. One that is unsure about others still waits for its own word.
    if (row.state === 'partly') db.prepare('UPDATE outgoing SET closed_at = ? WHERE id = ?').run(now, row.id);
  });
  if (out.id === id) tellOutgoing(deps, row.id);
  return out;
}

// ── In its thread before the mailbox has it ─────────────────────
type Read = Pick<Message, 'from' | 'to' | 'cc' | 'bcc' | 'replyTo' | 'html' | 'quoted' | 'text' | 'files' | 'pictures'>;
/** What stands in the finished bytes, read once: a page asks for the thread at every change. */
const read = new WeakMap<Store, Map<string, Read>>();
/** Our own mail to this thread that no copy in Sent stands for yet, read from the frozen bytes like any other mail. */
export async function onTheirWay(deps: Pick<Deps, 'store' | 'config'>, thread: string): Promise<Message[]> {
  const { store } = deps, mailbox = mailboxOf(thread), file = store.mail(mailbox), known = read.get(store) ?? new Map<string, Read>();
  read.set(store, known);
  const rows = () => (store.db.prepare("SELECT * FROM outgoing WHERE thread = ? AND kind = 'mail' AND closed_at IS NULL AND mail IS NOT NULL ORDER BY made_at").all(thread) as OutgoingRow[])
    .filter((row) => file.byMessageId(row.message_id.replace(/[<>]/g, '')).length === 0);
  await Promise.all(rows().filter((row) => !known.has(row.id)).map(async (row) => {
    const bytes = await readKept(deps, row.mail!);
    if (!bytes) return;
    const { from, to, cc, bcc, replyTo, html, quoted, text, files, pictures } = await readMailApart(bytes, readOptionsFor(deps, mailbox));
    if (known.size >= 100) known.delete(known.keys().next().value!);
    known.set(row.id, { from, to, cc, bcc, replyTo, html, quoted, text, files, pictures });
  }));
  // Reading took a moment. Meanwhile one may have been taken back, or lie in Sent.
  return rows().flatMap((row): Message[] => {
    const one = known.get(row.id);
    return !one ? [] : [{
      ...one, id: `${mailbox}.${row.id}`, thread, place: 'sent', unread: false, at: row.goes_at, invite: null, unsubscribe: null, warning: null, mine: true, draftedBy: draftRow(deps, row.draft)?.written_by ?? null, outgoing: outgoingOf(store, row.id),
    }];
  });
}
