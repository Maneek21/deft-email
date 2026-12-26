/**
 * A change of several steps: another version, a backup that is brought back, a Deft with a new address. It is written down before its first step, and that file goes when the change is over.
 * So a change that was cut off, by whatever it was, is known at the next start and settled before anything else. Every step can be done twice.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { holdsNothing } from './data.ts';
import { inWords, move, onDisk, patiently, PATIENCE, remove, stampOf, Stop, write, type Places } from './places.ts';
import type { Settings } from './settings.ts';

/**
 * Folders and files that change places. Each has one name below three folders: ours, where it is live; `next`, where the one that comes in is built; and `before/<aside>`, where the one from before goes.
 * Where a part lies tells how far it has come, so nothing else is written down between the steps.
 */
export type Swap = {
  aside: string;
  parts: {
    path: string; /** Something was live there before. */ had: boolean; /** Something was built for it. Known when all is built. */ comes?: boolean;
    /** The number that the disk has for what was built. It keeps it when it changes places, so it is known again also when nothing else tells it from what was there before. */ is?: string;
  }[];
  /** All that comes in is whole. Until then nothing that is live was touched. */ built: boolean;
  /** It did not work: everything goes back to where it was. */ undo?: boolean;
  /** The folder in `next` where it is built, when something still lies there that could not be cleared. */ at?: string;
};
export type Change =
  /**
   * `copy`: the folder in `before` with the data as it was. `back`: the new version does not run, and what the old one cannot read comes from the copy.
   * `kept`: the data is from such a copy already, because the way back to another version did not come to its end. In this folder in `before` lies what was written since.
   */
  | { is: 'version'; from: string; to: string; copy: string; back?: Swap; kept?: string }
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
/** What another change has built still lies in `next`, because a program holds it. It is nothing for the change of this note, which looks in a folder of its own from now on. */
function apart(note: string): string {
  let one: Change;
  try { one = JSON.parse(note) as Change; } catch { return note; }
  const swap = one.is === 'version' ? one.back : one.is === 'restore' ? one.swap : undefined;
  if (!swap) return note;
  swap.at = stampOf(Date.now());
  return `${JSON.stringify(one, null, 2)}\n`;
}
/** `left`: the note that counts again from now on. When the note is gone, the change is over, and nothing that comes after that can make it fail. */
export async function changeIsOver(places: Places, left?: string): Promise<void> {
  // What was built for this change is nothing for another one, so it goes first there.
  if (left !== undefined) { const clear = await clearNext(places); return write(places.change, clear ? left : apart(left)); }
  await patiently(() => rmSync(places.change, { force: true }));
  // Should the note come back after a cut, the same is done once more.
  try { onDisk(places.home); } catch { /* As said. */ }
  await clearNext(places);
}
/** What lies in `next` while no change is open is nothing. It is cleared when that works. False: another program holds it. */
export async function clearNext(places: Pick<Places, 'next'>): Promise<boolean> {
  try { await patiently(() => rmSync(places.next, { recursive: true, force: true }), Math.min(PATIENCE.ms, 2000)); return true; } catch { return false; }
}
const nextOf = (places: Pick<Places, 'next'>, { at }: Pick<Swap, 'at'>) => (at === undefined ? places.next : join(places.next, at));
/** Not every disk has such numbers. */
const numberOf = (path: string): string | undefined => { const { ino } = statSync(path, { bigint: true }); return ino ? String(ino) : undefined; };

/** What comes in is built beside what is there. When that does not work, nothing was changed. */
export async function build(places: Places, change: Change, swap: Swap, make: (next: string) => Promise<void>): Promise<void> {
  if (swap.built) return;
  delete swap.at;
  await noteChange(places, change);
  if (!await clearNext(places)) { swap.at = stampOf(Date.now()); await noteChange(places, change); }
  const next = nextOf(places, swap);
  mkdirSync(next, { recursive: true, mode: 0o700 });
  await make(next);
  for (const part of swap.parts) { const made = join(next, part.path); part.comes = existsSync(made); if (part.comes) part.is = numberOf(made); }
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
type Lies = { live: string; next: string; old: string };
const liesAt = (places: Places, swap: Swap, path: string): Lies => ({ live: join(places.home, path), next: join(nextOf(places, swap), path), old: join(places.before, swap.aside, path) });
/** What is live there is what was built. */
const isNew = (part: Swap['parts'][number], { live }: Lies): boolean => part.is !== undefined && existsSync(live) && numberOf(live) === part.is;
/** First everything that was live goes aside, then the new comes in. Nothing makes room for something that is gone. */
export async function bringIn(places: Places, swap: Swap): Promise<void> {
  // An earlier version did not write down for which parts something was built. It was for all but the backups.
  const parts = swap.parts.map((part) => ({ ...part, comes: part.comes ?? part.path !== 'backups', ...liesAt(places, swap, part.path) }));
  // One that is in its place already has come in, also when somebody has thrown away what it took the place of.
  for (const part of parts) if (part.comes && !existsSync(part.next) && !(existsSync(part.live) && (!part.had || existsSync(part.old) || isNew(part, part)))) throw new Gone(`${part.path} was built, and is gone`);
  for (const { had, comes, live, next, old } of parts) if (had && !existsSync(old) && existsSync(live) && (!comes || existsSync(next))) await move(places, live, old);
  for (const { path, live, next } of parts) if (existsSync(next)) { await makeRoom(places, live, path); await move(places, next, live); }
}
/** The way back. What lies aside is looked for first, and only then does anything that is live make room for it. */
export async function takeBack(places: Places, swap: Swap): Promise<void> {
  const { aside, parts } = swap;
  for (const { path, had } of parts.toReversed()) {
    const { live, next, old } = liesAt(places, swap, path);
    // Nothing of it was touched, or it is back already.
    if (had && !existsSync(old)) continue;
    if (existsSync(live) && !existsSync(next)) await move(places, live, next);
    if (had) { await makeRoom(places, live, path); await move(places, old, live); }
  }
  if (holdsNothing(join(places.before, aside))) await remove(places, join(places.before, aside));
}

/** Something that had gone aside is not there any more, so not everything can go back to where it was. */
const cannotGoBack = (places: Places, swap: Swap): boolean => swap.parts.some((part) => { const lies = liesAt(places, swap, part.path); return part.had && !existsSync(lies.old) && (!existsSync(lies.live) || isNew(part, lies)); });
/** Nothing is left of what was here, and nothing of what was to come in. */
export class Lost extends Stop {}
/** Lets what was built change places. When one of the parts cannot be moved, all of them are where they were. Then it says so and throws what was wrong. When there is no way back any more, there is only the way forward. */
export async function swapOver(places: Places, change: Change & { is: 'restore' }): Promise<void> {
  const { swap, left } = change;
  if (swap.undo && cannotGoBack(places, swap)) { delete swap.undo; await noteChange(places, change); }
  try { if (!swap.undo) return await bringIn(places, swap); }
  catch (error) {
    const lost = cannotGoBack(places, swap);
    // The note stays, and it goes on from here the next time.
    if (lost && !(error instanceof Gone)) throw error;
    swap.undo = true;
    await noteChange(places, change);
    await takeBack(places, swap);
    await changeIsOver(places, left);
    throw lost ? new Lost(`While a backup was brought back, somebody or another program took away what lay in these folders:\n  ${places.before}\n  ${places.next}\nSo not everything that was here is here now. Type r to bring a backup back.`) : error;
  }
  await takeBack(places, swap);
  await changeIsOver(places, left);
}
