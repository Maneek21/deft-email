/** Whole starts with the real start command, on a version that was put together before. So nothing here needs the internet. */
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { startFakeDeft } from '../../test/fake-deft/index.ts';
import { Page } from '../../test/help/server.ts';
import { Computer, computerWith, letter, putTogether, signIn, threads, until, windows, world, type Started, type World } from '../test/computer.ts';
import { entryOf } from './login.ts';
import { readSettings, saveSettings } from './places.ts';

const root = join(import.meta.dirname, '..', '..'), OPEN = /Open Email here: (http:\/\/localhost:\d+)/;
let outside: World, made: string;
const open: Started[] = [];
beforeAll(async () => {
  outside = await world();
  made = putTogether(outside);
}, 60_000);
afterAll(() => outside.stop());
afterEach(async () => { 
  await Promise.all(open.splice(0).map((one) => { one.type('q'); one.process.stdin!.end(); return one.ended; }));
  imapClean();
}, 30_000);
const imapClean = () => { for (const one of [...outside.imap.letters]) outside.imap.relabel(one, () => one.labels.clear()); outside.smtp.plan = {}; outside.smtp.taken.length = 0; };

let count = 0;
/** A computer where Email is put together and its Deft is known. */
const computer = (name = `né ू ${++count}`) => computerWith(outside, made, name);
const start = (it: Computer, ...words: string[]) => { const one = it.start(root, ...words); open.push(one); return one; };
const quit = async (one: Started) => { one.type('q'); expect(await one.ended).toBe(0); };
const connect = async (base: string, address = 'maya@home.example') => { const page = await signIn(base), answer = await page.ask('connect', { in: { kind: 'password', email: address, password: 'made up', servers: outside.servers } }); expect(answer.status).toBe(200); return { page, mailbox: answer.body.mailbox.id as string }; };

describe('what is missing is said in words', () => {
  const without = (more: NodeJS.ProcessEnv) => new Computer(outside, `bare ${++count}`, more);
  test('no Node', async () => {
    const it = without(windows ? { PATH: undefined, Path: 'C:\\Windows\\System32' } : { PATH: '/nowhere:/usr/bin:/bin' });
    // On some systems Node lies in the one folder that the shell cannot do without.
    if (!windows && ['/usr/bin/node', '/bin/node', '/usr/local/bin/node', '/opt/homebrew/bin/node'].some(existsSync)) return;
    // Where Node lies by itself is not to be changed from outside on Windows, so this looks for it at another place.
    const bare = join(outside.path, 'no node');
    mkdirSync(join(bare, 'scripts'), { recursive: true });
    for (const file of ['start.sh', 'Start Email.cmd', 'scripts/email.mjs']) writeFileSync(join(bare, file), readFileSync(join(root, file), 'utf8').replaceAll('%\\nodejs\\', '%\\nowhere\\'));
    const one = it.start(bare);
    open.push(one);
    await one.shows('Email needs Node.js, and this computer does not have it. Get the newest one marked LTS from https://nodejs.org');
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
  });
  test('a Node that is too old', async () => {
    const it = without({}), odd = join(outside.path, 'tomorrow');
    for (const file of ['start.sh', 'Start Email.cmd', 'scripts/email.mjs']) { mkdirSync(dirname(join(odd, file)), { recursive: true }); copyFileSync(join(root, file), join(odd, file)); }
    writeFileSync(join(odd, 'package.json'), '{ "engines": { "node": ">=99.1.0" } }');
    const one = it.start(odd);
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said()).toContain(`Email needs Node.js 99.1.0 or newer, and this computer has ${process.versions.node}.`);
  });
  test.runIf(windows)('a ZIP file that was not unpacked', async () => {
    const alone = join(outside.path, 'packed');
    mkdirSync(alone, { recursive: true });
    copyFileSync(join(root, 'Start Email.cmd'), join(alone, 'Start Email.cmd'));
    const one = without({}).start(alone);
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said()).toContain('Email is still packed in its ZIP file.');
  });
  test('no internet at the first start: the window and the page both say it, and what was given is kept', async () => {
    const proxies = Object.fromEntries(Object.keys(process.env).filter((name) => /proxy/i.test(name)).map((name) => [name, undefined]));
    const it = without({ ...proxies, NODE_OPTIONS: `--import=${pathToFileURL(join(root, 'scripts', 'test', 'offline.mjs')).href}` }), one = start(it);
    const setup = (await one.shows(/open this one yourself: (\S+)/))[1]!;
    await fetch(setup);
    await fetch(`${setup}deft`, { method: 'POST', body: JSON.stringify({ address: outside.deft.url }) });
    let wrong: string | null = null;
    await until(async () => { const state = await fetch(`${setup}state`).then((answer) => answer.json() as Promise<{ wrong: string | null }>, () => null); wrong ??= state?.wrong ?? null; return state === null || wrong !== null; }, 'it went on', 60_000);
    one.process.stdin!.end('\n');
    expect(await one.ended).toBe(1);
    expect(one.said().replace(/\s+/g, ' ')).toContain('Email could not fetch its parts from the internet');
    expect(wrong).toContain('Email could not fetch its parts from the internet');
    expect(readSettings(it.places).deft).toBe(outside.deft.url);
  }, 90_000);
});

describe('the key', () => {
  test('without it, or with another one, nothing is opened and nothing is lost. A copy of the right one helps', async () => {
    const it = await computer(), first = start(it);
    const { page } = await connect((await first.shows(OPEN))[1]!);
    await quit(first);
    const kept = `${it.places.key}.kept`, right = readFileSync(it.places.key);
    renameSync(it.places.key, kept);
    const none = start(it);
    await none.shows(/The key that opens your mail is missing\. It should lie here: .*master\.key Put your copy of it there under this name, then start Email again\. If you have a backup, you can type r to bring it back\./);
    expect(existsSync(it.places.key)).toBe(false);
    const second = start(it);
    expect(await second.ended).toBe(0);
    expect(second.said()).toContain('Email runs in another window, but it cannot go on');
    await quit(none);
    writeFileSync(it.places.key, `${Buffer.alloc(32, 7).toString('base64')}\n`);
    const other = start(it);
    await other.shows('This key does not open your mail:');
    await quit(other);
    writeFileSync(it.places.key, right);
    const again = start(it);
    await again.shows(OPEN);
    expect((await page.ask('me')).body.mailboxes).toHaveLength(1);
  }, 60_000);
});

describe('another Deft', () => {
  test('what belongs to the first one is kept, and comes back with it', async () => {
    const other = await startFakeDeft(), it = await computer(), one = start(it);
    try {
      const base = (await one.shows(OPEN))[1]!, { page } = await connect(base);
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
      const back = await change(outside.deft.url, [['with what you had there before', 'yes']]);
      await until(() => back().includes(`Your Deft is ${outside.deft.url} now.`));
      expect((await page.ask('me')).body.mailboxes).toHaveLength(1);
    } finally { await other.stop(); }
  }, 60_000);
  test('the same Deft at a new address: everything stays, and only the sign-in is new', async () => {
    outside.imap.add(letter('Paper samples', 'They have arrived.'));
    const moved = await startFakeDeft(), it = await computer(), one = start(it);
    try {
      const { page } = await connect((await one.shows(OPEN))[1]!);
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

describe('the end, and what goes on after it', () => {
  /** A mail that leaves at this moment. The mail server takes it slowly. */
  const leaving = async (page: Page, mailbox: string) => {
    await page.ask('settings', { in: { undoSeconds: 5 } });
    const draft = (await page.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject: 'On its way', html: '<p>Hello.</p>' } })).body;
    outside.smtp.plan = { slowMs: 400 };
    const heard = outside.smtp.heard.length;
    expect((await page.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID() } })).status).toBe(200);
    await until(() => outside.smtp.heard.slice(heard).some((line) => line.startsWith('MAIL')), 'it did not leave', 15_000);
  };
  const state = async (page: Page) => ((await page.ask('outgoing')).body.outgoing as { state: string }[]).map((one) => one.state);
  test('a mail that is leaving is finished when the window is closed', async () => {
    const it = await computer(), one = start(it), { page, mailbox } = await connect((await one.shows(OPEN))[1]!);
    await leaving(page, mailbox);
    // On Windows no signal can be sent to a window of another program. There the letter q does the same.
    if (windows) one.type('q'); else process.kill(one.process.pid!, 'SIGHUP');
    expect(await one.ended).toBe(0);
    expect(outside.smtp.taken).toHaveLength(1);
    const again = start(it);
    await again.shows(OPEN);
    await until(async () => (await state(page)).every((one) => one === 'accepted'));
    expect(outside.smtp.taken).toHaveLength(1);
  }, 60_000);
  test('also when the window is gone at once and says nothing', async () => {
    const it = await computer(), one = start(it), { page, mailbox } = await connect((await one.shows(OPEN))[1]!);
    await leaving(page, mailbox);
    if (windows) execFileSync('taskkill', ['/pid', String(one.process.pid), '/t', '/f']); else one.process.kill('SIGKILL');
    await one.ended;
    const again = start(it);
    await again.shows(OPEN, 40_000);
    await until(async () => { const now = await state(page); return now.every((one) => one === 'accepted' || one === 'unsure'); });
    // Finished or kept as a question, and in no case sent twice.
    expect(outside.smtp.taken.length).toBeLessThanOrEqual(1);
  }, 90_000);
  test.runIf(windows)('a window that is closed with the mouse: the mail that is leaving is finished', async () => {
    const it = await computer(), one = start(it), { page, mailbox } = await connect((await one.shows(OPEN))[1]!);
    await quit(one);
    // Now in a window of its own, as a double click opens it.
    const shell = spawn('cmd.exe', ['/d', '/s', '/c', `start "Email" "${join(root, 'Start Email.cmd')}"`], { env: it.env, windowsVerbatimArguments: true, stdio: 'ignore' });
    await new Promise((done) => shell.once('exit', done));
    await until(async () => (await page.ask('me').catch(() => null))?.status === 200, 'it did not start', 30_000);
    await leaving(page, mailbox);
    // WM_CLOSE is what the cross in the corner sends.
    const found = execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'; $h = [W.U]::FindWindow([NullString]::Value, 'Email'); if ($h -ne [IntPtr]::Zero) { [W.U]::PostMessage($h, 16, [IntPtr]::Zero, [IntPtr]::Zero) } else { 'no window' }`], { encoding: 'utf8' });
    expect(found.trim()).toBe('True');
    await until(async () => fetch(page.base).then(() => false, () => true), 'it did not stop', 30_000);
    await until(() => outside.smtp.taken.length === 1, 'the mail was not finished');
    const again = start(it);
    await again.shows(OPEN, 40_000);
    await until(async () => (await state(page)).every((one) => one === 'accepted'));
    expect(outside.smtp.taken).toHaveLength(1);
  }, 90_000);
  test('a server that ends by itself is started again', async () => {
    const it = await computer('ends-by-itself'), one = start(it), base = (await one.shows(OPEN))[1]!;
    const pid = serverOf(it);
    process.kill(pid, 'SIGKILL');
    await one.shows('Email stopped by itself. It is started again.');
    await until(async () => (await fetch(base).catch(() => null))?.ok, 'it did not come back', 30_000);
    expect(serverOf(it)).not.toBe(pid);
  }, 60_000);
  test('a disk for backups that is not there is said, and the mail works all the same', async () => {
    const it = await computer();
    await saveSettings(it.places, { ...readSettings(it.places), backups: join(outside.path, 'pulled out') });
    const one = start(it);
    await one.shows(/The disk with your backups is not connected.*pulled out/);
    await one.shows(OPEN);
    expect(existsSync(join(outside.path, 'pulled out'))).toBe(false);
  }, 60_000);
});
/** The process of the server, by the folder it works in. */
function serverOf(it: Computer): number {
  const mark = basename(it.user), all = windows ? execFileSync('powershell', ['-NoProfile', '-Command', "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: 'utf8' }) : execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' });
  const line = all.split('\n').find((one) => one.includes(mark) && one.includes('serve.ts'));
  if (!line) throw new Error(`no server for ${mark} in\n${all}`);
  return Number(line.trim().split(' ')[0]);
}

test('it starts with the computer when it is asked to, without opening a page, and the letter s ends that', async () => {
  const it = await computer(), one = start(it);
  const base = (await one.shows(OPEN))[1]!;
  one.type('s');
  await one.shows('Should Email start with your computer? It does not now.');
  one.type('yes');
  await one.shows('Email starts by itself from now on');
  await quit(one);
  const entry = entryOf(it.places.starter, { env: it.env, user: it.user });
  // As the system does it when the person signs in.
  if (process.platform === 'win32') spawn('cmd.exe', ['/d', '/s', '/c', `""${entry.path}""`], { env: it.env, windowsVerbatimArguments: true, stdio: 'ignore' });
  else if (process.platform === 'darwin') { execFileSync('plutil', ['-lint', entry.path]); const { ProgramArguments: [program, ...args] } = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', entry.path], { encoding: 'utf8' })) as { ProgramArguments: [string, ...string[]] }; spawn(program, args, { env: it.env, stdio: 'ignore' }); }
  else spawn('sh', ['-c', /^Exec=(.*)$/m.exec(entry.text)![1]!.replace(/\\\\/g, '\\').replace(/%%/g, '%')], { env: it.env, stdio: 'ignore' });
  await until(async () => (await fetch(base).catch(() => null))?.ok, 'it did not start', 30_000);
  // It has no window that can be typed into, so the window that asks for something takes its place.
  const other = start(it, 'backup');
  await other.shows(OPEN, 40_000);
  await other.shows('type its folder');
  other.type('');
  other.type('s');
  await other.shows('It does now.');
  other.type('no');
  await other.shows('Email starts only when you start it.');
  expect(existsSync(entry.path)).toBe(false);
}, 90_000);

test('several people on one computer start it at the same moment, and each gets an address of their own', async () => {
  const all = (await Promise.all(['ana', 'bo', 'cy'].map((name) => computer(name)))).map((it) => start(it));
  const addresses = await Promise.all(all.map(async (one) => (await one.shows(OPEN, 40_000))[1]!));
  expect(new Set(addresses).size).toBe(3);
}, 60_000);
