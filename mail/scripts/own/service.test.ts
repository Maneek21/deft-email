/** The service with real data and a real version, where things are worse than one cut: no version that runs, no settings, no key, a note that nobody can read. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { masterKey, vault } from '../../server/store/cipher.ts';
import { openFile } from '../../server/store/file.ts';
import { workspaceKey, workspacePath } from '../../server/store/index.ts';
import { failing, withDisk } from '../../test/help/disk.ts';
import { putTogether } from '../test/computer.ts';
import { backUp, seen, set, writeData } from '../test/cut.ts';
import { DEFT, NEW, now, OTHER, services } from '../test/service.ts';
import { noteChange, readChange, type Change } from './change.ts';
import { copyBefore } from './data.ts';
import { dataOf, task } from './server.ts';
import { Locked, Trouble } from './service.ts';

const at = services();

test('neither version of a change that was cut off is there any more: the newest one is the way out, and the copy from before is not thrown away for a later one', async () => {
  const { places, service, memory } = await at.make('no version', { version: 'old' });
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
  const { places, service, memory, said } = await at.make('no settings', { deft: null, version: null });
  await copyBefore(places, 'version-1');
  await noteChange(places, { is: 'version', from: 'old', to: 'good', copy: 'version-1' });
  await service.settle();
  expect([said, (await readChange(places))?.is]).toEqual([[], 'version']);
  await memory.save({ deft: DEFT });
  await service.settle();
  expect([said, memory.now.version, await readChange(places)]).toEqual([['Email was cut off while a new version came in. That is finished now: the new version is in use.'], 'good', null]);
}, 120_000);
test('a note that nobody can read: nothing is started, and a backup can be brought back all the same. The note is kept', async () => {
  const { places, service } = await at.make('no note'), file = backUp(places, DEFT, join(at.path, 'disk'));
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
test('a note that nobody can read, and a backup that does not come in: the note still counts, also when Email was cut off then', async () => {
  const { places, service } = await at.make('no note, no backup'), change = (left?: string): Change & { is: 'restore' } => ({ is: 'restore', at: 0, then: {}, swap: { aside: 'x', built: false, parts: [{ path: 'data/team.example', had: true }] }, left });
  writeFileSync(places.change, '{"is": "vers');
  await expect(service.replace(change(), async () => { throw failing('ENOSPC'); })).rejects.toThrow('ENOSPC');
  expect([readFileSync(places.change, 'utf8'), now(places)?.waits, existsSync(places.next)]).toEqual(['{"is": "vers', 'scheduled', false]);
  await noteChange(places, change('{"is": "vers'));
  await expect(service.settle()).rejects.toThrow('cannot be read');
  expect([readFileSync(places.change, 'utf8'), now(places)?.waits]).toEqual(['{"is": "vers', 'scheduled']);
}, 120_000);
test('the address is there from the moment a server can be used, is gone when none runs, and comes back with it', async () => {
  const { service } = await at.make('address'), up = service.up(service.version('good'));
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
  const { places, service } = await at.make('aside');
  await noteChange(places, { is: 'restore', at: 0, then: {}, swap: { aside: 'x', built: true, undo: true, parts: [{ path: 'data', had: true }] } });
  // As a cut leaves it: the data has gone aside, and nothing has come in.
  mkdirSync(join(places.before, 'x'), { recursive: true });
  renameSync(places.data, join(places.before, 'x', 'data'));
  await service.up(service.version('good'));
  await service.halt();
  expect([now(places), existsSync(places.change)]).toMatchObject([{ word: 'mine', waits: 'scheduled' }, false]);
}, 120_000);
test('a backup is brought back while an earlier one is still on its way back: what was here comes back first, and is then put aside whole', async () => {
  const { places, service } = await at.make('twice'), file = backUp(places, DEFT, join(at.path, 'disk of twice'));
  mkdirSync(join(places.before, 'first'), { recursive: true });
  renameSync(places.data, join(places.before, 'first', 'data'));
  await noteChange(places, { is: 'restore', at: 0, then: {}, swap: { aside: 'first', built: true, undo: true, parts: [{ path: 'data', had: true }] } });
  // Whoever asked for it saw no data here.
  await service.replace({ is: 'restore', at: 0, then: {}, swap: { aside: 'second', built: false, parts: [{ path: 'data/team.example', had: false }] } }, async () => { await task(places, service.version('good'), 'restore', places.key, join(places.next, 'data', 'team.example'), file); });
  expect([now(places)?.waits, seen(join(places.before, 'second', 'data', 'team.example'), places.key)?.waits, existsSync(join(places.before, 'first')), await readChange(places)]).toEqual(['on-hold restored', 'scheduled', false, null]);
}, 120_000);

describe('everybody is to be signed out', () => {
  const taken = () => new Promise<{ port: number; close(): Promise<void> }>((done) => { const one = createServer().listen(0, '127.0.0.1', () => done({ port: (one.address() as { port: number }).port, close: () => new Promise((over) => one.close(() => over())) })); });
  /** Somebody else has the address of Email. */
  const elsewhere = async (name: string, change: Parameters<typeof set>[2] = {}) => { const stranger = await taken(), it = await at.make(name, { port: stranger.port, ports: [stranger.port], ...change }); return { ...it, stranger }; };
  test('the data of another Deft where that does not work: Email starts, and it is done as soon as it can be', async () => {
    const { places, service, memory, stranger } = await elsewhere('another is damaged');
    await writeData(places, OTHER, 'theirs');
    const file = join(dataOf(places, OTHER), 'workspace.db'), whole = readFileSync(file);
    writeFileSync(file, Buffer.alloc(8192, 5));
    await service.up(service.version('good'));
    expect([service.url === null, memory.now.signOutOf, memory.now.port === stranger.port]).toEqual([false, ['other.example'], false]);
    await service.halt();
    expect(now(places)?.sessions).toBe(0);
    await stranger.close();
    // The next start is at the first address again, and there everybody signs in anew too. What is still written down stays.
    writeFileSync(file, whole);
    const next = at.serviceOf(places);
    await next.service.up(next.service.version('good'));
    await next.service.halt();
    expect([next.memory.now.signOutOf, seen(dataOf(places, OTHER), places.key)?.sessions, now(places)?.waits]).toEqual([[], 0, 'scheduled']);
  }, 120_000);
  test('the data that is about to be used: no server starts there before it has worked, whatever the reason', async () => {
    // The work itself is stopped for a reason that is no held file.
    const stops = await putTogether(at, { name: 'stops', change: (put) => put('scripts/own/task.ts', 'const there = db.prepare(', "if (existsSync(join(data, '..', '..', 'stop'))) throw new Error('it stopped');\n    const there = db.prepare(") });
    const { places, service, memory, stranger } = await elsewhere('stops', { version: 'stops' });
    await set(places.home, { stops }, { port: stranger.port, ports: [stranger.port] });
    writeFileSync(join(places.home, 'stop'), '');
    await expect(service.up(service.version('stops'))).rejects.toThrow('Email did not start: it stopped');
    expect([service.url, memory.now.signOutOf, now(places)?.sessions]).toEqual([null, ['team.example'], 1]);
    // It stays written down, also when the first address is free again.
    await stranger.close();
    const next = at.serviceOf(places);
    await expect(next.service.up(next.service.version('stops'))).rejects.toThrow('it stopped');
    rmSync(join(places.home, 'stop'));
    await next.service.up(next.service.version('stops'));
    await next.service.halt();
    expect([next.memory.now.signOutOf, now(places)?.sessions, now(places)?.waits]).toEqual([[], 0, 'scheduled']);
  }, 120_000);
  test('the data of another Deft that is not to be seen at this start stays written down, and is dealt with when it is back', async () => {
    const { places, service, memory, stranger } = await elsewhere('another is away');
    await writeData(places, OTHER, 'theirs');
    // It was written down already, and nobody can look into the folder at the next two starts.
    await memory.save({ signOutOf: ['other.example'] });
    renameSync(dataOf(places, OTHER), join(places.home, 'elsewhere'));
    await service.up(service.version('good'));
    await service.halt();
    expect([memory.now.signOutOf, now(places)?.sessions]).toEqual([['other.example'], 0]);
    await stranger.close();
    renameSync(join(places.home, 'elsewhere'), dataOf(places, OTHER));
    const next = at.serviceOf(places);
    await next.service.up(next.service.version('good'));
    await next.service.halt();
    expect([next.memory.now.signOutOf, seen(dataOf(places, OTHER), places.key)?.sessions]).toEqual([[], 0]);
  }, 120_000);
  test('the folder that is about to be used can not be read for a moment: no server starts there before everybody is signed out', async () => {
    const { places, service, memory, stranger } = await elsewhere('mine is held'), mine = dataOf(places, DEFT);
    let looks = 0;
    await withDisk({ readdirSync: (real) => ((path: string, ...how: []) => { if (path === mine && looks++ < 2) throw failing('EACCES'); return real(path, ...how); }) as never }, () => service.up(service.version('good')));
    await service.halt();
    expect([looks > 2, memory.now.signOutOf, now(places)?.sessions]).toEqual([true, [], 0]);
    await stranger.close();
  }, 120_000);
  test('a first start that was killed before there was any table: nobody is signed in there, and Email starts', async () => {
    const { places, service, memory, stranger } = await elsewhere('no table'), empty = (deft: string) => { mkdirSync(dataOf(places, deft), { recursive: true }); openFile(workspacePath(dataOf(places, deft)), workspaceKey(vault(masterKey({ data: join(places.home, 'none'), key: null, keyFile: places.key }, () => {}))), { full: true }).close(); };
    rmSync(places.data, { recursive: true });
    for (const deft of [DEFT, OTHER]) empty(deft);
    await service.up(service.version('good'));
    expect([service.url === null, memory.now.signOutOf]).toEqual([false, []]);
    await service.halt();
    await stranger.close();
  }, 120_000);
  test('what an earlier version wrote down for all of them counts', async () => {
    const { places, service, memory } = await at.make('from before', { signOut: true });
    await service.up(service.version('good'));
    await service.halt();
    expect([memory.now.signOut, memory.now.signOutOf, now(places)?.sessions]).toEqual([false, [], 0]);
  }, 120_000);
});

describe('the key', () => {
  test('no short piece of work makes one, and one that is no key opens nothing', async () => {
    const { places, service } = await at.make('no key'), good = service.version('good'), file = backUp(places, DEFT, join(at.path, 'disk of no key')), data = dataOf(places, DEFT), key = readFileSync(places.key);
    rmSync(places.key);
    const all = (): Promise<unknown>[] => [task(places, good, 'about', places.key, file), task(places, good, 'opens', places.key, data), task(places, good, 'fits', places.key, data), task(places, good, 'hold', places.key, data), task(places, good, 'moved', places.key, data, DEFT, NEW), task(places, good, 'sign-out', places.key, data), task(places, good, 'restore', places.key, join(places.next, 'x'), file)];
    const say = async () => (await Promise.allSettled(all())).map((one) => (one.status === 'fulfilled' ? one.value : 'no'));
    expect([await say(), existsSync(places.key)]).toEqual([[{ is: 'key' }, false, 'no', 'no', 'no', 'no', 'no'], false]);
    for (const text of ['', 'not a key']) { writeFileSync(places.key, text); expect([await say(), readFileSync(places.key, 'utf8')]).toEqual([[{ is: 'key' }, false, 'no', 'no', 'no', 'no', 'no'], text]); }
    writeFileSync(places.key, key);
    expect(now(places)).toMatchObject({ word: 'mine', deft: DEFT, waits: 'scheduled', sessions: 1 });
  }, 120_000);
  test('a file that is empty or damaged is a key that does not fit: the person is asked for the copy', async () => {
    const { places, service } = await at.make('damaged key'), key = readFileSync(places.key);
    for (const text of ['', '\0'.repeat(45), 'half of a k']) { writeFileSync(places.key, text); const error = await service.up(service.version('good')).catch((one: unknown) => one); expect(error).toBeInstanceOf(Locked); expect((error as Error).message).toContain('This key does not open your mail:'); }
    writeFileSync(places.key, key);
    await service.up(service.version('good'));
    expect(service.url).not.toBe(null);
    await service.halt();
  }, 120_000);
  test('a first start that was cut off while the key was written: nothing was locked with it yet, so the next start makes a new one', async () => {
    const places = await set(join(at.path, 'first start'), at.versions, { deft: DEFT }), { service } = at.serviceOf(places);
    writeFileSync(places.key, '');
    await service.up(service.version('good'));
    await service.halt();
    const [kept] = readdirSync(places.before);
    expect([readFileSync(places.key, 'utf8').trim().length, readFileSync(join(places.before, kept!, 'master.key'), 'utf8')]).toEqual([44, '']);
  }, 120_000);
});
