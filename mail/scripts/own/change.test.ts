import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { failing, withDisk } from '../../test/help/disk.ts';
import { bringIn, build, changeIsOver, noteChange, readChange, swapOver, takeBack, Unknown, type Change } from './change.ts';
import { PATIENCE, placesIn, type Places } from './places.ts';

let path: string, places: Places, change: Change & { is: 'restore' };
const usual = { ...PATIENCE }, put = (words: string, ...at: string[]) => { const file = join(...at as [string]); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, words); }, read = (...at: string[]) => { try { return readFileSync(join(...at as [string]), 'utf8'); } catch { return null; } };
beforeEach(() => {
  path = mkdtempSync(join(tmpdir(), 'deft é ū ')); places = placesIn(join(path, 'home'));
  put('mine', places.data, 'a'); put('my key', places.key);
  change = { is: 'restore', at: 0, then: {}, swap: { aside: 'x', built: false, parts: [{ path: 'data', had: true }, { path: 'master.key', had: true }, { path: 'backups', had: false }] } };
});
afterEach(() => { Object.assign(PATIENCE, usual); rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const make = async () => { put('theirs', places.next, 'data', 'a'); put('their key', places.next, 'master.key'); };
const now = () => [read(places.data, 'a'), read(places.key)], aside = () => [read(places.before, 'x', 'data', 'a'), read(places.before, 'x', 'master.key')];

test('a note that is there is read, one that cannot be read is not none', async () => {
  expect(await readChange(places)).toBe(null);
  await noteChange(places, change);
  expect(await readChange(places)).toEqual(change);
  for (const text of ['', '{"is": "vers', 'null', '{}', '{"is":"something of tomorrow"}']) { writeFileSync(places.change, text); await expect(readChange(places)).rejects.toThrow(Unknown); await expect(readChange(places)).rejects.toThrow('its note about that cannot be read'); }
});
test('the note is on the disk before the first step, and all that comes in is whole before anything changes places', async () => {
  await build(places, change, change.swap, async () => { expect((await readChange(places) as typeof change).swap.built).toBe(false); await make(); });
  expect([now(), (await readChange(places) as typeof change).swap.built]).toEqual([['mine', 'my key'], true]);
  await swapOver(places, change);
  expect([now(), aside()]).toEqual([['theirs', 'their key'], ['mine', 'my key']]);
  await changeIsOver(places);
  expect([existsSync(places.change), existsSync(places.next)]).toEqual([false, false]);
});
test('coming in and going back can each be done twice', async () => {
  await build(places, change, change.swap, make);
  for (let i = 0; i < 2; i++) { await bringIn(places, change.swap); expect([now(), aside()]).toEqual([['theirs', 'their key'], ['mine', 'my key']]); }
  for (let i = 0; i < 2; i++) { await takeBack(places, change.swap); expect([now(), aside(), read(places.next, 'data', 'a')]).toEqual([['mine', 'my key'], [null, null], 'theirs']); }
});
test('the key cannot be put aside, because something holds it: the data comes back at once', async () => {
  PATIENCE.ms = 300;
  await build(places, change, change.swap, make);
  await expect(withDisk({ renameSync: (real) => (from: string, to: string) => { if (from === places.key) throw failing('EBUSY'); real(from, to); } }, () => swapOver(places, change))).rejects.toThrow('EBUSY');
  expect([now(), aside(), existsSync(places.change), existsSync(places.next)]).toEqual([['mine', 'my key'], [null, null], false, false]);
});
test('the data cannot come back either: the note stays, and the next start brings it back', async () => {
  PATIENCE.ms = 300;
  await build(places, change, change.swap, make);
  let calls = 0;
  await expect(withDisk({ renameSync: (real) => (from: string, to: string) => { if (from === places.key || (to === places.data && calls++ < 3)) throw failing('EBUSY'); real(from, to); } }, () => swapOver(places, change))).rejects.toThrow('EBUSY');
  const left = await readChange(places) as typeof change;
  expect([left.swap.undo, read(places.key)]).toEqual([true, 'my key']);
  await swapOver(places, left);
  expect([now(), await readChange(places)]).toEqual([['mine', 'my key'], null]);
});
test('on a new computer there is nothing to put aside, and going back leaves nothing of the new behind', async () => {
  rmSync(places.data, { recursive: true }); rmSync(places.key);
  for (const part of change.swap.parts) part.had = false;
  await build(places, change, change.swap, make);
  await bringIn(places, change.swap);
  expect([now(), existsSync(places.before)]).toEqual([['theirs', 'their key'], false]);
  await takeBack(places, change.swap);
  expect(now()).toEqual([null, null]);
});
test('when it cannot be built, nothing that is here was touched', async () => {
  await expect(build(places, change, change.swap, async () => { put('half', places.next, 'data', 'a'); throw failing('ENOSPC'); })).rejects.toThrow('ENOSPC');
  expect([now(), (await readChange(places) as typeof change).swap.built]).toEqual([['mine', 'my key'], false]);
});
