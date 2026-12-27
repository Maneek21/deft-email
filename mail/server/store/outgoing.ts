/** Mail on its way out, as the page knows it. `send` writes these rows; whoever shows them reads them here. */
import type { Address, Invite, Outgoing } from '../../shared/types.ts';
import type { Store } from './index.ts';

type Row = {
  id: string; draft: string; thread: string | null; mailbox: string; state: Outgoing['state']; hold: Outgoing['hold']; kind: Outgoing['kind']; subject: string;
  goes_at: number; started_at: number | null; settled_at: number | null; copy: Outgoing['copy']; text: string | null; fix: string | null; closed_at: number | null; words: string | null; restored: number; archive: number | null;
};
type Person = { email: string; name: string; field: 'to' | 'cc' | 'bcc'; state: Outgoing['people'][number]['is']; text: string | null };

/** `where` is SQL over the table `outgoing`, written here in the server and never by a page. */
export function outgoingWhere(store: Store, where: string, ...values: unknown[]): Outgoing[] {
  const people = store.db.prepare('SELECT email, name, field, state, text FROM outgoing_people WHERE outgoing = ? ORDER BY field DESC, email');
  const rows = store.db.prepare(`SELECT id, draft, thread, mailbox, state, hold, kind, subject, goes_at, started_at, settled_at, copy, text, fix, closed_at, words, restored, archive FROM outgoing WHERE ${where}`).all(...values) as Row[];
  return rows.map((row) => {
    const all = people.all(row.id) as Person[];
    return {
      id: row.id, draft: row.draft, thread: row.thread, mailbox: row.mailbox, state: row.state, hold: row.restored && (row.state === 'partly' || row.state === 'unsure') ? 'restored' : row.hold, kind: row.kind, subject: row.subject,
      to: all.filter((one) => one.field === 'to').map(({ name, email }) => ({ name, email })), people: all.map((one) => ({ email: one.email, is: one.state, text: one.text })),
      goesAt: row.goes_at, startedAt: row.started_at, settledAt: row.settled_at, copy: row.copy, text: row.text, fix: row.fix,
      closed: row.closed_at !== null, words: row.thread === null ? row.words : null, ...(row.archive === null ? {} : { archive: true as const }),
    };
  });
}
export const outgoingOf = (store: Store, id: string): Outgoing | null => outgoingWhere(store, 'id = ?', id)[0] ?? null;

/** The people of its Bcc line. Not every provider names them in its copy in Sent. */
export const bccOf = (store: Store, id: string): Address[] => store.db.prepare("SELECT name, email FROM outgoing_people WHERE outgoing = ? AND field = 'bcc' ORDER BY email").all(id) as Address[];
export const senderOf = (store: Store, id: string): string | null => (store.db.prepare('SELECT person FROM outgoing WHERE id = ?').pluck().get(id) as string | undefined) ?? null;

/** SQL over the table `outgoing`: taken back, a clear no, or the person said that it did not go. */
export const NOT_GONE = "(state = 'refused' OR (closed_at IS NOT NULL AND state IN ('held', 'scheduled', 'queued', 'on-hold', 'unsure')))";
/** What the person answered last to the invitation in this mail, when that answer went or is about to. */
export const lastAnswerTo = (store: Store, message: string): Invite['answer'] =>
  (store.db.prepare(`SELECT a.answer FROM outgoing o JOIN invite_answers a ON a.outgoing = o.id WHERE o.answers = ? AND o.kind = 'invite-answer' AND NOT ${NOT_GONE} ORDER BY o.made_at DESC, o.rowid DESC LIMIT 1`).pluck().get(message) as Invite['answer'] | undefined) ?? null;
