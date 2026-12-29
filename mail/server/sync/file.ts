/**
 * A mailbox file with what this part keeps in it beside the mail, and the one way to change it.
 * What stands here can be made again from the mail, like everything in that file. It has names of its own (`core_`), so the steps of the store never meet it.
 */
import type { Deps } from '../http.ts';
import type { Statement } from '../store/file.ts';
import type { MailFile } from '../store/mailbox.ts';

/** The text of a mail up to this size comes by itself when only its head came with it. A larger one is fetched whole when somebody opens it. */
export const LARGE = 25 * 1024 * 1024;
const REAL = "NOT IN ('spam', 'bin')", MET = (sender: string, mine: string) => `CASE ${mine} WHEN 1 THEN p.email <> ${sender} ELSE p.email = ${sender} END`;
const MORE = `
-- What a mail says about itself, found once when it comes: written by a machine, asks something, names a date. See threads/signs.ts.
CREATE TABLE IF NOT EXISTS core_signs (message INTEGER PRIMARY KEY REFERENCES messages ON DELETE CASCADE, robot INTEGER NOT NULL, sender TEXT NOT NULL, signs TEXT NOT NULL) STRICT;
-- With whom there is real mail: how often we wrote to them and they to us. No lists, no machines, no spam. Kept by the triggers below.
CREATE TABLE IF NOT EXISTS core_people (email TEXT PRIMARY KEY, wrote INTEGER NOT NULL, got INTEGER NOT NULL, last_at INTEGER NOT NULL) WITHOUT ROWID, STRICT;
-- Mail that could not be taken in. It is tried again now and then, and by every new reader.
CREATE TABLE IF NOT EXISTS core_left (ref TEXT PRIMARY KEY, at INTEGER NOT NULL, form INTEGER NOT NULL) WITHOUT ROWID, STRICT;
-- Mail the provider said nothing about, though it answered about others. The rest went on without it, and it is asked for again, later and later, until it comes or is gone. \`old\`: it is not new to the person.
CREATE TABLE IF NOT EXISTS core_later (ref TEXT PRIMARY KEY, tries INTEGER NOT NULL, next_at INTEGER NOT NULL, old INTEGER NOT NULL) WITHOUT ROWID, STRICT;
CREATE INDEX IF NOT EXISTS core_by_time ON messages (at DESC, id);
CREATE INDEX IF NOT EXISTS core_unread ON messages (at DESC) WHERE unread = 1;
CREATE INDEX IF NOT EXISTS core_starred ON messages (at DESC) WHERE starred = 1;
CREATE INDEX IF NOT EXISTS core_mine ON messages (at DESC) WHERE mine = 1;
CREATE INDEX IF NOT EXISTS core_files ON messages (at DESC) WHERE json_array_length(head, '$.files') > 0;
CREATE INDEX IF NOT EXISTS core_heads ON messages (at DESC) WHERE whole = 0;
CREATE TRIGGER IF NOT EXISTS core_met AFTER INSERT ON core_signs WHEN NEW.robot = 0 BEGIN
  INSERT INTO core_people SELECT p.email, m.mine, 1 - m.mine, p.at FROM message_people p JOIN messages m ON m.id = p.message WHERE p.message = NEW.message AND m.place ${REAL} AND ${MET('NEW.sender', 'm.mine')}
    ON CONFLICT DO UPDATE SET wrote = wrote + excluded.wrote, got = got + excluded.got, last_at = max(last_at, excluded.last_at);
END;
CREATE TRIGGER IF NOT EXISTS core_unmet BEFORE DELETE ON core_signs WHEN OLD.robot = 0 BEGIN
  UPDATE core_people SET wrote = wrote - m.mine, got = got - (1 - m.mine) FROM message_people p JOIN messages m ON m.id = p.message
    WHERE core_people.email = p.email AND p.message = OLD.message AND m.place ${REAL} AND ${MET('OLD.sender', 'm.mine')};
END;
-- The same when a mail stays and the people in it change, because it was read better.
CREATE TRIGGER IF NOT EXISTS core_person AFTER INSERT ON message_people BEGIN
  INSERT INTO core_people SELECT p.email, m.mine, 1 - m.mine, p.at FROM core_signs s JOIN messages m ON m.id = s.message JOIN message_people p ON p.message = m.id AND p.email = NEW.email
    WHERE s.message = NEW.message AND s.robot = 0 AND m.place ${REAL} AND ${MET('s.sender', 'm.mine')}
    ON CONFLICT DO UPDATE SET wrote = wrote + excluded.wrote, got = got + excluded.got, last_at = max(last_at, excluded.last_at);
END;
CREATE TRIGGER IF NOT EXISTS core_no_person BEFORE DELETE ON message_people BEGIN
  UPDATE core_people SET wrote = wrote - m.mine, got = got - (1 - m.mine) FROM core_signs s JOIN messages m ON m.id = s.message JOIN message_people p ON p.message = m.id AND p.email = OLD.email
    WHERE core_people.email = OLD.email AND s.message = OLD.message AND s.robot = 0 AND m.place ${REAL} AND ${MET('s.sender', 'm.mine')};
END;
CREATE TRIGGER IF NOT EXISTS core_gone BEFORE DELETE ON messages BEGIN DELETE FROM core_signs WHERE message = OLD.id; END;
CREATE TRIGGER IF NOT EXISTS core_to_spam AFTER UPDATE OF place ON messages WHEN OLD.place ${REAL} AND NEW.place IN ('spam', 'bin') BEGIN
  UPDATE core_people SET wrote = wrote - NEW.mine, got = got - (1 - NEW.mine) FROM message_people p JOIN core_signs s ON s.message = p.message
    WHERE core_people.email = p.email AND p.message = NEW.id AND s.robot = 0 AND ${MET('s.sender', 'NEW.mine')};
END;
CREATE TRIGGER IF NOT EXISTS core_from_spam AFTER UPDATE OF place ON messages WHEN OLD.place IN ('spam', 'bin') AND NEW.place ${REAL} BEGIN
  INSERT INTO core_people SELECT p.email, NEW.mine, 1 - NEW.mine, p.at FROM message_people p JOIN core_signs s ON s.message = p.message WHERE p.message = NEW.id AND s.robot = 0 AND ${MET('s.sender', 'NEW.mine')}
    ON CONFLICT DO UPDATE SET wrote = wrote + excluded.wrote, got = got + excluded.got, last_at = max(last_at, excluded.last_at);
END;
`;

const ready = new WeakSet<MailFile>();
export function fileOf({ store }: Pick<Deps, 'store'>, mailbox: string): MailFile {
  const file = store.mail(mailbox);
  if (!ready.has(file)) { file.db.transaction(() => file.db.exec(MORE)).immediate(); ready.add(file); }
  return file;
}

/** Not all mail is here yet. Then nobody can say of one that it is gone. */
export const isFilling = ({ mail }: Pick<Deps['store'], 'mail'>, mailbox: string): boolean => mail(mailbox).state<{ over: boolean }>('fill')?.over !== true;

const prepared = new WeakMap<MailFile, Map<string, Statement>>();
/** A statement over a mailbox file, prepared once. */
export function sql(file: MailFile, text: string): Statement {
  let all = prepared.get(file);
  if (!all) prepared.set(file, all = new Map());
  let one = all.get(text);
  if (!one) all.set(text, one = file.db.prepare(text));
  return one;
}

/**
 * One change, whole or not at all: rows of the workspace file, the mail in these mailbox files, and what the pages are told about it.
 * The workspace file is written to the disk first. If the server stops right there, or the power fails, the mailbox file is some steps behind. It notes the number of the last event it knows of
 * in the same step, so `behind` finds what it has missed. What the provider said is asked for again, because the point from which changes count is as old as the file.
 */
export function whole<T>({ store }: Pick<Deps, 'store'>, mailboxes: Iterable<string>, work: () => T): T {
  const files = [...new Set(mailboxes)].map((mailbox) => fileOf({ store }, mailbox)), newest = store.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'events'").pluck();
  const open = (at: number): T => (at < files.length ? files[at]!.db.transaction(() => open(at + 1)).immediate() : store.db.transaction(() => {
    const before = newest.get(), done = work(), now = newest.get();
    if (now !== before) for (const file of files) file.setState('told', now);
    return done;
  }).immediate());
  return open(0);
}
/** The threads the pages were told about after the last step this file knows of. What people did with them lies in the workspace file and is not in their rows yet. */
export function behind({ store }: Pick<Deps, 'store'>, mailbox: string): string[] {
  const told = fileOf({ store }, mailbox).state<number>('told');
  if (told === null) return [];
  const events = store.db.prepare('SELECT event FROM events WHERE mailbox = ? AND n > ?').pluck().all(mailbox, told) as string[];
  return [...new Set(events.flatMap((text) => { const event = JSON.parse(text) as { is: string; rows?: { id: string }[]; gone?: string[] }; return event.is === 'threads' ? [...event.rows!.map((row) => row.id), ...event.gone!] : []; }))];
}

/**
 * A mail that was moved elsewhere can stand here twice for a moment: its old self, and the new one as `~2`. When the old one goes, the new one takes over its name (see store/names.ts).
 * What somebody did to `~2` in that moment is written down under a name that is no more, so it is carried over to the mail it was meant for. Another mail that only has the same headers gets nothing of it: then it waits under its name.
 */
export function keepNames<T>({ store }: Pick<Deps, 'store'>, file: MailFile, refs: string[], work: () => T): T {
  type One = { id: number; name: string; body: string | null };
  const all = sql(file, 'SELECT id, name, body_mark AS body FROM messages WHERE plain = ? ORDER BY length(name), name'), { db } = store, before = new Map<string, One[]>();
  for (const { plain } of sql(file, 'SELECT DISTINCT plain FROM messages WHERE ref IN (SELECT value FROM json_each(?))').all(JSON.stringify(refs)) as { plain: string }[]) {
    const some = all.all(plain) as One[];
    if (some.length > 1) before.set(plain, some);
  }
  const done = work();
  for (const [plain, was] of before) {
    const now = all.all(plain) as One[];
    // None is left: the mail may come back, and then it finds what was done under the name it had.
    if (!now.length) continue;
    for (const { id, name, body } of was) {
      if (now.some((one) => one.name === name)) continue;
      const to = (now.find((one) => one.id === id) ?? now.find((one) => body !== null && one.body === body))?.name;
      if (to !== undefined) carry(db, name, to);
    }
  }
  return done;
}
/** What somebody did under one name of a mail goes on under another one. */
export function carry(db: Deps['store']['db'], from: string, to: string): void {
  db.prepare('UPDATE wishes SET message = ? WHERE message = ?').run(to, from);
  db.prepare('UPDATE groups SET ended_by = ? WHERE ended_by = ?').run(to, from);
  for (const table of ['snoozes', 'action_messages']) { db.prepare(`UPDATE OR IGNORE ${table} SET message = ? WHERE message = ?`).run(to, from); db.prepare(`DELETE FROM ${table} WHERE message = ?`).run(from); }
}

/** The disk, a file or the whole mailbox is at fault, and not the one mail that was to be stored. */
export function isNoFaultOfMail({ store }: Pick<Deps, 'store'>, mailbox: string, error: unknown): boolean {
  const { code = '' } = (error ?? {}) as { code?: string };
  if (/^SQLITE_/.test(code) && !/^SQLITE_(CONSTRAINT|TOOBIG|MISMATCH|RANGE)/.test(code)) return true;
  // The file was thrown away or the mailbox removed meanwhile.
  try { return !store.db.open || !store.mailbox(mailbox) || !store.mail(mailbox).db.open; } catch { return true; }
}
/** SQLite says that a file is damaged. */
export const isDamaged = (error: unknown): boolean => /^SQLITE_(CORRUPT|NOTADB|IOERR_SHORT_READ)/.test((error as { code?: string } | null)?.code ?? '');
/** Whether it is the file of this mailbox. The workspace file says the same words, and nothing here may be thrown away because of it. */
export function isSick({ mail }: Pick<Deps['store'], 'mail'>, mailbox: string, error: unknown): boolean {
  if ((error as { code?: string }).code === 'SQLITE_CORRUPT_VTAB') return true;
  try { return mail(mailbox).db.pragma('quick_check(1)', { simple: true }) !== 'ok'; } catch (other) { return isDamaged(other); }
}
