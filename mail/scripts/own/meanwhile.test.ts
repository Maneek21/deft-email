/** What a person does while something is still open, with the real start command: before the Deft is known, after an update that did not come in, and at the start after a cut. Nothing here needs the internet. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startFakeDeft } from '../../test/fake-deft/index.ts';
import { install, putTogether, root, signIn, type Computer } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { Tab } from '../test/tab.ts';
import { noteChange } from './change.ts';
import { readSettings, saveSettings } from './settings.ts';
import { filesOf, versionOf } from './versions.ts';

const at = desk(), PAGE = /open this one yourself: (\S+)/, NEXT = '0.1.2';
/** The version of tomorrow, as `u` fetches it, and the same put together, because a test has no internet. */
let next: string, github: Server;
beforeAll(async () => {
  next = await putTogether(at.outside, { name: 'the next', change: (put) => { put('package.json', '"version": "0.1.0"', `"version": "${NEXT}"`); put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n"); } });
  const packed = join(at.outside.path, 'packed');
  for (const file of filesOf(next)) { mkdirSync(join(packed, 'mail', file, '..'), { recursive: true }); copyFileSync(join(next, file), join(packed, 'mail', file)); }
  const git = (...args: string[]) => execFileSync('git', ['-C', packed, '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', '-c', 'user.name=Test', '-c', 'user.email=test@home.example', ...args], { maxBuffer: 50_000_000 });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
  const bytes = git('archive', '--format=tar.gz', '--prefix=deft-email-main/', 'HEAD');
  github = createServer((_, to) => to.end(bytes));
  await new Promise<void>((done) => { github.listen(0, '127.0.0.1', done); });
}, 120_000);
afterAll(() => { github.close(); github.closeAllConnections(); });
/** A computer where `u` finds the version of tomorrow. Nobody can put it together there: it has to lie there already. */
const withNext = async (is: 'used' | 'new' = 'used', env: NodeJS.ProcessEnv = {}) => {
  const it = await at.computer(undefined, { is, env: { DEFT_EMAIL_UPDATE: `http://127.0.0.1:${(github.address() as AddressInfo).port}/`, npm_config_registry: 'http://127.0.0.1:1/', ...env } }), stamp = versionOf(next, it.places).stamp;
  /** A good start tidies away what is not in use. */
  const lies = () => { if (!existsSync(join(it.places.versions, stamp))) install(it, next); };
  lies();
  return { it, stamp, lies };
};
const versionAt = async (base: string) => (await (await signIn(base, 'u_hanne')).ask('server')).body.version as string;
const waiting = async (it: Computer) => { const one = at.start(it), { page, mailbox } = await at.connect((await one.shows(OPEN))[1]!); await at.waiting(page, mailbox); return { one, page }; };
/** The disk is full wherever a path has these words in it. */
const full = (it: Computer) => { const disk = join(it.user, 'disk'); Object.assign(it.env, { DISK_IS: disk, NODE_OPTIONS: `${it.env.NODE_OPTIONS} --import=${pathToFileURL(join(root, 'scripts', 'test', 'full.mjs')).href}` }); return { path: disk, full: (where: string) => writeFileSync(disk, `ENOSPC ${where}`), room: () => rmSync(disk) }; };

describe('before a Deft is known', () => {
  test('u fetches the new version, the page goes on asking, and the new version starts as soon as the Deft is known', async () => {
    const { it, stamp } = await withNext('new');
    // Nothing ever ran on this computer.
    await saveSettings(it.places, { ...readSettings(it.places), version: null });
    const one = at.start(it), tab = await new Tab((await one.shows(PAGE))[1]!).enter();
    one.type('u');
    await one.shows('The new version is here. It starts as soon as Email knows your Deft.');
    expect(await tab.ask('state')).toMatchObject({ given: false, wrong: null });
    expect(await tab.ask('give', { address: at.outside.deft.url })).toEqual({ wrong: null });
    const base = (await one.shows(OPEN))[1]!;
    expect([await versionAt(base), readSettings(it.places).version, one.said().includes('went wrong')]).toEqual([NEXT, stamp, false]);
    // The folder that was started has the older one. It has been replaced, though it never ran: opened again, it goes on with the newer one.
    expect(readSettings(it.places).replaced).toEqual([versionOf(root, it.places).stamp]);
    await at.quit(one);
    const again = at.start(it);
    expect(await versionAt((await again.shows(OPEN))[1]!)).toBe(NEXT);
    expect(again.said()).not.toMatch(/This is a new version|The new version is in use/);
  }, 120_000);
  test('after the parts could not be fetched u and o ask for the Deft again', async () => {
    const proxies = Object.fromEntries(Object.keys(process.env).filter((name) => /proxy/i.test(name)).map((name) => [name, undefined]));
    const { it } = await withNext('new', { ...proxies });
    // The version of this folder is not there, and it cannot be fetched.
    await saveSettings(it.places, { ...readSettings(it.places), version: null });
    for (const name of readdirSync(it.places.versions)) if (name !== stampOf(it)) rmSync(join(it.places.versions, name), { recursive: true });
    Object.assign(it.env, { NODE_OPTIONS: `${it.env.NODE_OPTIONS} --import=${pathToFileURL(join(root, 'scripts', 'test', 'offline.mjs')).href}` });
    const one = at.start(it), tab = await new Tab((await one.shows(PAGE))[1]!).enter();
    await one.shows(/Email could not fetch its parts from the internet.*Type o to try again\./, 60_000);
    one.mark();
    one.type('u');
    await one.shows('What is the address of your Deft?');
    expect(await tab.ask('state')).toMatchObject({ given: false, wrong: null });
    one.type(at.outside.deft.url);
    expect(await versionAt((await one.shows(OPEN))[1]!)).toBe(NEXT);
    expect(one.said()).not.toContain('went wrong');
  }, 120_000);
});
/** The version of tomorrow on this computer. */
const stampOf = (it: Computer) => readdirSync(it.places.versions).find((name) => readFileSync(join(it.places.versions, name, 'package.json'), 'utf8').includes(NEXT))!;

describe('a start after a cut', () => {
  test('a backup on a new computer had come in, and the settings were not written: Email goes on without asking for the Deft', async () => {
    const from = await at.computer(), { one: first, page } = await waiting(from);
    await first.talk([/^/, 'b'], [/The newest: \d.*type its folder/, '']);
    await at.quit(first);
    const it = await at.computer(undefined, { is: 'new' }), disk = full(it), folder = join(from.places.backups, readdirSync(from.places.backups)[0]!), stick = join(it.user, 'stick.txt');
    copyFileSync(from.places.key, stick);
    const one = at.start(it);
    await one.shows(PAGE);
    disk.full('settings.json');
    await one.talk([/^/, 'r'], ['type its folder', folder], ['Bring it back?', 'yes'], ['Where is your copy of the key?', stick]);
    await one.shows(/The disk is full\. Make room on it, then try again\. Type o to try again\./);
    expect([readSettings(it.places).deft, existsSync(it.places.change), one.said().includes('Your mail is back')]).toEqual([null, true, false]);
    await at.kill(one);
    disk.room();
    const two = at.start(it), base = (await two.shows(OPEN))[1]!;
    expect(two.said()).toContain('Email was cut off while a backup was brought back. That is finished now');
    expect(two.said()).not.toContain('What is the address of your Deft?');
    expect(await at.waits(Object.assign(page, { base, session: null }))).toEqual([['on-hold', 'restored']]);
  }, 120_000);
  test('the same in one window: o finishes it when there is room again', async () => {
    const from = await at.computer(), { one: first } = await waiting(from);
    await first.talk([/^/, 'b'], [/The newest: \d.*type its folder/, '']);
    await at.quit(first);
    const it = await at.computer(undefined, { is: 'new' }), disk = full(it), stick = join(it.user, 'stick.txt');
    copyFileSync(from.places.key, stick);
    const one = at.start(it);
    await one.shows(PAGE);
    disk.full('settings.json');
    await one.talk([/^/, 'r'], ['type its folder', from.places.backups], ['Bring it back?', 'yes'], ['Where is your copy of the key?', stick]);
    await one.shows('Type o to try again.');
    disk.room();
    one.type('o');
    await one.shows('That is finished now: your mail is as it was on');
    await one.shows(OPEN);
    expect(readSettings(it.places).deft).toBe(at.outside.deft.url);
  }, 120_000);
  test('the Deft moves and the key is missing: the window asks for the key, d says why it cannot be done, and with the key it is finished', async () => {
    const it = await at.computer(), { one: first, page } = await waiting(it), moved = await startFakeDeft(), stick = join(it.user, 'stick.txt');
    try {
      await at.quit(first);
      renameSync(it.places.key, stick);
      const one = at.start(it);
      await one.shows('The key that opens your mail is missing.');
      // Nothing is written down that cannot work.
      await one.talk([/^/, 'd'], ['Type the address of the other Deft', moved.url], ['the same Deft as before', 'yes']);
      await one.shows(`Your Deft is still ${at.outside.deft.url}.`);
      await one.shows('The key that opens your mail is missing.');
      expect([existsSync(it.places.change), existsSync(it.places.key), readSettings(it.places).deft]).toEqual([false, false, at.outside.deft.url]);
      await at.quit(one);
      // An earlier version did that, and made a key of its own.
      await noteChange(it.places, { is: 'moved', from: at.outside.deft.url, to: moved.url, api: null, with: readSettings(it.places).version!, aside: 'moved-x' });
      writeFileSync(it.places.key, `${Buffer.alloc(32, 3).toString('base64')}\n`);
      const two = at.start(it);
      await two.shows('This key does not open your mail:');
      await two.talk([/^/, 'd']);
      await two.shows('This key does not open your mail:');
      two.type(stick);
      await two.shows(`That is finished now: your Deft is ${moved.url}.`);
      const base = (await two.shows(OPEN))[1]!;
      expect([await at.waits(Object.assign(page, { base })), readSettings(it.places).deft]).toEqual([[['scheduled', null]], moved.url]);
    } finally { await moved.stop(); }
  }, 120_000);
});

describe('the settings cannot be written for a moment, and then they can', () => {
  test('a backup has come in all the same, and that is what the window says. The same with a new address of the Deft', async () => {
    const it = await at.computer(), disk = full(it), { one, page } = await waiting(it), moved = await startFakeDeft();
    try {
      await one.talk([/^/, 'b'], [/The newest: \d.*type its folder/, '']);
      disk.full('settings.json 1');
      await one.talk([/^/, 'r'], ['type its folder', it.places.backups], ['Bring it back?', 'yes']);
      await one.shows(/What was here is kept in this folder: .* Your mail is back as it was on/);
      await one.shows(OPEN);
      expect(one.said()).not.toMatch(/cut off|could not|as it was\.|disk is full/);
      expect([existsSync(disk.path), await at.waits(page)]).toEqual([false, [['on-hold', 'restored']]]);
      disk.full('settings.json 1');
      one.mark();
      await one.talk([/^/, 'd'], ['Type the address of the other Deft', moved.url], ['the same Deft as before', 'yes']);
      await one.shows(`Your Deft is ${moved.url} now.`);
      expect(one.said()).not.toMatch(/cut off|could not|disk is full/);
      expect([existsSync(disk.path), readSettings(it.places).deft]).toEqual([false, moved.url]);
    } finally { await moved.stop(); }
  }, 120_000);
});

test('a new version runs, and that could not be written down for a moment: the next letter does it first', async () => {
  const { it, stamp, lies } = await withNext(), { one, page } = await waiting(it), disk = full(it), old = readSettings(it.places).version;
  await at.quit(one);
  lies();
  disk.full('settings.json 1');
  const two = at.from(next, it);
  await two.shows('The disk is full.');
  await two.shows(OPEN);
  expect([readSettings(it.places).version, await versionAt(page.base)]).toEqual([old, NEXT]);
  two.type('u');
  await two.shows('You have the newest version.');
  expect([readSettings(it.places), existsSync(it.places.change), await at.waits(page)]).toMatchObject([{ version: stamp, before: { version: old, for: stamp } }, false, [['scheduled', null]]]);
}, 120_000);

describe('the copy before an update fails, and the old version runs on', () => {
  test('a backup is brought back with the version in use', async () => {
    const { it, lies } = await withNext(), { one, page } = await waiting(it), disk = full(it), old = readSettings(it.places).version;
    await at.quit(one);
    const two = at.start(it);
    await two.shows(OPEN);
    await two.talk([/^/, 'b'], [/The newest: \d.*type its folder/, '']);
    disk.full('before/version');
    lies();
    two.type('u');
    await two.shows('Your data could not be copied, so the new version is not used yet, and Email goes on with the one you had. The disk is full.');
    await two.shows(OPEN);
    disk.room();
    await two.talk([/^/, 'r'], ['type its folder', it.places.backups], ['Bring it back?', 'yes']);
    await two.shows('Your mail is back');
    await two.shows(OPEN);
    expect([await at.waits(page), await versionAt(page.base), readSettings(it.places).version]).toEqual([[['on-hold', 'restored']], '0.1.0', old]);
  }, 120_000);
  test('and so is the new address of the Deft', async () => {
    const moved = await startFakeDeft(), { it, lies } = await withNext(), disk = full(it), { one, page } = await waiting(it);
    try {
      disk.full('before/version');
      lies();
      one.type('u');
      await one.shows('so the new version is not used yet');
      await one.shows(OPEN);
      disk.room();
      await one.talk([/^/, 'd'], ['Type the address of the other Deft', moved.url], ['the same Deft as before', 'yes']);
      await one.shows(`Your Deft is ${moved.url} now.`);
      expect([await at.waits(page), await versionAt(page.base)]).toEqual([[['scheduled', null]], '0.1.0']);
    } finally { await moved.stop(); }
  }, 120_000);
});
