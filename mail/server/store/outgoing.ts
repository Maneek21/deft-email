/** Mail on its way out, as the page knows it. `send` writes these rows; whoever shows them reads them here. */
import type { Outgoing } from '../../shared/types.ts';
import type { Store } from './index.ts';

type Row = {
  id: string; draft: string; thread: string | null; mailbox: string; state: Outgoing['state']; hold: Outgoing['hold']; kind: Outgoing['kind']; subject: string;
  goes_at: number; started_at: number | null; settled_at: number | null; copy: Outgoing['copy']; text: string | null; fix: string | null; restored: number;
};
type Person = { email: string; name: string; field: 'to' | 'cc' | 'bcc'; state: Outgoing['people'][number]['is']; text: string | null };

/** `where` is SQL over the table `outgoing`, written here in the server and never by a page. */
export function outgoingWhere(store: Store, where: string, ...values: unknown[]): Outgoing[] {
  const people = store.db.prepare('SELECT email, name, field, state, text FROM outgoing_people WHERE outgoing = ? ORDER BY field DESC, email');
  const rows = store.db.prepare(`SELECT id, draft, thread, mailbox, state, hold, kind, subject, goes_at, started_at, settled_at, copy, text, fix, restored FROM outgoing WHERE ${where}`).all(...values) as Row[];
  return rows.map((row) => {
    const all = people.all(row.id) as Person[];
    return {
      id: row.id, draft: row.draft, thread: row.thread, mailbox: row.mailbox, state: row.state, hold: row.restored && (row.state === 'partly' || row.state === 'unsure') ? 'restored' : row.hold, kind: row.kind, subject: row.subject,
      to: all.filter((one) => one.field === 'to').map(({ name, email }) => ({ name, email })), people: all.map((one) => ({ email: one.email, is: one.state, text: one.text })),
      goesAt: row.goes_at, startedAt: row.started_at, settledAt: row.settled_at, copy: row.copy, text: row.text, fix: row.fix,
    };
  });
}
export const outgoingOf = (store: Store, id: string): Outgoing | null => outgoingWhere(store, 'id = ?', id)[0] ?? null;
