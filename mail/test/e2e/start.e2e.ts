/** The built server in a real browser: its page policy, who may frame it, and the whole way through Deft. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { rig, type Rig } from '../help/server.ts';

const page = join(import.meta.dirname, '../../dist/web');
test.skip(!existsSync(page), 'run `npm run build` first');
test.describe.configure({ mode: 'serial' });

let one: Rig, frame: Server, address: string;
/** Another site that puts Email into a frame. */
const framer = (inside: () => string) => new Promise<Server>((done) => { const server = createServer((_, answer) => { answer.setHeader('Content-Type', 'text/html'); answer.end(`<!doctype html><iframe src="${inside()}"></iframe>`); }).listen(0, '127.0.0.1', () => done(server)); });
test.beforeAll(async () => {
  frame = await framer(() => one.running.url);
  address = `http://127.0.0.1:${(frame.address() as AddressInfo).port}`;
});
test.afterEach(async () => { await one.stop(); });
test.afterAll(() => { frame.close(); });

test('the page loads under its own policy, without a word of complaint', async ({ page: tab }) => {
  one = await rig({ page });
  const complaints: string[] = [];
  tab.on('console', (line) => { if (line.type() === 'error') complaints.push(line.text()); });
  tab.on('pageerror', (error) => complaints.push(String(error)));
  await tab.goto(one.running.url);
  await expect(tab.locator('#root')).not.toBeEmpty();
  // What the page asks for before anybody signed in may be refused by the server. Its policy may not refuse anything.
  expect(complaints.filter((line) => /policy|refused to/i.test(line))).toEqual([]);
});

test('only the configured Deft may put it into a frame', async ({ page: tab }) => {
  one = await rig({ page });
  await tab.goto(address);
  await expect.poll(() => tab.frames().length).toBe(2);
  await expect(tab.frameLocator('iframe').locator('#root')).toHaveCount(0);
  await one.stop();
  // The same site, now as the Deft of this server.
  one = await rig({ page, config: { deft: { url: address, api: address } } });
  await tab.goto(address);
  await expect(tab.frameLocator('iframe').locator('#root')).toHaveCount(1);
});

test('a person agrees in Deft and comes back with a code that works', async ({ page: tab }) => {
  one = await rig({ page });
  const maya = one.page(), begun = await maya.ask('signInStart', { in: { way: 'page', browser: maya.browser } });
  await tab.route('http://localhost:8790/**', (route) => route.fulfill({ body: 'back' }));
  await tab.goto(begun.body.url);
  await tab.getByRole('button', { name: /Allow as Maya/ }).click();
  await tab.waitForURL(/signed-in\?/);
  const back = new URL(tab.url()).searchParams;
  const done = await maya.ask('signInFinish', { in: { code: back.get('code'), state: back.get('state'), browser: maya.browser } });
  expect(done.status).toBe(200);
});
