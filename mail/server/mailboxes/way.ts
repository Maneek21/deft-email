/**
 * Which way in a mailbox uses, as a number that goes up with every change. Whoever waits for an answer remembers the number and looks again before the answer is written down: a ref, a point in the history and the place of a
 * draft mean something only in the way they came by. A change there and back gives a new number too, so it never looks like no change. The mailbox file says for itself which number its refs belong to (`sync/keep.ts`).
 */
import type { Migration } from '../store/file.ts';
import type { Store } from '../store/index.ts';

export const wayTables: Migration[] = [`
CREATE TABLE ways (
  mailbox TEXT PRIMARY KEY REFERENCES mailboxes ON DELETE CASCADE, number INTEGER NOT NULL DEFAULT 0,
  -- The number that Google has for the account. It stays the same when the address changes, and says whether somebody signed in to the same one.
  account TEXT
) WITHOUT ROWID, STRICT;`];

type Needs = Pick<Store, 'db'>;
export const wayOf = ({ db }: Needs, mailbox: string): number => (db.prepare('SELECT number FROM ways WHERE mailbox = ?').pluck().get(mailbox) as number | undefined) ?? 0;
/** In the step that changes the way in. */
export function nextWay({ db }: Needs, mailbox: string): number { return db.prepare('INSERT INTO ways (mailbox, number) VALUES (?, 1) ON CONFLICT DO UPDATE SET number = number + 1 RETURNING number').pluck().get(mailbox) as number; }

export const accountOf = ({ db }: Needs, mailbox: string): string | null => (db.prepare('SELECT account FROM ways WHERE mailbox = ?').pluck().get(mailbox) as string | null | undefined) ?? null;
export function keepAccount({ db }: Needs, mailbox: string, account: string | null): void { if (account !== null) db.prepare('INSERT INTO ways (mailbox, account) VALUES (?, ?) ON CONFLICT DO UPDATE SET account = excluded.account').run(mailbox, account); }
