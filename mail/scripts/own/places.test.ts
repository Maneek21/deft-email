import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { homeFolder, makeHome, nameOf, patiently, placesIn, readSettings, saveSettings, takeLock, type Places } from './places.ts';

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
test('each Deft has a name that any system takes', () => {
  expect([nameOf('https://team.example'), nameOf('http://localhost:3000'), nameOf('http://[::1]:3000')]).toEqual(['team.example', 'localhost_3000', '___1__3000']);
});
test('what is remembered is written whole and only for this person', async () => {
  expect(readSettings(places)).toMatchObject({ deft: null, version: null, replaced: [], keyShown: false });
  await saveSettings(places, { ...readSettings(places), deft: 'https://team.example', port: 8791 });
  expect(readSettings(places)).toMatchObject({ deft: 'https://team.example', port: 8791, backups: null });
  if (process.platform !== 'win32') { expect(statSync(places.settings).mode & 0o777).toBe(0o600); expect(statSync(places.home).mode & 0o777).toBe(0o700); }
  writeFileSync(places.settings, '{"deft": "htt');
  expect(readSettings(places).deft).toBe(null);
});
test('a file that a virus scanner holds for a moment is tried again', async () => {
  let tries = 0;
  expect(await patiently(() => { if (++tries < 3) throw Object.assign(new Error('held'), { code: 'EBUSY' }); return 'done'; })).toBe('done');
  await expect(patiently(() => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); })).rejects.toThrow('full');
  await expect(patiently(() => { throw Object.assign(new Error('held for good'), { code: 'EPERM' }); }, 300)).rejects.toThrow('held for good');
});
test('only one Email runs for one person, and a process that dies lets go', () => {
  const code = `import { takeLock } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'places.ts')).href)}; console.log(takeLock({ lock: ${JSON.stringify(places.lock)} }) ? 'mine' : 'taken'); process.kill(process.pid, 'SIGKILL');`;
  const elsewhere = () => spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).stdout.trim();
  const free = takeLock(places)!;
  expect(takeLock(places)).toBe(null);
  expect(elsewhere()).toBe('taken');
  free();
  expect([elsewhere(), elsewhere()]).toEqual(['mine', 'mine']);
});
test('a folder that is there already is taken as it is', () => {
  mkdirSync(join(path, 'again'));
  writeFileSync(join(path, 'again', 'settings.json'), '{"port": 9000}');
  makeHome(placesIn(join(path, 'again')), join(path, 'code'));
  expect(readFileSync(join(path, 'again', 'settings.json'), 'utf8')).toBe('{"port": 9000}');
});
