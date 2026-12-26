/** The one key that opens everything: where it lies, and a copy of it for the person. It is never shown, and never travels through a browser. */
import { execFile } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { hasData } from './data.ts';
import { move, patiently, remove, stampOf, Stop, write, type Places } from './places.ts';

export const COPY = 'deft-email-key.txt';
export function keyWords(places: Places): string {
  if (existsSync(places.key)) return `Your key lies here:\n  ${places.key}\nIt opens everything Email keeps on this computer, and every backup. Keep a copy of this file in another place, for example on a USB stick or in your password manager, and never beside the backup. Show it to nobody.`;
  if (hasData(places)) return `Your key is missing. It should lie here:\n  ${places.key}\nStart Email, and pull your copy of it into its window. No other key opens your mail.`;
  return `There is no key yet. Email makes it when it is started for the first time, and puts it here:\n  ${places.key}`;
}

const run = promisify(execFile);
/** A tool of Windows by its whole path: another program may have brought one with the same name. */
const tool = (...name: string[]) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...name);
const isFolder = (path: string) => { try { return isAbsolute(path) && statSync(path).isDirectory(); } catch { return false; } };
/** The folder for downloads as the system knows it: it may have another name, or lie on another disk. Then the desktop, then the folder of the person. */
export async function foldersOf(user = homedir()): Promise<string[]> {
  let known: string[] = [];
  if (process.platform === 'win32') {
    // The names of these two in the registry. What stands there may begin with %USERPROFILE%, and is given back whole.
    const ask = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; $all = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'; $all.'{374DE290-123F-4565-9164-39C4925E467B}'; $all.Desktop";
    known = await run(tool('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', ask], { timeout: 20_000, windowsHide: true, encoding: 'utf8' }).then(({ stdout }) => stdout.split(/\r?\n/).map((line) => line.trim()), () => []);
  } else if (process.platform === 'linux') {
    const config = process.env.XDG_CONFIG_HOME && isAbsolute(process.env.XDG_CONFIG_HOME) ? process.env.XDG_CONFIG_HOME : join(user, '.config');
    let text = '';
    try { text = readFileSync(join(config, 'user-dirs.dirs'), 'utf8'); } catch { /* Not every Linux has it. */ }
    known = ['DOWNLOAD', 'DESKTOP'].map((name) => new RegExp(`^XDG_${name}_DIR="(.*)"$`, 'm').exec(text)?.[1]?.replace(/^\$HOME/, () => user) ?? '');
  }
  const [downloads = '', desktop = ''] = known;
  return [...new Set([downloads, join(user, 'Downloads'), desktop, join(user, 'Desktop'), user])].filter(isFolder);
}
/** A folder on another disk may be open to everybody on this computer. So the file is this person's alone before anything stands in it. */
async function onlyMine(path: string): Promise<void> {
  if (process.platform !== 'win32') { if (statSync(path).mode & 0o077) throw new Error('this disk keeps no rights'); return; }
  const { stdout } = await run(tool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { windowsHide: true, encoding: 'utf8' }), who = /(S-1-[\d-]+)/.exec(stdout)?.[1];
  if (!who) throw new Error(`nobody knows who ${userInfo().username} is`);
  await run(tool('icacls.exe'), [path, '/inheritance:r', '/grant:r', `*${who}:F`], { windowsHide: true });
}
/** Puts a copy of the key where the person finds it, and says where. A file that is there already is never touched. */
export async function copyKey(places: Pick<Places, 'key'>, folders?: string[]): Promise<string> {
  if (!existsSync(places.key)) throw new Stop('There is no key yet. Email makes it when it is started for the first time.');
  const key = await patiently(() => readFileSync(places.key));
  for (const folder of folders ?? await foldersOf()) {
    for (let count = 1; count < 100; count++) {
      const path = join(folder, count === 1 ? COPY : COPY.replace('.txt', ` (${count}).txt`));
      let file: number;
      try { file = openSync(path, 'wx', 0o600); }
      catch (error) {
        if ((error as { code?: string }).code !== 'EEXIST') break;
        // The copy of a moment ago is as good as a new one.
        try { if (readFileSync(path).equals(key)) return path; } catch { /* It is somebody else's. */ }
        continue;
      }
      try { await onlyMine(path); writeFileSync(file, key); fsyncSync(file); closeSync(file); return path; }
      catch { try { closeSync(file); } catch { /* It is closed. */ } rmSync(path, { force: true }); break; }
    }
  }
  throw new Stop(`The copy could not be written. Your key lies here, and you can copy this file yourself:\n  ${places.key}`);
}
/** What stands in a file that could be a key. Null: it is none. */
export function keyIn(path: string): Buffer | null {
  try { return statSync(path).isFile() && statSync(path).size < 1000 ? readFileSync(path) : null; } catch { return null; }
}
/** Whether a file holds a key as the server writes it (server/store/cipher.ts). One that was cut off while it was written holds nothing. */
export function isKey(path: string): boolean {
  const text = readFileSync(path, 'utf8').trim();
  return /^[0-9a-f]{64}$/i.test(text) || Buffer.from(text, 'base64').length === 32;
}
/** Tries a key that does not lie in its place. It has a folder of its own meanwhile, and lies nowhere afterwards. */
export async function tried<T>(places: Places, words: Uint8Array, work: (file: string) => Promise<T>): Promise<T> {
  const file = join(places.trying, 'key');
  mkdirSync(places.trying, { recursive: true, mode: 0o700 });
  try { await write(file, words); return await work(file); } finally { await remove(places, places.trying); }
}
/** The file in the place of the key makes room, and is kept. */
export const keyAside = (places: Places) => move(places, places.key, join(places.before, `key-${stampOf(Date.now())}`, 'master.key'));
/** Puts a key in its place. One that lay there is kept. */
export async function putKey(places: Places, words: Uint8Array): Promise<void> {
  if (existsSync(places.key)) await keyAside(places);
  await write(places.key, words);
}
