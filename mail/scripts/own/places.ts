/** Where everything of Email lies on this computer, and how it is written, moved and removed without losing anything. */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** What was asked for did not work. The words are for the person at the window. */
export class Stop extends Error {}
/** Email ends, so what was under way is left where it is. */
export class Ending extends Error {}

/** The folder the system has for what a program keeps for one person. */
export function homeFolder(env: Record<string, string | undefined> = process.env, platform: string = process.platform, user = homedir()): string {
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(user, 'AppData', 'Local'), 'Deft Email');
  if (platform === 'darwin') return join(user, 'Library', 'Application Support', 'Deft Email');
  return join(env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : join(user, '.local', 'share'), 'deft-email');
}
export type Places = ReturnType<typeof placesIn>;
export const placesIn = (home: string) => ({
  home,
  /** One folder in it for each Deft, so that another Deft never meets the data of the first. */
  data: join(home, 'data'), backups: join(home, 'backups'), key: join(home, 'master.key'),
  settings: join(home, 'settings.json'), versions: join(home, 'versions'), cache: join(home, 'cache'),
  /** Copies of the data from before a new version, and what was put aside. */
  before: join(home, 'before'),
  /** The change that is under way (change.ts), and what comes in with it, until it takes its place. */
  change: join(home, 'change.json'), next: join(home, 'next'),
  /** `lock` is held by the window, `busy` by the one process of ours that works with the data (a server, or a short piece of work), `building` by the one that puts a version together. */
  log: join(home, 'log.txt'), running: join(home, 'running.json'), lock: join(home, '.lock'), busy: join(home, '.busy'), building: join(home, '.building'), starter: join(home, 'start.mjs'),
  /** A new version while it is unpacked, and a key while it is tried. */
  fresh: join(home, 'new'), trying: join(home, 'trying'),
});

/** Names that Windows keeps for itself, also with an ending. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)\./;
/**
 * The name of a folder for one Deft. An ordinary address is its own name. Any other one gets a mark made of the whole address after a line `_`,
 * which no ordinary name has: so two addresses never share a folder, and none leads anywhere else.
 */
export function nameOf(deft: string): string {
  const { origin, host, protocol } = new URL(deft);
  if (protocol === 'https:' && host.length <= 100 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) && !DEVICE.test(host)) return host;
  return `${host.replace(/[^a-z0-9-]/g, '_').slice(0, 60)}_${createHash('sha256').update(origin).digest('hex').slice(0, 12)}`;
}
export const isInside = (folder: string, path: string) => { const way = relative(folder, path); return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way); };
/** Whatever is moved or removed as a whole lies in our own folder, and is not that folder itself. */
function mustBeOurs({ home }: Pick<Places, 'home'>, path: string): void {
  if (!isInside(home, path) || relative(home, path) === '') throw new Error(`${path} does not lie in ${home}`);
}
export const stampOf = (at: number) => new Date(at).toISOString().replace(/[:.]/g, '-');

const HELD = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EMFILE', 'ENFILE']);
const codeOf = (error: unknown) => (error as { code?: string } | null)?.code ?? '';
export const isHeld = (error: unknown) => HELD.has(codeOf(error)) || /^SQLITE_(BUSY|CANTOPEN)/.test(codeOf(error));
/** What the system says about a disk or a file, in words. Null: it is something else. */
export function inWords(error: unknown): string | null {
  if (/^(ENOSPC|EDQUOT|SQLITE_FULL)$/.test(codeOf(error))) return 'The disk is full. Make room on it, then try again.';
  if (isHeld(error)) return 'Another program holds a file that Email needs, most often a virus scanner or a backup program. Wait a minute, then try again.';
  return null;
}
/** How long a file that something holds is tried again. */
export const PATIENCE = { ms: 15_000 };
/** A virus scanner or a backup program may hold a file for a moment. */
export async function patiently<T>(work: () => T | Promise<T>, ms = PATIENCE.ms): Promise<T> {
  for (const end = Date.now() + ms; ;) {
    try { return await work(); }
    catch (error) { if (!isHeld(error) || Date.now() > end) throw error; await new Promise((done) => setTimeout(done, 200)); }
  }
}
/** A new name in a folder is safe only when the folder itself was written. Windows does that by itself. */
export function onDisk(folder: string): void {
  if (process.platform === 'win32') return;
  const one = openSync(folder, 'r');
  try { fsyncSync(one); } finally { closeSync(one); }
}
/** Whole or not at all, and readable only by this person. When it comes back, it is on the disk. */
export async function write(path: string, text: string | Uint8Array): Promise<void> {
  const part = `${path}.part`;
  await patiently(() => { const file = openSync(part, 'w', 0o600); try { writeFileSync(file, text); fsyncSync(file); } finally { closeSync(file); } });
  await patiently(() => renameSync(part, path));
  onDisk(dirname(path));
}
/** Gives a folder or a file of ours another place in our folder. Nothing may lie there. */
export async function move(places: Pick<Places, 'home'>, from: string, to: string): Promise<void> {
  mustBeOurs(places, from); mustBeOurs(places, to);
  if (existsSync(to)) throw new Error(`${to} is there already`);
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  await patiently(() => renameSync(from, to));
  for (const folder of new Set([dirname(to), dirname(from)])) onDisk(folder);
}
export async function remove(places: Pick<Places, 'home'>, path: string): Promise<void> {
  mustBeOurs(places, path);
  await patiently(() => rmSync(path, { recursive: true, force: true }));
}
export function makeHome(places: Places, code: string): void {
  if (isInside(code, places.home)) throw new Stop(`Your mail would lie in the folder of the program:\n  ${places.home}\nMove the program to another folder, then start again.`);
  mkdirSync(places.home, { recursive: true, mode: 0o700 });
}

const locks = new Set<DatabaseSync>();
/**
 * One at a time. The system lets go of a lock by itself when the process ends, however it ends.
 * Null: somebody else has it. (The same way as server/store/lock.ts, with what is in Node.)
 */
export function takeLock(path: string): (() => void) | null {
  const file = new DatabaseSync(path);
  try { file.exec('PRAGMA busy_timeout = 0; PRAGMA journal_mode = DELETE; BEGIN EXCLUSIVE'); }
  catch (error) { file.close(); if ([5, 6].includes((error as { errcode?: number }).errcode ?? 0)) return null; throw error; }
  locks.add(file);
  return () => { if (locks.delete(file)) file.close(); };
}
/** Waits as long as it takes, or until `signal`. `late` hears of it when it is not at once. */
export async function waitForLock(path: string, { signal, late }: { signal?: AbortSignal; late?: () => void } = {}): Promise<() => void> {
  for (let round = 0; ; round++) {
    if (signal?.aborted) throw new Ending();
    const free = takeLock(path);
    if (free) return free;
    if (round === 5) late?.();
    await new Promise((done) => setTimeout(done, 200));
  }
}
