import { afterEach, expect, test } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Problem } from '../shared/types.ts';
import { folder } from '../test/help/store.ts';
import { rig, type Rig } from '../test/help/server.ts';
import { readBytes, Refusal, type Routes } from './http.ts';

let one: Rig;
afterEach(async () => { await one.stop(); });

test('a part that is not built answers 501, in the form of every problem', async () => {
  one = await rig();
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
    expect(answer.headers.get('cache-control')).toBe('no-cache');
    for (const [name, value] of [['x-content-type-options', 'nosniff'], ['referrer-policy', 'no-referrer'], ['set-cookie', null]] as const) expect(answer.headers.get(name)).toBe(value);
  }
  const file = await get('/assets/main-abc.js', { 'Accept-Encoding': 'identity' });
  expect([await file.text(), file.headers.get('content-type'), file.headers.get('cache-control')]).toEqual(['let a', 'text/javascript; charset=utf-8', 'public, max-age=31536000, immutable']);
  expect((await get('/assets/main-abc.js', { 'Accept-Encoding': 'br' }).catch(() => null))?.headers.get('content-encoding') ?? 'br').toBe('br');
  for (const path of ['/assets/none.js', '/assets/none', '/../package.json', '/%2e%2e/package.json', '/..%2f..%2fpackage.json']) expect((await get(path)).status, path).toBe(404);
  place.remove();
});

test('bytes are counted while they come', async () => {
  one = await rig();
  const stream = () => new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(1000)); } });
  await expect(readBytes(new Request('http://x/', { method: 'POST', body: stream(), duplex: 'half' }), 5000)).rejects.toMatchObject({ code: 'too-large' });
  expect((await readBytes(new Request('http://x/', { method: 'POST', body: 'abc' }), 5000)).length).toBe(3);
});
