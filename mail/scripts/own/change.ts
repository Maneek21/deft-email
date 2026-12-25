/**
 * A change of several steps: another version, a backup that is brought back, a Deft with a new address. It is written down before its first step, and that file goes when the change is over.
 * So a change that was cut off, by whatever it was, is known at the next start and settled before anything else. Every step can be done twice.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { holdsNothing } from './data.ts';
import { inWords, move, onDisk, patiently, remove, stampOf, Stop, write, type Places } from './places.ts';
import type { Settings } from './settings.ts';

/**
 * Folders and files that change places. Each has one name below three folders: ours, where it is live; `next`, where the one that comes in is built; and `before/<aside>`, where the one from before goes.
 * Where a part lies tells how far it has come, so nothing else is written down between the steps.
 */
export type Swap = {
  aside: string;
  parts: { path: string; /** Something was live there before. */ had: boolean; /** Something was built for it. Known when all is built. */ comes?: boolean }[];
  /** All that comes in is whole. Until then nothing that is live was touched. */ built: boolean;
  /** It did not work: everything goes back to where it was. */ undo?: boolean;
};
export type Change =
  /** `copy`: the folder in `before` with the data as it was. `back`: the new version does not run, and what the old one cannot read comes from the copy. */
  | { is: 'version'; from: string; to: string; copy: string; back?: Swap }
  /** `then`: what is remembered when it is over. `at`: the moment the backup is of. `left`: the note of a change that was still open. It counts again when the backup does not come in. */
  | { is: 'restore'; swap: Swap; then: Partial<Settings>; at: number; left?: string }
  /** The same Deft has another address. `with`: the version that works on the data. `aside`: where a folder goes that has its new name already. */
  | { is: 'moved'; from: string; to: string; api: string | null; with: string; aside: string };

/** There was a change, and nobody can say which. */
export class Unknown extends Stop {}
export async function readChange(places: Pick<Places, 'change'>): Promise<Change | null> {
  let text: string;
  try { text = await patiently(() => readFileSync(places.change, 'utf8')); }
  catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return null;
    const words = inWords(error);
    throw words ? new Stop(words) : error;
  }
  try { const one = JSON.parse(text) as Change; if (['version', 'restore', 'moved'].includes(one.is)) return one; } catch { /* It is damaged. */ }
  throw new Unknown(`Email was cut off in the middle of a change, and its note about that cannot be read:\n  ${places.change}\nSo nothing is started. Nothing was removed.`);
}
export const noteChange = (places: Pick<Places, 'change'>, change: Change) => write(places.change, `${JSON.stringify(change, null, 2)}\n`);
/** Whether the note that lies there is of the change that puts things aside under this name. */
export async function isOpen(places: Pick<Places, 'change'>, aside: string): Promise<boolean> {
  try { const one = await readChange(places); return one?.is === 'restore' ? one.swap.aside === aside : one?.is === 'moved' && one.aside === aside; }
  catch (error) { if (error instanceof Unknown) return false; throw error; }
}
/** `left`: the note that counts again from now on. */
export async function changeIsOver(places: Places, left?: string): Promise<void> {
  // What was built for this change is nothing for another one, so it goes first there.
  if (left !== undefined) { await remove(places, places.next); return write(places.change, left); }
  await patiently(() => rmSync(places.change, { force: true }));
  onDisk(places.home);
  await remove(places, places.next);
}

/** What comes in is built beside what is there. When that does not work, nothing was changed. */
export async function build(places: Places, change: Change, swap: Swap, make: () => Promise<void>): Promise<void> {
  if (swap.built) return;
  await noteChange(places, change);
  await remove(places, places.next);
  mkdirSync(places.next, { recursive: true, mode: 0o700 });
  await make();
  for (const part of swap.parts) part.comes = existsSync(join(places.next, part.path));
  swap.built = true;
  await noteChange(places, change);
}
/** Something may have come into the place of a part while its change was open, a key perhaps. It makes room, and is kept. */
async function makeRoom(places: Places, live: string, path: string): Promise<void> {
  if (!existsSync(live)) return;
  const name = join(places.before, `between-${stampOf(Date.now())}`);
  let to = join(name, path);
  for (let count = 2; existsSync(to); count++) to = join(`${name}-${count}`, path);
  await move(places, live, to);
}
/** What was built for a change is not there any more. */
export class Gone extends Error {}
/** First everything that was live goes aside, then the new comes in. Nothing makes room for something that is gone. */
export async function bringIn(places: Places, { aside, parts }: Swap): Promise<void> {
  const at = (path: string) => ({ live: join(places.home, path), next: join(places.next, path), old: join(places.before, aside, path) });
  // An earlier version did not write down for which parts something was built. It was for all but the backups.
  for (const { path, had, comes = path !== 'backups' } of parts) { const { live, next, old } = at(path); if (comes && !existsSync(next) && !(existsSync(live) && (!had || existsSync(old)))) throw new Gone(`${path} was built, and is gone`); }
  for (const { path, had } of parts) { const { live, old } = at(path); if (had && !existsSync(old) && existsSync(live)) await move(places, live, old); }
  for (const { path } of parts) { const { live, next } = at(path); if (existsSync(next)) { await makeRoom(places, live, path); await move(places, next, live); } }
}
/** The way back. What lies aside is looked for first, and only then does anything that is live make room for it. */
export async function takeBack(places: Places, { aside, parts }: Swap): Promise<void> {
  for (const { path, had } of parts.toReversed()) {
    const live = join(places.home, path), next = join(places.next, path), old = join(places.before, aside, path);
    // Nothing of it was touched, or it is back already.
    if (had && !existsSync(old)) continue;
    if (existsSync(live) && !existsSync(next)) await move(places, live, next);
    if (had) { await makeRoom(places, live, path); await move(places, old, live); }
  }
  if (holdsNothing(join(places.before, aside))) await remove(places, join(places.before, aside));
}

/** Lets what was built change places. When one of the parts cannot be moved, all of them are where they were. Then it says so and throws what was wrong. */
export async function swapOver(places: Places, change: Change & { is: 'restore' }): Promise<void> {
  try { if (!change.swap.undo) return await bringIn(places, change.swap); }
  catch (error) {
    change.swap.undo = true;
    await noteChange(places, change);
    await takeBack(places, change.swap);
    await changeIsOver(places, change.left);
    throw error;
  }
  await takeBack(places, change.swap);
  await changeIsOver(places, change.left);
}
