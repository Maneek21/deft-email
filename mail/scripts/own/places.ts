/** Where everything of Email lies on this computer, the few things it remembers, and how it is written without losing anything. */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** The start ends with these words. They are for the person at the window. */
export class Stop extends Error {}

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
  /** Copies of the data from before a new version, and what a restore has put aside. */
  before: join(home, 'before'),
  log: join(home, 'log.txt'), running: join(home, 'running.json'), lock: join(home, '.lock'), starter: join(home, 'start.mjs'),
  /** A new version while it is unpacked. */
  fresh: join(home, 'new'),
});
/** The name of a folder for one Deft. No system allows a colon in it. */
export const nameOf = (deft: string) => new URL(deft).host.replace(/[^a-z0-9.-]/g, '_');
export const isInside = (folder: string, path: string) => { const way = relative(folder, path); return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way); };

export type Settings = {
  /** The address of the Deft, and of its API when that is another one. */
  deft: string | null; api: string | null; port: number | null;
  /** The folder the person chose for backups. Null: ours, beside the data. */
  backups: string | null;
  /** The version that is in use, and those it took the place of. */
  version: string | null; replaced: string[];
  /** The page about the key was shown. */
  keyShown: boolean;
};
const NOTHING: Settings = { deft: null, api: null, port: null, backups: null, version: null, replaced: [], keyShown: false };
export function readSettings(places: Pick<Places, 'settings'>): Settings {
  // A file that cannot be read costs one question more. The data is found by the name of the Deft.
  try { return { ...NOTHING, ...JSON.parse(readFileSync(places.settings, 'utf8')) as Partial<Settings> }; } catch { return { ...NOTHING }; }
}
export const saveSettings = (places: Pick<Places, 'settings'>, settings: Settings) => write(places.settings, `${JSON.stringify(settings, null, 2)}\n`);

/** Whole or not at all, and readable only by this person. */
export async function write(path: string, text: string | Uint8Array): Promise<void> {
  const part = `${path}.part`;
  await patiently(() => { const file = openSync(part, 'w', 0o600); try { writeSync(file, text as string); fsyncSync(file); } finally { closeSync(file); } });
  await patiently(() => renameSync(part, path));
}
const HELD = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EMFILE', 'ENFILE']);
export const isHeld = (error: unknown) => HELD.has((error as { code?: string }).code ?? '');
/** A virus scanner or a backup program may hold a file for a moment. */
export async function patiently<T>(work: () => T | Promise<T>, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; ;) {
    try { return await work(); }
    catch (error) { if (!isHeld(error) || Date.now() > end) throw error; await new Promise((done) => setTimeout(done, 200)); }
  }
}
export const remove = (path: string) => patiently(() => rmSync(path, { recursive: true, force: true }));
export function makeHome(places: Places, code: string): void {
  if (isInside(code, places.home)) throw new Stop(`Your mail would lie in the folder of the program:\n  ${places.home}\nMove the program to another folder, then start again.`);
  mkdirSync(places.home, { recursive: true, mode: 0o700 });
}

const held = new Set<DatabaseSync>();
/**
 * One Email for one person at a time. The system lets go of this lock by itself when the process ends, however it ends.
 * Null: somebody else has it. (The same way as server/store/lock.ts, with what is in Node.)
 */
export function takeLock(places: Pick<Places, 'lock'>): (() => void) | null {
  const file = new DatabaseSync(places.lock);
  try { file.exec('PRAGMA busy_timeout = 0; PRAGMA journal_mode = DELETE; BEGIN EXCLUSIVE'); }
  catch (error) { file.close(); if ([5, 6].includes((error as { errcode?: number }).errcode ?? 0)) return null; throw error; }
  held.add(file);
  return () => { if (held.delete(file)) file.close(); };
}
export async function waitForLock(places: Pick<Places, 'lock'>, ms = 30_000): Promise<() => void> {
  for (const end = Date.now() + ms; ;) {
    const free = takeLock(places);
    if (free) return free;
    if (Date.now() > end) throw new Stop('Email is still running in another window. Close that window, then try again.');
    await new Promise((done) => setTimeout(done, 200));
  }
}
export const hasFile = (path: string) => existsSync(path);
