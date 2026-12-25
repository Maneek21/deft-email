/** What needs the packages and the store of a version, done in a short process of its own. What changes something is done while no server runs (alone.ts). */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as Cipher from '../../server/store/cipher.ts';
import type * as File from '../../server/store/file.ts';
import type * as Store from '../../server/store/index.ts';
import type * as Restore from '../../server/store/restore.ts';
import { mayBegin } from './alone.ts';

export type About = { is: 'fine'; /** The Deft it belongs to. Null: nobody ever signed in. */ deft: string | null } | { is: 'key' | 'damaged' | 'newer' | 'other' };
export type Asked = {
  /** Which Deft a backup belongs to, and why it cannot be used. */
  about(keyFile: string, file: string): About;
  /** Whether this key opens the data of one Deft. */
  opens(keyFile: string, data: string): boolean;
  /** Whether this version can read the data of one Deft as it is. */
  fits(keyFile: string, data: string): boolean;
  /** Builds the data of one Deft out of a backup, in an empty folder. Files that do not lie beside the backup are looked for in `also`. Says how many are missing. */
  restore(keyFile: string, data: string, file: string, ...also: string[]): number;
  /** Data from an earlier moment is about to be used again: nothing that waits in it goes out by itself. Says how much that is. */
  hold(keyFile: string, data: string): number;
  /** The same Deft has another address now. */
  moved(keyFile: string, data: string, from: string, to: string): void;
  /** Everybody signs in anew. */
  'sign-out'(keyFile: string, data: string): void;
};

await mayBegin();
const built = <T>(name: string) => import(pathToFileURL(join(import.meta.dirname, '..', '..', 'dist', 'server', 'store', name)).href) as Promise<T>;
const [{ masterKey, vault }, { openFile, Unreadable }, { openWorkspace, workspaceKey, workspacePath }, { isNewer, isOurs, restore, settleAfterRestore }] = await Promise.all([built<typeof Cipher>('cipher.js'), built<typeof File>('file.js'), built<typeof Store>('index.js'), built<typeof Restore>('restore.js')]);
type Db = ReturnType<typeof openFile>;
/** No key is ever made here: a new one opens nothing. So what stands in the file is handed over, also when that is nothing, and a file that is not there is an error. */
const keysIn = (keyFile: string) => vault(masterKey({ data: join(dirname(keyFile), 'none'), key: readFileSync(keyFile, 'utf8').trim() || '-', keyFile }, () => {}));
const using = <T>(db: Db, work: (db: Db) => T): T => { try { return work(db); } finally { db.close(); } };
/** Looks at a file without changing it. */
const inFile = <T>(path: string, keyFile: string, look: (db: Db) => T): T => using(openFile(path, workspaceKey(keysIn(keyFile)), { readonly: true }), look);
const inData = <T>(data: string, keyFile: string, work: (db: Db) => T): T => using(openWorkspace(workspacePath(data), keysIn(keyFile)), work);

const all: Asked = {
  about(keyFile, file) {
    // What is no key at all opens nothing.
    try { keysIn(keyFile); } catch { return { is: 'key' }; }
    try {
      return inFile(file, keyFile, (db) => {
        if (db.pragma('quick_check', { simple: true }) !== 'ok') return { is: 'damaged' };
        if (!isOurs(db)) return { is: 'other' };
        if (isNewer(db)) return { is: 'newer' };
        return { is: 'fine', deft: db.prepare("SELECT deft FROM people GROUP BY deft ORDER BY max(standing = 'in') DESC, count(*) DESC").pluck().get() as string | undefined ?? null };
      });
    } catch (error) {
      if (error instanceof Unreadable) return { is: 'key' };
      if (/^SQLITE_(CORRUPT|IOERR_SHORT_READ|NOTADB)/.test((error as { code?: string }).code ?? '')) return { is: 'damaged' };
      throw error;
    }
  },
  opens(keyFile, data) {
    if (!existsSync(keyFile)) return false;
    try { keysIn(keyFile); inFile(workspacePath(data), keyFile, () => {}); return true; }
    catch (error) { if (error instanceof Unreadable || /is not a key/.test((error as Error).message)) return false; throw error; }
  },
  fits: (keyFile, data) => inFile(workspacePath(data), keyFile, (db) => !isNewer(db)),
  restore(keyFile, data, file, ...also) { let gone = 0; restore({ data, key: null, keyFile }, file, (line) => console.log(line), Date.now(), { also, missing: (count) => { gone = count; } }); return gone; },
  hold: (keyFile, data) => inData(data, keyFile, (db) => { const { waiting } = settleAfterRestore(db, Date.now()); db.pragma('journal_mode = DELETE'); return waiting; }),
  moved: (keyFile, data, from, to) => inData(data, keyFile, (db) => {
    db.transaction(() => {
      // What Deft gave out before is for the old address. Everybody signs in once more, and the workspace must still be the same one then (server/auth).
      db.exec("DELETE FROM grants; DELETE FROM begun; DELETE FROM sessions; DELETE FROM meta WHERE key = 'deft client'");
      db.prepare("UPDATE people SET standing = 'signed-out', checked_at = NULL, profile_at = NULL WHERE deft = ? AND standing = 'in'").run(from);
      db.prepare('UPDATE links SET url = ? || substr(url, ?) WHERE substr(url, 1, ?) = ?').run(to, from.length + 1, from.length + 1, `${from}/`);
      db.prepare('UPDATE people SET deft = ? WHERE deft = ?').run(to, from);
    })();
  }),
  // Without `openWorkspace`: that would bring the file to the form of this version.
  'sign-out': (keyFile, data) => using(openFile(workspacePath(data), workspaceKey(keysIn(keyFile)), { full: true }), (db) => {
    // A first start that was cut off can have left a file without any table. Nobody ever signed in there.
    const there = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('sessions', 'begun')").pluck().all() as string[];
    db.transaction(() => { for (const table of there) db.exec(`DELETE FROM ${table}`); })();
  }),
};
const [what, ...given] = process.argv.slice(2) as [keyof Asked, ...string[]];
const say = (answer: unknown) => { if (process.connected) process.send!(answer, undefined, undefined, () => { if (process.connected) process.disconnect(); }); };
try { say({ is: 'done', answer: (all[what] as (...given: string[]) => unknown)(...given) }); }
catch (error) { console.error(error); const { message: text, code = '' } = error as Error & { code?: string }; say({ is: 'failed', text, code: String(code) }); }
