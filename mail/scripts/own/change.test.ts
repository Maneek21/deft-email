import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { failing, withDisk } from '../../test/help/disk.ts';
import { bringIn, build, changeIsOver, Gone, noteChange, readChange, swapOver, takeBack, Unknown, type Change } from './change.ts';
import { PATIENCE, placesIn, type Places } from './places.ts';

let path: string, places: Places, change: Change & { is: 'restore' };
const usual = { ...PATIENCE }, put = (words: string, ...at: string[]) => { const file = join(...at as [string]); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, words); }, read = (...at: string[]) => { try { return readFileSync(join(...at as [string]), 'utf8'); } catch { return null; } };
beforeEach(() => {
  path = mkdtempSync(join(tmpdir(), 'deft é ू ')); places = placesIn(join(path, 'home'));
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
test('what was built is gone: nothing that is live makes room for it, and what had made room comes back', async () => {
  await build(places, change, change.swap, make);
  rmSync(places.next, { recursive: true });
  await expect(bringIn(places, change.swap)).rejects.toThrow(Gone);
  expect([now(), aside()]).toEqual([['mine', 'my key'], [null, null]]);
  // Cut off when the data was aside, and only then it went.
  mkdirSync(join(places.before, 'x'), { recursive: true });
  renameSync(places.data, join(places.before, 'x', 'data'));
  await expect(swapOver(places, change)).rejects.toThrow(Gone);
  expect([now(), aside(), existsSync(places.change)]).toEqual([['mine', 'my key'], [null, null], false]);
});
test('one part is in its place and the next one is gone: all of them are where they were', async () => {
  await build(places, change, change.swap, make);
  await bringIn(places, { ...change.swap, parts: change.swap.parts.slice(0, 1) });
  rmSync(join(places.next, 'master.key'));
  expect(now()).toEqual(['theirs', 'my key']);
  await expect(swapOver(places, change)).rejects.toThrow(Gone);
  expect([now(), aside()]).toEqual([['mine', 'my key'], [null, null]]);
});
test('a key came into the free place while the change was open: it is kept, and both ways still go to their end', async () => {
  const between = () => readdirSync(places.before).filter((name) => name.startsWith('between-')).map((name) => read(places.before, name, 'master.key'));
  await build(places, change, change.swap, make);
  await bringIn(places, { ...change.swap, parts: change.swap.parts.slice(0, 1) });
  mkdirSync(join(places.before, 'x'), { recursive: true });
  renameSync(places.key, join(places.before, 'x', 'master.key'));
  put('of a stick', places.key);
  await bringIn(places, change.swap);
  expect([now(), aside(), between()]).toEqual([['theirs', 'their key'], ['mine', 'my key'], ['of a stick']]);
  // The same on the way back.
  renameSync(places.key, join(places.next, 'master.key'));
  put('of another stick', places.key);
  await takeBack(places, change.swap);
  expect([now(), aside(), between().sort()]).toEqual([['mine', 'my key'], [null, null], ['of a stick', 'of another stick']]);
});
test('a note of an earlier version does not say which parts were built. All but the backups were', async () => {
  await build(places, change, change.swap, make);
  for (const part of change.swap.parts) delete part.comes;
  await bringIn(places, change.swap);
  expect([now(), aside()]).toEqual([['theirs', 'their key'], ['mine', 'my key']]);
  await takeBack(places, change.swap);
  rmSync(places.next, { recursive: true });
  await expect(bringIn(places, change.swap)).rejects.toThrow(Gone);
  expect(now()).toEqual(['mine', 'my key']);
});
test('what was open before a backup that does not come in counts again', async () => {
  const left = '{"is":"version","from":"a","to":"b","copy":"version-1"}\n';
  await build(places, change, change.swap, make);
  change.left = left;
  rmSync(places.next, { recursive: true });
  await expect(swapOver(places, change)).rejects.toThrow(Gone);
  expect([readFileSync(places.change, 'utf8'), existsSync(places.next), now()]).toEqual([left, false, ['mine', 'my key']]);
});
/** Another program holds something in the folder where a change was built. */
const held = <T>(work: () => Promise<T>) => { PATIENCE.ms = 100; return withDisk({ rmSync: (real) => (at: string, how: object) => { if (at === places.next) throw failing('EBUSY'); real(at, how); } }, work); };
test('the folder where it was built can not be cleared: the change is over all the same, and the next one is built beside what lies there', async () => {
  await build(places, change, change.swap, make);
  await swapOver(places, change);
  await held(async () => {
    await changeIsOver(places);
    expect([await readChange(places), existsSync(places.next), now()]).toEqual([null, true, ['theirs', 'their key']]);
    put('left behind', places.next, 'data', 'a');
    const second: typeof change = { ...change, swap: { aside: 'y', built: false, parts: [{ path: 'data', had: true }] } };
    await build(places, second, second.swap, async (next) => { expect(next.startsWith(join(places.next, '2'))).toBe(true); put('later', next, 'data', 'a'); });
    await swapOver(places, await readChange(places) as typeof change);
    await changeIsOver(places);
    expect([now(), read(places.before, 'y', 'data', 'a'), read(places.next, 'data', 'a')]).toEqual([['later', 'their key'], 'theirs', 'left behind']);
    // The same with a note from before that counts again.
    const third: typeof change = { ...change, left: '{"is":"version"}', swap: { aside: 'z', built: false, parts: [{ path: 'data', had: true }] } };
    await expect(build(places, third, third.swap, async () => { throw failing('ENOSPC'); })).rejects.toThrow('ENOSPC');
    await changeIsOver(places, third.left);
    expect([readFileSync(places.change, 'utf8'), now()]).toEqual([third.left, ['later', 'their key']]);
    // And with one whose data has come in: what lies in the folder now is not what was built for it.
    const back = { aside: 'y', built: true, parts: [{ path: 'data', had: true, comes: true }] };
    await changeIsOver(places, JSON.stringify({ is: 'version', from: 'a', to: 'b', copy: 'c', back }));
    const again = await readChange(places) as Change & { is: 'version' };
    await bringIn(places, again.back!);
    expect([now(), read(places.before, 'y', 'data', 'a'), read(places.next, 'data', 'a')]).toEqual([['later', 'their key'], 'theirs', 'left behind']);
  });
  await changeIsOver(places);
  expect(existsSync(places.next)).toBe(false);
});
describe('somebody throws away what had gone aside, in the middle of it', () => {
  const gone = () => rmSync(places.before, { recursive: true });
  test('a part that is in its place has come in, and the others come in too', async () => {
    await build(places, change, change.swap, make);
    await bringIn(places, { ...change.swap, parts: change.swap.parts.slice(0, 1) });
    gone();
    await swapOver(places, await readChange(places) as typeof change);
    expect([now(), aside(), change.swap.undo]).toEqual([['theirs', 'their key'], [null, 'my key'], undefined]);
    // And once more when all of them are there.
    gone();
    await swapOver(places, change);
    expect([now(), existsSync(places.before)]).toEqual([['theirs', 'their key'], false]);
  });
  test('it was on its way back: what is gone can not come back, so it goes forward and nothing is left empty', async () => {
    PATIENCE.ms = 300;
    await build(places, change, change.swap, make);
    // The key can not be moved, and right after that the folder is thrown away.
    await expect(withDisk({ renameSync: (real) => (from: string, to: string) => { if (from === places.key) { if (existsSync(places.before)) gone(); throw failing('EBUSY'); } real(from, to); } }, () => swapOver(places, change))).rejects.toThrow('EBUSY');
    const left = await readChange(places) as typeof change;
    expect(left.is).toBe('restore');
    left.swap.undo = true;
    await noteChange(places, left);
    await swapOver(places, left);
    expect([now(), left.swap.undo]).toEqual([['theirs', 'their key'], undefined]);
  });
  test('and what was built is gone too: nobody says that all is as it was', async () => {
    await build(places, change, change.swap, make);
    await bringIn(places, { ...change.swap, parts: change.swap.parts.slice(0, 1) });
    gone(); rmSync(places.next, { recursive: true });
    await expect(swapOver(places, change)).rejects.toThrow(/somebody or another program took away .*So not everything that was here is here now\./s);
    expect([now(), await readChange(places)]).toEqual([['theirs', 'my key'], null]);
  });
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
