/** Whole starts with the real start command, on a version that was put together before. So nothing here needs the internet. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { startFakeDeft } from '../../test/fake-deft/index.ts';
import { Computer, letter, root, signIn, threads, until, windows } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { readSettings } from './settings.ts';

let count = 0;
const at = desk();

describe('what is missing is said in words', () => {
  const without = (more: NodeJS.ProcessEnv) => new Computer(at.outside, `bare ${++count}`, more);
  test('no Node', async () => {
    // Where Node lies by itself is not to be changed from outside, so this looks for it at another place.
    const bare = join(at.outside.path, 'no node'), tools = join(at.outside.path, 'tools');
    for (const folder of [join(bare, 'scripts'), tools]) mkdirSync(folder, { recursive: true });
    for (const file of ['start.sh', 'Start Email.cmd', 'scripts/email.mjs']) writeFileSync(join(bare, file), readFileSync(join(root, file), 'utf8').replaceAll('%\\nodejs\\', '%\\nowhere\\').replaceAll('/bin/node', '/nowhere/node'));
    if (!windows) for (const tool of ['sh', 'dirname']) symlinkSync(execFileSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim(), join(tools, tool));
    const it = without(windows ? { PATH: 'C:\\Windows\\System32', Path: 'C:\\Windows\\System32' } : { PATH: tools });
    const one = it.start(bare);
    at.open.push(one);
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said()).toMatch(/Email needs Node\.js, and this computer does not have it\.\s+Get the newest one marked LTS from https:\/\/nodejs\.org/);
  });
  test('a Node that is too old', async () => {
    const it = without({}), odd = join(at.outside.path, 'tomorrow');
    for (const file of ['start.sh', 'Start Email.cmd', 'scripts/email.mjs']) { mkdirSync(dirname(join(odd, file)), { recursive: true }); copyFileSync(join(root, file), join(odd, file)); }
    writeFileSync(join(odd, 'package.json'), '{ "engines": { "node": ">=99.1.0" } }');
    const one = it.start(odd);
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said()).toContain(`Email needs Node.js 99.1.0 or newer, and this computer has ${process.versions.node}.`);
  });
  test.runIf(windows)('a ZIP file that was not unpacked', async () => {
    const alone = join(at.outside.path, 'packed');
    mkdirSync(alone, { recursive: true });
    copyFileSync(join(root, 'Start Email.cmd'), join(alone, 'Start Email.cmd'));
    const one = without({}).start(alone);
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said()).toContain('Email is still packed in its ZIP file.');
  });
  test('no internet at the first start: the window and the page both say it, and what was given is kept', async () => {
    const proxies = Object.fromEntries(Object.keys(process.env).filter((name) => /proxy/i.test(name)).map((name) => [name, undefined]));
    const it = without({ ...proxies, NODE_OPTIONS: `--import=${pathToFileURL(join(root, 'scripts', 'test', 'offline.mjs')).href}` }), one = at.start(it);
    const setup = (await one.shows(/open this one yourself: (\S+)/))[1]!;
    await fetch(setup);
    await fetch(`${setup}deft`, { method: 'POST', body: JSON.stringify({ address: at.outside.deft.url }) });
    let wrong: string | null = null;
    await until(async () => { const state = await fetch(`${setup}state`).then((answer) => answer.json() as Promise<{ wrong: string | null }>, () => null); wrong ??= state?.wrong ?? null; return state === null || wrong !== null; }, 'it went on', 60_000);
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said().replace(/\s+/g, ' ')).toContain('Email could not fetch its parts from the internet');
    expect(wrong).toContain('Email could not fetch its parts from the internet');
    expect(readSettings(it.places).deft).toBe(at.outside.deft.url);
  }, 90_000);
});

describe('the key', () => {
  test('without it, or with another one, nothing is opened and nothing is lost. A copy of the right one helps', async () => {
    const it = await at.computer(), first = at.start(it);
    const { page } = await at.connect((await first.shows(OPEN))[1]!);
    await at.quit(first);
    const kept = `${it.places.key}.kept`, right = readFileSync(it.places.key);
    renameSync(it.places.key, kept);
    const none = at.start(it);
    await none.shows(/The key that opens your mail is missing\. It should lie here: .*master\.key Put your copy of it there under this name, then start Email again\. If you have a backup, you can type r to bring it back\./);
    expect(existsSync(it.places.key)).toBe(false);
    const second = at.start(it);
    expect(await second.ended).toBe(0);
    expect(second.said()).toContain('Email runs in another window, but it cannot go on');
    await at.quit(none);
    writeFileSync(it.places.key, `${Buffer.alloc(32, 7).toString('base64')}\n`);
    const other = at.start(it);
    await other.shows('This key does not open your mail:');
    await at.quit(other);
    writeFileSync(it.places.key, right);
    const again = at.start(it);
    await again.shows(OPEN);
    expect((await page.ask('me')).body.mailboxes).toHaveLength(1);
  }, 60_000);
});

describe('another Deft', () => {
  test('what belongs to the first one is kept, and comes back with it', async () => {
    const other = await startFakeDeft(), it = await at.computer(), one = at.start(it);
    try {
      const base = (await one.shows(OPEN))[1]!, { page } = await at.connect(base);
      const change = async (address: string, answers: [string, string][]) => { const before = one.said().length; const said = () => one.said().slice(before).replace(/\s+/g, ' ');
        one.type('d');
        for (const [words, answer] of [['Type the address of the other Deft', address], ...answers] as const) { await until(() => said().includes(words), `it did not ask: ${words}\n${one.said()}`); one.type(answer); }
        return said;
      };
      // What does not work changes nothing.
      const said = await change('http://127.0.0.1:1', []);
      await until(() => said().includes('does not answer. Is your Deft running, and can you open it in the browser? Nothing was changed.'));
      expect((await page.ask('me')).status).toBe(200);
      const left = await change(other.url, [['the same Deft as before', 'no'], ['begin anew there? What you have now is kept', 'no']]);
      await until(() => left().includes('Nothing was changed.'));
      expect((await page.ask('me')).status).toBe(200);
      const went = await change(other.url, [['the same Deft as before', 'no'], ['begin anew there? What you have now is kept', 'yes']]);
      await until(() => went().includes(`Your Deft is ${other.url} now.`));
      const there = await signIn(base);
      expect((await there.ask('me')).body).toMatchObject({ workspace: { url: other.url }, mailboxes: [] });
      const back = await change(at.outside.deft.url, [['with what you had there before', 'yes']]);
      await until(() => back().includes(`Your Deft is ${at.outside.deft.url} now.`));
      expect((await page.ask('me')).body.mailboxes).toHaveLength(1);
    } finally { await other.stop(); }
  }, 60_000);
  test('the same Deft at a new address: everything stays, and only the sign-in is new', async () => {
    at.outside.imap.add(letter('Paper samples', 'They have arrived.'));
    const moved = await startFakeDeft(), it = await at.computer(), one = at.start(it);
    try {
      const { page } = await at.connect((await one.shows(OPEN))[1]!);
      await until(async () => (await threads(page)).length === 1);
      const [mail] = await threads(page);
      await page.ask('addNote', { params: { id: mail!.id }, in: { key: crypto.randomUUID(), text: 'Too warm.', mentions: [] } });
      expect((await page.ask('makeTask', { params: { id: mail!.id }, in: { key: crypto.randomUUID(), title: 'Ask', text: '', project: 'pr_site', who: null, due: null } })).status).toBe(200);
      one.type('d');
      await one.shows('Type the address of the other Deft');
      one.type(moved.url);
      await one.shows('the same Deft as before');
      one.type('yes');
      await one.shows(`Your Deft is ${moved.url} now.`);
      // The old session is for the old address.
      expect((await page.ask('me')).status).toBe(401);
      await signIn(page.base, 'u_maya', page);
      await until(async () => (await threads(page)).length === 1);
      expect((await threads(page))[0]).toMatchObject({ subject: 'Paper samples', notes: 1, links: 1 });
      expect((await page.ask('links', { params: { id: mail!.id } })).body.links[0].url).toContain(moved.url);
    } finally { await moved.stop(); }
  }, 60_000);
});
