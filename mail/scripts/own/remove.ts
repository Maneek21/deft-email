/** Taking Email away from this computer again: everything, or only the program. */
import { existsSync, readdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { deftsIn, WORKSPACE } from './data.ts';
import { askRunning } from './email.ts';
import { startAtLogin, startsAtLogin } from './login.ts';
import { isInside, remove, Stop, takeLock, waitForLock, type Places } from './places.ts';
import { readSettings, saveSettings, type Settings } from './settings.ts';
import type { Window } from './window.ts';

export async function removeAll(places: Places, from: string, window: Window, keepData: boolean): Promise<void> {
  if (!existsSync(places.home)) return window.say('Email keeps nothing on this computer.');
  const program: [string, string][] = [['the program as it was put together', places.versions], ['what it fetched from the internet', places.cache], ['what it wrote about its work', places.log], ['the same from before', `${places.log}.old`], ['a new version that was being fetched', places.fresh]];
  const mine: [string, string][] = [[`your mail, drafts, notes and snoozes here${deftsIn(places.data).length ? ` (${deftsIn(places.data).join(', ')})` : ''}`, places.data], ['your key', places.key], ['the backups on this computer', places.backups], ['copies from before a new version or a restore', places.before], ['which Deft you use', places.settings]];
  const there = (all: [string, string][]) => all.filter(([, path]) => existsSync(path)), list = (all: [string, string][]) => there(all).map(([what, path]) => `  ${what}: ${path}`).join('\n');
  let backups: string | null = null;
  try { ({ backups } = readSettings(places)); } catch { /* It is removed all the same. */ }
  window.say(`\nThis removes from this computer:\n${list(keepData ? program : [...program, ...mine])}${startsAtLogin(places) ? '\n  that Email starts with this computer' : ''}`);
  if (keepData) window.say(`\nThis stays:\n${list(mine)}`);
  else window.say(`\nYour mail at your mail provider and your work in Deft stay as they are.${backups ? ` So do the backups in ${backups}. Without the key nobody can open them.` : ''} What you wrote here and did not send is gone after this.`);
  const sure = await window.ask(keepData ? 'Remove the program and keep your data? Type yes to go on, or press Enter to leave it.' : 'Remove all of it? This cannot be taken back. Type yes to go on, or press Enter to leave it.');
  if (!/^yes$/i.test(sure ?? '')) return window.say('Nothing was removed.');
  // Only when somebody has the lock is there anybody to ask.
  let free = takeLock(places.lock);
  if (!free) { await askRunning(places, 'stop'); free = await waitForLock(places.lock, { late: () => window.say('Email still runs, and finishes what it does. After that it is taken away.') }); }
  // A window that was killed may have left somebody at work: with the data, or on a version that is put together.
  for (const lock of [places.busy, places.building]) (await waitForLock(lock, { late: () => window.say('Email is still finishing its work. After that it is taken away.') }))();
  if (keepData) {
    if (existsSync(places.change)) { free(); throw new Stop('Email was cut off in the middle of a change. Start it once, so that it can finish that. Then take it away. Nothing was removed.'); }
    // Whoever ran until now may have changed something. The next start puts the program together anew.
    const now: Settings = readSettings(places);
    // Said while it is still written down: by its name nobody can tell which copy is the newest, for the clock may have been put back.
    const copy = now.before?.copy && join(places.before, now.before.copy), copies = copy ? deftsIn(copy).map((name) => join(copy, name, WORKSPACE)) : [];
    if (copies.length) window.say(`\nYour data as it was right before the last update:\n${copies.map((file) => `  ${file}`).join('\n')}`);
    await saveSettings(places, { ...now, version: null, replaced: [], before: null, fell: null });
  }
  startAtLogin(places, false);
  // Beside what stands in the list: what a write that was cut off has left, what lies beside a lock whose process has ended, a key that was only tried, and settings that could not be read.
  const parts = [...[places.settings, places.key, places.change, places.running].map((path) => `${path}.part`), ...[places.busy, places.building].map((path) => `${path}-journal`), places.trying], rest = keepData ? [] : [places.change, places.next, ...readdirSync(places.home).filter((name) => /^settings-broken-.*\.json$/.test(name)).map((name) => join(places.home, name))];
  for (const path of [...(keepData ? program : [...program, ...mine]).map(([, path]) => path), ...parts, ...rest, places.running, places.busy, places.building]) await remove(places, path);
  // The lock goes last. Windows removes no file that is open.
  const unlock = async () => { for (const path of [places.lock, `${places.lock}-journal`]) await remove(places, path); };
  if (process.platform === 'win32') { free(); await unlock().catch(() => {}); } else { await unlock(); free(); }
  // Anything else in this folder is not ours.
  if (!readdirSync(places.home).length) rmdirSync(places.home);
  window.say(`\nDone. ${keepData ? `Your data is still here, and the next start of Email finds it:\n  ${places.home}\n` : 'In the settings of Deft you can also take away what Email may do there. '}What is left is the folder you ${isInside(places.home, from) ? 'downloaded. Put it into the bin.' : `started Email from. Put it into the bin:\n  ${from}`}`);
}
