import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { until } from '../../test/help/server.ts';
import { Tab } from '../test/tab.ts';
import { openInBrowser, servePages, TICKET, type Pages, type State } from './pages.ts';

let path: string, pages: Pages, state: State, did: string[], keyOpen: boolean;
beforeEach(async () => {
  path = mkdtempSync(join(tmpdir(), 'deft é ू '));
  state = { given: false, doing: 'Putting it together.', url: null, wrong: null }; did = []; keyOpen = true;
  pages = await servePages({
    state: () => state, stop: () => did.push('stop'), open: () => ({ url: 'http://127.0.0.1:1', wrong: null }), again: (which) => did.push(`again ${which}`),
    deft: async (address) => { did.push(address); return address === 'bad' ? 'That is no Deft.' : null; },
    key: { path: '/a place/master & more.key', open: () => keyOpen, copy: async () => { keyOpen = false; return '/downloads/deft-email-key.txt'; }, done: () => { keyOpen = false; did.push('done'); } },
  });
});
afterEach(() => { vi.restoreAllMocks(); pages.close(); rmSync(path, { recursive: true, force: true }); });
const post = (address: string, body: unknown = {}, headers: Record<string, string> = {}) => fetch(address, { method: 'POST', headers, body: JSON.stringify(body) });
const said = async (answer: Promise<Response>) => { const it = await answer; return [it.status, (await it.json() as { wrong?: string }).wrong]; };

test('the page about the Deft hands the address on and says what is wrong with it', async () => {
  const link = pages.link('deft'), page = await fetch(link);
  expect(page.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'nonce-[\w-]+'; script-src 'nonce-[\w-]+'/);
  expect(page.headers.get('set-cookie')).toBe(null);
  expect(await page.text()).toContain('Where is your Deft?');
  const tab = new Tab(link);
  await tab.enter();
  expect(await tab.ask('give', { address: 'bad' })).toEqual({ wrong: 'That is no Deft.' });
  expect(await tab.ask('give', { address: 'team.example' })).toEqual({ wrong: null });
  expect(did).toEqual(['bad', 'team.example']);
  expect(await tab.ask('state')).toEqual(state);
});
test('what the browser is started with works once. A browser that fetches the page ahead uses nothing up', async () => {
  const link = pages.link('deft'), base = `http://127.0.0.1:${pages.port}`, ticket = link.split('/').at(-1)!;
  expect(link.startsWith(`${base}/deft/`)).toBe(true);
  for (const method of ['GET', 'GET', 'HEAD']) await fetch(link, { method });
  expect(pages.seen('deft')).toBe(false);
  const tab = new Tab(link);
  await tab.enter();
  expect([pages.seen('deft'), pages.seen('key')]).toEqual([true, false]);
  // Somebody who read it from the list of running programs comes too late, and the window hears of it.
  expect(await said(post(`${base}/deft/in`, { ticket }))).toEqual([403, 'This page was opened already. Type o in the window of Email.']);
  expect(did).toEqual(['again deft']);
  // The tab goes on, also after it was loaded again.
  expect(await tab.ask('state')).toEqual(state);
  expect(JSON.stringify(await (await fetch(link)).text())).not.toContain(tab.pass);
});
test('it ends after two minutes', async () => {
  const link = pages.link('deft'), now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + TICKET + 1000);
  await expect(new Tab(link).enter()).rejects.toThrow('This address has ended. Type o in the window of Email.');
  expect(did).toEqual([]);
  await new Tab(pages.link('deft')).enter();
});
test('the page about the key says where it lies, and our own program makes the copy. The key itself never travels', async () => {
  const tab = new Tab(pages.link('key'));
  expect(await (await fetch(pages.link('key'))).text()).not.toContain('master & more.key');
  await tab.enter();
  expect(await tab.ask('about')).toEqual({ path: '/a place/master & more.key' });
  expect(await tab.ask('copy')).toEqual({ path: '/downloads/deft-email-key.txt' });
  // Whoever has a copy is through with this page, and still goes on from it.
  await expect(tab.ask('copy')).rejects.toThrow('This page is done.');
  await expect(new Tab(pages.link('key')).enter()).rejects.toThrow('This page is done. Type k in the window of Email to see where your key lies.');
  expect(await tab.ask('go')).toEqual({ url: null });
  state.url = 'http://127.0.0.1:8790';
  expect(await tab.ask('go')).toEqual({ url: 'http://127.0.0.1:8790' });
});
test('"Go to my mail" reaches our program, and then the page is over', async () => {
  const tab = new Tab(pages.link('key'));
  await tab.enter();
  await tab.ask('go');
  expect(did).toEqual(['done']);
  await expect(tab.ask('about')).rejects.toThrow('This page is done.');
});
test('nobody else gets anything: not without the pass, not from the page of another site, not under another name', async () => {
  const base = `http://127.0.0.1:${pages.port}`, one = new Tab(pages.link('deft')), two = new Tab(pages.link('key'));
  await one.enter(); await two.enter();
  for (const what of ['state', 'give']) for (const pass of ['', 'x'.repeat(32), two.pass]) expect((await said(post(`${base}/deft/${what}`, {}, { 'X-Email-Page': pass })))[0]).toBe(403);
  for (const what of ['about', 'copy', 'go']) for (const pass of ['', one.pass]) expect((await said(post(`${base}/key/${what}`, {}, { 'X-Email-Page': pass })))[0]).toBe(403);
  // A ticket for one page opens no other.
  expect((await said(post(`${base}/key/in`, { ticket: pages.link('deft').split('/').at(-1) })))[0]).toBe(403);
  for (const path of ['/', '/x', '/deft/../x', `/${'a'.repeat(32)}/open`, `/${'a'.repeat(32)}/stop`]) expect((await said(post(base + path)))[0]).toBe(404);
  const ticket = pages.link('deft').split('/').at(-1);
  expect((await said(post(`${base}/deft/in`, { ticket }, { Origin: 'https://elsewhere.example' })))[0]).toBe(404);
  // A name of somebody else that leads to this computer, and the other name of this computer.
  for (const host of ['elsewhere.example', 'localhost']) {
    const status = await new Promise<number>((done) => { request({ host: '127.0.0.1', port: pages.port, method: 'POST', path: '/deft/in', headers: { Host: `${host}:${pages.port}` } }, (answer) => { answer.resume(); done(answer.statusCode!); }).end(JSON.stringify({ ticket })); });
    expect(status).toBe(404);
  }
  expect(did).toEqual([]);
});
test('another window can ask where the mail is, and end this one', async () => {
  const control = `http://127.0.0.1:${pages.port}/${pages.control}`;
  expect(await (await post(`${control}/open`)).json()).toEqual({ url: 'http://127.0.0.1:1', wrong: null });
  await post(`${control}/stop`);
  expect(did).toEqual(['stop']);
});
test.skipIf(process.platform === 'win32')('the browser of the system gets the address', async () => {
  const before = { ...process.env }, heard = join(path, 'heard');
  try {
    for (const name of ['open', 'xdg-open']) { writeFileSync(join(path, name), '#!/bin/sh\nprintf %s "$1" > "$HEARD"\n'); chmodSync(join(path, name), 0o755); }
    Object.assign(process.env, { PATH: `${path}${delimiter}${process.env.PATH}`, HEARD: heard, BROWSER: '' });
    expect(openInBrowser('http://127.0.0.1:8790/?a=1&b=2')).toBe(true);
    await until(() => { try { return readFileSync(heard, 'utf8') === 'http://127.0.0.1:8790/?a=1&b=2'; } catch { return false; } });
    process.env.BROWSER = 'none';
    expect(openInBrowser('http://127.0.0.1:8790')).toBe(false);
  } finally { process.env = before; }
});
test.runIf(process.platform === 'win32')('Windows opens the address in the browser of the person', async () => {
  const asked: string[] = [], before = process.env.BROWSER, site = createServer((from, to) => { asked.push(from.url!); to.end('ok'); });
  await new Promise<void>((done) => { site.listen(0, '127.0.0.1', done); });
  delete process.env.BROWSER;
  try {
    expect(openInBrowser(`http://127.0.0.1:${(site.address() as AddressInfo).port}/here?a=1&b=2`)).toBe(true);
    await until(() => asked.includes('/here?a=1&b=2'), 'no browser came', 60_000);
  } finally { if (before !== undefined) process.env.BROWSER = before; site.close(); site.closeAllConnections(); }
}, 70_000);
