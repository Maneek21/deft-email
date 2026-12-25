/** The service with real data and a real version, where things are worse than one cut: no version that runs, no settings, no key, a full disk, a note that nobody can read. */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { putTogether } from '../test/computer.ts';
import { backUp, seen, set, writeData } from '../test/cut.ts';
import { failing, withDisk } from '../../test/help/disk.ts';
import { noteChange, readChange, type Change } from './change.ts';
import { copyBefore } from './data.ts';
import type { Places } from './places.ts';
import { dataOf, task } from './server.ts';
import { Locked, Service, Trouble } from './service.ts';
import { Memory, readSettings } from './settings.ts';

const DEFT = 'https://team.example', OTHER = 'https://other.example', NEW = 'https://new.example', open: Service[] = [];
let path: string, made: string, bad: string, tomorrow: string;
beforeAll(async () => {
  path = realpathSync(mkdtempSync(join(tmpdir(), 'deft é ू ')));
  // Two of tomorrow with another form of the data: one that brings the data to it and then breaks, and one that runs.
  const form = (put: (file: string, from: RegExp | string, to: string) => void) => put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n");
  [made, bad, tomorrow] = await Promise.all([putTogether({ path }, { name: 'made' }), putTogether({ path }, { name: 'bad', change: (put) => { form(put); put('server/main.ts', 'backup.start();', "backup.start();\n    if (config.port) throw new Error('this version is broken');"); } }), putTogether({ path }, { name: 'tomorrow', change: form })]);
}, 60_000);
afterAll(async () => { await Promise.all(open.map((one) => one.halt())); rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
const make = async (name: string, change: Parameters<typeof set>[2] = {}) => {
  const places = await set(join(path, name), { good: made, bad, tomorrow }, { deft: DEFT, version: 'old', ...change });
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
test('a note that nobody can read, and a backup that does not come in: the note still counts, also when Email was cut off then', async () => {
  const { places, service } = await make('no note, no backup', { version: 'good' }), change = (left?: string): Change & { is: 'restore' } => ({ is: 'restore', at: 0, then: {}, swap: { aside: 'x', built: false, parts: [{ path: 'data/team.example', had: true }] }, left });
  writeFileSync(places.change, '{"is": "vers');
  await expect(service.replace(change(), async () => { throw failing('ENOSPC'); })).rejects.toThrow('ENOSPC');
  expect([readFileSync(places.change, 'utf8'), now(places)?.waits, existsSync(places.next)]).toEqual(['{"is": "vers', 'scheduled', false]);
  await noteChange(places, change('{"is": "vers'));
  await expect(service.settle()).rejects.toThrow('cannot be read');
  expect([readFileSync(places.change, 'utf8'), now(places)?.waits]).toEqual(['{"is": "vers', 'scheduled']);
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

describe('everybody is to be signed out', () => {
  const taken = () => new Promise<{ port: number; close(): Promise<void> }>((done) => { const one = createServer().listen(0, '127.0.0.1', () => done({ port: (one.address() as { port: number }).port, close: () => new Promise((over) => one.close(() => over())) })); });
  /** Somebody else has the address of Email. */
  const elsewhere = async (name: string, change: Parameters<typeof set>[2] = {}) => { const stranger = await taken(), it = await make(name, { version: 'good', port: stranger.port, ports: [stranger.port], ...change }); return { ...it, stranger }; };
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
    const next = serviceOf(places);
    await next.service.up(next.service.version('good'));
    await next.service.halt();
    expect([next.memory.now.signOutOf, seen(dataOf(places, OTHER), places.key)?.sessions, now(places)?.waits]).toEqual([[], 0, 'scheduled']);
  }, 120_000);
  test('the data that is about to be used: no server starts there before it has worked, whatever the reason', async () => {
    // The work itself is stopped for a reason that is no held file.
    const stops = await putTogether({ path }, { name: 'stops', change: (put) => put('scripts/own/task.ts', "(db) => { db.exec('DELETE FROM sessions", "(db) => { if (existsSync(join(data, '..', '..', 'stop'))) throw new Error('it stopped'); db.exec('DELETE FROM sessions") });
    const { places, service, memory, stranger } = await elsewhere('stops', { version: 'stops' });
    await set(places.home, { stops }, { port: stranger.port, ports: [stranger.port] });
    writeFileSync(join(places.home, 'stop'), '');
    await expect(service.up(service.version('stops'))).rejects.toThrow('Email did not start: it stopped');
    expect([service.url, memory.now.signOutOf, now(places)?.sessions]).toEqual([null, ['team.example'], 1]);
    // It stays written down, also when the first address is free again.
    await stranger.close();
    const next = serviceOf(places);
    await expect(next.service.up(next.service.version('stops'))).rejects.toThrow('it stopped');
    rmSync(join(places.home, 'stop'));
    await next.service.up(next.service.version('stops'));
    await next.service.halt();
    expect([next.memory.now.signOutOf, now(places)?.sessions, now(places)?.waits]).toEqual([[], 0, 'scheduled']);
  }, 120_000);
  test('what an earlier version wrote down for all of them counts', async () => {
    const { places, service, memory } = await make('from before', { version: 'good', signOut: true });
    await service.up(service.version('good'));
    await service.halt();
    expect([memory.now.signOut, memory.now.signOutOf, now(places)?.sessions]).toEqual([false, [], 0]);
  }, 120_000);
});

describe('the key', () => {
  test('no short piece of work makes one, and one that is no key opens nothing', async () => {
    const { places, service } = await make('no key', { version: 'good' }), good = service.version('good'), file = backUp(places, DEFT, join(path, 'disk of no key')), data = dataOf(places, DEFT), key = readFileSync(places.key);
    rmSync(places.key);
    const all = (): Promise<unknown>[] => [task(places, good, 'about', places.key, file), task(places, good, 'opens', places.key, data), task(places, good, 'fits', places.key, data), task(places, good, 'hold', places.key, data), task(places, good, 'moved', places.key, data, DEFT, NEW), task(places, good, 'sign-out', places.key, data), task(places, good, 'restore', places.key, join(places.next, 'x'), file)];
    const say = async () => (await Promise.allSettled(all())).map((one) => (one.status === 'fulfilled' ? one.value : 'no'));
    expect([await say(), existsSync(places.key)]).toEqual([[{ is: 'key' }, false, 'no', 'no', 'no', 'no', 'no'], false]);
    for (const text of ['', 'not a key']) { writeFileSync(places.key, text); expect([await say(), readFileSync(places.key, 'utf8')]).toEqual([[{ is: 'key' }, false, 'no', 'no', 'no', 'no', 'no'], text]); }
    writeFileSync(places.key, key);
    expect(now(places)).toMatchObject({ word: 'mine', deft: DEFT, waits: 'scheduled', sessions: 1 });
  }, 120_000);
  test('a file that is empty or damaged is a key that does not fit: the person is asked for the copy', async () => {
    const { places, service } = await make('damaged key', { version: 'good' }), key = readFileSync(places.key);
    for (const text of ['', '\0'.repeat(45), 'half of a k']) { writeFileSync(places.key, text); const error = await service.up(service.version('good')).catch((one: unknown) => one); expect(error).toBeInstanceOf(Locked); expect((error as Error).message).toContain('This key does not open your mail:'); }
    writeFileSync(places.key, key);
    await service.up(service.version('good'));
    expect(service.url).not.toBe(null);
    await service.halt();
  }, 120_000);
  test('a first start that was cut off while the key was written: nothing was locked with it yet, so the next start makes a new one', async () => {
    const places = await set(join(path, 'first start'), { good: made }, { deft: DEFT }), { service } = serviceOf(places);
    writeFileSync(places.key, '');
    await service.up(service.version('good'));
    await service.halt();
    const [kept] = readdirSync(places.before);
    expect([readFileSync(places.key, 'utf8').trim().length, readFileSync(join(places.before, kept!, 'master.key'), 'utf8')]).toEqual([44, '']);
  }, 120_000);
});

describe('a Deft with a new address', () => {
  const to = (more: Partial<Change & { is: 'moved' }> = {}): Change & { is: 'moved' } => ({ is: 'moved', from: DEFT, to: NEW, api: null, with: 'good', aside: 'moved-x', ...more });
  test('without the key that opens the data nothing is written down', async () => {
    const { places, service, memory } = await make('moves without key', { version: 'good' }), key = readFileSync(places.key);
    for (const text of [null, `${Buffer.alloc(32, 9).toString('base64')}\n`]) {
      if (text === null) rmSync(places.key); else writeFileSync(places.key, text);
      await expect(service.moved(to())).rejects.toBeInstanceOf(Locked);
      expect([existsSync(places.change), memory.now.deft, existsSync(places.key)]).toEqual([false, DEFT, text !== null]);
    }
    writeFileSync(places.key, key);
    expect(now(places)).toMatchObject({ word: 'mine', deft: DEFT, sessions: 1 });
  }, 120_000);
  test('a note that was left like that: the person is asked for the key, and with it the Deft moves', async () => {
    const { places, service, memory, said } = await make('left without key', { version: 'good' }), key = readFileSync(places.key);
    await noteChange(places, to());
    // An earlier version made this one.
    writeFileSync(places.key, `${Buffer.alloc(32, 9).toString('base64')}\n`);
    await expect(service.settle()).rejects.toBeInstanceOf(Locked);
    await expect(service.up(service.version('good'))).rejects.toBeInstanceOf(Locked);
    writeFileSync(places.key, key);
    await service.settle();
    expect([memory.now.deft, said, seen(dataOf(places, NEW), places.key)]).toMatchObject([NEW, [`Email was cut off while your Deft moved to its new address. That is finished now: your Deft is ${NEW}.`], { word: 'mine', deft: NEW, waits: 'scheduled' }]);
  }, 120_000);
  test('nobody has the key any more: a backup with its own key is the way out, and what is here is kept', async () => {
    const from = await make('has a backup', { version: 'good' }), file = backUp(from.places, DEFT, join(path, 'disk of left')), { places, service, memory } = await make('left for good', { version: 'good' });
    await noteChange(places, to());
    rmSync(places.key);
    await service.replace({ is: 'restore', at: 0, then: { deft: DEFT }, swap: { aside: 'x', built: false, parts: ['data', 'master.key', 'backups'].map((path) => ({ path, had: true })) } }, async () => {
      mkdirSync(join(places.next, 'data'), { recursive: true });
      copyFileSync(from.places.key, join(places.next, 'master.key'));
      await task(places, service.version('good'), 'restore', join(places.next, 'master.key'), join(places.next, 'data', 'team.example'), file);
    });
    expect([await readChange(places), memory.now.deft, now(places)?.waits, existsSync(join(places.before, 'x', 'data', 'team.example', 'workspace.db'))]).toEqual([null, DEFT, 'on-hold restored', true]);
  }, 120_000);
  test('the version that began it is gone: the one in use finishes it, and one that was fetched can do it too', async () => {
    for (const version of ['good', 'gone']) {
      const { places, service, memory } = await make(`with a version that is ${version}`, { version });
      await noteChange(places, to({ with: 'gone' }));
      if (version === 'gone') { await expect(service.settle()).rejects.toMatchObject({ helps: expect.stringContaining('Type u to fetch the newest version.') }); await service.up(service.version('good')); await service.halt(); } else await service.settle();
      expect([memory.now.deft, seen(dataOf(places, NEW), places.key)]).toMatchObject([NEW, { word: 'mine', waits: 'scheduled' }]);
    }
  }, 120_000);
  test('the settings are gone in the middle of it: it is finished, and the Deft is known by that', async () => {
    const { places, service, memory } = await make('moves without settings', { deft: null, version: null });
    await noteChange(places, to());
    await service.settle();
    await memory.hasDeft;
    expect([memory.now.deft, seen(dataOf(places, NEW), places.key)]).toMatchObject([NEW, { word: 'mine', deft: NEW }]);
  }, 120_000);
  test('another version is still on its way: that is not forgotten for the new address', async () => {
    const { places, service } = await make('version first', { version: 'old' }), note = { is: 'version', from: 'old', to: 'gone', copy: 'version-1' } as const;
    await copyBefore(places, 'version-1');
    await noteChange(places, note);
    await expect(service.moved(to())).rejects.toThrow('Your Deft was not changed.');
    expect([await readChange(places), now(places)]).toMatchObject([note, { deft: DEFT, sessions: 1 }]);
  }, 120_000);
});

describe('what fails for a moment is finished right after', () => {
  /** The settings cannot be written this often. */
  const full = <T>(times: number, work: () => Promise<T>) => withDisk({ openSync: (real) => (path: string, flags: string, mode?: number) => { if (/settings\.json\.part$/.test(path) && times-- > 0) throw failing('ENOSPC'); return real(path, flags, mode); } }, work);
  const wish = (places: Places, service: Service, file: string) => { const change: Change & { is: 'restore' } = { is: 'restore', at: 0, then: { deft: DEFT }, swap: { aside: 'x', built: false, parts: [{ path: 'data/team.example', had: true }] } }; return service.alone(() => service.replace(change, async () => { mkdirSync(join(places.next, 'data'), { recursive: true }); await task(places, service.version('good'), 'restore', places.key, join(places.next, 'data', 'team.example'), file); }), 'x'); };
  test('a backup whose settings could not be written once has come in. Nobody hears that it was cut off or did not work', async () => {
    const { places, service, said } = await make('once', { version: 'good' }), file = backUp(places, DEFT, join(path, 'disk of once'));
    await service.up(service.version('good'));
    said.length = 0;
    await full(1, () => wish(places, service, file));
    expect([service.did('x'), service.url === null, said, existsSync(places.change)]).toEqual([true, false, [], false]);
    await service.halt();
    expect(now(places)?.waits).toBe('on-hold restored');
  }, 120_000);
  test('also when nothing ran before, as on a new computer', async () => {
    const { places, service, said } = await make('once at a new one', { version: 'good' }), file = backUp(places, DEFT, join(path, 'disk of once new'));
    await full(1, () => wish(places, service, file));
    expect([service.did('x'), said, now(places)?.waits]).toEqual([true, [], 'on-hold restored']);
  }, 120_000);
  test('when they cannot be written at all it has not come to its end, and the next start finishes it', async () => {
    const { places, service } = await make('never', { version: 'good' }), file = backUp(places, DEFT, join(path, 'disk of never'));
    await expect(full(99, () => wish(places, service, file))).rejects.toMatchObject({ message: 'The disk is full. Make room on it, then try again.', helps: 'Type o to try again.' });
    expect([service.did('x'), (await readChange(places))?.is]).toEqual([false, 'restore']);
    await service.settle();
    expect([service.did('x'), now(places)?.waits]).toEqual([true, 'on-hold restored']);
  }, 120_000);
  test('a new address of the Deft', async () => {
    const { places, service, memory, said } = await make('moves once', { version: 'good' });
    await full(1, () => service.alone(() => service.moved({ is: 'moved', from: DEFT, to: NEW, api: null, with: 'good', aside: 'y' }), 'y'));
    expect([service.did('y'), memory.now.deft, said, seen(dataOf(places, NEW), places.key)?.waits]).toEqual([true, NEW, [], 'scheduled']);
  }, 120_000);
});

describe('the way back to the version before', () => {
  /** The new version changed the data and broke, and the way back could not be built. */
  const halfway = async (name: string) => {
    const it = await make(name, { version: 'good' });
    await expect(withDisk({ copyFileSync: (real) => (from: string, to: string) => { if (to.includes('next')) throw failing('ENOSPC'); real(from, to); } }, () => it.service.up(it.service.version('bad')))).rejects.toThrow('The disk is full.');
    const left = await readChange(it.places) as Change & { is: 'version' };
    expect([left.back?.built, it.memory.now.version]).toEqual([false, 'good']);
    // The version from before cannot read what is here now.
    expect(await task(it.places, it.service.version('good'), 'fits', it.places.key, dataOf(it.places, DEFT))).toBe(false);
    return { ...it, left };
  };
  const word = async (places: Places, service: Service) => { await service.halt(); return [now(places)?.word, now(places)?.waits, await task(places, service.version('good'), 'fits', places.key, dataOf(places, DEFT))]; };
  test('it could not be built, and another version is fetched: the copy from before stays the way back', async () => {
    const { places, service, memory, left } = await halfway('copy stays');
    // One that breaks too.
    await set(places.home, { bad2: bad }, {});
    await service.up(service.version('bad2'));
    expect([memory.now.version, await word(places, service)]).toEqual(['good', ['mine', 'on-hold restored', true]]);
    expect(existsSync(join(places.before, left.copy))).toBe(true);
    const good = await halfway('copy stays for a good one');
    await good.service.up(good.service.version('tomorrow'));
    await good.service.halt();
    expect(good.memory.now).toMatchObject({ version: 'tomorrow', before: { version: 'good', for: 'tomorrow', copy: good.left.copy } });
    expect(now(good.places)).toMatchObject({ word: 'mine', waits: 'scheduled' });
    expect((await good.service.wayBack())?.back?.parts).toHaveLength(1);
  }, 120_000);
  test('another version is fetched while the disk is still full: the way back is not forgotten', async () => {
    const { places, service, memory, left } = await halfway('full disk');
    await expect(withDisk({ openSync: (real) => (path: string, flags: string, mode?: number) => { if (/\.part$/.test(path)) throw failing('ENOSPC'); return real(path, flags, mode); } }, () => service.up(service.version('tomorrow')))).rejects.toThrow('The disk is full.');
    expect(await readChange(places)).toMatchObject({ is: 'version', copy: left.copy });
    await service.settle();
    expect([memory.now.version, await word(places, service)]).toEqual(['good', ['mine', 'on-hold restored', true]]);
  }, 120_000);
  test('a backup that does not come in does not take it away', async () => {
    const { places, service, memory, left } = await halfway('backup fails');
    await expect(service.replace({ is: 'restore', at: 0, then: {}, swap: { aside: 'x', built: false, parts: [{ path: 'data/team.example', had: true }] } }, async () => { throw failing('ENOSPC'); })).rejects.toThrow('ENOSPC');
    expect(await readChange(places)).toMatchObject({ is: 'version', copy: left.copy, back: { built: false } });
    await service.settle();
    expect([memory.now.version, await word(places, service)]).toEqual(['good', ['mine', 'on-hold restored', true]]);
  }, 120_000);
  test('the version from before is fetched itself: it gets the data that it can read', async () => {
    const { places, service, memory } = await halfway('same again');
    await service.up(service.version('good'));
    expect([memory.now.version, await readChange(places), await word(places, service)]).toEqual(['good', null, ['mine', 'on-hold restored', true]]);
  }, 120_000);
  test('it was built, and what was built is gone: it is built once more, and Email never starts empty', async () => {
    for (const cut of ['before anything moved', 'when the data was aside']) for (const next of ['settle', 'up'] as const) {
      const { places, service, memory, left } = await halfway(`gone ${cut} ${next}`);
      left.back!.built = true;
      await noteChange(places, left);
      rmSync(places.next, { recursive: true });
      if (cut === 'when the data was aside') { const { aside, parts } = left.back!; mkdirSync(join(places.before, aside, 'data'), { recursive: true }); renameSync(join(places.home, parts[0]!.path), join(places.before, aside, parts[0]!.path)); }
      if (next === 'settle') await service.settle(); else await service.up(service.version('tomorrow'));
      expect(memory.now.version).toBe(next === 'settle' ? 'good' : 'tomorrow');
      await service.halt();
      expect([cut, next, now(places)?.word, now(places)?.file]).toEqual([cut, next, 'mine', true]);
    }
  }, 120_000);
  test('it had come in, and somebody made room on the disk by throwing away what was put aside: what is here is what counts', async () => {
    const { places, service, memory, left } = await halfway('made room');
    // Cut off after everything had come in, and before that was written down.
    await service.settle();
    await service.halt();
    await noteChange(places, { ...left, back: { ...left.back!, built: true, parts: left.back!.parts.map((one) => ({ ...one, comes: true })) } });
    await memory.save({ replaced: [] });
    rmSync(places.before, { recursive: true });
    await service.settle();
    expect([memory.now.version, await word(places, service), await readChange(places)]).toEqual(['good', ['mine', 'on-hold restored', true], null]);
  }, 120_000);
  test('the data was new with that version: it goes aside whole, and the window does not speak of a copy', async () => {
    const { places, service, said, memory } = await make('new with it', { version: 'good' });
    rmSync(places.data, { recursive: true });
    await service.up(service.version('bad'));
    await service.halt();
    expect(memory.now.version).toBe('good');
    expect(said.at(-1)).toMatch(/^The new version did not start, so Email went back to the one before\. It cannot read what the other one wrote, and there was nothing before that\. What the other one wrote is kept in this folder:/);
  }, 120_000);
  test('only the note of a change is left: it is taken away, and what was written since stays', async () => {
    const { places, service, memory } = await make('only the note', { version: 'good' });
    await service.up(service.version('tomorrow'));
    await service.halt();
    const { copy } = memory.now.before!;
    await noteChange(places, { is: 'version', from: 'good', to: 'tomorrow', copy: copy! });
    // This version does not run any more, and the note is old: nothing goes back by itself.
    rmSync(join(places.versions, 'tomorrow'), { recursive: true });
    await service.settle();
    expect([await readChange(places), memory.now.version, now(places)?.waits]).toEqual([null, 'tomorrow', 'scheduled']);
  }, 120_000);
});
