/** The service with real data and a real version, where things are worse than one cut: no version that runs, no settings, a note that nobody can read. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { putTogether } from '../test/computer.ts';
import { backUp, seen, set, writeData } from '../test/cut.ts';
import { noteChange, readChange } from './change.ts';
import { copyBefore } from './data.ts';
import type { Places } from './places.ts';
import { dataOf, task } from './server.ts';
import { Service, Trouble } from './service.ts';
import { Memory, readSettings } from './settings.ts';

const DEFT = 'https://team.example', open: Service[] = [];
let path: string, made: string;
beforeAll(async () => { path = realpathSync(mkdtempSync(join(tmpdir(), 'deft é ू '))); made = await putTogether({ path }, { name: 'made' }); }, 60_000);
afterAll(async () => { await Promise.all(open.map((one) => one.halt())); rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
const make = async (name: string, change: Parameters<typeof set>[2] = {}) => {
  const places = await set(join(path, name), { good: made }, { deft: DEFT, version: 'old', ...change });
  await writeData(places, DEFT, 'mine');
  return { places, ...serviceOf(places) };
};
const serviceOf = (places: Places) => {
  const said: string[] = [], memory = new Memory(places, readSettings(places)), service = new Service(places, 'nowhere', memory, { say: (text) => { said.push(text); }, note: () => {}, mailbox: () => {}, fell: () => {} }, new AbortController().signal);
  open.push(service);
  return { said, memory, service };
};
const now = (places: Places) => seen(dataOf(places, DEFT), places.key);

test('neither version of a change that was cut off is there any more: the newest one is the way out, and the copy from before is not thrown away for a later one', async () => {
  const { places, service, memory } = await make('no version');
  await copyBefore(places, 'version-1');
  await noteChange(places, { is: 'version', from: 'old', to: 'gone', copy: 'version-1' });
  await expect(service.settle()).rejects.toThrow(Trouble);
  expect([await readChange(places), now(places)]).toMatchObject([{ copy: 'version-1' }, { word: 'mine', waits: 'scheduled' }]);
  await service.up(service.version('good'));
  expect(memory.now).toMatchObject({ version: 'good', before: { version: 'old', for: 'good', copy: 'version-1' } });
  expect([await readChange(places), readdirSync(places.before)]).toEqual([null, ['version-1']]);
  await service.halt();
  expect(now(places)).toMatchObject({ word: 'mine', waits: 'scheduled' });
}, 120_000);
test('the settings are gone in the middle of a change: nothing is touched before the Deft is known, and then it is finished', async () => {
  const { places, service, memory, said } = await make('no settings', { deft: null, version: null });
  await copyBefore(places, 'version-1');
  await noteChange(places, { is: 'version', from: 'old', to: 'good', copy: 'version-1' });
  await service.settle();
  expect([said, (await readChange(places))?.is]).toEqual([[], 'version']);
  await memory.save({ deft: DEFT });
  await service.settle();
  expect([said, memory.now.version, await readChange(places)]).toEqual([['Email was cut off while a new version came in. That is finished now: the new version is in use.'], 'good', null]);
}, 120_000);
test('a note that nobody can read: nothing is started, and a backup can be brought back all the same. The note is kept', async () => {
  const { places, service } = await make('no note', { version: 'good' }), file = backUp(places, DEFT, join(path, 'disk'));
  writeFileSync(places.change, '{"is": "vers');
  await expect(service.settle()).rejects.toMatchObject({ message: expect.stringContaining('So nothing is started. Nothing was removed.'), helps: expect.stringContaining('Type r to bring back a backup') });
  await expect(service.up(service.version('good'))).rejects.toThrow('cannot be read');
  expect([service.url, readFileSync(places.change, 'utf8')]).toEqual([null, '{"is": "vers']);
  await service.replace({ is: 'restore', at: 0, then: {}, swap: { aside: 'x', built: false, parts: [{ path: 'data/team.example', had: true }] } }, async () => { await task(places, service.version('good'), 'restore', places.key, join(places.next, 'data', 'team.example'), file); });
  await service.up(service.version('good'));
  expect(service.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  await service.halt();
  const [note] = readdirSync(places.before).filter((name) => name.startsWith('note-'));
  expect([readFileSync(join(places.before, note!, 'change.json'), 'utf8'), now(places)?.waits]).toEqual(['{"is": "vers', 'on-hold restored']);
}, 120_000);
test('the address is there from the moment a server can be used, is gone when none runs, and comes back with it', async () => {
  const { service } = await make('address', { version: 'good' }), up = service.up(service.version('good'));
  expect(service.url).toBe(null);
  await up;
  const { url } = service;
  expect((await fetch(url!)).status).toBeLessThan(500);
  await service.alone(async () => { expect(service.url).toBe(null); });
  expect(service.url).toBe(url);
  await service.halt();
  expect(service.url).toBe(null);
}, 120_000);
test('data that lies aside is brought back before any version starts, also when nobody settles it first', async () => {
  const { places, service } = await make('aside', { version: 'good' });
  await noteChange(places, { is: 'restore', at: 0, then: {}, swap: { aside: 'x', built: true, undo: true, parts: [{ path: 'data', had: true }] } });
  // As a cut leaves it: the data has gone aside, and nothing has come in.
  mkdirSync(join(places.before, 'x'), { recursive: true });
  renameSync(places.data, join(places.before, 'x', 'data'));
  await service.up(service.version('good'));
  await service.halt();
  expect([now(places), existsSync(places.change)]).toMatchObject([{ word: 'mine', waits: 'scheduled' }, false]);
}, 120_000);
test('a backup is brought back while an earlier one is still on its way back: what was here comes back first, and is then put aside whole', async () => {
  const { places, service } = await make('twice', { version: 'good' }), file = backUp(places, DEFT, join(path, 'disk of twice'));
  mkdirSync(join(places.before, 'first'), { recursive: true });
  renameSync(places.data, join(places.before, 'first', 'data'));
  await noteChange(places, { is: 'restore', at: 0, then: {}, swap: { aside: 'first', built: true, undo: true, parts: [{ path: 'data', had: true }] } });
  // Whoever asked for it saw no data here.
  await service.replace({ is: 'restore', at: 0, then: {}, swap: { aside: 'second', built: false, parts: [{ path: 'data/team.example', had: false }] } }, async () => { await task(places, service.version('good'), 'restore', places.key, join(places.next, 'data', 'team.example'), file); });
  expect([now(places)?.waits, seen(join(places.before, 'second', 'data', 'team.example'), places.key)?.waits, existsSync(join(places.before, 'first')), await readChange(places)]).toEqual(['on-hold restored', 'scheduled', false, null]);
}, 120_000);
