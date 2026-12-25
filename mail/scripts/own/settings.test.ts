import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { failing, withDisk } from '../../test/help/disk.ts';
import { PATIENCE, placesIn, type Places } from './places.ts';
import { Broken, Memory, newId, openSettings, readSettings, saveSettings } from './settings.ts';

let path: string, places: Places;
const usual = { ...PATIENCE };
beforeEach(() => { path = mkdtempSync(join(tmpdir(), 'deft é ū ')); places = placesIn(join(path, 'home')); mkdirSync(places.home); });
afterEach(() => { Object.assign(PATIENCE, usual); rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

test('a file that is missing means a first start', async () => {
  expect(await openSettings(places)).toMatchObject({ broken: null, settings: { deft: null, version: null, replaced: [], ports: [], keyShown: false } });
  await saveSettings(places, { ...readSettings(places), deft: 'https://team.example', port: 8791 });
  expect(readSettings(places)).toMatchObject({ deft: 'https://team.example', port: 8791, backups: null });
});
test('one that is held is tried again, and is never taken for an empty one', async () => {
  await saveSettings(places, { ...readSettings(places), backups: '/a disk' });
  let held = 2;
  PATIENCE.ms = 1000;
  const real = fs.readFileSync;
  const hold = (is: () => boolean) => { fs.readFileSync = ((...args: Parameters<typeof real>) => { if (args[0] === places.settings && is()) throw failing('EBUSY'); return real(...args); }) as typeof real; syncBuiltinESMExports(); };
  try {
    hold(() => held-- > 0);
    expect((await openSettings(places)).settings.backups).toBe('/a disk');
    hold(() => true);
    await expect(openSettings(places)).rejects.toThrow('Another program holds the file with the settings of Email');
  } finally { fs.readFileSync = real; syncBuiltinESMExports(); }
  expect(readdirSync(places.home)).toEqual(['settings.json']);
});
test('one that is broken is put aside under another name, and what stood in it stays', async () => {
  for (const [round, text] of ['{"deft": "htt', '\0'.repeat(200), '[]', 'null', '{"ports": 3}', '{"deft": "no address"}'].entries()) {
    writeFileSync(places.settings, text);
    expect(() => readSettings(places)).toThrow(Broken);
    const { settings, broken } = await openSettings(places);
    expect([settings.deft, existsSync(places.settings), readFileSync(broken!, 'utf8')]).toEqual([null, false, text]);
    expect(broken).toMatch(/settings-broken-.*\.json$/);
    expect(readdirSync(places.home)).toHaveLength(round + 1);
    await new Promise((done) => setTimeout(done, 3));
  }
});
test('a setting counts only when it was really written', async () => {
  const memory = new Memory(places, readSettings(places));
  await memory.save({ port: 1 });
  await withDisk({ fsyncSync: () => () => { throw failing('ENOSPC'); } }, async () => { await expect(memory.save({ deft: 'https://team.example' })).rejects.toThrow('ENOSPC'); });
  expect([memory.now.deft, readSettings(places).deft]).toEqual([null, null]);
  // What comes after it is written with all that counts.
  await Promise.all([memory.save({ deft: 'https://other.example' }), memory.save({ version: 'x' })]);
  expect(readSettings(places)).toMatchObject({ port: 1, deft: 'https://other.example', version: 'x' });
  expect(memory.now).toEqual(readSettings(places));
});
test('each installation has a name of its own', () => { const all = Array.from({ length: 50 }, newId); expect(new Set(all).size).toBe(50); for (const one of all) expect(one).toMatch(/^[0-9a-z]{6}$/); });
