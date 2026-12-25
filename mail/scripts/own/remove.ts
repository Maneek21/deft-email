/** Taking Email away from this computer again: everything, or only the program. */
import { existsSync, readdirSync, rmdirSync } from 'node:fs';
import { askRunning } from './email.ts';
import { deftsIn } from './data.ts';
import { startAtLogin, startsAtLogin } from './login.ts';
import { isInside, readSettings, remove, saveSettings, waitForLock, type Places } from './places.ts';
import type { Window } from './window.ts';

export async function removeAll(places: Places, from: string, window: Window, keepData: boolean): Promise<number> {
  if (!existsSync(places.home)) { window.say('Email keeps nothing on this computer.'); return 0; }
  const settings = readSettings(places), program: [string, string][] = [['the program as it was put together', places.versions], ['what it fetched from the internet', places.cache], ['what it wrote about its work', places.log], ['the same from before', `${places.log}.old`], ['a new version that was being fetched', places.fresh]];
  const mine: [string, string][] = [[`your mail, drafts, notes and snoozes here${deftsIn(places.data).length ? ` (${deftsIn(places.data).join(', ')})` : ''}`, places.data], ['your key', places.key], ['the backups on this computer', places.backups], ['copies from before a new version or a restore', places.before], ['which Deft you use', places.settings]];
  const there = (all: [string, string][]) => all.filter(([, path]) => existsSync(path)), list = (all: [string, string][]) => there(all).map(([what, path]) => `  ${what}: ${path}`).join('\n');
  window.say(`\nThis removes from this computer:\n${list(keepData ? program : [...program, ...mine])}${startsAtLogin(places) ? '\n  that Email starts with this computer' : ''}`);
  if (keepData) window.say(`\nThis stays:\n${list(mine)}`);
  else window.say(`\nYour mail at your mail provider and your work in Deft stay as they are.${settings.backups ? ` So do the backups in ${settings.backups}. Without the key nobody can open them.` : ''} What you wrote here and did not send is gone after this.`);
  const sure = await window.ask(keepData ? 'Remove the program and keep your data? Type yes to go on, or press Enter to leave it.' : 'Remove all of it? This cannot be taken back. Type yes to go on, or press Enter to leave it.');
  if (!/^yes$/i.test(sure ?? '')) { window.say('Nothing was removed.'); return 0; }
  await askRunningToStop(places);
  const free = await waitForLock(places);
  startAtLogin(places, false);
  for (const [, path] of keepData ? program : [...program, ...mine]) await remove(path);
  // The next start puts the program together anew.
  if (keepData) await saveSettings(places, { ...settings, version: null, replaced: [] });
  await remove(places.running);
  free();
  await remove(places.lock);
  // Anything else in this folder is not ours.
  if (!readdirSync(places.home).length) rmdirSync(places.home);
  window.say(`\nDone. ${keepData ? `Your data is still here, and the next start of Email finds it:\n  ${places.home}\n` : 'In the settings of Deft you can also take away what Email may do there. '}What is left is the folder you ${isInside(places.home, from) ? 'downloaded. Put it into the bin.' : `started Email from. Put it into the bin:\n  ${from}`}`);
  return 0;
}
/** Only when somebody has the lock is there anybody to ask. */
async function askRunningToStop(places: Places): Promise<void> { if (existsSync(places.running)) await askRunning(places, 'stop'); }
