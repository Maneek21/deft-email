import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { failing, withDisk } from '../../test/help/disk.ts';
import { copyKey, foldersOf, isKey, keyIn, keyWords, putKey, tried } from './key.ts';
import { placesIn, type Places } from './places.ts';

let path: string, places: Places;
const before = { ...process.env };
beforeEach(() => {
  path = mkdtempSync(join(tmpdir(), 'deft é ू ')); places = placesIn(join(path, 'home'));
  mkdirSync(places.home); writeFileSync(places.key, 'c2VjcmV0\n', { mode: 0o600 });
  Object.assign(process.env, { HOME: path, USERPROFILE: path });
  delete process.env.XDG_CONFIG_HOME;
});
afterEach(() => { process.env = { ...before }; rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const read = (...at: string[]) => readFileSync(join(...at as [string]), 'utf8');

const copyHere = async () => copyKey(places, await foldersOf(path));

test('the words say where it lies and do not show it', () => {
  expect(keyWords(places)).toContain(places.key);
  expect(keyWords(places)).not.toContain('c2VjcmV0');
  rmSync(places.key);
  expect(keyWords(places)).toContain('There is no key yet.');
});
test('a copy lies in the folder for downloads, only for this person, and never over something that is there', async () => {
  const downloads = join(path, 'Downloads');
  mkdirSync(downloads);
  writeFileSync(join(downloads, 'deft-email-key.txt'), 'of somebody else');
  const copy = await copyHere();
  expect([copy, read(copy), read(downloads, 'deft-email-key.txt')]).toEqual([join(downloads, 'deft-email-key (2).txt'), 'c2VjcmV0\n', 'of somebody else']);
  if (process.platform !== 'win32') expect(statSync(copy).mode & 0o777).toBe(0o600);
  // The same key once more needs no third file.
  expect(await copyHere()).toBe(copy);
  expect(readdirSync(downloads)).toHaveLength(2);
}, 40_000);
test('without that folder it is the desktop, and then the folder of the person', async () => {
  expect(await copyHere()).toBe(join(path, 'deft-email-key.txt'));
  mkdirSync(join(path, 'Desktop'));
  expect(await copyHere()).toBe(join(path, 'Desktop', 'deft-email-key.txt'));
}, 40_000);
test.runIf(process.platform === 'linux')('the folder for downloads may have another name and lie elsewhere', async () => {
  const elsewhere = join(path, 'une autre place', 'Téléchargements');
  for (const folder of [elsewhere, join(path, '.config'), join(path, 'Downloads'), join(path, 'Desk')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(path, '.config', 'user-dirs.dirs'), `# made by the desktop\nXDG_DESKTOP_DIR="$HOME/Desk"\nXDG_DOWNLOAD_DIR="${elsewhere}"\n`);
  expect(await copyHere()).toBe(join(elsewhere, 'deft-email-key.txt'));
  rmSync(elsewhere, { recursive: true });
  rmSync(join(path, 'Downloads'), { recursive: true });
  expect(await copyHere()).toBe(join(path, 'Desk', 'deft-email-key.txt'));
});
test.runIf(process.platform === 'win32')('on Windows nobody else may read the copy, whatever folder it lies in', async () => {
  const open = join(path, 'open to all');
  mkdirSync(open);
  execFileSync('icacls.exe', [open, '/grant', '*S-1-1-0:(OI)(CI)R']);
  const copy = await copyKey(places, [open]), rights = execFileSync('icacls.exe', [copy], { encoding: 'utf8' });
  expect(rights.match(/:\(/g)).toHaveLength(1);
  expect(read(copy)).toBe('c2VjcmV0\n');
}, 40_000);
test('a folder that cannot be written to is passed by, and nothing half stays there', async () => {
  const [one, two] = [join(path, 'one'), join(path, 'two')];
  mkdirSync(one); mkdirSync(two);
  let calls = 0;
  const copy = await withDisk({ fsyncSync: (real) => (file: number) => { if (calls++ === 0) throw failing('ENOSPC'); real(file); } }, () => copyKey(places, [one, two]));
  expect([copy, readdirSync(one)]).toEqual([join(two, 'deft-email-key.txt'), []]);
  await expect(copyKey(places, [join(path, 'nowhere')])).rejects.toThrow(places.key);
}, 40_000);
test('a key that is tried touches nothing of a change that is still open', async () => {
  mkdirSync(join(places.next, 'data'), { recursive: true });
  writeFileSync(join(places.next, 'data', 'a'), 'built already');
  await expect(tried(places, Buffer.from('bmV3\n'), async () => { throw new Error('no'); })).rejects.toThrow('no');
  expect([read(places.next, 'data', 'a'), readdirSync(places.home).sort()]).toEqual(['built already', ['master.key', 'next']]);
});
test('what can be a key', () => {
  for (const [text, is] of [['', false], ['\0'.repeat(44), false], ['c2VjcmV0', false], [Buffer.alloc(32, 7).toString('base64'), true], [` ${'a1'.repeat(32)}\n`, true]] as const) { writeFileSync(places.key, text); expect([text, isKey(places.key)]).toEqual([text, is]); }
});
test('a key that is tried lies nowhere afterwards, and one that is put in its place throws none away', async () => {
  const stick = join(path, 'stick.txt');
  writeFileSync(stick, 'bmV3\n');
  expect([keyIn(stick)!.toString(), keyIn(path), keyIn(join(path, 'nowhere'))]).toEqual(['bmV3\n', null, null]);
  expect(await tried(places, keyIn(stick)!, async (file) => read(file))).toBe('bmV3\n');
  expect(readdirSync(places.home)).toEqual(['master.key']);
  await putKey(places, keyIn(stick)!);
  expect([read(places.key), read(places.before, readdirSync(places.before)[0]!, 'master.key')]).toEqual(['bmV3\n', 'c2VjcmV0\n']);
});
