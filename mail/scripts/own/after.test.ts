/** What happens after the start, with the real start command: the window is closed, the computer starts it, another version comes, a backup is brought back. Nothing here needs the internet. */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Page } from '../../test/help/server.ts';
import { Computer, install, putTogether, root, signIn, until, windows } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { entryOf } from './login.ts';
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
  }, 60_000);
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
  }, 90_000);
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
  }, 90_000);
  test('a server that ends by itself is started again', async () => {
    const it = await at.computer('ends-by-itself'), one = at.start(it), base = (await one.shows(OPEN))[1]!;
    const pid = serverOf(it);
    process.kill(pid, 'SIGKILL');
    await one.shows('Email stopped by itself. It is started again.');
    await until(async () => (await fetch(base).catch(() => null))?.ok, 'it did not come back', 30_000);
    expect(serverOf(it)).not.toBe(pid);
  }, 60_000);
  test('a disk for backups that is not there is said, and the mail works all the same', async () => {
    const it = await at.computer();
    await saveSettings(it.places, { ...readSettings(it.places), backups: join(at.outside.path, 'pulled out') });
    const one = at.start(it);
    await one.shows(/The disk with your backups is not connected.*pulled out/);
    await one.shows(OPEN);
    expect(existsSync(join(at.outside.path, 'pulled out'))).toBe(false);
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
  // It has no window that can be typed into, so the window that asks for something takes its place.
  const other = at.start(it, 'backup');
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
  const people = await Promise.all(['ana', 'bo', 'cy'].map((name) => at.computer(name)));
  for (const { places } of people) await saveSettings(places, { ...readSettings(places), port: null });
  const all = people.map((it) => at.start(it));
  const addresses = await Promise.all(all.map(async (one) => (await one.shows(OPEN, 40_000))[1]!));
  expect(new Set(addresses).size).toBe(3);
}, 60_000);

describe('another version', () => {
  /** A version that tells the store of a form of tomorrow, does something, and ends. */
  const broken = (name: string, before: string) => putTogether(at.outside, { name, change: (put) => {
    put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n");
    put('server/main.ts', 'backup.start();', `backup.start();\n    ${before}\n    if (config.port) throw new Error('this version is broken');`);
  } });
  /** A computer in use, with a mail that waits for tomorrow. */
  const inUse = async () => {
    const it = await at.computer(), one = at.start(it), { page, mailbox } = await at.connect((await one.shows(OPEN))[1]!);
    const draft = (await page.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject: 'Tomorrow', html: '<p>Hello.</p>' } })).body;
    expect((await page.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID(), at: Date.now() + 86_400_000 } })).status).toBe(200);
    await at.quit(one);
    const waits = async () => { if ((await page.ask('me')).status !== 200) await signIn(page.base, 'u_maya', page); return ((await page.ask('outgoing')).body.outgoing as { state: string; hold: string | null }[]).map((one) => [one.state, one.hold]); };
    return { it, waits };
  };
  const goesBack = async (it: Computer, folder: string) => { install(it, folder); const one = it.start(folder); at.open.push(one); await one.shows('The new version did not start, so Email went back to the one before.', 40_000); await one.shows(OPEN); return one; };
  test('one that changes the form of the data and does not start: the copy comes back, and what waited still waits', async () => {
    const { it, waits } = await inUse(), one = await goesBack(it, await broken('broken', ''));
    expect(await waits()).toEqual([['scheduled', null]]);
    expect(one.said()).not.toContain('on hold');
    await at.quit(one);
    // The same folder again: it is not tried a second time.
    const again = it.start(join(at.outside.path, 'broken'));
    at.open.push(again);
    await again.shows(OPEN);
    expect(again.said()).not.toContain('did not start');
  }, 90_000);
  test('one that has sent something before it ended: nobody knows what went, so nothing that waited goes by itself', async () => {
    const { it, waits } = await inUse(), one = await goesBack(it, await broken('sends', "store.db.prepare(\"UPDATE outgoing SET state = 'accepted'\").run();"));
    await one.shows('Mail that waited to go out is on hold now.');
    expect(await waits()).toEqual([['on-hold', 'restored']]);
  }, 90_000);
  test('when the data cannot be copied, the new one is not used', async () => {
    const it = await at.computer(), first = at.start(it);
    await first.shows(OPEN);
    await at.quit(first);
    const old = install(it, at.made, 'the-one-before');
    await saveSettings(it.places, { ...readSettings(it.places), version: old });
    writeFileSync(it.places.before, 'no folder can be here');
    const one = at.start(it);
    await one.shows('Your data could not be copied, so the new version is not used yet');
    await one.shows(OPEN);
    expect(readSettings(it.places).version).toBe(old);
    await at.quit(one);
    rmSync(it.places.before);
    const next = at.start(it);
    await next.shows('The new version is in use.');
    expect(readSettings(it.places)).toMatchObject({ version: expect.not.stringMatching(old), replaced: [old] });
  }, 90_000);
});

test('a backup that is damaged changes nothing', async () => {
  const from = await at.computer(), first = at.start(from);
  await at.connect((await first.shows(OPEN))[1]!);
  first.type('b');
  await first.shows(/The newest: \d/);
  await at.quit(first);
  const folder = join(from.places.backups, readdirSync(from.places.backups)[0]!), [name] = readdirSync(folder).filter((one) => one.endsWith('.backup')).sort().reverse(), bytes = readFileSync(join(folder, name!)), bad = join(at.outside.path, 'bad.backup');
  // Its beginning is whole, so the key opens it.
  bytes.fill(1, bytes.length - 4096 * 3, bytes.length - 4096);
  writeFileSync(bad, bytes);
  const it = await at.computer(), one = at.start(it), { page } = await at.connect((await one.shows(OPEN))[1]!);
  one.type('r');
  await one.shows('type its folder');
  one.type(bad);
  await one.shows('Bring it back?');
  one.type('yes');
  await one.shows('Where is your copy of the key?');
  one.type(from.places.key);
  await one.shows(/This backup is damaged\..*What you have here is as it was\./, 30_000);
  await until(async () => (await page.ask('me').catch(() => null))?.status === 200, 'it did not come back', 30_000);
  expect((await page.ask('me')).body.mailboxes).toHaveLength(1);
}, 90_000);
