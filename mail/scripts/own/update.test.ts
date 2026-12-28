import { execFileSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { failing } from '../../test/help/disk.ts';
import { line, refs } from '../test/github.ts';
import { Ending, placesIn } from './places.ts';
import { fetchVersion, newestNumber, unpack } from './update.ts';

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
  const places = placesIn(join(path, 'home')), { root, version } = await fetchVersion(places, never, null);
  expect([readFileSync(join(root, 'web', 'a.ts'), 'utf8'), existsSync(join(root, '..', 'app')), existsSync(join(root, 'other.js')), version.stamp.length]).toEqual(['web', false, false, 16]);
});
test('a name that leads out of the folder is passed over', async () => {
  for (const folder of ['server', 'shared', 'web', 'scripts']) put(`mail/${folder}/a.ts`, folder);
  put('mail/package.json', '{}'); put('mail/server/bbbbbbbbbbbbbb.ts', 'out');
  const tar = pack('x/'), at = tar.indexOf('x/mail/server/bbbbbbbbbbbbbb.ts');
  tar.write('x/mail/../../../bbbbbbbbbbbb.ts', at, 'latin1');
  packed = gzipSync(tar);
  const { root } = await fetchVersion(placesIn(join(path, 'home', 'deep', 'er')), never, null);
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
    await expect(fetchVersion(places, never, null), size).rejects.toThrow('What came in is no version of Email.');
    expect(existsSync(places.fresh)).toBe(false);
  }
  packed = gzipSync(good);
  expect((await fetchVersion(places, never, null)).version.stamp).toHaveLength(16);
});
test('a disk that is full while it is unpacked leaves no half folder, and the words say it', async () => {
  for (const folder of ['server', 'shared', 'web', 'scripts']) put(`mail/${folder}/a.ts`, folder);
  put('mail/package.json', '{}');
  packed = gzipSync(pack());
  const places = placesIn(join(path, 'home')), real = fs.writeFileSync;
  let calls = 0;
  try {
    fs.writeFileSync = ((...args: Parameters<typeof real>) => { if (++calls === 3) throw failing('ENOSPC'); real(...args); }) as typeof real; syncBuiltinESMExports();
    await expect(fetchVersion(places, never, null)).rejects.toThrow('The disk is full. Make room on it, then try again. Email stays as it is.');
  } finally { fs.writeFileSync = real; syncBuiltinESMExports(); }
  expect([calls, existsSync(places.fresh)]).toEqual([3, false]);
});
test('it stops when Email ends', async () => {
  const end = new AbortController();
  server.removeAllListeners('request'); server.on('request', () => end.abort());
  await expect(fetchVersion(placesIn(join(path, 'home')), end.signal, null)).rejects.toThrow(Ending);
});
test('when nothing can be had, the words say so and nothing is left behind', async () => {
  const places = placesIn(join(path, 'home')), no = async (words: string) => { await expect(fetchVersion(places, never, null)).rejects.toThrow(words); expect(existsSync(join(places.home, 'new'))).toBe(false); };
  await no('The new version is not there right now. Try again later. Email stays as it is.');
  packed = Buffer.from('no archive');
  await no('could not be fetched');
  put('app/other.js', 'not ours');
  packed = gzipSync(pack());
  await no('There is no newer version. Email stays as it is.');
  process.env.DEFT_EMAIL_UPDATE = 'http://127.0.0.1:1/';
  await no('Is this computer on the internet?');
});

describe('at GitHub', () => {
  const real = globalThis.fetch;
  /** What was asked for, and what GitHub answers: to the question for the tags, and to the one for a packed folder. */
  let asked: string[], how: RequestInit | undefined, tags: () => Response, folder: () => Response;
  const tagged = (...names: string[]) => () => new Response(refs(...names.map((name) => `refs/tags/${name}`)));
  const LIST = 'https://github.com/Maneek21/deft-email.git/git-upload-pack', FOLDER = 'https://codeload.github.com/Maneek21/deft-email/tar.gz/refs/tags/mail-v';
  beforeEach(() => {
    delete process.env.DEFT_EMAIL_UPDATE;
    asked = []; tags = tagged('mail-v0.2.0'); folder = () => new Response('', { status: 404 });
    globalThis.fetch = (async (to: string, more?: RequestInit) => { asked.push(to); if (to !== LIST) return folder(); how = more; return tags(); }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = real; });
  const program = (number: string) => { for (const one of ['server', 'shared', 'web', 'scripts']) put(`mail/${one}/a.ts`, one); put('mail/package.json', JSON.stringify({ version: number })); return new Uint8Array(gzipSync(pack(`deft-email-mail-v${number}/`))); };

  test('the highest number is the newest, whatever stands first. A tag of the earlier app is none, and neither is anything that is not a plain number', async () => {
    tags = tagged('mail-v0.10.0', 'mail-v0.2.0', 'mail-v0.9.12', 'v1.9.0-preview.35', 'mail-v1.0.0-try', 'mail-v2', 'mail-v3.0', 'mail-v04.0.0', 'mail-v9.9.9/../../heads/main', 'mail-vmain', 'mail-v0.2.0^{}', 'mail-v');
    expect(await newestNumber(never)).toBe('0.10.0');
    expect(asked).toEqual([LIST]);
    // As git asks: only for these tags. Where many share a connection, GitHub's other list says "too often" to somebody who has asked once.
    expect([how!.method, new Headers(how!.headers).get('git-protocol'), how!.body]).toEqual(['POST', 'version=2', '0014command=ls-refs\n00010020ref-prefix refs/tags/mail-v\n0000']);
    // GitHub says more about a tag that has words of its own, and may send tags that nobody asked for.
    tags = () => new Response(`${refs('refs/heads/main', 'refs/tags/mail-v0.3.0').slice(0, -4)}${line(`${'a'.repeat(40)} refs/tags/mail-v0.4.0 peeled:${'b'.repeat(40)}\n`)}0000`);
    expect(await newestNumber(never)).toBe('0.4.0');
  });
  test('exactly the folder of that tag is asked for, and it is taken when it says the same number', async () => {
    const bytes = program('0.2.0'), places = placesIn(join(path, 'home'));
    folder = () => new Response(bytes);
    const { root } = await fetchVersion(places, never, await newestNumber(never));
    expect([asked, readFileSync(join(root, 'web', 'a.ts'), 'utf8')]).toEqual([[LIST, `${FOLDER}0.2.0`], 'web']);
    rmSync(root, { recursive: true });
    await expect(fetchVersion(places, never, '0.3.0')).rejects.toThrow('What came in is no version of Email. Email stays as it is.');
    expect(existsSync(places.fresh)).toBe(false);
  });
  test('no version yet, a limit, another answer than one of GitHub: each has words of its own', async () => {
    const no = async (answer: () => Response, words: string) => { tags = answer; await expect(newestNumber(never)).rejects.toThrow(`${words} Email stays as it is.`); };
    const LIMIT = 'GitHub was asked too often from this internet connection, and gives no answer for now. Try again in an hour.', AWAY = 'The new version is not there right now. Try again later.';
    await no(tagged(), 'There is no version of Email to fetch yet.');
    await no(tagged('v1.9.0-preview.35'), 'There is no version of Email to fetch yet.');
    await no(() => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }), LIMIT);
    await no(() => new Response('', { status: 403, headers: { 'retry-after': '60' } }), LIMIT);
    await no(() => new Response('', { status: 429 }), LIMIT);
    await no(() => new Response('', { status: 403 }), AWAY);
    await no(() => new Response('', { status: 503 }), AWAY);
    // Something else, and an answer that was cut: a list that is not whole could hide the newest one.
    const whole = refs('refs/tags/mail-v0.1.0', 'refs/tags/mail-v0.2.0');
    for (const odd of ['<html>Sign in to this network</html>', '{"message":"?"}', 'null', '', '0000'.slice(1), whole.slice(0, -4), whole.slice(0, -20), whole.slice(4), `0001${whole}`, `0004${whole}`, 'fff0x', line('ERR access denied\n')]) await no(() => new Response(odd), 'The answer about new versions was not one of GitHub. Open any page in your browser: this network may want you to sign in first.');
    await no(() => { throw new TypeError('fetch failed'); }, 'The new version could not be fetched. Is this computer on the internet?');
  });
  test('half a folder is no version, wherever it was cut', async () => {
    const bytes = program('0.2.0'), places = placesIn(join(path, 'home'));
    for (const length of [0, 10, 200, bytes.length - 9, bytes.length - 1]) {
      folder = () => new Response(bytes.slice(0, length));
      await expect(fetchVersion(places, never, '0.2.0'), String(length)).rejects.toThrow('The new version could not be fetched whole. Try again later. Email stays as it is.');
      expect(existsSync(places.fresh)).toBe(false);
    }
  });
  test('a place of one\'s own for new versions (DEFT_EMAIL_UPDATE) is asked, and GitHub is not', async () => {
    process.env.DEFT_EMAIL_UPDATE = 'https://files.example/email.tar.gz';
    const bytes = program('0.2.0');
    folder = () => new Response(bytes);
    expect(await newestNumber(never)).toBe(null);
    await fetchVersion(placesIn(join(path, 'home')), never, null);
    expect(asked).toEqual(['https://files.example/email.tar.gz']);
  });
});
