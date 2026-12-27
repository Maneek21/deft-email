/**
 * Who has a thread: somebody who may answer in its shared mailbox, or nobody. There is one row in `owners` for each thread that somebody has.
 * Whoever may not answer there any more has nothing there any more. `letGo` sees to that after everything that can change it.
 */
import type { Mailbox } from '../../shared/types.ts';
import type { Db } from './file.ts';

/** SQL. `p`: a person, `m`: a mailbox. They are in the workspace, and may answer in this mailbox: it is theirs, or it is shared with them. */
const IS_IN = "p.standing <> 'refused' AND p.listed_at IS NOT NULL", MAY_ANSWER = `${IS_IN} AND (m.person = p.id OR (m.shared = 1 AND EXISTS (SELECT 1 FROM access a WHERE a.mailbox = m.id AND a.person = p.id AND a.may IN ('reply', 'manage'))))`;
/** Stands in place of a colleague whom Deft does not show to this person. */
export const SOMEBODY = 'somebody';

export type Owner = { person: string; at: number };
/** Somebody who may be given a thread of this mailbox right now, by our own id. */
export const mayHave = (db: Db, mailbox: string, person: string): boolean => db.prepare(`SELECT 1 FROM people p JOIN mailboxes m ON m.id = ? WHERE p.id = ? AND ${MAY_ANSWER}`).get(mailbox, person) !== undefined;
/** The same by the id Deft has for them. Null: they may not. `name`: how they are called, also when they are gone. */
export function takerOf(db: Db, mailbox: string, deftPerson: string): { person: string | null; name: string } {
  const one = db.prepare('SELECT p.id, p.name FROM people p JOIN mailboxes m ON m.workspace = p.workspace WHERE m.id = ? AND p.person = ?').get(mailbox, deftPerson) as { id: string; name: string } | undefined;
  return { person: one && mayHave(db, mailbox, one.id) ? one.id : null, name: one?.name ?? 'Somebody' };
}
export const ownerOf = (db: Db, thread: string): Owner | null => (db.prepare('SELECT person, at FROM owners WHERE thread = ?').get(thread) as Owner | undefined) ?? null;
export function putOwner(db: Db, mailbox: string, thread: string, row: Owner | null): void {
  if (row) db.prepare('INSERT INTO owners (thread, mailbox, person, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET person = excluded.person, at = excluded.at').run(thread, mailbox, row.person, row.at);
  else db.prepare('DELETE FROM owners WHERE thread = ?').run(thread);
}

/** Those who use a shared mailbox, as its page lists them for this reader: first whom they gave something to last. */
export function usersOf(db: Db, mailbox: string, reader: string): Mailbox['people'] {
  const all = db.prepare(`SELECT p.id AS mine, p.person AS id, p.name, p.email, iif(m.person = p.id, 'manage', a.may) AS may, (SELECT role FROM people WHERE id = @reader) = 'guest' AS alone
    FROM mailboxes m JOIN people p LEFT JOIN access a ON a.mailbox = m.id AND a.person = p.id LEFT JOIN (SELECT what ->> 'person' AS person, max(at) AS at FROM actions WHERE person = @reader AND what ->> 'do' = 'own' GROUP BY 1) g ON g.person = p.person
    WHERE m.id = @mailbox AND m.shared = 1 AND ${IS_IN} AND (m.person = p.id OR a.may IS NOT NULL) ORDER BY g.at DESC NULLS LAST, p.name COLLATE NOCASE`).all({ mailbox, reader }) as (NonNullable<Mailbox['people']>[number] & { mine: string; alone: number })[];
  return all.length ? all.flatMap(({ mine, alone, ...one }) => (alone && mine !== reader ? [] : [one])) : undefined;
}

/**
 * A person's answer has truly gone out of a shared mailbox: when nobody has its thread, it is theirs from then on. Call it in the step that writes down that the mail went, so that a stop right after it changes nothing.
 * A mail that is passed on answers nobody, and neither does one that no person wrote.
 */
export function answeredBy(db: Db, outgoing: string, now: number): void {
  db.prepare(`INSERT INTO owners (thread, mailbox, person, at) SELECT o.thread, o.mailbox, o.person, @now FROM outgoing o JOIN drafts d ON d.id = o.draft JOIN mailboxes m ON m.id = o.mailbox JOIN people p ON p.id = o.person
    WHERE o.id = @outgoing AND o.thread IS NOT NULL AND o.kind = 'mail' AND o.state IN ('accepted', 'partly') AND d.body ->> 'mode' IN ('reply', 'all') AND m.shared = 1 AND ${MAY_ANSWER} ON CONFLICT DO NOTHING`).run({ outgoing, now });
}

/** What somebody has and may not answer any more is nobody's, in this mailbox or in all. Gives back these threads: their rows are others now. */
export const letGo = (db: Db, mailbox: string | null = null): { mailbox: string; thread: string }[] =>
  db.prepare(`DELETE FROM owners WHERE mailbox = coalesce(?, mailbox) AND NOT EXISTS (SELECT 1 FROM people p JOIN mailboxes m ON m.id = owners.mailbox WHERE p.id = owners.person AND ${MAY_ANSWER}) RETURNING mailbox, thread`).all(mailbox) as { mailbox: string; thread: string }[];
