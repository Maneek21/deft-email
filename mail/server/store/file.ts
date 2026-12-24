/** Opens one encrypted SQLite file and brings it to the newest form. */
import { chmodSync, existsSync } from 'node:fs';
import Database from 'better-sqlite3-multiple-ciphers';

export type Db = InstanceType<typeof Database>;
export type Statement = Database.Statement<unknown[]>;
/** One step of the form of a file. The place in the list is its number: steps are added at the end and never changed. */
export type Migration = string | ((db: Db) => void);

/** The file does not open with this key, or it is damaged. SQLite cannot tell the two apart. */
export class Unreadable extends Error {}
export class TooNew extends Error {}

export function openFile(path: string, key: Buffer, options: { readonly?: boolean; full?: boolean; /** False: for a file on any disk, also one of the network. WAL needs memory that several programs share. */ wal?: boolean } = {}): Db {
  const fresh = !existsSync(path);
  const db = new Database(path, { readonly: options.readonly ?? false, fileMustExist: options.readonly ?? false, timeout: 5000 });
  try {
    db.pragma("cipher = 'chacha20'");
    db.pragma(`key = "raw:${key.toString('hex')}"`);
    db.prepare('SELECT count(*) FROM sqlite_schema').get();
    if (!options.readonly) {
      if (options.wal !== false) db.pragma('journal_mode = WAL');
      db.pragma(`synchronous = ${options.full ? 'FULL' : 'NORMAL'}`);
      if (fresh && process.platform !== 'win32') chmodSync(path, 0o600);
    }
    db.pragma('foreign_keys = ON');
    // Nothing is written outside the encrypted files.
    db.pragma('temp_store = MEMORY');
    return db;
  } catch (error) {
    db.close();
    if (/^SQLITE_(NOTADB|CORRUPT|IOERR_SHORT_READ)/.test((error as { code?: string }).code ?? '')) throw new Unreadable(path);
    throw error;
  }
}

/** Runs the steps the file has not had yet, each in one transaction with its number. */
export function migrate(db: Db, steps: Migration[], counter: { read(): number; write(number: number): void } = {
  read: () => db.pragma('user_version', { simple: true }) as number, write: (number) => { db.pragma(`user_version = ${number}`); },
}): void {
  const have = counter.read();
  if (have > steps.length) throw new TooNew();
  steps.forEach((step, index) => {
    if (index < have) return;
    db.transaction(() => { if (typeof step === 'string') db.exec(step); else step(db); counter.write(index + 1); }).immediate();
  });
}
