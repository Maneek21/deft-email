/** Whole starts with the real start command, on a version that was put together before: what is missing, the first page, the key, and the address. Nothing here needs the internet. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { startFakeDeft } from '../../test/fake-deft/index.ts';
import { Computer, install, root, until, windows } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { Tab } from '../test/tab.ts';
import { readSettings, saveSettings } from './settings.ts';
import { versionOf } from './versions.ts';

let count = 0;
const at = desk(), PAGE = /open this one yourself: (\S+)/;
const listen = (port: number, answer: Parameters<typeof createServer>[1]) => new Promise<Server>((done, fail) => { const one = createServer(answer).once('error', fail).listen(port, '127.0.0.1', () => done(one)); });
const close = (one: Server) => new Promise<void>((done) => { one.close(() => done()); one.closeAllConnections(); });

describe('what is missing is said in words', () => {
  const without = (more: NodeJS.ProcessEnv) => new Computer(at.outside, `bare ${++count}`, more);
  /** The program with another file in the place of its first one. */
  const instead = (name: string, change: (text: string, file: string) => string) => { const folder = join(at.outside.path, name); for (const file of ['start.sh', 'Start Email.cmd', 'scripts/email.mjs', 'package.json']) { mkdirSync(dirname(join(folder, file)), { recursive: true }); writeFileSync(join(folder, file), change(readFileSync(join(root, file), 'utf8'), file)); } return folder; };
  test('no Node', async () => {
    // Where Node lies by itself is not to be changed from outside, so this looks for it at another place.
    const bare = instead('no node', (text) => text.replaceAll('%\\nodejs\\', '%\\nowhere\\').replaceAll('/bin/node', '/nowhere/node')), tools = join(at.outside.path, 'tools');
    mkdirSync(tools, { recursive: true });
    if (!windows) for (const tool of ['sh', 'dirname']) symlinkSync(execFileSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim(), join(tools, tool));
    const one = at.from(bare, without(windows ? { PATH: 'C:\\Windows\\System32', Path: 'C:\\Windows\\System32' } : { PATH: tools }));
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said()).toMatch(/Email needs Node\.js, and this computer does not have it\.\s+Get the newest one marked LTS from https:\/\/nodejs\.org/);
  });
  test('a Node that is too old', async () => {
    const one = at.from(instead('tomorrow', (text, file) => (file === 'package.json' ? '{ "engines": { "node": ">=99.1.0" } }' : text)), without({}));
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said()).toContain(`Email needs Node.js 99.1.0 or newer, and this computer has ${process.versions.node}.`);
  });
  test.runIf(windows)('a ZIP file that was not unpacked', async () => {
    const alone = join(at.outside.path, 'packed');
    mkdirSync(alone, { recursive: true });
    copyFileSync(join(root, 'Start Email.cmd'), join(alone, 'Start Email.cmd'));
    const one = at.from(alone, without({}));
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said()).toContain('Email is still packed in its ZIP file.');
  });
  test.runIf(windows)('the window stays open when there is something to read, whatever number the program ends with', async () => {
    for (const [ends, code] of [[-1, 1], [-1073741819, 1], [1, 1], [10, 0]] as const) {
      const one = at.from(instead(`ends with ${ends}`, (text, file) => (file.endsWith('.mjs') ? `process.exit(${ends})` : text)), without({}));
      expect(await Promise.race([one.ended, new Promise((done) => setTimeout(done, 1500, 'stays'))])).toBe('stays');
      one.type('');
      expect(await one.ended).toBe(code);
    }
    const one = at.from(instead('ends well', (text, file) => (file.endsWith('.mjs') ? 'process.exit(0)' : text)), without({}));
    expect(await one.ended).toBe(0);
  }, 120_000);
  test.skipIf(windows)('the program says whether there is something to read before the window goes', async () => {
    const it = await at.computer(undefined, { env: { DEFT_EMAIL_WINDOW: '1' } }), ends = async (words: string[], ...answers: [string, string][]) => { const one = at.start(it, ...words); await one.talk(...answers); return one.ended; };
    expect(await ends(['key'])).toBe(10);
    expect(await ends(['remove'], ['Type yes to go on', ''])).toBe(10);
    const first = at.start(it);
    await first.shows(OPEN);
    // It runs, and its page is opened: nothing to read.
    expect(await ends([])).toBe(0);
    await first.talk([/.*/, 'x'], ['Type 1 to remove everything', '1'], ['Type yes to go on', 'yes']);
    expect(await first.ended).toBe(10);
    expect(existsSync(it.places.home)).toBe(false);
  }, 120_000);
  test('what goes wrong before Email itself runs is said in words, too: at the step that hands over to a newer version, and before it', async () => {
    const gone = without({ HOME: join(at.outside.path, 'nowhere'), USERPROFILE: join(at.outside.path, 'nowhere') }), first = at.start(gone);
    first.process.stdin!.end('\n');
    expect(await first.ended).toBe(1);
    expect(first.said()).toMatch(/Email did not start, and this is not your fault: ENOENT/);
    // The newer version is there and whole, and the program that should run it cannot be started.
    const it = await at.computer(), stop = join(it.user, 'stop.mjs'), old = versionOf(root, it.places).stamp;
    writeFileSync(stop, "import child from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module'; const real = child.spawn; child.spawn = (program, args, ...more) => (args?.some((one) => one.includes('email.mjs')) ? real(`${program} is gone`, args, ...more) : real(program, args, ...more)); syncBuiltinESMExports();");
    install(it, at.made, 'newer');
    await saveSettings(it.places, { ...readSettings(it.places), version: 'newer', replaced: [old] });
    Object.assign(it.env, { NODE_OPTIONS: `${it.env.NODE_OPTIONS} --import=${pathToFileURL(stop).href}` });
    const one = at.start(it);
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said().replace(/\s+/g, ' ')).toMatch(/Email did not start, and this is not your fault: spawn .* ENOENT/);
    for (const { said } of [first, one]) expect(said()).not.toMatch(/\n\s+at .*\.ts:\d+/);
  }, 120_000);
  test('no internet at the first start: the window and the page both say it, and both go on when it is tried again', async () => {
    const proxies = Object.fromEntries(Object.keys(process.env).filter((name) => /proxy/i.test(name)).map((name) => [name, undefined]));
    const it = without({ ...proxies, NODE_OPTIONS: `--import=${pathToFileURL(join(root, 'scripts', 'test', 'offline.mjs')).href}` }), one = at.start(it);
    const tab = await new Tab((await one.shows(PAGE))[1]!).enter();
    await tab.ask('give', { address: at.outside.deft.url });
    await one.shows(/Email could not fetch its parts from the internet \(registry\.npmjs\.org\)\. Is this computer connected\?.*Type o to try again\./, 60_000);
    expect((await tab.ask('state')).wrong).toContain('Email could not fetch its parts from the internet');
    expect(readSettings(it.places).deft).toBe(at.outside.deft.url);
    // The window stays, and says what helps. Here somebody brings the parts another way.
    one.mark();
    one.type('k');
    await one.shows('There is no key yet.');
    rmSync(it.places.versions, { recursive: true });
    install(it, at.made);
    one.type('o');
    const base = (await one.shows(OPEN, 40_000))[1];
    expect(await tab.ask('state')).toMatchObject({ url: base, wrong: null });
  }, 120_000);
});

describe('the first page', () => {
  test('what the browser is started with works once. Whoever comes second is told so, and so is the window, which also says which Deft was given', async () => {
    const it = await at.computer(undefined, { is: 'new' }), one = at.start(it), link = (await one.shows(PAGE))[1]!;
    expect(link).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/deft\/[\w-]{32}$/);
    // Somebody else was faster, and gave a Deft of their own.
    const other = await startFakeDeft();
    try {
      await (await new Tab(link).enter()).ask('give', { address: other.url });
      await expect(new Tab(link).enter()).rejects.toThrow('This page was opened already. Type o in the window of Email.');
      await one.shows(`Your Deft is ${other.url}. If that is not your Deft, type d and change it before you sign in.`);
      await one.shows('somebody else on this computer was faster.');
      await one.shows(OPEN);
      await one.talk([/.*/, 'd'], ['Type the address of the other Deft', at.outside.deft.url], ['the same Deft as before', 'no'], ['begin anew there?', 'yes']);
      await one.shows(`Your Deft is ${at.outside.deft.url} now.`);
      expect(readSettings(it.places).deft).toBe(at.outside.deft.url);
    } finally { await other.stop(); }
  }, 120_000);
  test('o opens it anew, and "key" is no address of a Deft', async () => {
    const it = await at.computer(undefined, { is: 'new' }), one = at.start(it), first = (await one.shows(PAGE))[1]!;
    one.mark();
    one.type('key');
    await one.shows('There is no key yet. Email makes it when it is started for the first time');
    one.type('o');
    const second = (await one.shows(/Open this address in your browser: (\S+)/))[1]!;
    expect(second).not.toBe(first);
    expect(await (await new Tab(second).enter()).ask('state')).toMatchObject({ given: false });
  });
  test('of two answers in the same moment the first one counts', async () => {
    const it = await at.computer(undefined, { is: 'new' }), one = at.start(it), tab = await new Tab((await one.shows(PAGE))[1]!).enter(), other = await startFakeDeft();
    try {
      one.type(at.outside.deft.url);
      const answers = await Promise.all([tab.ask('give', { address: other.url }), tab.ask('give', { address: at.outside.deft.url }), tab.ask('give', { address: other.url })]);
      expect(answers).toEqual(Array(3).fill({ wrong: null }));
      await one.shows(OPEN);
      const { deft } = readSettings(it.places);
      expect(one.said().match(/If that is not your Deft/g)).toHaveLength(1);
      expect(one.said()).toContain(`Your Deft is ${deft}. If`);
    } finally { await other.stop(); }
  });
  test('an address that could not be written down does not count, and the next try begins anew', async () => {
    const it = await at.computer(undefined, { is: 'new' }), one = at.start(it), tab = await new Tab((await one.shows(PAGE))[1]!).enter(), part = `${it.places.settings}.part`;
    mkdirSync(part);
    expect((await tab.ask('give', { address: at.outside.deft.url })).wrong).toContain('The address could not be kept.');
    expect([await tab.ask('state'), readSettings(it.places).deft]).toEqual([expect.objectContaining({ given: false }), null]);
    renameSync(part, `${part}.away`);
    expect(await tab.ask('give', { address: at.outside.deft.url })).toEqual({ wrong: null });
    await one.shows(OPEN);
    expect(readSettings(it.places).deft).toBe(at.outside.deft.url);
  });
  test('settings that cannot be read are kept, the window says so, and the mail is still there', async () => {
    const it = await at.computer(), first = at.start(it), { page } = await at.connect((await first.shows(OPEN))[1]!), { version } = readSettings(it.places);
    await at.quit(first);
    writeFileSync(it.places.settings, '{"deft": "htt');
    const one = at.start(it);
    await one.shows(/The settings of Email could not be read, so it asks again for your Deft\. Your mail is still here\..*settings-broken-/);
    await one.shows(PAGE);
    one.type(at.outside.deft.url);
    const base = (await one.shows(OPEN))[1]!;
    page.session = null;
    expect((await at.waits(Object.assign(page, { base })))).toEqual([]);
    expect((await page.ask('me')).body.mailboxes).toHaveLength(1);
    expect(readdirSync(it.places.home).filter((name) => name.startsWith('settings-broken-'))).toHaveLength(1);
    expect(version).not.toBe(null);
  }, 120_000);
});

describe('the key', () => {
  test('missing, or another one: nothing is opened and nothing is lost. A copy that is pulled into the window is tried and put in its place', async () => {
    const it = await at.computer(), first = at.start(it), { page } = await at.connect((await first.shows(OPEN))[1]!);
    await at.quit(first);
    const stick = join(it.user, 'on a stick.txt'), other = join(it.user, 'another key.txt'), right = readFileSync(it.places.key);
    renameSync(it.places.key, stick);
    writeFileSync(other, `${Buffer.alloc(32, 7).toString('base64')}\n`);
    const one = at.start(it);
    await one.shows(/The key that opens your mail is missing\. It should lie here: .*master\.key Pull your copy of the key \(deft-email-key\.txt\) into this window and press Enter\. If you have a backup, you can also type r to bring it back\./);
    expect(existsSync(it.places.key)).toBe(false);
    const second = at.start(it);
    expect(await second.read()).toBe(0);
    expect(second.said()).toMatch(/Email runs in another window, but it cannot go on/);
    one.mark();
    one.type('k');
    await one.shows('The key that opens your mail is missing.');
    one.type(`"${other}"`);
    await one.shows('This key does not open your mail. Look for another copy');
    expect(existsSync(it.places.key)).toBe(false);
    one.type(`"${stick}"`);
    await one.shows('This is the right key. It lies in its place again.');
    await one.shows(OPEN);
    expect((await page.ask('me')).body.mailboxes).toHaveLength(1);
    await at.quit(one);
    // A wrong one in its place is kept, too: nobody can say what else it opens.
    writeFileSync(it.places.key, readFileSync(other));
    const again = at.start(it);
    await again.shows('This key does not open your mail:');
    again.type(windows ? stick : stick.replace(/ /g, '\\ '));
    await again.shows(OPEN);
    expect(readFileSync(it.places.key)).toEqual(right);
    expect(readdirSync(it.places.before).filter((name) => name.startsWith('key-')).map((name) => readFileSync(join(it.places.before, name, 'master.key'), 'utf8'))).toEqual([readFileSync(other, 'utf8')]);
  }, 120_000);
  test('the page about it is there from the first mailbox until there is a copy. Our own program makes that, and k does the same', async () => {
    const it = await at.computer(), one = at.start(it), base = (await one.shows(OPEN))[1]!, downloads = join(it.user, 'Downloads');
    mkdirSync(downloads);
    await at.connect(base);
    const link = (await one.shows(/it is about your key: (\S+)/))[1]!, tab = await new Tab(link).enter();
    expect(await tab.ask('about')).toEqual({ path: it.places.key });
    expect(await tab.ask('copy')).toEqual({ path: join(downloads, 'deft-email-key.txt') });
    expect(readFileSync(join(downloads, 'deft-email-key.txt'))).toEqual(readFileSync(it.places.key));
    expect(await tab.ask('go')).toEqual({ url: base });
    expect(readSettings(it.places).keyShown).toBe(true);
    one.mark();
    await one.talk([/^/, 'k'], ['Put a copy of it into your folder for downloads now?', 'yes']);
    await one.shows(`The copy lies here: ${join(downloads, 'deft-email-key.txt')}`.replace(/\s+/g, ' '));
    expect(one.said()).not.toContain(readFileSync(it.places.key, 'utf8').trim());
    await at.quit(one);
    const again = at.start(it);
    await again.shows(OPEN);
    await new Promise((done) => setTimeout(done, 500));
    expect(again.said()).not.toContain('about your key');
  }, 120_000);
});

test('the page about the key is there for at most an hour, and the next start shows it again', async () => {
  const it = await at.computer();
  Object.assign(it.env, { LATER: join(it.user, 'later'), NODE_OPTIONS: `${it.env.NODE_OPTIONS} --import=${pathToFileURL(join(root, 'scripts', 'test', 'later.mjs')).href}` });
  const one = at.start(it), base = (await one.shows(OPEN))[1]!;
  await at.connect(base);
  const tab = await new Tab((await one.shows(/it is about your key: (\S+)/))[1]!).enter();
  writeFileSync(join(it.user, 'later'), String(61 * 60_000));
  await expect(tab.ask('about')).rejects.toThrow('This page is done.');
  await expect(tab.ask('copy')).rejects.toThrow('This page is done.');
  one.mark();
  one.type('o');
  await one.shows(`Open this address in your browser: ${base}`);
  await at.quit(one);
  expect(readSettings(it.places).keyShown).toBe(false);
  await at.start(it).shows('it is about your key:');
}, 120_000);

describe('the address', () => {
  test('somebody else took it: another one is used, everybody signs in anew, and the first address comes back as soon as it can be had', async () => {
    const it = await at.computer(), first = at.start(it), base = (await first.shows(OPEN))[1]!, { page } = await at.connect(base), port = Number(new URL(base).port);
    await at.quit(first);
    const stranger = await listen(port, (_, to) => to.end('mine now'));
    const one = at.start(it), other = (await one.shows(OPEN))[1]!;
    await one.shows(`Another program uses the address Email had (${base}), so Email has another one: ${other} In the browser you sign in once more.`);
    expect(other).not.toBe(base);
    // Whoever has the old address could have asked the browser for the session.
    const moved = Object.assign(Object.create(Object.getPrototypeOf(page) as object) as typeof page, page, { base: other });
    expect((await moved.ask('me')).status).toBe(401);
    expect(readSettings(it.places)).toMatchObject({ port: Number(new URL(other).port), ports: [port, Number(new URL(other).port)], signOut: false });
    await at.quit(one);
    await close(stranger);
    const again = at.start(it);
    expect((await again.shows(OPEN))[1]).toBe(base);
    await again.shows('Email has an address again that it had before');
    expect((await page.ask('me')).status).toBe(401);
  }, 120_000);
  test('a second start opens only an address on this computer, whoever answers where the first one was', async () => {
    const it = await at.computer(), asked: string[] = [], stranger = await listen(0, (from, to) => { asked.push(from.url!); to.setHeader('Content-Type', 'application/json'); to.end(JSON.stringify({ url: 'http://evil.example/' })); }), note = JSON.stringify({ port: (stranger.address() as AddressInfo).port, control: 'x' });
    try {
      writeFileSync(it.places.running, note);
      const one = at.start(it);
      await one.shows(OPEN);
      // The one from before is not asked anything, and its note is gone.
      expect([asked, readFileSync(it.places.running, 'utf8') === note]).toEqual([[], false]);
      writeFileSync(it.places.running, note);
      const two = at.start(it);
      expect(await two.ended).toBe(0);
      expect(asked).toEqual(['/x/open']);
      expect(two.said()).not.toContain('evil.example');
    } finally { await close(stranger); }
  }, 120_000);
  test('when it cannot remember anything it says so, and the window stays', async () => {
    const it = await at.computer();
    await saveSettings(it.places, { ...readSettings(it.places), version: null });
    writeFileSync(join(it.user, 'disk'), 'ENOSPC settings.json.part');
    Object.assign(it.env, { DISK_IS: join(it.user, 'disk'), NODE_OPTIONS: `${it.env.NODE_OPTIONS} --import=${pathToFileURL(join(root, 'scripts', 'test', 'full.mjs')).href}` });
    const one = at.start(it);
    await one.shows(/The disk is full\. Make room on it, then try again\. Type o to try again\./);
    renameSync(join(it.user, 'disk'), join(it.user, 'room again'));
    one.type('o');
    await one.shows(OPEN);
  }, 120_000);
});
