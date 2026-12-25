/** The letter r: a backup is brought back. It asks its questions at once, also while Email is still being put together, and does the work when it can. */
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isOpen, Lost, type Swap } from './change.ts';
import { byFolder, deftsIn, findBackups, type Found } from './data.ts';
import { clean } from './deft.ts';
import { keyIn, tried } from './key.ts';
import { goOn, type Desk } from './letters.ts';
import { inWords, nameOf, stampOf, Stop, write } from './places.ts';
import { dataOf, NotDone, task } from './server.ts';
import { newId } from './settings.ts';
import type { About } from './task.ts';
import type { Version } from './versions.ts';
import { dayOf, typedPath, type Window } from './window.ts';

/** Which of the backups there: the newest. When they are of several installations, the person says which. */
async function choose(window: Window, path: string): Promise<Found[] | null> {
  const folders = byFolder(findBackups(path)), name = ({ of }: { of: string | null }) => of ?? 'a Deft without a name';
  if (!folders.length) throw new Stop(`There is no backup in ${path}. The name of a backup begins with email- and ends with .backup. Nothing was changed.`);
  if (folders.length === 1) return folders[0]!.all;
  const answer = await window.ask(`There are backups of more than one Email. The newest is of ${name(folders[0]!)}. Which one do you want? Type its number, or press Enter to leave it.\n${folders.map((one, i) => `  ${i + 1}  ${name(one)}, the newest of ${dayOf(one.all[0]!.at)}`).join('\n')}`);
  return folders[Number(answer) - 1]?.all ?? null;
}
const WHY: Record<Exclude<About['is'], 'fine'>, string> = {
  key: 'This key does not open this backup.', damaged: 'This backup is damaged. Try an older one: type r, and pull its file into this window.',
  newer: 'This backup was made by a newer version of Email. Type u to fetch the newest version, then type r again.', other: 'This is no backup of Email.',
};
/** What went wrong, for a person. */
const reason = (error: unknown): string | null => (error instanceof Stop ? error.message : inWords(error) ?? (error instanceof NotDone && error.code.startsWith('SQLITE_CORRUPT') ? WHY.damaged : null));

/** What the newest one is. A key that does not open it, but does open the one before, is the right key: then this one is damaged. */
async function askAbout({ places }: Desk, version: Version, key: string, [newest, older]: Found[]): Promise<About> {
  const said = await task(places, version, 'about', key, newest!.file);
  return said.is === 'key' && older && (await task(places, version, 'about', key, older.file)).is === 'fine' ? { is: 'damaged' } : said;
}

export async function restore(desk: Desk): Promise<void> {
  const { places, window, memory, service } = desk, nothing = () => window.say('Nothing was changed.');
  const typed = await window.ask('Bringing back a backup. Connect the disk with it, then type its folder, or pull the folder into this window. Press Enter to leave it.');
  if (!typed) return nothing();
  // When nothing runs, a backup is the way out, whatever else is still open.
  if (service.serving) await service.inPlace();
  const all = await choose(window, typedPath(typed)), newest = all?.[0];
  if (!all || !newest) return nothing();
  const of = byFolder([newest])[0]!.of, here = deftsIn(places.data);
  // The key that is here may be the right one. On a new computer there is none, and nothing to put aside.
  const mine = existsSync(places.key) ? await askAbout(desk, await desk.version(), places.key, all) : null, known = mine?.is !== 'key' ? mine : null;
  if (known && known.is !== 'fine') throw new Stop(`${WHY[known.is]} Nothing was changed.`);
  const goes = known ? here.filter((name) => known.deft && name === nameOf(clean(known.deft) ?? known.deft)) : here;
  if (!await window.yes(`The newest backup there is of ${dayOf(newest.at)}${of ? `, from ${of}` : ''}. Bring it back?${goes.length ? ` What you have here now of ${goes.join(' and ')} is put aside and kept.` : ''}`)) return nothing();

  let about = known, words: Buffer | null = null, version: Version | null = null;
  while (!about) {
    const place = await window.ask('Where is your copy of the key? Type its place, or pull the file (deft-email-key.txt) into this window. Press Enter to leave it.');
    if (!place) return window.say('Without the key the backup cannot be opened. Nothing was changed.');
    // Read at once: it may lie on a stick, or in the very place that is put aside later.
    words = keyIn(typedPath(place));
    if (!words) { window.say('That is not the file with the key.'); continue; }
    if (!version) { window.say('That is all Email has to know. The backup comes back as soon as it can.'); version = await desk.version(); }
    const said = await tried(places, words, (file) => askAbout(desk, version!, file, all));
    if (said.is === 'key') { window.say(WHY.key); continue; }
    if (said.is !== 'fine') throw new Stop(`${WHY[said.is]} Nothing was changed.`);
    about = said;
  }
  const back = about.deft && clean(about.deft);
  if (!back) throw new Stop('Nobody ever signed in to the Email of this backup, so there is nothing in it. Nothing was changed.');
  version ??= await desk.version();
  const { missing, wrong } = await bring(desk, version, newest, back, words);
  window.say(`Your mail is back as it was on ${dayOf(newest.at)}, for ${back}. Sign in again. Mail that was waiting to go out has not been sent: Email shows it to you, and you decide.${missing ? `\n${missing === 1 ? 'One file' : `${missing} files`} of your drafts could not be found beside the backup. The drafts they belong to say so.` : ''}`);
  // It is back all the same.
  if (wrong !== null) throw wrong;
  goOn(desk, true);
}

/** `words`: another key than the one that is here. Then all that is here goes aside with its key. Says how many files are missing, and what went wrong after the backup had come in. */
async function bring({ places, window, memory, service }: Desk, version: Version, { file, at }: Found, deft: string, words: Buffer | null): Promise<{ missing: number; wrong: unknown }> {
  const name = nameOf(deft), live = dataOf(places, deft), { deft: old, api } = memory.now;
  const paths = words ? ['data', 'master.key', 'backups'] : [`data/${name}`];
  const parts = paths.map((path) => ({ path, had: existsSync(join(places.home, path)) })), swap: Swap = { aside: `restore-${stampOf(Date.now())}`, built: false, parts };
  // Another key is as good as another installation: its backups get a folder of their own, and the old copy from before a version does not open any more. Whoever brought it has a copy of it.
  const then = { deft, api: deft === old ? api : null, ...(words ? { id: newId(), before: null, keyShown: true } : {}) };
  let missing = 0, wrong: unknown = null;
  try {
    await service.alone(() => service.replace({ is: 'restore', swap, then, at }, async (next) => {
      const key = words ? join(next, 'master.key') : places.key;
      if (words) await write(key, words);
      mkdirSync(join(next, 'data'), { recursive: true, mode: 0o700 });
      missing = await task(places, version, 'restore', key, join(next, 'data', name), file, join(live, 'files'));
    }), swap.aside);
  } catch (error) {
    if (error instanceof Lost) throw error;
    const why = reason(error);
    // It did not come in, and its note is gone: then everything is where it was.
    if (!service.did(swap.aside) && why && !await isOpen(places, swap.aside).catch(() => true)) throw new Stop(`The backup could not be brought back. ${why} What you have here is as it was.`);
    if (!service.did(swap.aside)) throw error;
    wrong = error;
  }
  if (parts.some((one) => one.had)) window.say(`What was here is kept in this folder:\n  ${join(places.before, swap.aside)}`);
  return { missing, wrong };
}
