/**
 * What is too big for a row: the files of drafts, and the finished bytes of mail that is on its way. The workspace file is copied every five minutes, so it only names them.
 * Each one lies in the folder `files` under a name nobody can guess, sealed with a key of its own. That key is in the workspace file, so whoever finds only the folder can read nothing.
 * A file is never changed. It is written whole, then one row names it (`draft_files.file`, `outgoing.mail`), and what no row names any more is swept away.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '../config.ts';
import type { Vault } from './cipher.ts';
import type { Db } from './file.ts';
import type { Store } from './index.ts';

type Needs = { store: Store; config: Pick<Config, 'data'> };
const HOUR = 60 * 60_000;

/** The same folder beside the workspace file and beside its backups. */
export const filesFolder = (beside: string) => join(beside, 'files');
/** Every file that a row names. */
const NAMED = 'SELECT file AS name FROM draft_files UNION SELECT mail FROM outgoing WHERE mail IS NOT NULL';
export const namedFiles = (db: Db): string[] => db.prepare(NAMED).pluck().all() as string[];
/** How long each file is as it lies on the disk. The seal adds a little. */
export const sizesOf = (db: Db): Map<string, number> => new Map((db.prepare('SELECT name, size FROM files').all() as { name: string; size: number }[]).map((one) => [one.name, one.size + 29]));
/** What lies in such a folder and was written by us, half or whole. The person may have put other things beside it, and those are theirs. */
export const ourFiles = (folder: string): string[] => (existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((one) => one.isFile() && /^[0-9a-f]{40}(?:\.part)?$/.test(one.name)).map((one) => one.name) : []);
/** The same bytes have the same mark. */
export const markOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('base64url');

function seal(bytes: Uint8Array, key: Buffer, name: string): Buffer {
  const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(Buffer.from(name));
  return Buffer.concat([Buffer.of(1), nonce, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
}
/** Null when it is damaged, or another file under this name. */
function unseal(sealed: Buffer, key: Buffer, name: string): Buffer | null {
  if (sealed.length < 29 || sealed[0] !== 1) return null;
  const opener = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13)).setAAD(Buffer.from(name)).setAuthTag(sealed.subarray(-16));
  try { return Buffer.concat([opener.update(sealed.subarray(13, -16)), opener.final()]); } catch { return null; }
}
const keyOf = (db: Db, vault: Vault, name: string): Buffer | null => {
  const sealed = db.prepare('SELECT key FROM files WHERE name = ?').pluck().get(name) as Buffer | undefined;
  return sealed ? Buffer.from(vault.open<string>(sealed, `file ${name}`), 'base64') : null;
};

/** Files that are being written and that no row names yet. A sweep leaves them alone. */
const fresh = new Map<string, number>();

/**
 * Keeps these bytes. Once they lie whole on the disk, `name` writes the row that names them, in the same transaction as their key.
 * When it throws, nothing was kept.
 */
export async function keepFile<T>({ store, config }: Needs, bytes: Uint8Array, name: (file: string) => T): Promise<T> {
  const { db, vault } = store, file = randomBytes(20).toString('hex'), key = randomBytes(32), folder = filesFolder(config.data), path = join(folder, file);
  fresh.set(file, Date.now());
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const part = await open(`${path}.part`, 'wx', 0o600);
    const t0 = performance.now(); let t1 = 0, t2 = 0;
    try { await part.writeFile(seal(bytes, key, file)); t1 = performance.now(); await part.sync(); t2 = performance.now(); } finally { await part.close(); }
    await rename(`${path}.part`, path);
    onDisk(folder);
    { const t3 = performance.now(); if (t3 - t0 > 500) console.error(`SLOW file ${new Date().toISOString()} write ${Math.round(t1 - t0)} sync ${Math.round(t2 - t1)} folder ${Math.round(t3 - t2)}`); }
    return db.transaction(() => {
      db.prepare('INSERT INTO files (name, key, size) VALUES (?, ?, ?)').run(file, vault.seal(key.toString('base64'), `file ${file}`), bytes.length);
      return name(file);
    }).immediate();
  } catch (error) {
    await Promise.all([rm(path, { force: true }), rm(`${path}.part`, { force: true })]).catch(() => { /* The next sweep takes it. */ });
    throw error;
  } finally { fresh.delete(file); }
}

const notThere = (error: unknown): null => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; };
/** Handing a small file to another thread takes longer than reading it. */
const SMALL = 1024 * 1024;
/** The bytes as they were given. Null when the file is not here or is damaged. */
export async function readKept(deps: Needs, file: string): Promise<Buffer | null> {
  const { db, vault } = deps.store, size = db.prepare('SELECT size FROM files WHERE name = ?').pluck().get(file) as number | undefined;
  if (size === undefined || size < SMALL) return readKeptNow(deps, file);
  const sealed = await readFile(join(filesFolder(deps.config.data), file)).catch(notThere);
  // It may have been let go while it was read, and its key with it.
  const key = sealed && keyOf(db, vault, file);
  return key && unseal(sealed, key, file);
}
/** The same for whoever can not wait. The server does nothing else meanwhile. */
export function readKeptNow({ store, config }: Needs, file: string): Buffer | null {
  const key = keyOf(store.db, store.vault, file);
  if (!key) return null;
  try { return unseal(readFileSync(join(filesFolder(config.data), file)), key, file); } catch (error) { return notThere(error); }
}

/** While a backup copies files, none of them goes away. */
const held = new WeakMap<Store, number>();
export function holdFiles(store: Store): () => void {
  held.set(store, (held.get(store) ?? 0) + 1);
  return () => { held.set(store, held.get(store)! - 1); };
}
/** Takes away what no row names. The rows go first: a row without its file would be worse than a file without a row. */
export function sweepFiles({ store, config }: Needs): void {
  const folder = filesFolder(config.data);
  if (held.get(store)) return;
  store.db.prepare(`DELETE FROM files WHERE name NOT IN (${NAMED})`).run();
  const named = new Set(namedFiles(store.db));
  for (const one of ourFiles(folder)) {
    const file = one.replace(/\.part$/, ''), begun = fresh.get(file);
    if (one === file ? named.has(file) : begun !== undefined) continue;
    if (begun === undefined || Date.now() - begun > HOUR) rmSync(join(folder, one), { force: true });
  }
}

// ── Backup and restore ──────────────────────────────────────────
/** A copy that only its owner can read, whoever can read the one it is made from. */
export function copyForOwner(from: string, to: string): void { copyFileSync(from, to); if (process.platform !== 'win32') chmodSync(to, 0o600); }
/** Copies these files into a folder, each only once and whole. What lies there with another size than it should have is not whole, and is brought anew. Gives back the ones that are in none of the places. */
export function bringFiles(files: string[], sizes: Map<string, number>, to: string, ...from: string[]): string[] {
  if (files.length) mkdirSync(to, { recursive: true, mode: 0o700 });
  let brought = false;
  const whole = (path: string, file: string) => { const size = statSync(path, { throwIfNoEntry: false })?.size; return size !== undefined && size === (sizes.get(file) ?? size); };
  const missing = files.filter((file) => {
    const path = join(to, file), part = `${path}.part`;
    if (whole(path, file)) return false;
    const source = from.map((one) => join(one, file)).find((one) => whole(one, file));
    if (!source) return true;
    copyForOwner(source, part);
    const copy = openSync(part, 'r+');
    try { fsyncSync(copy); } finally { closeSync(copy); }
    renameSync(part, path);
    brought = true;
    return false;
  });
  if (brought) onDisk(to);
  return missing;
}
/** Reads each of these files in a folder and gives back the ones that do not open. */
export const damagedFiles = (db: Db, vault: Vault, files: string[], folder: string): string[] =>
  files.filter((file) => { const key = keyOf(db, vault, file); return !key || !unseal(readFileSync(join(folder, file)), key, file); });

/** A new name in a folder is safe only when the folder itself was written. Windows does that by itself. */
function onDisk(folder: string): void {
  if (process.platform === 'win32') return;
  const one = openSync(folder, 'r');
  try { fsyncSync(one); } finally { closeSync(one); }
}
