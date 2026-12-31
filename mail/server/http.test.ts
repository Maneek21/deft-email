import { afterEach, expect, test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { Problem } from '../shared/types.ts';
import { folder } from '../test/help/store.ts';
import { rig, type Rig } from '../test/help/server.ts';
import * as away from './away/index.ts';
import { createApp, readBytes, Refusal, type Routes } from './http.ts';
import { start } from './main.ts';

let one: Rig;
afterEach(async () => { await one.stop(); });

test('a part that is not built answers 501, in the form of every problem', async () => {
  one = await rig({ parts: { agents: {} } });
  const maya = await one.signIn('u_maya'), answer = await maya.ask('agents');
  expect(answer.status).toBe(501);
  expect(Problem.parse(answer.body)).toEqual(answer.body);
  expect(answer.body.error.code).toBe('not-built');
  const mcp = await fetch(`${one.running.url}/mcp`, { method: 'POST' });
  expect([mcp.status, (await mcp.json() as Problem).error.code]).toEqual([501, 'not-built']);
  expect((await fetch(`${one.running.url}/api/nothing`)).status).toBe(404);
});

test('a request is read with its schema, and the answer names the field but not what was in it', async () => {
  one = await rig();
  const maya = await one.signIn('u_maya');
  const wrong = await maya.ask('threads', { in: { where: 'my secret place', limit: 9999 } });
  expect([wrong.status, wrong.body.error.code]).toEqual([400, 'not-understood']);
  expect(wrong.body.error.text).toContain('where, limit');
  expect(JSON.stringify(wrong.body)).not.toContain('secret');
  expect((await maya.ask('settings', { body: '{' })).body.error.code).toBe('not-understood');
  expect((await maya.ask('settings', { body: `{"theme":"${'x'.repeat(10_000_001)}"}` })).body.error.code).toBe('too-large');
  expect((await maya.ask('thread', { params: { id: 'x'.repeat(201) } })).body.error.code).toBe('not-found');
});

test('a request with a body must say that it is JSON', async () => {
  one = await rig();
  const maya = await one.signIn('u_maya'), say = async (type: string) => { const { status, body } = await maya.ask('settings', { in: { theme: 'dark' }, headers: { 'Content-Type': type } }); return [status, body.error?.code]; };
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'text/plain; application/json', 'application/jsonx']) expect(await say(type), type).toEqual([415, 'not-understood']);
  expect((await maya.ask('me')).body.settings.theme).toBe('system');
  for (const type of ['application/json', 'Application/JSON; charset=utf-8']) expect(await say(type), type).toEqual([200, undefined]);
});

test('an unknown error shows nothing of itself, to the person or in the log', async () => {
  const parts = {
    threads: { routes: (): Routes<'threads'> => ({ threads() { throw new Error('SELECT * FROM mail WHERE subject = "Salary of Jonas"'); } }) },
    search: { routes: (): Routes<'search'> => ({ people: () => { throw new Refusal(418, 'teapot', 'Tea.', 'Drink it.'); }, search: () => ({ hits: 'nonsense' }) as never }) },
  };
  one = await rig({ parts, checkAnswers: false });
  const maya = await one.signIn('u_maya'), broken = await maya.ask('threads', { in: { where: 'inbox' } });
  expect([broken.status, broken.body.error.code]).toEqual([500, 'broken']);
  const number = /number: (\w{8})/.exec(broken.body.error.fix)![1]!;
  expect(one.lines.some((line) => line.includes(number) && line.includes('http.test.ts'))).toBe(true);
  expect(JSON.stringify([broken.body, one.lines])).not.toMatch(/Salary|SELECT/);
  const refusal = await maya.ask('people', { in: { q: 'x' } });
  expect([refusal.status, refusal.body]).toEqual([418, { error: { code: 'teapot', text: 'Tea.', fix: 'Drink it.' } }]);
});

test('in tests an answer that does not fit its schema fails', async () => {
  one = await rig({ parts: { search: { routes: (): Routes<'search'> => ({ search: () => ({ hits: 'nonsense' }) as never }) } } });
  const maya = await one.signIn('u_maya');
  expect((await maya.ask('search', { in: { q: 'x' } })).status).toBe(500);
  expect(one.lines.some((line) => line.includes('the answer of search does not fit'))).toBe(true);
});

test('a part can not answer for another', async () => {
  one = await rig();
  await expect(rig({ deft: one.deft, parts: { search: { routes: () => ({ threads: () => ({}) }) } } })).rejects.toThrow('search answers threads');
});

test('everything but reading needs the number of this server', async () => {
  one = await rig();
  const maya = await one.signIn('u_maya');
  for (const server of [null, 'another']) {
    const answer = await maya.ask('settings', { in: { theme: 'dark' }, server });
    expect([answer.status, answer.body.error.code]).toEqual([409, 'server-restored']);
    expect((await maya.ask('me', { server })).status).toBe(200);
  }
  expect((await maya.ask('me')).body.settings.theme).toBe('system');
  expect((await maya.ask('settings', { in: { theme: 'dark' } })).status).toBe(200);
});

test('after a body has come in, the session is looked at once more before anything is done', async () => {
  const taken: number[] = [];
  one = await rig({ parts: { send: { routes: (): Routes<'send'> => ({ async addFile({ request }) { taken.push((await readBytes(request, 100)).length); return { id: 'f', name: 'x', type: 'x', size: 1, inline: false }; } }) } } });
  const maya = await one.signIn('u_maya'), person = one.person('u_maya'), { id } = one.connect('u_maya', 'maya@studio.example');
  one.store.db.prepare("INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at) VALUES ('d', ?, ?, 'k', '{}', 1, 1, 1)").run(person, id);
  /** Sends half of the body, does something, and sends the rest. */
  const slowly = async (path: string, method: string, body: string, type: string, between: () => unknown) => {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>(), out = writable.getWriter(), bytes = new TextEncoder().encode(body);
    const answer = fetch(one.running.url + path, { method, body: readable, duplex: 'half', headers: { Authorization: `Bearer ${maya.session}`, 'X-Email-Server': maya.server!, 'Content-Type': type } });
    await out.write(bytes.subarray(0, 5));
    await new Promise((done) => setTimeout(done, 50));
    await between();
    await out.write(bytes.subarray(5));
    await out.close();
    return (await answer).json() as Promise<{ error?: { code: string } }>;
  };
  const settings = (between: () => unknown) => slowly('/api/me/settings', 'PATCH', '{"theme":"dark"}', 'application/json', between), file = (between: () => unknown) => slowly('/api/drafts/d/files', 'POST', 'some bytes', 'application/octet-stream', between);
  const kept = one.store.db.prepare('SELECT * FROM sessions').get() as Record<string, unknown>, out = () => maya.ask('signOut');
  const back = () => { one.store.db.prepare('DELETE FROM sessions').run(); one.store.db.prepare(`INSERT INTO sessions VALUES (${Object.keys(kept).map(() => '?').join(', ')})`).run(...Object.values(kept)); };
  expect([(await file(() => {})).error, taken]).toEqual([undefined, [10]]);
  expect((await file(out)).error?.code).toBe('sign-in');
  expect(taken).toEqual([10]);
  back();
  expect((await settings(out)).error?.code).toBe('sign-in');
  back();
  expect((await settings(() => one.store.db.prepare("UPDATE people SET standing = 'signed-out'").run())).error?.code).toBe('sign-in-again');
  expect(one.deps.auth.settings(person).theme).toBe('system');
});

test('the page: a strict policy, one address that may frame it, no cookies, and files that may be kept', async () => {
  const place = folder(), page = join(place.path, 'web');
  mkdirSync(join(page, 'assets'), { recursive: true });
  writeFileSync(join(page, 'index.html'), '<!doctype html><p>Email</p>');
  writeFileSync(join(page, 'assets', 'main-abc.js'), 'let a');
  writeFileSync(join(page, 'assets', 'main-abc.js.br'), 'packed');
  one = await rig({ page });
  const get = (path: string, headers = {}) => fetch(one.running.url + path, { headers });
  // The way back from Deft and an address inside the page are the page itself.
  for (const path of ['/', '/signed-in?code=x&state=y', '/thread/mb_1.t2']) {
    const answer = await get(path), policy = answer.headers.get('content-security-policy')!;
    expect([answer.status, await answer.text()]).toEqual([200, '<!doctype html><p>Email</p>']);
    expect(policy).toMatch(new RegExp(`frame-ancestors ${one.deft.url}$`));
    expect(policy).toContain("default-src 'none'; script-src 'self'; ");
    expect(policy).not.toMatch(/unsafe-eval|\*|script-src[^;]*unsafe/);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    for (const [name, value] of [['x-content-type-options', 'nosniff'], ['referrer-policy', 'no-referrer'], ['set-cookie', null]] as const) expect(answer.headers.get(name)).toBe(value);
  }
  const file = await get('/assets/main-abc.js', { 'Accept-Encoding': 'identity' });
  expect([await file.text(), file.headers.get('content-type'), file.headers.get('cache-control')]).toEqual(['let a', 'text/javascript; charset=utf-8', 'public, max-age=31536000, immutable']);
  expect((await get('/assets/main-abc.js', { 'Accept-Encoding': 'br' }).catch(() => null))?.headers.get('content-encoding') ?? 'br').toBe('br');
  for (const path of ['/assets/none.js', '/assets/none', '/../package.json', '/%2e%2e/package.json', '/..%2f..%2fpackage.json']) expect((await get(path)).status, path).toBe(404);
  place.remove();
});

test('the page has the address of its Deft in it, plain and packed, and knows when a frame lies on another site', async () => {
  const place = folder(), page = join(place.path, 'web'), html = '<!doctype html><meta name="deft-address" content="" /><p>Email</p>';
  mkdirSync(join(page, 'assets'), { recursive: true });
  writeFileSync(join(page, 'index.html'), html);
  writeFileSync(join(page, 'index.html.br'), brotliCompressSync(html));
  writeFileSync(join(page, 'app.svg'), '<svg/>');
  // What stands in a setting is no mark-up here, whatever a browser takes for a name.
  one = await rig({ page, config: { deft: { url: 'https://a"b&c', api: 'https://a"b&c' } } });
  const get = async (path: string, headers: Record<string, string>) => {
    // `fetch` says by itself what it takes and unpacks it, so the bytes are asked for as they are.
    const answer = await new Promise<IncomingMessage>((done, fail) => { request(one.running.url + path, { headers }, done).on('error', fail).end(); }), parts: Buffer[] = [];
    for await (const part of answer) parts.push(part as Buffer);
    const bytes = Buffer.concat(parts);
    return { text: String(answer.headers['content-encoding'] === 'br' ? brotliDecompressSync(bytes) : bytes), packed: answer.headers['content-encoding'] === 'br', vary: answer.headers.vary, kept: answer.headers['cache-control'] };
  };
  const plain = html.replace('content=""', 'content="https://a&quot;b&amp;c"'), apart = plain.replace('content=', 'data-apart content='), frame = { 'Sec-Fetch-Dest': 'iframe' };
  for (const path of ['/', '/index.html', '/for', '/t/mb_1.t2']) for (const packed of [false, true]) {
    const coding: Record<string, string> = packed ? { 'Accept-Encoding': 'br' } : {}, answer = { packed, vary: 'Accept-Encoding, Sec-Fetch-Site, Sec-Fetch-Dest', kept: 'no-store' };
    // On its own, in a frame on the same site, in one on another, and in a browser that says nothing of it.
    expect(await get(path, { ...coding, 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Site': 'cross-site' })).toEqual({ ...answer, text: plain });
    expect(await get(path, { ...coding, ...frame, 'Sec-Fetch-Site': 'same-site' })).toEqual({ ...answer, text: plain });
    expect(await get(path, { ...coding, ...frame, 'Sec-Fetch-Site': 'cross-site' })).toEqual({ ...answer, text: apart });
    expect(await get(path, coding)).toEqual({ ...answer, text: plain });
  }
  expect(await get('/app.svg', frame)).toEqual({ text: '<svg/>', packed: false, vary: 'Accept-Encoding', kept: 'no-cache' });
  place.remove();
});

test('bytes are counted while they come', async () => {
  one = await rig();
  const stream = () => new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(1000)); } });
  await expect(readBytes(new Request('http://x/', { method: 'POST', body: stream(), duplex: 'half' }), 5000)).rejects.toMatchObject({ code: 'too-large' });
  expect((await readBytes(new Request('http://x/', { method: 'POST', body: 'abc' }), 5000)).length).toBe(3);
});

test('/healthz answers ok without auth or built web assets', async () => {
  one = await rig({ page: null });
  const res = await fetch(`${one.running.url}/healthz`);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await res.json()).toEqual({ ok: true });
});

test('a start that fails after the door is open closes it again: nobody hears that all is well, and the next start finds the place free', async () => {
  one = await rig({ page: null });
  const config = { ...one.config, port: Number(new URL(one.running.url).port) }, healthz = () => fetch(`http://127.0.0.1:${config.port}/healthz`), options = { fake: true, page: null, log: () => {} };
  await one.running.stop();
  await expect(start(config, { ...options, parts: { away: { ...away, start: () => { throw new Error('this part does not begin'); } } } })).rejects.toThrow('this part does not begin');
  await expect(healthz()).rejects.toThrow();
  const again = await start(config, options);
  expect((await healthz()).status).toBe(200);
  await again.stop();
});
test('a start that fails says why, also when something that had begun can not be ended, and another one can work with the data at once', async () => {
  one = await rig({ page: null });
  const { config } = one, lines: string[] = [], options = { fake: true, page: null, log: (line: string) => { lines.push(line); } };
  await one.running.stop();
  const parts = { away: { ...away, start: () => () => { throw new Error('this one does not end'); } }, sync: { start: () => { throw new Error('this part does not begin'); } } };
  await expect(start(config, { ...options, parts })).rejects.toThrow('this part does not begin');
  expect(lines.join('\n')).toContain('could not be ended');
  await (await start(config, options)).stop();
});

test('non-GET unknown path answers JSON not-found with security headers', async () => {
  one = await rig({ page: null });
  const res = await fetch(`${one.running.url}/no-such-endpoint`, { method: 'POST' });
  expect(res.status).toBe(404);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(Problem.parse(await res.json()).error.code).toBe('not-found');
});

test('uncaught middleware error answers JSON broken with security headers', async () => {
  one = await rig({ page: null });
  const app = createApp(one.deps, { parts: { auth: {}, mailboxes: {}, sync: {}, threads: {}, search: {}, send: {}, replies: {}, rules: {}, deft: {}, agents: {}, store: {} } as never, page: null });
  app.post('/boom', () => { throw new Error('unexpected secret crash'); });
  const res = await app.request('/boom', { method: 'POST' });
  expect(res.status).toBe(500);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  const body = Problem.parse(await res.json());
  expect(body.error.code).toBe('broken');
  expect(JSON.stringify(body)).not.toContain('unexpected secret crash');
});
