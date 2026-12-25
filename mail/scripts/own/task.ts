/**
 * What needs the packages and the store of a version, done in a short process of its own while its server is stopped.
 *   restore <data> <key file> <file>      puts a backup in place (server/store/restore.ts)
 *   about <key file> <file>               which Deft a backup belongs to. It says no when the key does not open it
 *   moved <data> <key file> <from> <to>   the same Deft has another address now
 *   went <key file> <file> <file>         whether the same mail is on its way in both
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as Cipher from '../../server/store/cipher.ts';
import type * as File from '../../server/store/file.ts';
import type * as Store from '../../server/store/index.ts';
import type * as Restore from '../../server/store/restore.ts';

const built = <T>(name: string) => import(pathToFileURL(join(import.meta.dirname, '..', '..', 'dist', 'server', 'store', name)).href) as Promise<T>;
const [{ masterKey, vault }, { openFile }, { openWorkspace, workspaceKey, workspacePath }, { restore }] = await Promise.all([built<typeof Cipher>('cipher.js'), built<typeof File>('file.js'), built<typeof Store>('index.js'), built<typeof Restore>('restore.js')]);
const [what, ...given] = process.argv.slice(2) as [string, ...string[]];
const keysIn = (keyFile: string) => vault(masterKey({ data: join(keyFile, '..', 'none'), key: null, keyFile }, () => {}));
/** Looks at a file without changing it. */
const inFile = <T>(path: string, keyFile: string, look: (db: ReturnType<typeof openFile>) => T): T => { const db = openFile(path, workspaceKey(keysIn(keyFile)), { readonly: true }); try { return look(db); } finally { db.close(); } };

const work: Record<string, () => unknown> = {
  restore: () => { const [data, keyFile, file] = given as [string, string, string], lines: string[] = []; restore({ data, key: null, keyFile }, file, (line) => lines.push(line)); return lines; },
  about: () => { const [keyFile, file] = given as [string, string]; return inFile(file, keyFile, (db) => db.prepare('SELECT DISTINCT deft FROM people').pluck().all()); },
  moved: () => {
    const [data, keyFile, from, to] = given as [string, string, string, string], db = openWorkspace(workspacePath(data), keysIn(keyFile));
    try {
      return db.transaction(() => {
        // What Deft gave out before is for the old address. Everybody signs in once more, and the workspace must still be the same one then (server/auth).
        db.exec("DELETE FROM grants; DELETE FROM begun; DELETE FROM sessions; DELETE FROM meta WHERE key = 'deft client'");
        db.prepare("UPDATE people SET standing = 'signed-out', checked_at = NULL, profile_at = NULL WHERE deft = ? AND standing = 'in'").run(from);
        db.prepare('UPDATE links SET url = ? || substr(url, ?) WHERE substr(url, 1, ?) = ?').run(to, from.length + 1, from.length + 1, `${from}/`);
        return db.prepare('UPDATE people SET deft = ? WHERE deft = ?').run(to, from).changes;
      })();
    } finally { db.close(); }
  },
  went: () => {
    const [keyFile, one, other] = given as [string, string, string], onTheWay = (path: string) => inFile(path, keyFile, (db) => JSON.stringify(db.prepare('SELECT id, state, closed_at FROM outgoing ORDER BY id').all()));
    return onTheWay(one) === onTheWay(other);
  },
};
const say = (answer: unknown) => { process.send!(answer, undefined, undefined, () => process.disconnect()); };
try { say({ ok: true, answer: work[what]!() }); }
catch (error) { console.error(error); say({ ok: false, text: (error as Error).message }); }
