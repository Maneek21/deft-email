import { execFileSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { failing } from '../../test/help/disk.ts';
import { Ending, placesIn } from './places.ts';
import { fetchNewest, unpack } from './update.ts';

const never = new AbortController().signal;
let path: string, packed: Buffer | null, server: Server;
const git = (...args: string[]) => execFileSync('git', ['-C', join(path, 'repo'), '-c', 'core.longpaths=true', '-c', 'user.name=Test', '-c', 'user.email=test@home.example', ...args], { maxBuffer: 50_000_000 });
const put = (name: string, words: string) => { const file = join(path, 'repo', name); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, words); };
beforeEach(async () => {
  path = mkdtempSync(join(tmpdir(), 'deft é ू '));
  packed = null;
  server = createServer((_, to) => { if (packed) to.end(packed); else to.writeHead(404).end(); });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  process.env.DEFT_EMAIL_UPDATE = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterEach(() => { delete process.env.DEFT_EMAIL_UPDATE; server.close(); server.closeAllConnections(); rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
/** The files as GitHub packs them: `git archive`, with everything in one folder. */
const pack = (prefix = 'deft-email-main/') => { mkdirSync(join(path, 'repo'), { recursive: true }); git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty'); return git('archive', '--format=tar', `--prefix=${prefix}`, 'HEAD'); };
const long = `mail/server/${'a-folder-with-a-long-name/'.repeat(8)}${'a-file-with-a-long-name-'.repeat(4)}é.ts`;

test('the files come out as they went in, also with long names', () => {
  put('README.md', 'Hello'); put('mail/empty.ts', ''); put(long, 'x'.repeat(700));
  expect(Object.fromEntries([...unpack(pack())].map(({ name, bytes }) => [name, bytes.length]))).toEqual({ 'deft-email-main/README.md': 5, 'deft-email-main/mail/empty.ts': 0, [`deft-email-main/${long}`]: 700 });
});
test('only what belongs to Email is taken, and it says which version it is', async () => {
  for (const folder of ['server', 'shared', 'web', 'scripts']) put(`mail/${folder}/a.ts`, folder);
  put('mail/package.json', '{}'); put('app/other.js', 'not ours'); put(long, 'x');
  packed = gzipSync(pack());
  const places = placesIn(join(path, 'home')), { root, version } = await fetchNewest(places, never);
  expect([readFileSync(join(root, 'web', 'a.ts'), 'utf8'), existsSync(join(root, '..', 'app')), existsSync(join(root, 'other.js')), version.stamp.length]).toEqual(['web', false, false, 16]);
});
test('a name that leads out of the folder is passed over', async () => {
  for (const folder of ['server', 'shared', 'web', 'scripts']) put(`mail/${folder}/a.ts`, folder);
  put('mail/package.json', '{}'); put('mail/server/bbbbbbbbbbbbbb.ts', 'out');
  const tar = pack('x/'), at = tar.indexOf('x/mail/server/bbbbbbbbbbbbbb.ts');
  tar.write('x/mail/../../../bbbbbbbbbbbb.ts', at, 'latin1');
  packed = gzipSync(tar);
  const { root } = await fetchNewest(placesIn(join(path, 'home', 'deep', 'er')), never);
  for (const place of [root, join(root, '..'), join(root, '..', '..'), join(root, '..', '..', '..')]) expect(existsSync(join(place, 'bbbbbbbbbbbb.ts'))).toBe(false);
});
test('a size inside that is wrong is refused, and no half folder stays', async () => {
  for (const folder of ['server', 'shared', 'web', 'scripts']) put(`mail/${folder}/a.ts`, folder);
  put('mail/package.json', '{}');
  const good = pack('x/'), at = good.indexOf('x/mail/web/a.ts') + 124, places = placesIn(join(path, 'home'));
  for (const size of ['00000000009', '7777777777z', '-0000000001', '0x000000010', '77777777777']) {
    const tar = Buffer.from(good);
    tar.write(size, at, 'latin1');
    packed = gzipSync(tar);
    await expect(fetchNewest(places, never), size).rejects.toThrow('What came in is no version of Email.');
    expect(existsSync(places.fresh)).toBe(false);
  }
  packed = gzipSync(good);
  expect((await fetchNewest(places, never)).version.stamp).toHaveLength(16);
});
test('a disk that is full while it is unpacked leaves no half folder, and the words say it', async () => {
  for (const folder of ['server', 'shared', 'web', 'scripts']) put(`mail/${folder}/a.ts`, folder);
  put('mail/package.json', '{}');
  packed = gzipSync(pack());
  const places = placesIn(join(path, 'home')), real = fs.writeFileSync;
  let calls = 0;
  try {
    fs.writeFileSync = ((...args: Parameters<typeof real>) => { if (++calls === 3) throw failing('ENOSPC'); real(...args); }) as typeof real; syncBuiltinESMExports();
    await expect(fetchNewest(places, never)).rejects.toThrow('The disk is full. Make room on it, then try again. Email stays as it is.');
  } finally { fs.writeFileSync = real; syncBuiltinESMExports(); }
  expect([calls, existsSync(places.fresh)]).toEqual([3, false]);
});
test('it stops when Email ends', async () => {
  const end = new AbortController();
  server.removeAllListeners('request'); server.on('request', () => end.abort());
  await expect(fetchNewest(placesIn(join(path, 'home')), end.signal)).rejects.toThrow(Ending);
});
test('when nothing can be had, the words say so and nothing is left behind', async () => {
  const places = placesIn(join(path, 'home')), no = async (words: string) => { await expect(fetchNewest(places, never)).rejects.toThrow(words); expect(existsSync(join(places.home, 'new'))).toBe(false); };
  await no('The new version is not there right now. Try again later. Email stays as it is.');
  packed = Buffer.from('no archive');
  await no('could not be fetched');
  put('app/other.js', 'not ours');
  packed = gzipSync(pack());
  await no('There is no newer version. Email stays as it is.');
  process.env.DEFT_EMAIL_UPDATE = 'http://127.0.0.1:1/';
  await no('Is this computer on the internet?');
});
