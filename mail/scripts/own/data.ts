/** What is kept, as files: the copies from before a new version, going back to one, and finding a backup on a disk. */
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isHeld, patiently, remove, type Places } from './places.ts';

/** The workspace file with what belongs to it, and the files of drafts. Fetched mail is fetched again. */
const ENDS = ['', '-wal', '-shm'], WORKSPACE = 'workspace.db', FILES = 'files';
const stampOf = (at: number) => new Date(at).toISOString().replace(/[:.]/g, '-');
export const deftsIn = (data: string): string[] => (existsSync(data) ? readdirSync(data).filter((name) => existsSync(join(data, name, WORKSPACE))) : []);
export const hasData = (places: Pick<Places, 'data'>) => deftsIn(places.data).length > 0;

/** Everything of one Deft that cannot be fetched again, into another folder. The server is stopped. */
export async function copyDeft(from: string, into: string): Promise<void> {
  mkdirSync(into, { recursive: true, mode: 0o700 });
  for (const end of ENDS) if (existsSync(join(from, WORKSPACE + end))) await patiently(() => copyFileSync(join(from, WORKSPACE + end), join(into, WORKSPACE + end)));
  if (!existsSync(join(from, FILES))) return;
  mkdirSync(join(into, FILES), { recursive: true, mode: 0o700 });
  // A file never changes, so a second name for it is enough. Not every disk knows such names. (cpSync ends Node on Windows when a path has letters like é.)
  for (const file of readdirSync(join(from, FILES))) try { linkSync(join(from, FILES, file), join(into, FILES, file)); } catch { await patiently(() => copyFileSync(join(from, FILES, file), join(into, FILES, file))); }
}
const NOW = 'now', KEEP = 3;
/** Copies the data before a new version touches it. The server is stopped. When an earlier change was cut off, its copy is the one from before. */
export async function copyBefore(places: Places): Promise<string | null> {
  const to = join(places.before, NOW), part = `${to}.part`;
  if (existsSync(to)) return to;
  if (!hasData(places)) return null;
  await remove(part);
  for (const name of deftsIn(places.data)) await copyDeft(join(places.data, name), join(part, name));
  await patiently(() => renameSync(part, to));
  return to;
}
/** The change is over. The newest copies stay for a while, under the day they were made. */
export async function doneWithCopy(places: Places, now = Date.now()): Promise<void> {
  const from = join(places.before, NOW);
  if (existsSync(from)) await patiently(() => renameSync(from, join(places.before, `version-${stampOf(now)}`)));
  const all = existsSync(places.before) ? readdirSync(places.before).filter((name) => name.startsWith('version-')).sort().reverse() : [];
  for (const old of all.slice(KEEP)) await remove(join(places.before, old));
}
/** Puts the copy of one Deft back. What a newer version wrote is put aside. */
export async function putBack(places: Places, name: string, copy: string, now = Date.now()): Promise<void> {
  const to = join(places.data, name), aside = join(places.before, `not-used-${stampOf(now)}`, name);
  mkdirSync(aside, { recursive: true, mode: 0o700 });
  for (const one of [...ENDS.map((end) => WORKSPACE + end), FILES]) if (existsSync(join(to, one))) await patiently(() => renameSync(join(to, one), join(aside, one)));
  await copyDeft(join(copy, name), to);
}
/** Puts everything that is here aside, with its key, before something locked with another key comes in. */
export async function putAside(places: Places, now = Date.now()): Promise<string> {
  const to = join(places.before, `restore-${stampOf(now)}`);
  mkdirSync(to, { recursive: true, mode: 0o700 });
  if (existsSync(places.data)) await patiently(() => renameSync(places.data, join(to, 'data')));
  if (existsSync(places.key)) await patiently(() => renameSync(places.key, join(to, 'master.key')));
  return to;
}

/** It did not come in: what was put aside is here again. */
export async function takeBack(places: Places, aside: string): Promise<void> {
  await remove(places.data);
  await remove(places.key);
  if (existsSync(join(aside, 'data'))) await patiently(() => renameSync(join(aside, 'data'), places.data));
  if (existsSync(join(aside, 'master.key'))) await patiently(() => renameSync(join(aside, 'master.key'), places.key));
  await remove(aside);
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
