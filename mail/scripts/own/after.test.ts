/** The end, and what goes on after it, with the real start command: the window is closed or killed, q comes in the middle of something, the computer starts it. Nothing here needs the internet. */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Page } from '../../test/help/server.ts';
import { putTogether, root, until, windows, type Computer, type Started } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { entryOf } from './login.ts';
import { takeLock } from './places.ts';
import { readSettings, saveSettings } from './settings.ts';

const at = desk();

describe('the end, and what goes on after it', () => {
  /** A mail that leaves at this moment. The mail server takes it slowly. */
  const leaving = async (page: Page, mailbox: string) => {
    await page.ask('settings', { in: { undoSeconds: 5 } });
    const draft = (await page.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject: 'On its way', html: '<p>Hello.</p>' } })).body;
    at.outside.smtp.plan = { slowMs: 400 };
    const heard = at.outside.smtp.heard.length;
    expect((await page.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID() } })).status).toBe(200);
    await until(() => at.outside.smtp.heard.slice(heard).some((line) => line.startsWith('MAIL')), 'it did not leave', 15_000);
  };
  const state = async (page: Page) => ((await page.ask('outgoing')).body.outgoing as { state: string }[]).map((one) => one.state);
  test('a mail that is leaving is finished when the window is closed', async () => {
    const it = await at.computer(), one = at.start(it), { page, mailbox } = await at.connect((await one.shows(OPEN))[1]!);
    await leaving(page, mailbox);
    // On Windows no signal can be sent to a window of another program. There the letter q does the same.
    if (windows) one.type('q'); else process.kill(one.process.pid!, 'SIGHUP');
    expect(await one.ended).toBe(0);
    expect(at.outside.smtp.taken).toHaveLength(1);
    const again = at.start(it);
    await again.shows(OPEN);
    await until(async () => (await state(page)).every((one) => one === 'accepted'));
    expect(at.outside.smtp.taken).toHaveLength(1);
  }, 120_000);
  test('also when the window is gone at once and says nothing', async () => {
    const it = await at.computer(), one = at.start(it), { page, mailbox } = await at.connect((await one.shows(OPEN))[1]!);
    await leaving(page, mailbox);
    if (windows) execFileSync('taskkill', ['/pid', String(one.process.pid), '/t', '/f']); else one.process.kill('SIGKILL');
    await one.ended;
    const again = at.start(it);
    await again.shows(OPEN, 40_000);
    await until(async () => { const now = await state(page); return now.every((one) => one === 'accepted' || one === 'unsure'); });
    // Finished or kept as a question, and in no case sent twice.
    expect(at.outside.smtp.taken.length).toBeLessThanOrEqual(1);
  }, 120_000);
  test.runIf(windows)('a window that is closed with the mouse: the mail that is leaving is finished', async () => {
    const it = await at.computer(), one = at.start(it), { page, mailbox } = await at.connect((await one.shows(OPEN))[1]!);
    await at.quit(one);
    // Now in a window of its own, as a double click opens it.
    const shell = spawn('cmd.exe', ['/d', '/s', '/c', `start "Email" "${join(root, 'Start Email.cmd')}"`], { env: it.env, windowsVerbatimArguments: true, stdio: 'ignore' });
    await new Promise((done) => shell.once('exit', done));
    await until(async () => (await page.ask('me').catch(() => null))?.status === 200, 'it did not start', 30_000);
    await leaving(page, mailbox);
    // WM_CLOSE is what the cross in the corner sends.
    const found = execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'; $h = [W.U]::FindWindow([NullString]::Value, 'Email'); if ($h -ne [IntPtr]::Zero) { [W.U]::PostMessage($h, 16, [IntPtr]::Zero, [IntPtr]::Zero) } else { 'no window' }`], { encoding: 'utf8' });
    expect(found.trim()).toBe('True');
    await until(async () => fetch(page.base).then(() => false, () => true), 'it did not stop', 30_000);
    await until(() => at.outside.smtp.taken.length === 1, 'the mail was not finished');
    const again = at.start(it);
    await again.shows(OPEN, 40_000);
    await until(async () => (await state(page)).every((one) => one === 'accepted'));
    expect(at.outside.smtp.taken).toHaveLength(1);
  }, 120_000);
  test('a window that was killed, and a server that hangs: the next start says what it waits for, and goes on at the same address', async () => {
    const hangs = await putTogether(at.outside, { name: 'hangs', change: (put) => put('server/main.ts', 'stop: () => stopped ??= (async () => {', 'stop: () => stopped ??= (async () => { await new Promise(() => {});') });
    const it = await at.computer('hangs-at-the-end', { made: hangs }), one = at.from(hangs, it), base = (await one.shows(OPEN))[1]!;
    if (windows) execFileSync('taskkill', ['/pid', String(one.process.pid), '/t', '/f']); else one.process.kill('SIGKILL');
    await one.ended;
    const killed = Date.now(), again = at.from(hangs, it);
    if (!windows) await again.shows('The Email from before is still finishing its work, a mail perhaps. This one goes on when that is done.');
    expect((await again.shows(OPEN, 40_000))[1]).toBe(base);
    // It ended itself: nobody else was there to do it.
    if (!windows) expect(Date.now() - killed).toBeGreaterThan(15_000);
    expect(readSettings(it.places).ports).toHaveLength(1);
    // Nobody waits for it once more.
    const server = serverOf(it);
    if (windows) execFileSync('taskkill', ['/pid', String(again.process.pid), '/t', '/f']); else { again.process.kill('SIGKILL'); process.kill(server, 'SIGKILL'); }
    await again.ended;
  }, 120_000);
  test('started again while the one before is still ending: it waits for that, and goes on at the same address', async () => {
    const slow = await putTogether(at.outside, { name: 'ends slowly', change: (put) => put('server/main.ts', 'stop: () => stopped ??= (async () => {', 'stop: () => stopped ??= (async () => { await new Promise((done) => setTimeout(done, 4000));') });
    const it = await at.computer(undefined, { made: slow }), one = at.from(slow, it), base = (await one.shows(OPEN))[1]!;
    one.type('q');
    await one.shows('Email stops.');
    const two = at.from(slow, it);
    expect((await two.shows(OPEN))[1]).toBe(base);
    expect(await one.ended).toBe(0);
  }, 120_000);
  test('a server that falls while a question stands does not wait for the answer', async () => {
    const it = await at.computer('falls-at-a-question'), one = at.start(it), base = (await one.shows(OPEN))[1]!;
    await one.talk([/^/, 's']);
    await one.shows('Should Email start with your computer?');
    process.kill(serverOf(it), 'SIGKILL');
    await one.shows('Email stopped by itself. It is started again.');
    await one.shows('Nothing was changed.');
    await until(async () => (await fetch(base).catch(() => null))?.ok, 'it did not come back', 30_000);
  }, 120_000);
  test('a server that ends by itself is started again', async () => {
    const it = await at.computer('ends-by-itself'), one = at.start(it), base = (await one.shows(OPEN))[1]!;
    const pid = serverOf(it);
    process.kill(pid, 'SIGKILL');
    await one.shows('Email stopped by itself. It is started again.');
    await until(async () => (await fetch(base).catch(() => null))?.ok, 'it did not come back', 30_000);
    expect(serverOf(it)).not.toBe(pid);
  }, 120_000);
  test('a disk for backups that is not there is said, and the mail works all the same', async () => {
    const it = await at.computer();
    await saveSettings(it.places, { ...readSettings(it.places), backups: join(at.outside.path, 'pulled out') });
    const one = at.start(it);
    await one.shows(/The disk with your backups is not connected.*pulled out/);
    await one.shows(OPEN);
    expect(existsSync(join(at.outside.path, 'pulled out'))).toBe(false);
  }, 120_000);
});
/** The process of the server, by the folder it works in. */
function serverOf(it: Computer): number {
  const mark = basename(it.user), all = windows ? execFileSync('powershell', ['-NoProfile', '-Command', "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: 'utf8' }) : execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' });
  const line = all.split('\n').find((one) => one.includes(mark) && one.includes('serve.ts'));
  if (!line) throw new Error(`no server for ${mark} in\n${all}`);
  return Number(line.trim().split(' ')[0]);
}

describe('q in the middle of something', () => {
  /** Email has ended, nobody of ours works any more, and no change is left open. */
  const isOver = async (it: Computer, one: Started, ms = 15_000) => {
    one.type('q');
    expect(await Promise.race([one.ended, new Promise((done) => setTimeout(done, ms, 'it did not end').unref())])).toBe(0);
    for (const lock of [it.places.lock, it.places.busy]) { const free = takeLock(lock); expect(free).not.toBe(null); free!(); }
    expect(existsSync(it.places.running)).toBe(false);
  };
  test('at the very first page', async () => {
    const it = await at.computer(undefined, { is: 'new' }), one = at.start(it);
    await one.shows('open this one yourself');
    await isOver(it, one);
  });
  test('while the server is just starting', async () => {
    const slow = await putTogether(at.outside, { name: 'slow', change: (put) => put('server/main.ts', 'backup.start();', 'await new Promise((done) => setTimeout(done, 3000));\n    backup.start();') });
    const it = await at.computer(undefined, { made: slow }), one = at.from(slow, it);
    await until(() => { const free = existsSync(it.places.busy) ? takeLock(it.places.busy) : null; free?.(); return existsSync(it.places.busy) && !free; }, 'the server was not begun');
    await isOver(it, one);
    expect(one.said()).not.toContain('Open Email here');
  }, 120_000);
  test('in a second window that has not got its turn: the first one can still be asked where it is', async () => {
    const it = await at.computer(), one = at.start(it), base = (await one.shows(OPEN))[1]!, note = readFileSync(it.places.running, 'utf8');
    // The first one does not answer for a moment, so the second one goes on asking.
    writeFileSync(it.places.running, JSON.stringify({ port: 1, control: 'x' }));
    const two = at.start(it);
    await new Promise((done) => setTimeout(done, 1500));
    two.type('q');
    expect(await two.ended).toBe(0);
    expect(existsSync(it.places.running)).toBe(true);
    writeFileSync(it.places.running, note);
    const three = at.start(it);
    expect([await three.ended, three.said().includes(`Email is running already. Open it here: ${base}`)]).toEqual([0, true]);
  }, 120_000);
  test('at a question: no answer changes nothing', async () => {
    const it = await at.computer(), one = at.start(it), entry = entryOf(it.places.starter, { env: it.env, user: it.user }).path;
    await one.shows(OPEN);
    await one.talk([/^/, 's'], ['Should Email start with your computer? It does not now.', 'yes'], ['Email starts by itself from now on', 's'], ['It does now.', '']);
    await one.shows('Nothing was changed.');
    await one.talk([/^/, 's'], ['It does now.', 'q']);
    expect(await one.ended).toBe(0);
    expect(existsSync(entry)).toBe(true);
    rmSync(entry);
  }, 120_000);
  test('while a backup is brought back: that is finished first, and the next start has it', async () => {
    const it = await at.computer(), one = at.start(it), { page } = await at.connect((await one.shows(OPEN))[1]!);
    await one.talk([/^/, 'b'], ['type its folder', ''], [/^/, 'r'], ['type its folder', it.places.backups], ['Bring it back?', 'yes']);
    await until(() => existsSync(it.places.change), 'it did not begin');
    await isOver(it, one, 30_000);
    expect([existsSync(it.places.change), existsSync(it.places.next)]).toEqual([false, false]);
    const again = at.start(it);
    await again.shows(OPEN);
    expect(again.said()).not.toContain('cut off');
    // After a backup everybody signs in anew. So it is really the one that came back.
    expect((await page.ask('me')).status).toBe(401);
    expect(await at.waits(page)).toEqual([]);
  }, 120_000);
});

test('it starts with the computer when it is asked to, without opening a page, and the letter s ends that', async () => {
  const it = await at.computer(), one = at.start(it);
  const base = (await one.shows(OPEN))[1]!;
  one.type('s');
  await one.shows('Should Email start with your computer? It does not now.');
  one.type('yes');
  await one.shows('Email starts by itself from now on');
  await at.quit(one);
  const entry = entryOf(it.places.starter, { env: it.env, user: it.user });
  // As the system does it when the person signs in.
  if (process.platform === 'win32') spawn('cmd.exe', ['/d', '/s', '/c', `""${entry.path}""`], { env: it.env, windowsVerbatimArguments: true, stdio: 'ignore' });
  else if (process.platform === 'darwin') { execFileSync('plutil', ['-lint', entry.path]); const { ProgramArguments: [program, ...args] } = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', entry.path], { encoding: 'utf8' })) as { ProgramArguments: [string, ...string[]] }; spawn(program, args, { env: it.env, stdio: 'ignore' }); }
  else spawn('sh', ['-c', /^Exec=(.*)$/m.exec(entry.text)![1]!.replace(/\\\\/g, '\\').replace(/%%/g, '%')], { env: it.env, stdio: 'ignore' });
  await until(async () => (await fetch(base).catch(() => null))?.ok, 'it did not start', 30_000);
  const other = at.start(it);
  if (windows) {
    // It has a window of its own there.
    expect(await other.ended).toBe(0);
    expect(other.said()).toContain('Email is running already.');
    at.open.push(at.start(it, 'backup'));
  } else await other.shows('Email was started with your computer, without a window. From now on it runs in this one. Closing this window stops Email until the next start of the computer.');
  // The one that was started takes its place, and all the letters work there.
  const window = windows ? at.open.at(-1)! : other;
  expect((await window.shows(OPEN, 40_000))[1]).toBe(base);
  if (windows) await window.talk(['type its folder', '']);
  await window.talk([/^/, 'b'], ['type its folder', ''], [/^/, 's'], ['It does now.', 'no']);
  await window.shows('Email starts only when you start it.');
  expect(existsSync(entry.path)).toBe(false);
}, 120_000);

test('several people on one computer start it at the same moment, and each gets an address of their own', async () => {
  const people = await Promise.all(['ana', 'bo', 'cy'].map((name) => at.computer(name)));
  for (const { places } of people) await saveSettings(places, { ...readSettings(places), port: null });
  const all = people.map((it) => at.start(it));
  const addresses = await Promise.all(all.map(async (one) => (await one.shows(OPEN, 40_000))[1]!));
  expect(new Set(addresses).size).toBe(3);
}, 120_000);
