/** What a person can ask for in the window, one function for each letter. The one that brings a backup back stands in restore.ts. */
import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isOpen } from './change.ts';
import { backupFolder, dataToTry } from './data.ts';
import { look } from './deft.ts';
import { copyKey, keyIn, keyWords, putKey, tried } from './key.ts';
import { startAtLogin, startsAtLogin } from './login.ts';
import { isInside, nameOf, remove, stampOf, Stop, type Places } from './places.ts';
import { dataOf, task } from './server.ts';
import type { Status } from './serve.ts';
import type { Service } from './service.ts';
import type { Memory } from './settings.ts';
import { fetchVersion, newestNumber } from './update.ts';
import { compare, isReady, isWhole, mend, numberIn, numberOf, prepare, type Version } from './versions.ts';
import { dayOf, mailFolder, typedPath, type Window } from './window.ts';

/** The folder of this very program. */
const PROGRAM = join(import.meta.dirname, '..', '..');
/** What the letters work with. */
export type Desk = {
  places: Places; window: Window; memory: Memory; service: Service; signal: AbortSignal;
  /** The version in use, whatever else was fetched meanwhile. When there is none yet: the first one, as soon as it is put together. */
  version(): Promise<Version>;
  /** From now on this one is to run. `service.inPlace` comes before that, and before any other work with the data: then what runs is also written down as the one in use. */
  use(version: Version): void;
  /** Begins again, when nothing runs. */
  start(): void;
  /** What stands in the window when Email can be used. */
  ready(open: boolean): void;
  /** Email ends, and is taken away then. */
  leave(what: 'remove' | 'keep-data'): void;
};
/** After something has changed: the server runs already, or everything begins again. */
export const goOn = (desk: Desk, open: boolean) => { if (desk.service.serving) desk.ready(open); else desk.start(); };

export async function key({ places, window, memory }: Desk): Promise<void> {
  window.say(keyWords(places));
  if (!existsSync(places.key) || !await window.yes('Put a copy of it into your folder for downloads now?')) return;
  window.say(`The copy lies here:\n  ${await copyKey(places)}\nMove it to a USB stick in a drawer, or into your password manager.`);
  await memory.save({ keyShown: true });
}

/** The key is missing, or it is another one. A copy of the right one is tried on the data, and then put in its place. */
export async function giveKey(desk: Desk, typed: string): Promise<void> {
  const { places, window, memory } = desk, words = keyIn(typedPath(typed));
  if (!words) throw new Stop('That is not the file with the key. Pull your copy of the key (deft-email-key.txt) into this window and press Enter.');
  const version = await desk.version(), data = dataToTry(places.data, memory.now.deft && nameOf(memory.now.deft));
  if (data && !await tried(places, words, (file) => task(places, version, 'opens', file, data))) throw new Stop('This key does not open your mail. Look for another copy, and pull it into this window.');
  await putKey(places, words);
  window.say('This is the right key. It lies in its place again.');
  desk.start();
}

export async function login({ places, window, memory }: Desk): Promise<void> {
  if (!memory.now.version) throw new Stop('Let Email start once first. Then type s again.');
  const on = await window.yes(`Should Email start with your computer? ${startsAtLogin(places) ? 'It does now.' : 'It does not now.'}`);
  if (on === null) return window.say('Nothing was changed.');
  startAtLogin(places, on);
  window.say(on ? 'Email starts by itself from now on, when you sign in to this computer.' : 'Email starts only when you start it.');
}

export async function away({ window, leave }: Desk): Promise<void> {
  const what = await window.ask('Take Email away from this computer? Type 1 to remove everything, or 2 to remove the program and keep your data. Press Enter to leave it.');
  if (what !== '1' && what !== '2') return window.say('Nothing was removed.');
  leave(what === '1' ? 'remove' : 'keep-data');
}

/** Fetches the newest version and puts it together, to be used from now on. Null: there is no newer one. One that is lower than the one in use is never taken: it may not be able to read the data. */
export async function newest(desk: Desk): Promise<Version | null> {
  const { places, window, memory, service, signal } = desk, say = (line: string) => window.say(line);
  say(`Looking for a new version at ${process.env.DEFT_EMAIL_UPDATE || 'github.com/Maneek21/deft-email'}.`);
  const { version: now, fell } = memory.now, inUse = now === null ? null : service.version(now), mine = (inUse && numberIn(inUse)) ?? numberOf(PROGRAM);
  const none = () => { say(fell !== null && fell === now ? 'There is no newer version yet. Try again in some days.' : `You have the newest version.${mine ? ` It is ${mine}.` : ''}`); return null; };
  const lower = (number: string) => { say(`You have version ${mine}, and the newest one to be had is ${number}. That is an older one, so Email stays as it is.`); return null; };
  const number = await newestNumber(signal);
  if (number && mine) {
    if (compare(number, mine) < 0) return lower(number);
    // The same once more is only of use when something of it is damaged, or when it never ran here.
    if (number === mine && inUse && isWhole(inUse, true)) return none();
    say(`Fetching version ${number}.`);
  }
  const { root, version } = await fetchVersion(places, signal, number);
  try {
    const came = numberOf(root);
    if (came && mine && compare(came, mine) < 0) return lower(came);
    if (version.stamp === now && isWhole(version, true)) return none();
    if (version.stamp === now) await service.halt();
    if (isReady(version) && !isWhole(version, true)) await mend(version, root, places, say, signal); else await prepare(version, root, places, say, signal);
  } finally { await remove(places, root); }
  await memory.save({ replaced: memory.now.replaced.filter((one) => one !== version.stamp) });
  desk.use(version);
  return version;
}
export async function update(desk: Desk): Promise<void> {
  if (desk.service.serving) await desk.service.inPlace();
  const version = await newest(desk);
  if (!version) return;
  // Also when a change that was cut off cannot be settled: then the newest version is the way out.
  if (!desk.memory.now.deft) { desk.window.say(`Version ${numberOf(version.folder)} is here. It starts as soon as Email knows your Deft.`); return desk.start(); }
  await desk.service.up(version);
  desk.ready(false);
}

// ── Backup ──────────────────────────────────────────────────────
const standing = (window: Window, { backup }: Status) => window.say(`\nBackups are made every five minutes while Email runs.\nThey lie here:\n  ${backup.to}\nThe newest: ${dayOf(backup.lastAt)}${backup.problem ? `\nLook at this: ${backup.problem}` : ''}`);
export async function backup({ places, window, memory, service }: Desk): Promise<void> {
  if (!service.serving) throw new Stop('Email makes a backup only while it runs, and it does not run now.');
  standing(window, await service.serving.backup());
  window.say('Your key is not in the backup. Keep a copy of it in another place: type k for that.');
  const typed = await window.ask('To keep the backups on another disk, connect it and type its folder, for example ' + (process.platform === 'win32' ? 'E:\\' : process.platform === 'darwin' ? '/Volumes/My disk' : '/media/my disk') + '. To leave them where they are, press Enter.');
  if (!typed) return;
  let chosen = typedPath(typed);
  if (!existsSync(chosen) || !statSync(chosen).isDirectory()) throw new Stop(`There is no folder ${chosen}. Is the disk connected? Nothing was changed.`);
  chosen = realpathSync(chosen);
  const home = realpathSync(places.home), usual = existsSync(places.backups) && isInside(realpathSync(places.backups), chosen);
  if (isInside(home, chosen) && !usual) throw new Stop('That is in the folder where Email itself keeps your mail. Choose a folder on another disk. Nothing was changed.');
  const folder = usual ? null : mailFolder(chosen);
  if (folder) try { mkdirSync(join(folder, backupFolder(nameOf(memory.now.deft!), memory.now.id!)), { recursive: true }); } catch { throw new Stop(`Email may not write to ${chosen}. Choose another folder. Nothing was changed.`); }
  await service.alone(() => memory.save({ backups: folder }));
  standing(window, await service.serving!.backup());
}

// ── Another Deft ────────────────────────────────────────────────
export async function deft(desk: Desk): Promise<void> {
  const { places, window, memory, service, signal } = desk;
  if (!memory.now.deft) return window.say('Type the address of your Deft, as you see it at the top of your browser when Deft is open.');
  // Another address may still be under way. Only after that can it be said what there is.
  await service.inPlace();
  const old = memory.now.deft;
  const typed = await window.ask(`Your Deft is ${old}. Everything here belongs to it: your mailboxes, drafts, snoozes and notes. If you go to another Deft you begin anew there, and what you have here is kept. It comes back when you change back.\nType the address of the other Deft, or press Enter to leave it.`);
  if (!typed) return;
  const found = await look(typed, signal);
  if (!found.ok) throw new Stop(`${found.text} Nothing was changed.`);
  if (found.deft === old) return window.say('That is the Deft you have.');
  const has = (address: string) => existsSync(join(dataOf(places, address), 'workspace.db')), there = has(found.deft);
  const moved = !there && has(old) && await window.yes(`Is ${found.deft} the same Deft as before, only with a new address? Then everything stays, and you only sign in again.`);
  if (moved === null) return window.say('Nothing was changed.');
  if (!moved && !await window.yes(`Go to ${found.deft}${there ? ', with what you had there before' : ' and begin anew there'}? What you have now is kept on this computer.`)) return window.say('Nothing was changed.');
  const api = found.api === found.deft ? null : found.api, version = moved ? await desk.version() : null, aside = `moved-${stampOf(Date.now())}`;
  await service.alone(async () => {
    if (version) await service.moved({ is: 'moved', from: old, to: found.deft, api, with: version.stamp, aside });
    else await memory.save({ deft: found.deft, api });
  }, aside).catch(async (error: unknown) => {
    // What is written down is still under way, and the next start says what became of it.
    if (!await isOpen(places, aside).catch(() => true)) window.say(`Your Deft is ${memory.now.deft === old ? `still ${old}` : `${memory.now.deft} now`}.`);
    throw error;
  });
  window.say(`Your Deft is ${found.deft} now.${service.url ? ` Open Email and sign in: ${service.url}` : ''}`);
  if (!service.serving) desk.start();
}
