import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { openInBrowser, servePages, type Pages, type State } from './pages.ts';

let path: string, pages: Pages, state: State, took: string[], did: string[];
beforeEach(async () => {
  path = mkdtempSync(join(tmpdir(), 'deft é ू '));
  writeFileSync(join(path, 'master & more.key'), 'c2VjcmV0\n');
  state = { given: false, doing: 'Putting it together.', url: null, wrong: null, seen: false }; took = []; did = [];
  pages = await servePages({ state, keyFile: join(path, 'master & more.key'), keySeen: () => did.push('seen'), stop: () => did.push('stop'), open: () => ({ url: 'http://localhost:1', wrong: null }), deft: async (address) => { took.push(address); return address === 'bad' ? 'That is no Deft.' : null; } });
});
afterEach(() => { pages.close(); rmSync(path, { recursive: true, force: true }); });
const post = (address: string, body?: unknown, headers: Record<string, string> = {}) => fetch(address, { method: 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test('the page about the Deft hands the address on and says what is wrong with it', async () => {
  const page = await fetch(pages.deft);
  expect(page.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'nonce-[\w-]+'; script-src 'nonce-[\w-]+'/);
  expect(await page.text()).toContain('Where is your Deft?');
  expect(state.seen).toBe(true);
  expect(await (await post(`${pages.deft}deft`, { address: 'bad' })).json()).toEqual({ wrong: 'That is no Deft.' });
  expect(await (await post(`${pages.deft}deft`, { address: 'team.example' })).json()).toEqual({ wrong: null });
  expect(took).toEqual(['bad', 'team.example']);
  expect(await (await fetch(`${pages.deft}state`)).json()).toMatchObject({ doing: 'Putting it together.', url: null });
});
test('the page about the key says where it lies, does not show it, and gives a copy when it is asked to', async () => {
  const text = await (await fetch(pages.key)).text();
  expect(text).toContain('master &amp; more.key');
  expect(text).not.toContain('c2VjcmV0');
  expect(did).toEqual(['seen']);
  const copy = await post(pages.key);
  expect([copy.headers.get('content-disposition'), copy.headers.get('cache-control'), await copy.text()]).toEqual(['attachment; filename="deft-email-key.txt"', 'no-store', 'c2VjcmV0\n']);
});
test('nobody else gets anything: not without the secret, not from the page of another site, not under another name', async () => {
  const base = `http://localhost:${pages.port}`, secret = new URL(pages.key).pathname;
  for (const other of ['/', '/key', '/x/key', `/${'a'.repeat(32)}/key`, secret.replace('/key', '/../key')]) expect((await fetch(base + other)).status).toBe(404);
  expect((await post(pages.key, undefined, { Origin: 'https://elsewhere.example' })).status).toBe(404);
  // A name of somebody else that leads to this computer.
  const named = await new Promise<number>((done) => { request({ host: '127.0.0.1', port: pages.port, path: secret, headers: { Host: `elsewhere.example:${pages.port}` } }, (answer) => { answer.resume(); done(answer.statusCode!); }).end(); });
  expect(named).toBe(404);
  // What the pages know does not end Email, and what another window knows does not open the key.
  expect((await post(`${pages.deft}stop`)).status).toBe(404);
  expect((await fetch(`${base}/${pages.control}/key`)).status).toBe(404);
  expect(did).toEqual([]);
});
test('another window can ask where the mail is, and end this one', async () => {
  const control = `http://127.0.0.1:${pages.port}/${pages.control}`;
  expect(await (await post(`${control}/open`)).json()).toEqual({ url: 'http://localhost:1', wrong: null });
  await post(`${control}/stop`);
  expect(did).toEqual(['stop']);
});
test.skipIf(process.platform === 'win32')('the browser of the system gets the address', async () => {
  const before = { ...process.env }, heard = join(path, 'heard');
  try {
    for (const name of ['open', 'xdg-open']) { writeFileSync(join(path, name), '#!/bin/sh\nprintf %s "$1" > "$HEARD"\n'); chmodSync(join(path, name), 0o755); }
    Object.assign(process.env, { PATH: `${path}${delimiter}${process.env.PATH}`, HEARD: heard, BROWSER: '' });
    expect(openInBrowser('http://localhost:8790/?a=1&b=2')).toBe(true);
    await until(() => { try { return readFileSync(heard, 'utf8') === 'http://localhost:8790/?a=1&b=2'; } catch { return false; } });
    process.env.BROWSER = 'none';
    expect(openInBrowser('http://localhost:8790')).toBe(false);
  } finally { process.env = before; }
});
test.runIf(process.platform === 'win32')('Windows opens the address in the browser of the person', async () => {
  const asked: string[] = [], before = process.env.BROWSER, site = createServer((from, to) => { asked.push(from.url!); to.end('ok'); });
  await new Promise<void>((done) => { site.listen(0, '127.0.0.1', done); });
  delete process.env.BROWSER;
  try {
    expect(openInBrowser(`http://localhost:${(site.address() as AddressInfo).port}/here?a=1&b=2`)).toBe(true);
    await until(() => asked.includes('/here?a=1&b=2'), 'no browser came', 60_000);
  } finally { if (before !== undefined) process.env.BROWSER = before; site.close(); site.closeAllConnections(); }
}, 70_000);
