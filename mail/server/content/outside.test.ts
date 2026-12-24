import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import { createServer as createSecure } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { LIMITS } from './limits.ts';
import { isPublic, Pictures, pressOut, Refused, type Doors } from './outside.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const bomb = Buffer.from(png); bomb.writeUInt32BE(60_000, 16); bomb.writeUInt32BE(60_000, 20);
let server: Server, port: string, seen: { url: string; headers: Record<string, unknown>; method: string }[] = [];
const answers: Record<string, RequestListener> = {
  '/ok.png': (_ask, say) => { say.setHeader('set-cookie', 'a=b'); say.end(png); },
  '/wrong-type': (_ask, say) => { say.setHeader('content-type', 'text/html'); say.end(png); },
  '/html.png': (_ask, say) => { say.setHeader('content-type', 'image/png'); say.end('<html><script>alert(1)</script></html>'); },
  '/svg.png': (_ask, say) => { say.setHeader('content-type', 'image/svg+xml'); say.end('<svg xmlns="http://www.w3.org/2000/svg"/>'); },
  '/bomb.png': (_ask, say) => { say.end(bomb); },
  '/gzip.png': (_ask, say) => { say.setHeader('content-encoding', 'gzip'); say.end(gzipSync(png)); },
  '/zip-bomb': (_ask, say) => { say.setHeader('content-encoding', 'deflate'); say.end(deflateSync(Buffer.alloc(LIMITS.picture + 1000))); },
  '/big': (_ask, say) => { say.write(png); const more = Buffer.alloc(1024 * 1024); const go = () => { if (!say.destroyed) say.write(more, () => setImmediate(go)); }; go(); },
  '/says-big': (_ask, say) => { say.setHeader('content-length', String(LIMITS.picture + 1)); say.write(png); },
  '/gone': (_ask, say) => { say.statusCode = 404; say.end(); },
  '/cut': (_ask, say) => { say.setHeader('content-length', '5000'); say.write(png); setTimeout(() => say.destroy(), 20); },
  '/moved': (_ask, say) => { say.writeHead(302, { location: '/ok.png' }).end(); },
  '/moved-inside': (_ask, say) => { say.writeHead(302, { location: `http://inside.example:${port}/ok.png` }).end(); },
  '/moved-ip': (_ask, say) => { say.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end(); },
  '/moved-file': (_ask, say) => { say.writeHead(302, { location: 'file:///etc/passwd' }).end(); },
  '/round': (_ask, say) => { say.writeHead(302, { location: '/round' }).end(); },
};
beforeAll(async () => {
  server = createServer((ask, say) => { seen.push({ url: ask.url!, headers: ask.headers, method: ask.method! }); (answers[ask.url!] ?? answers['/gone']!)(ask, say); });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  port = String((server.address() as AddressInfo).port);
});
afterAll(() => { server.closeAllConnections(); server.close(); });

/** `pic.example` is our server and counts as public. `inside.example` leads to an address nobody may reach. */
let looked: string[] = [];
const doors = (): Partial<Doors> => ({
  ports: new Set(['', port]), allowed: (address) => address === '127.0.0.1' || isPublic(address),
  lookup: (host, done) => { looked.push(host); done(null, host === 'inside.example' ? [{ address: '10.0.0.5', family: 4 }] : host === 'both.example' ? [{ address: '127.0.0.1', family: 4 }, { address: '192.168.1.1', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]); },
});
const get = (path: string, host = 'pic.example') => new Pictures(doors()).get(`http://${host}:${port}${path}`);
const code = (promise: Promise<unknown>) => promise.then(() => 'fetched', (error: unknown) => error instanceof Refused ? error.code : String(error));

test('which addresses are public', () => {
  for (const address of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '127.255.255.254', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1', '192.88.99.1', '192.168.0.1', '198.18.0.1', '198.19.255.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.1.1.1', '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '::8.8.8.8', '64:ff9b::7f00:1', '64:ff9b:1::1', '100::1', 'fc00::1', 'fd12::1', 'fe80::1', 'fe80::1%eth0', 'fec0::1', 'ff02::1', '2001::1', '2001:10::1', '2001:db8::1', '2002:7f00:1::', '3fff::1', 'example', '', '1.2.3', '2130706433']) expect([address, isPublic(address)]).toEqual([address, false]);
  for (const address of ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '192.169.0.1', '223.255.255.255', '2606:4700::1111', '2a00:1450:4001::1', '2001:4860:4860::8888']) expect([address, isPublic(address)]).toEqual([address, true]);
});

test('a picture comes through, without cookies, a referrer or our name', async () => {
  seen = [];
  expect(await get('/ok.png')).toEqual({ type: 'image/png', bytes: png });
  expect(Object.keys(seen[0]!.headers).sort()).toEqual(['accept', 'accept-encoding', 'connection', 'host', 'user-agent']);
  expect(await get('/moved')).toEqual({ type: 'image/png', bytes: png });
  expect(await get('/wrong-type')).toMatchObject({ type: 'image/png' });
  expect(await get('/gzip.png')).toMatchObject({ type: 'image/png', bytes: png });
});

test('what is no picture, or too big, does not', async () => {
  for (const path of ['/html.png', '/svg.png']) expect([path, await code(get(path))]).toEqual([path, 'type']);
  for (const path of ['/bomb.png', '/big', '/says-big']) expect([path, await code(get(path))]).toEqual([path, 'size']);
  expect(await code(get('/zip-bomb'))).toBe('type');
  for (const path of ['/gone', '/cut']) expect([path, await code(get(path))]).toEqual([path, 'answer']);
  expect(await code(get('/round'))).toBe('redirects');
});

test('nothing leads inside', async () => {
  seen = [];
  for (const address of [`http://inside.example:${port}/ok.png`, `http://both.example:${port}/ok.png`, `http://pic.example:${port}/moved-inside`, `http://pic.example:${port}/moved-ip`, `http://pic.example:${port}/moved-file`, `http://10.0.0.5:${port}/`, `http://[::1]:${port}/`, `http://[::ffff:10.0.0.5]:${port}/`, `http://167772165:${port}/`, `http://0x0a.0.0.5:${port}/`, 'http://pic.example:22/', `http://user:pass@pic.example:${port}/ok.png`, 'file:///etc/passwd', 'ftp://pic.example/a', 'data:image/png;base64,AA', 'no address']) expect([address, await code(new Pictures(doors()).get(address))]).toEqual([address, 'address']);
  expect(seen.map((one) => one.url)).toEqual(['/moved-inside', '/moved-ip', '/moved-file']);
});

test('with the real rules our own server is out of reach', async () => {
  seen = [];
  const real = new Pictures({ ports: new Set([port]) });
  expect(await code(real.get(`http://127.0.0.1:${port}/ok.png`))).toBe('address');
  // The name servers either know nothing of `localhost` or give an address that is refused.
  expect(['address', 'answer']).toContain(await code(real.get(`http://localhost:${port}/ok.png`)));
  expect(seen).toEqual([]);
});

test('a name that changes its address between two looks gains nothing: there is one look, and it is used', async () => {
  let looks = 0;
  const flip: Partial<Doors> = { ...doors(), lookup: (_host, done) => { looks++; done(null, [{ address: looks === 1 ? '127.0.0.1' : '10.0.0.5', family: 4 }]); } };
  expect(await code(new Pictures(flip).get(`http://pic.example:${port}/ok.png`))).toBe('fetched');
  expect(looks).toBe(1);
});

test('two at once ask once, and later ones come from the cache', async () => {
  seen = []; looked = [];
  const pictures = new Pictures(doors()), address = `http://pic.example:${port}/ok.png`;
  await Promise.all([pictures.get(address), pictures.get(address), pictures.get(address)]);
  await pictures.get(address);
  expect([seen.length, looked.length]).toEqual([1, 1]);
  // A hundred at once all come, a few at a time.
  await Promise.all(Array.from({ length: 100 }, (_one, i) => pictures.get(`http://p${i}.example:${port}/ok.png`)));
  expect(seen.length).toBe(101);
});

/** A server that answers only when it is told to, and says who is still waiting. */
async function slow(): Promise<{ port: string; open: Set<string>; asked: string[]; go(path: string): void; close(): void }> {
  const open = new Set<string>(), asked: string[] = [], waiting = new Map<string, () => void>();
  const one = createServer((ask, say) => { const path = ask.url!; asked.push(path); open.add(path); waiting.set(path, () => say.end(png)); say.on('close', () => { open.delete(path); }); });
  await new Promise<void>((go) => one.listen(0, '127.0.0.1', go));
  return { port: String((one.address() as AddressInfo).port), open, asked, go: (path) => waiting.get(path)!(), close: () => { one.closeAllConnections(); one.close(); } };
}
const soon = () => new Promise((go) => setTimeout(go, 60));

test('one mail holds a third of the places at most', async () => {
  const far = await slow(), pictures = new Pictures({ ...doors(), ports: new Set([far.port]) }), stop = new AbortController(), third = Math.floor(LIMITS.atOnce / 3);
  const ask = (mail: string, i: number) => pictures.get(`http://pic.example:${far.port}/${mail}${i}`, { mail, signal: stop.signal }).catch(() => 'gone');
  const all = Array.from({ length: 100 }, (_one, i) => ask('a', i));
  await soon();
  expect(far.open.size).toBe(third);
  // Another mail finds a place at once, and all of them together never have more than there are.
  all.push(ask('b', 0));
  await soon();
  expect(far.open.has('/b0')).toBe(true);
  for (const mail of ['c', 'd', 'e']) all.push(...Array.from({ length: 20 }, (_one, i) => ask(mail, i)));
  await soon();
  expect(far.open.size).toBe(LIMITS.atOnce);
  // When one of its pictures is there, the next one of the same mail goes.
  far.go('/a0');
  await soon();
  expect(far.asked.filter((path) => path.startsWith('/a'))).toHaveLength(third + 1);
  stop.abort(); await Promise.all(all); far.close();
});

test('what nobody waits for any more is dropped, in the line and on its way', async () => {
  const far = await slow(), pictures = new Pictures({ ...doors(), ports: new Set([far.port]) }), address = (path: string) => `http://pic.example:${far.port}/${path}`;
  const [one, two, line] = [new AbortController(), new AbortController(), new AbortController()];
  const first = code(pictures.get(address('x'), { mail: 'm', signal: one.signal })), second = pictures.get(address('x'), { mail: 'm', signal: two.signal });
  await soon();
  // Two pages wait for the same picture. One goes away: it still comes for the other.
  one.abort();
  expect(await first).toBe('time');
  expect(far.open.has('/x')).toBe(true);
  far.go('/x');
  expect(await second).toMatchObject({ type: 'image/png' });

  const many = Array.from({ length: LIMITS.atOnce }, (_one, i) => code(pictures.get(address(`y${i}`), { mail: 'm', signal: two.signal }))), waits = code(pictures.get(address('z'), { mail: 'm', signal: line.signal }));
  await soon();
  line.abort();
  expect(await waits).toBe('time');
  two.abort();
  expect(await Promise.all(many)).toEqual(many.map(() => 'time'));
  await soon();
  expect([far.open.size, far.asked.includes('/z')]).toEqual([0, false]);
  // The places are free again.
  const later = pictures.get(address('w'), { mail: 'm' });
  await soon(); far.go('/w');
  expect(await later).toMatchObject({ type: 'image/png' });
  expect(await code(pictures.get(address('v'), { signal: AbortSignal.abort() }))).toBe('time');
  far.close();
});

test('the time begins when a picture is asked for, not when its turn comes', async () => {
  const far = await slow(), pictures = new Pictures({ ...doors(), ports: new Set([far.port]) }, 300), from = performance.now();
  const all = await Promise.all(Array.from({ length: LIMITS.atOnce * 2 }, (_one, i) => code(pictures.get(`http://pic.example:${far.port}/${i}`, { mail: 'm' }))));
  expect(new Set(all)).toEqual(new Set(['time']));
  expect(performance.now() - from).toBeLessThan(550);
  far.close();
});

test('AVIF is not asked for and not taken: nobody here knows how large it is', async () => {
  answers['/a.avif'] = (_ask, say) => { say.setHeader('content-type', 'image/avif'); say.end(Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypavif'), Buffer.alloc(100)])); };
  seen = [];
  expect(await code(get('/a.avif'))).toBe('type');
  expect(seen[0]!.headers.accept).not.toMatch(/avif|\*/);
});

test('one press leaves a list, and only over https to a public address', async () => {
  for (const address of ['http://club.example/out', 'https://127.0.0.1/out', 'https://169.254.169.254/out', 'mailto:a@b.example']) expect(await pressOut(address)).toMatchObject({ done: false, page: null });

  // A certificate made for this minute, by the openssl of this machine.
  const folder = mkdtempSync(join(tmpdir(), 'press-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=club.example', '-addext', 'subjectAltName=DNS:club.example', '-keyout', join(folder, 'key'), '-out', join(folder, 'cert')], { stdio: 'ignore' });
  const cert = readFileSync(join(folder, 'cert'), 'utf8'), got: string[] = [];
  const list = createSecure({ key: readFileSync(join(folder, 'key')), cert }, (ask, say) => {
    let body = '';
    ask.on('data', (piece) => { body += piece; }).on('end', () => {
      got.push(`${ask.method} ${ask.url} ${ask.headers['content-type']} ${body} ${ask.headers.cookie ?? ''}${ask.headers.referer ?? ''}`);
      if (ask.url === '/out?u=1') say.writeHead(202).end(); else if (ask.url === '/moved') say.writeHead(302, { location: '/done' }).end(); else say.writeHead(500).end();
    });
  });
  await new Promise<void>((go) => list.listen(0, '127.0.0.1', go));
  const own = String((list.address() as AddressInfo).port), way: Partial<Doors> = { ...doors(), ports: new Set([own]), ca: cert };
  try {
    expect(await pressOut(`https://club.example:${own}/out?u=1`, way)).toEqual({ done: true });
    for (const path of ['/moved', '/broken']) expect(await pressOut(`https://club.example:${own}${path}`, way)).toMatchObject({ done: false, page: `https://club.example:${own}${path}` });
    // A certificate for another name is not accepted.
    expect(await pressOut(`https://other.example:${own}/out?u=1`, way)).toMatchObject({ done: false });
    expect(await pressOut(`https://inside.example:${own}/out?u=1`, way)).toMatchObject({ done: false, page: null });
    expect(got).toEqual(['/out?u=1', '/moved', '/broken'].map((path) => `POST ${path} application/x-www-form-urlencoded List-Unsubscribe=One-Click `));
  } finally { list.closeAllConnections(); list.close(); rmSync(folder, { recursive: true }); }
});
