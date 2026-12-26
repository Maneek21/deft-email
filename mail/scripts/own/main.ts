/**
 * What `Start Email` and the npm scripts call. Without a word Email starts. With one it does one thing:
 *   key               where the key lies
 *   update            get the new version, then go on
 *   backup, restore, deft   the same as the letters b, r and d in the window
 *   remove [--keep-data]    take Email away again
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Email } from './email.ts';
import { keyWords } from './key.ts';
import { homeFolder, inWords, placesIn, Stop, type Places } from './places.ts';
import { removeAll } from './remove.ts';
import { readSettings } from './settings.ts';
import { isWhole, versionOf, type Version } from './versions.ts';
import { Window } from './window.ts';

const FIRST = ['update', 'backup', 'restore', 'deft'];
/** All went well, and there is something to read. A window that a double click has opened waits for a key then (`Start Email.cmd`). */
const read = () => (process.env.DEFT_EMAIL_WINDOW ? 10 : 0);

/** The version that took the place of the one in this folder. Settings that cannot be read now are looked at again when nobody else runs. */
function newerThan(root: string, places: Places): Version | null {
  let settings;
  try { settings = readSettings(places); } catch { return null; }
  const now = settings.version && { stamp: settings.version, folder: join(places.versions, settings.version) };
  return now && settings.replaced.includes(versionOf(root, places).stamp) && isWhole(now) ? now : null;
}
/** It goes on from there, in the same window. */
const goOnWith = ({ folder }: Version, args: string[], root: string) => new Promise<number>((done, fail) => {
  const newer = spawn(process.execPath, [join(folder, 'scripts', 'email.mjs'), ...args], { stdio: 'inherit', env: { ...process.env, DEFT_EMAIL_FROM: root } });
  // The one that goes on hears the same signals, and ends when it is done.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { if (signal === 'SIGTERM') newer.kill(signal); });
  newer.once('error', fail).once('exit', (code) => done(code ?? 1));
});

export async function run(args: string[]): Promise<number> {
  const root = join(import.meta.dirname, '..', '..'), places = placesIn(homeFolder()), [word = ''] = args.filter((one) => !one.startsWith('--'));
  /** The folder the person started, which may be an older one than this. */
  const from = process.env.DEFT_EMAIL_FROM ?? root;
  let window: Window | null = null;
  try {
    // No folder of the program is held by the window, so it can be moved or removed.
    process.chdir(homedir());
    const newer = newerThan(root, places);
    if (newer) return await goOnWith(newer, args, root);
    window = new Window();
    if (word === 'key') { window.say(keyWords(places)); return read(); }
    if (word === 'remove') { await removeAll(places, from, window, args.includes('--keep-data')); return read(); }
    if (word && !FIRST.includes(word)) { window.say(`Email does not know the word ${word}. Start it without one, and it shows what it can do.`); return 1; }
    const email = new Email(root, places, window, { login: args.includes('--login'), ...(word ? { first: word } : {}) }), code = await email.run();
    if (!email.after) return code ?? read();
    window.again();
    await removeAll(places, from, window, email.after === 'keep-data');
    return read();
  } catch (error) {
    window ??= new Window();
    if (error instanceof Stop) window.say(`\n${error.message}\n`);
    else {
      const words = inWords(error);
      try { if (existsSync(places.home)) appendFileSync(places.log, `${new Date().toISOString()} ${String((error as Error).stack ?? error)}\n`); } catch { /* The window says it. */ }
      window.say(words ? `\nEmail did not start. ${words}\n` : `\nEmail did not start, and this is not your fault: ${(error as Error).message}\nStart it once more. If that does not help, send this file to whoever gave you Email:\n  ${places.log}\n`);
    }
    return 1;
  } finally { window?.close(); }
}
