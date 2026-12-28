/** The data as files: which Defts there are, the copy from before a new version, and the backups on a disk. */
import { closeSync, copyFileSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isHeld, move, patiently, remove, type Places } from './places.ts';

export const WORKSPACE = 'workspace.db';
const FILES = 'files';
/** Every folder in the data, also one that holds nothing yet or can not be read right now. */
export const foldersIn = (data: string): string[] => (existsSync(data) ? readdirSync(data, { withFileTypes: true }).filter((one) => one.isDirectory() || one.isSymbolicLink()).map((one) => one.name) : []);
/** Whether there is data of a Deft in this folder. Null: nobody can say, because the folder is not there or can not be read. */
export function holdsData(folder: string): boolean | null { try { return readdirSync(folder).includes(WORKSPACE); } catch { return null; } }
export const deftsIn = (data: string): string[] => (existsSync(data) ? readdirSync(data).filter((name) => existsSync(join(data, name, WORKSPACE))) : []);
/** The data that shows whether a key is the right one: of the Deft in use, or else of any other. */
export const dataToTry = (data: string, name: string | null): string | null => { const all = deftsIn(data), one = all.find((it) => it === name) ?? all[0]; return one === undefined ? null : join(data, one); };
export const hasData = (places: Pick<Places, 'data'>) => deftsIn(places.data).length > 0;
/** A folder that is not there, or that has no file in it but the lock of a server. */
export const holdsNothing = (folder: string): boolean => !existsSync(folder) || readdirSync(folder, { withFileTypes: true }).every((one) => (one.isDirectory() ? holdsNothing(join(folder, one.name)) : one.name.startsWith('.lock')));

async function copyWhole(from: string, to: string): Promise<void> {
  await patiently(() => copyFileSync(from, to));
  const file = openSync(to, 'r+');
  try { fsyncSync(file); } finally { closeSync(file); }
}
/** Everything of one Deft that cannot be fetched again, into another folder: the workspace file with what stands beside it, and the files of drafts. Nobody works with it meanwhile. */
export async function copyDeft(from: string, into: string): Promise<void> {
  mkdirSync(into, { recursive: true, mode: 0o700 });
  // What was written last may stand only in the file beside it.
  for (const end of ['', '-wal']) if (existsSync(join(from, WORKSPACE + end))) await copyWhole(join(from, WORKSPACE + end), join(into, WORKSPACE + end));
  if (!existsSync(join(from, FILES))) return;
  mkdirSync(join(into, FILES), { recursive: true, mode: 0o700 });
  // A file never changes, so a second name for it is enough. Not every disk knows such names. (cpSync ends Node on Windows when a path has letters like é.)
  for (const file of readdirSync(join(from, FILES))) try { linkSync(join(from, FILES, file), join(into, FILES, file)); } catch { await copyWhole(join(from, FILES, file), join(into, FILES, file)); }
}
const KEEP = 3;
/** The data as it is, for one change to another version. It has its name only when it is whole. */
export async function copyBefore(places: Places, copy: string): Promise<void> {
  const to = join(places.before, copy), part = `${to}.part`;
  await remove(places, part);
  mkdirSync(part, { recursive: true, mode: 0o700 });
  for (const name of deftsIn(places.data)) await copyDeft(join(places.data, name), join(part, name));
  await move(places, part, to);
}
/** Only after a good start: the newest copies stay for a while, and the one that is still needed. */
export async function tidyCopies(places: Places, needed: string | null): Promise<void> {
  const all = existsSync(places.before) ? readdirSync(places.before).filter((name) => name.startsWith('version-')).sort().reverse() : [];
  for (const old of all.filter((name) => name !== needed).slice(needed ? KEEP - 1 : KEEP)) await remove(places, join(places.before, old)).catch(() => {});
}

/** The name of a backup says when it was made (server/store/backup.ts). */
export const NAME = /^email-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.backup$/;
export type Found = { file: string; at: number };
/** The backups in a folder, or in the folders in it, the newest first. A file is taken as it is. */
export function findBackups(path: string, deep = 2): Found[] {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return [{ file: path, at: statSync(path).mtimeMs }];
  const all: Found[] = [];
  let names;
  try { names = readdirSync(path, { withFileTypes: true }); } catch (error) { if (isHeld(error)) return []; throw error; }
  for (const one of names) {
    const m = NAME.exec(one.name), file = join(path, one.name);
    if (m && one.isFile()) all.push({ file, at: Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) });
    else if (one.isDirectory() && deep) all.push(...findBackups(file, deep - 1));
  }
  return all.sort((a, b) => b.at - a.at);
}
/** The folder for the backups of one installation: named after the Deft, and after the installation, because two computers can share a disk. */
export const backupFolder = (deft: string, id: string) => `${deft} ${id}`;
/** Backups by the folder they lie in, the newest first. `of`: the Deft it is named after, when it is a folder of ours. */
export function byFolder(found: Found[]): { of: string | null; all: Found[] }[] {
  const folders = new Map<string, Found[]>();
  for (const one of found) folders.set(dirname(one.file), [...folders.get(dirname(one.file)) ?? [], one]);
  return [...folders].map(([folder, all]) => ({ of: /^([a-z0-9._-]+?)(_[0-9a-f]{12})?( [0-9a-z]{6})?$/.exec(basename(folder))?.[1] ?? null, all }));
}
