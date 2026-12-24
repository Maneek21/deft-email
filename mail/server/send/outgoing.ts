/**
 * One press of Send is one operation: one row in `outgoing`, frozen at that moment. Everything that happens to it later happens to this row, and each step first asks the row whether it still may.
 * So taking it back and sending it can never both win, and what was answered is never sent again. The database holds the same rules once more, see store/workspace.ts.
 */
import type { z } from 'zod';
import type { api } from '../../shared/api.ts';
import type { Draft, Message, Outgoing } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { buildMail, CannotBuild, messageIdFor, rawOf, readMail, readOptionsFor, type BuiltMail } from '../content/index.ts';
import { notFound, Refusal, type Deps } from '../http.ts';
import { newId } from '../store/cipher.ts';
import { mailboxOf } from '../store/names.ts';
import { outgoingOf, outgoingWhere } from '../store/outgoing.ts';
import { tellPages } from '../sync/changes.ts';
import { draftOf, draftRow, tellDraft } from './drafts.ts';

type Pressed = z.output<typeof api.send.in>;
export type OutgoingRow = {
  id: string; person: string; mailbox: string; key: string; draft: string; revision: number; thread: string | null; answers: string | null; kind: Outgoing['kind']; state: Outgoing['state']; hold: Outgoing['hold'];
  subject: string; goes_at: number; made_at: number; started_at: number | null; settled_at: number | null; closed_at: number | null; message_id: string; sender: string; wire: Buffer | null; filed: Buffer | null;
  copy: Outgoing['copy']; copy_ref: string | null; tries: number; next_at: number | null; text: string | null; fix: string | null;
};
const HOUR = 60 * 60_000, DAY = 24 * HOUR;
/** Pressed offline and sent much later: the person looks at it once more. */
const LATE = HOUR;
export const MAY_HAVE_GONE = 'This may have gone out already. Look in Sent before you send it.';

export const outgoingRow = ({ store }: Pick<Deps, 'store'>, id: string) => store.db.prepare('SELECT * FROM outgoing WHERE id = ?').get(id) as OutgoingRow | undefined;

/** Tells the pages how it stands: the mail itself and the row of its thread. */
export function tellOutgoing(deps: Pick<Deps, 'store' | 'events'>, id: string): void {
  const row = outgoingRow(deps, id);
  if (!row) return;
  const file = deps.store.mail(row.mailbox);
  deps.events.say(row.closed_at === null ? { is: 'outgoing', outgoing: outgoingOf(deps.store, id)! } : { is: 'outgoing-gone', id }, { mailbox: row.mailbox });
  if (row.thread && file.hasThread(row.thread)) tellPages(deps, row.mailbox, file.refresh([row.thread]));
}

/** What is on its way or wants a word of the person, and what was sent in the last day. */
export const outgoing = ({ store, access }: Deps, who: Who): Outgoing[] => access.mailboxes(who).flatMap((mailbox) =>
  outgoingWhere(store, "mailbox = ? AND closed_at IS NULL AND (state <> 'accepted' OR settled_at > ?) ORDER BY made_at DESC LIMIT 500", mailbox, store.now() - DAY));

// ── Send ────────────────────────────────────────────────────────
export async function send(deps: Deps, who: Who, id: string, pressed: Pressed): Promise<Outgoing> {
  const { store } = deps, { db } = store;
  const again = () => { const known = db.prepare('SELECT id FROM outgoing WHERE person = ? AND key = ?').pluck().get(who.person.id, pressed.key) as string | undefined; return known ? outgoingOf(store, known) : null; };
  const known = again();
  if (known) return known;

  const check = () => {
    const row = draftRow(deps, id);
    if (!row || row.sent_at !== null) throw notFound();
    if (row.revision !== pressed.revision) throw new Refusal(409, 'newer-draft', 'Not sent. This draft was changed somewhere else.', 'Look at it, then send it.');
    if (row.may_have_gone !== null && !pressed.sureItDidNotGo) throw new Refusal(409, 'may-have-gone', row.may_have_gone, 'Send it all the same, if you are sure.');
    if (db.prepare("SELECT 1 FROM outgoing WHERE draft = ? AND state = 'unsure' AND closed_at IS NULL").get(id)) throw new Refusal(409, 'may-have-gone', 'This may have gone out already, and nobody can say it for sure.', 'Look in Sent and say what is true. Then it can be sent.');
    return row;
  };
  const row = check(), draft = draftOf(deps, row), at = store.now(), operation = newId('o');
  const wait = hold(deps, row.thread, pressed, at), goesAt = Math.max(at, pressed.at ?? at + deps.auth.settings(who.person.id).undoSeconds * 1000);
  const { built, sender } = await freeze(deps, draft, { operation, date: goesAt, zone: pressed.zone });

  db.transaction(() => {
    // Reading files and the answered mail took time. What is written down is what the person saw, or nothing.
    if (again()) return;
    check();
    // An older try that the server refused has said all it had to say.
    db.prepare("UPDATE outgoing SET closed_at = ? WHERE draft = ? AND state = 'refused' AND closed_at IS NULL").run(at, id);
    db.prepare(`INSERT INTO outgoing (id, person, mailbox, key, draft, revision, thread, answers, kind, state, hold, subject, goes_at, made_at, message_id, sender, wire, filed, text, fix)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'mail', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(operation, who.person.id, row.mailbox, pressed.key, id, row.revision, row.thread, row.answers, wait ? 'on-hold' : pressed.at ? 'scheduled' : 'held', wait?.hold ?? null,
      draft.subject, goesAt, at, built.messageId, sender, built.wire, built.copy, wait?.text ?? null, wait?.fix ?? null);
    const person = db.prepare('INSERT INTO outgoing_people (outgoing, email, name, field) VALUES (?, ?, ?, ?)');
    for (const one of built.people) person.run(operation, one.email, one.name, one.field);
    db.prepare('UPDATE drafts SET sent_at = ? WHERE id = ?').run(at, id);
  }).immediate();
  const out = again()!;
  tellDraft(deps, id);
  tellOutgoing(deps, out.id);
  deps.inside.emit('outgoing', row.mailbox);
  return out;
}

/** Pressed offline: does it still fit the world? */
function hold({ store }: Deps, thread: string | null, { pressedAt, seen }: Pressed, now: number): { hold: 'late' | 'newer-mail'; text: string; fix: string } | null {
  if (pressedAt === undefined) return null;
  if (now - pressedAt > LATE) return { hold: 'late', text: 'You pressed Send more than an hour ago, while you were offline.', fix: 'Look at it again, then send it.' };
  const file = thread && store.mail(mailboxOf(thread));
  return file && seen !== undefined && file.messages(thread).some((one) => one.since > seen && !one.mine) ? { hold: 'newer-mail', text: 'New mail came to this thread after you pressed Send.', fix: 'Read it first, then send yours.' } : null;
}

async function freeze(deps: Deps, draft: Draft, more: { operation: string; date: number; zone?: string }): Promise<{ built: BuiltMail; sender: string }> {
  const { store } = deps, mailbox = store.mailbox(draft.mailbox)!, from = mailbox.sendAs.find((one) => one.email.toLowerCase() === draft.from.toLowerCase());
  if (!from) throw new Refusal(409, 'not-yours', `You can not send as ${draft.from} from this mailbox.`, 'Choose another address to send from.');
  const answered = draft.answers ? store.mail(mailboxOf(draft.answers)).message(draft.answers) : null;
  if (draft.answers && !answered) throw new Refusal(409, 'answered-gone', 'The mail you answer is not here any more.', 'Write a new message instead.');
  try {
    const built = await buildMail({
      draft, from: { name: from.name, email: from.email }, messageId: messageIdFor(more.operation, from.email), operation: more.operation, draftId: draft.id, date: more.date, signature: mailbox.signature, answers: answered && await rawOf(deps, answered), ...(more.zone ? { zone: more.zone } : {}),
      files: (store.db.prepare('SELECT id, name, type, data FROM draft_files WHERE draft = ?').all(draft.id) as { id: string; name: string; type: string; data: Buffer }[]).map(({ data, ...one }) => ({ ...one, bytes: data })),
    });
    return { built, sender: from.email };
  } catch (error) { if (error instanceof CannotBuild) throw new Refusal(409, error.code, error.text, error.fix); throw error; }
}

// ── Take back, and say what is true ─────────────────────────────
/** Ends the operation, but only when it has not begun to leave. The same row is what the dispatch claims before the first byte. */
function close(deps: Deps, id: string, states: Outgoing['state'][], mayHaveGone: string | null): Draft | null {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!, done = db.transaction(() => {
    if (db.prepare(`UPDATE outgoing SET closed_at = ? WHERE id = ? AND closed_at IS NULL AND state IN (${states.map(() => '?').join(', ')})`).run(now(), id, ...states).changes === 0) return false;
    db.prepare('UPDATE drafts SET sent_at = NULL, may_have_gone = coalesce(?, may_have_gone) WHERE id = ?').run(mayHaveGone, row.draft);
    return true;
  }).immediate();
  if (done) { tellOutgoing(deps, id); tellDraft(deps, row.draft); }
  const draft = draftRow(deps, row.draft);
  // The same word once more, because the answer to the first was lost.
  return draft && draft.sent_at === null && (done || row.closed_at !== null) ? draftOf(deps, draft) : null;
}

export function takeBack(deps: Deps, id: string): Draft {
  const { hold: why } = outgoingRow(deps, id)!, draft = close(deps, id, ['held', 'scheduled', 'queued', 'on-hold', 'refused'], why === 'restored' ? MAY_HAVE_GONE : null);
  if (!draft) throw new Refusal(409, 'too-late', 'It is too late, this mail is on its way.', 'Write to the person if something was wrong.');
  return draft;
}

export function settle(deps: Deps, id: string, { say }: z.output<typeof api.settle.in>): { outgoing: Outgoing } | { draft: Draft } {
  const { db, now } = deps.store, row = outgoingRow(deps, id)!, no = () => new Refusal(409, 'not-allowed', 'That does not fit how this mail stands now.', 'Look at it again.');
  if (say === 'send-again') throw new Refusal(501, 'not-built', 'This is not built yet.');
  if (say === 'back-to-draft') {
    const draft = close(deps, id, ['unsure', 'on-hold'], row.state === 'unsure' || row.hold === 'restored' ? MAY_HAVE_GONE : null);
    if (!draft) throw no();
    return { draft };
  }
  if (say === 'release') {
    // What came out of a backup may have gone. Nothing lets it go from here.
    if (row.closed_at !== null || row.hold === 'restored') throw no();
    if (db.prepare("UPDATE outgoing SET state = 'queued', hold = NULL, text = NULL, fix = NULL, goes_at = ? WHERE id = ? AND state = 'on-hold' AND hold IN ('late', 'newer-mail') AND closed_at IS NULL").run(now(), id).changes) { tellOutgoing(deps, id); deps.inside.emit('outgoing', row.mailbox); }
    else if (row.state === 'on-hold') throw no();
  } else {
    if (db.prepare("UPDATE outgoing SET closed_at = ? WHERE id = ? AND closed_at IS NULL AND (state IN ('unsure', 'partly') OR hold = 'restored')").run(now(), id).changes) tellOutgoing(deps, id);
    else if (row.closed_at === null) throw no();
  }
  return { outgoing: outgoingOf(deps.store, id)! };
}

// ── In its thread before the mailbox has it ─────────────────────
/** Our own mail to this thread that no copy in Sent stands for yet, read from the frozen bytes like any other mail. */
export function onTheirWay(deps: Pick<Deps, 'store'>, thread: string): Message[] {
  const mailbox = mailboxOf(thread), file = deps.store.mail(mailbox);
  return (deps.store.db.prepare('SELECT * FROM outgoing WHERE thread = ? AND closed_at IS NULL AND filed IS NOT NULL ORDER BY made_at').all(thread) as OutgoingRow[]).filter((row) => file.byMessageId(row.message_id.replace(/[<>]/g, '')).length === 0).map((row) => {
    const { from, to, cc, bcc, replyTo, html, quoted, text, files, pictures } = readMail(row.filed!, readOptionsFor(deps, mailbox));
    return {
      id: `${mailbox}.${row.id}`, thread, place: 'sent', unread: false, from, to, cc, bcc, replyTo, at: row.goes_at, html, quoted, text, files, pictures, invite: null, unsubscribe: null, warning: null,
      mine: true, draftedBy: draftRow(deps, row.draft)?.written_by ?? null, outgoing: outgoingOf(deps.store, row.id),
    };
  });
}
