import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { failing, withDisk } from '../../test/help/disk.ts';
import { Ending, homeFolder, inWords, isInside, makeHome, move, nameOf, patiently, placesIn, remove, takeLock, waitForLock, write, type Places } from './places.ts';

let path: string, places: Places;
beforeEach(() => { path = mkdtempSync(join(tmpdir(), 'deft é ू ')); places = placesIn(join(path, 'home')); makeHome(places, join(path, 'code')); });
afterEach(() => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

test('each system has its own place for what is kept', () => {
  const posix = (text: string) => text.replace(/\\/g, '/');
  expect(posix(homeFolder({ LOCALAPPDATA: '/Users/Ana/AppData/Local' }, 'win32', '/Users/Ana'))).toBe('/Users/Ana/AppData/Local/Deft Email');
  expect(posix(homeFolder({}, 'win32', '/Users/Ana'))).toBe('/Users/Ana/AppData/Local/Deft Email');
  expect(posix(homeFolder({ XDG_DATA_HOME: '/x' }, 'darwin', '/Users/ana'))).toBe('/Users/ana/Library/Application Support/Deft Email');
  expect(posix(homeFolder({}, 'linux', '/home/ana'))).toBe('/home/ana/.local/share/deft-email');
  if (process.platform !== 'win32') expect(homeFolder({ XDG_DATA_HOME: '/data' }, 'linux', '/home/ana')).toBe('/data/deft-email');
  // A path that is not whole counts for nothing, says the rule for these names.
  expect(posix(homeFolder({ XDG_DATA_HOME: 'data' }, 'linux', '/home/ana'))).toBe('/home/ana/.local/share/deft-email');
});
test('it never lies in the folder of the program', () => {
  expect(() => makeHome(placesIn(join(path, 'code', 'home')), join(path, 'code'))).toThrow('Move the program to another folder');
});
test('each Deft has a folder of its own, with a name that any system takes and that leads nowhere else', () => {
  expect([nameOf('https://team.example'), nameOf('https://a-b.team.example/')]).toEqual(['team.example', 'a-b.team.example']);
  const all = ['https://team.example', 'https://team.example.', 'https://team.example:8443', 'https://team.example_8443', 'https://con.example', 'https://aux.team.example', 'http://localhost:3000', 'https://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'https://..', 'https://...', `https://${'a'.repeat(60)}.${'b'.repeat(60)}.example`];
  const names = all.map(nameOf);
  expect(new Set(names.map((name) => name.replace(/[. ]+$/, '').toLowerCase())).size).toBe(all.length);
  for (const name of names) { expect(name).toMatch(/^[a-z0-9_-][a-z0-9._-]{0,110}$/); expect(name).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|\.$|^\.+$/); expect(isInside(places.data, join(places.data, name))).toBe(true); }
});
test('what is moved or removed as a whole lies strictly in our own folder', async () => {
  mkdirSync(join(path, 'pictures'));
  for (const odd of [places.home, join(places.home, '..'), join(places.data, '..'), join(places.versions, '..', '..', 'pictures'), join(path, 'pictures'), path]) {
    await expect(remove(places, odd)).rejects.toThrow('does not lie in');
    await expect(move(places, odd, places.data)).rejects.toThrow('does not lie in');
    await expect(move(places, places.data, join(odd))).rejects.toThrow('does not lie in');
  }
  expect([existsSync(join(path, 'pictures')), existsSync(places.home)]).toEqual([true, true]);
});
test('nothing is moved over something that is there', async () => {
  for (const one of [places.data, places.next]) { mkdirSync(one); writeFileSync(join(one, 'a'), one); }
  await expect(move(places, places.next, places.data)).rejects.toThrow('is there already');
  await move(places, places.data, join(places.before, 'x', 'data'));
  await move(places, places.next, places.data);
  expect([readFileSync(join(places.data, 'a'), 'utf8'), readFileSync(join(places.before, 'x', 'data', 'a'), 'utf8')]).toEqual([places.next, places.data]);
});
test('a file is written to its end, whole or not at all, and only for this person', async () => {
  const file = join(places.home, 'a file'), long = 'ū'.repeat(300_000);
  await write(file, long);
  expect(readFileSync(file, 'utf8')).toBe(long);
  if (process.platform !== 'win32') { expect(statSync(file).mode & 0o777).toBe(0o600); expect(statSync(places.home).mode & 0o777).toBe(0o700); }
  await expect(withDisk({ fsyncSync: () => () => { throw failing('ENOSPC'); } }, () => write(file, 'half'))).rejects.toThrow('ENOSPC');
  expect(readFileSync(file, 'utf8')).toBe(long);
});
test('a file that a virus scanner holds for a moment is tried again', async () => {
  let tries = 0;
  expect(await patiently(() => { if (++tries < 3) throw failing('EBUSY'); return 'done'; })).toBe('done');
  await expect(patiently(() => { throw failing('ENOSPC'); })).rejects.toThrow('ENOSPC');
  await expect(patiently(() => { throw failing('EPERM'); }, 300)).rejects.toThrow('EPERM');
});
test('what the system says is told in words', () => {
  expect([inWords(failing('ENOSPC')), inWords(failing('SQLITE_FULL'))]).toEqual(Array(2).fill('The disk is full. Make room on it, then try again.'));
  expect([inWords(failing('EBUSY')), inWords(failing('SQLITE_BUSY'))]).toEqual(Array(2).fill(expect.stringContaining('Another program holds a file')));
  expect([inWords(new Error('x')), inWords(null)]).toEqual([null, null]);
});
test('only one Email runs for one person, and a process that dies lets go', async () => {
  const code = `import { takeLock } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'places.ts')).href)}; console.log(takeLock(${JSON.stringify(places.lock)}) ? 'mine' : 'taken'); process.kill(process.pid, 'SIGKILL');`;
  const elsewhere = () => spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).stdout.trim();
  const free = takeLock(places.lock)!;
  expect(takeLock(places.lock)).toBe(null);
  expect(elsewhere()).toBe('taken');
  let late = 0;
  setTimeout(free, 1500);
  (await waitForLock(places.lock, { late: () => { late++; } }))();
  expect(late).toBe(1);
  expect([elsewhere(), elsewhere()]).toEqual(['mine', 'mine']);
});
test('the wait for a lock ends when Email ends', async () => {
  const free = takeLock(places.lock)!, end = new AbortController();
  setTimeout(() => end.abort(), 300);
  await expect(waitForLock(places.lock, { signal: end.signal })).rejects.toThrow(Ending);
  free();
});
