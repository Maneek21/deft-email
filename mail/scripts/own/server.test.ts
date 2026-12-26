import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { placesIn } from './places.ts';
import { addressOf, backupsOf, chooseDoor, FIRST_PORT, microsoftOf, serve } from './server.ts';
import { readSettings, saveSettings } from './settings.ts';

const open: Server[] = [];
const taken = (port: number, host = '127.0.0.1') => new Promise<number>((done, fail) => { const one = createServer().once('error', fail).listen(port, host, () => { open.push(one); done((one.address() as { port: number }).port); }); });
const free = async () => { const port = await taken(0); await new Promise((done) => open.pop()!.close(done)); return port; };
afterEach(async () => { for (const one of open.splice(0)) await new Promise((done) => one.close(done)); });

test('the address is a number. The name of this computer can lead somewhere else', () => { expect(addressOf(8790)).toBe('http://127.0.0.1:8790'); });
test('at the first start a door that is taken is passed by, and the next one is taken and kept', async () => {
  const first = await chooseDoor({ port: null, ports: [] });
  expect([first.port >= FIRST_PORT, first.keep, first.signOut]).toEqual([true, true, false]);
  await taken(first.port);
  expect((await chooseDoor({ port: null, ports: [] })).port).toBeGreaterThan(first.port);
});
test('the door of the last time is taken again, also when it comes free a moment later', async () => {
  const port = await taken(0);
  setTimeout(() => open.pop()?.close(), 700);
  expect(await chooseDoor({ port, ports: [port] })).toEqual({ port, keep: false, signOut: false });
});
test('when somebody else has it, another one is taken and kept, and whoever is signed in signs in anew', async () => {
  const port = await taken(0), door = await chooseDoor({ port, ports: [port] }, 300);
  expect([door.port !== port, door.keep, door.signOut]).toEqual([true, true, true]);
});
test('the first address is tried again at each start. What was written in the browser lies there', async () => {
  const [first, now] = [await free(), await free()];
  expect(await chooseDoor({ port: now, ports: [first, now] })).toEqual({ port: first, keep: true, signOut: true });
  await taken(first);
  expect(await chooseDoor({ port: now, ports: [first, now] })).toEqual({ port: now, keep: false, signOut: false });
});
test('of two addresses that are both free it is always the first one, and nobody has to sign in anew for it', async () => {
  const [first, second, third] = [await free(), await free(), await free()];
  for (let start = 0; start < 3; start++) expect(await chooseDoor({ port: first, ports: [first, second] })).toEqual({ port: first, keep: false, signOut: false });
  // What comes behind the one of the last time is not looked at.
  expect(await chooseDoor({ port: second, ports: [first, second, third] })).toEqual({ port: first, keep: true, signOut: true });
  await taken(first);
  expect(await chooseDoor({ port: third, ports: [first, second, third] })).toEqual({ port: second, keep: true, signOut: true });
  expect(await chooseDoor({ port: second, ports: [first, second, third] })).toEqual({ port: second, keep: false, signOut: false });
});
test('when the one of the last time is taken, one that Email had before comes before a new one', async () => {
  const [now, later] = [await taken(0), await free()];
  expect(await chooseDoor({ port: now, ports: [now, later] }, 300)).toEqual({ port: later, keep: true, signOut: true });
});
test('a door that nobody has, and that cannot be had all the same, is only passed by for today', async (it) => {
  // This one belongs to the system: below 1024 only its owner may listen. As the owner of the system nobody is refused.
  if (process.getuid?.() === 0 || process.platform === 'win32') return it.skip();
  const door = await chooseDoor({ port: 1, ports: [1] }, 300);
  expect([door.port !== 1, door.keep, door.signOut]).toEqual([true, false, false]);
});
test('the folder for backups has the name of the Deft and of this installation, and is made as soon as its disk is there', () => {
  const path = mkdtempSync(join(tmpdir(), 'deft é ू ')), disk = join(path, 'disk', 'Email backup'), places = placesIn(join(path, 'home'));
  try {
    const one = { deft: 'https://team.example', backups: disk, id: 'abc123' };
    expect([backupsOf(places, one), existsSync(join(path, 'disk'))]).toEqual([join(disk, 'team.example abc123'), false]);
    mkdirSync(disk, { recursive: true });
    for (const it of [one, { ...one, id: 'zzz999' }, { ...one, deft: 'https://other.example' }]) backupsOf(places, it);
    expect(readdirSync(disk).sort()).toEqual(['other.example abc123', 'team.example abc123', 'team.example zzz999']);
    expect([backupsOf(places, { ...one, backups: null }), readdirSync(places.backups)]).toEqual([join(places.backups, 'team.example abc123'), ['team.example abc123']]);
  } finally { rmSync(path, { recursive: true, force: true }); }
});
test('the id of the app at Microsoft is given once, and the server has it at every start from then on', async () => {
  const path = mkdtempSync(join(tmpdir(), 'deft é ू ')), places = placesIn(join(path, 'home')), folder = join(path, 'version'), own = join(folder, 'scripts', 'own'), heard = join(path, 'heard');
  try {
    for (const one of [places.home, own]) mkdirSync(one, { recursive: true });
    writeFileSync(join(folder, 'package.json'), '{"type":"module"}');
    writeFileSync(join(own, 'serve.ts'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(heard)}, process.env.DEFT_EMAIL_MICROSOFT_ID ?? 'nothing');\nprocess.send!({ is: 'ready' }, () => process.exit(0));\n`);
    const start = async () => { const one = serve(places, { stamp: 'one', folder }, { ...readSettings(places), deft: 'https://team.example', id: 'abc123' }, 1, () => {}); await one.ready; await one.ended; return readFileSync(heard, 'utf8'); };
    expect(await start()).toBe('');
    vi.stubEnv('DEFT_EMAIL_MICROSOFT_ID', ' 1111-2222 ');
    expect(await start()).toBe('1111-2222');
    await saveSettings(places, { ...readSettings(places), microsoft: microsoftOf(readSettings(places)) });
    vi.stubEnv('DEFT_EMAIL_MICROSOFT_ID', undefined);
    expect(await start()).toBe('1111-2222');
    vi.stubEnv('DEFT_EMAIL_MICROSOFT_ID', '3333-4444');
    expect(await start()).toBe('3333-4444');
  } finally { vi.unstubAllEnvs(); rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
