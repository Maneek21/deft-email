/** The built server in a real browser: its page policy, who may frame it, and the whole way through Deft. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { computerWith, letter, putTogether, world } from '../../scripts/test/computer.ts';
import { rig, type Rig } from '../help/server.ts';
import { isPhone } from './site.ts';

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
test.afterEach(async () => { await one?.stop(); });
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

test('on one\'s own computer: the Deft is asked for once, a mailbox is connected, and the page about the key gives a copy of it', async ({ page: tab, context }) => {
  test.skip(isPhone(tab), 'Email is started on a computer');
  test.setTimeout(90_000);
  const outside = await world();
  try {
    outside.imap.add(letter('Paper samples', 'The three samples have arrived.'));
    const maya = await computerWith(outside, await putTogether(outside, { built: true }), 'maya', 'new'), window = maya.start(join(import.meta.dirname, '../..'));
    const wrong: string[] = [];
    context.on('weberror', (error) => wrong.push(String(error.error())));
    context.on('console', (line) => { if (/policy|refused to/i.test(line.text())) wrong.push(line.text()); });
    const link = (await window.shows(/open this one yourself: (\S+)/))[1]!, started = await context.newPage();
    // A browser that fetches the page ahead uses the address up as little as one that is loaded again.
    expect((await context.request.get(link)).status()).toBe(200);
    await tab.goto(link);
    await expect(tab.getByLabel('Address of your Deft')).toBeVisible();
    await tab.reload();
    await started.goto(link);
    await expect(started.getByText('This page was opened already. Type o in the window of Email.')).toBeVisible();
    await window.shows('somebody else on this computer was faster');
    await started.close();
    const field = tab.getByLabel('Address of your Deft'), go = tab.getByRole('button', { name: 'Continue' });
    await expect(field).toBeFocused();
    await field.fill('my deft');
    await go.click();
    await expect(tab.getByRole('alert')).toContainText('That does not look like an address.');
    await expect(field).toBeFocused();
    await field.fill(`${outside.deft.url}/inbox`);
    await field.press('Enter');
    // The page goes on by itself.
    await tab.getByRole('button', { name: 'Sign in with Deft' }).click({ timeout: 30_000 });
    await tab.getByRole('button', { name: /Allow as Maya/ }).click();
    await tab.getByLabel('Email address').fill('maya@home.example');
    await tab.getByRole('button', { name: 'Continue' }).click();
    for (const [name, port] of [['Incoming', outside.imap.port], ['Outgoing', outside.smtp.port]] as const) { const door = tab.getByRole('group', { name: new RegExp(name) }); await door.getByLabel('Server').fill('mail.example', { timeout: 20_000 }); await door.getByLabel('Port').fill(String(port)); }
    await tab.getByLabel('Password', { exact: true }).fill('a made-up password');
    await tab.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(tab.locator('.row[data-row]', { hasText: 'Paper samples' })).toBeVisible({ timeout: 20_000 });

    // The browser of the system opens it in a tab of its own.
    const about = await context.newPage(), address = (await window.shows(/it is about your key: (\S+)/))[1]!;
    await about.goto(address);
    await expect(about.getByRole('heading', { name: 'Keep a copy of your key' })).toBeVisible();
    await expect(about.getByText(maya.places.key)).toBeVisible();
    // Our own program puts the copy into the folder for downloads. Nothing of the key goes through the browser.
    const answers: string[] = [], key = readFileSync(maya.places.key, 'utf8').trim(), lies = join(maya.user, 'Downloads', 'deft-email-key.txt');
    mkdirSync(join(maya.user, 'Downloads'));
    about.on('response', (answer) => { void answer.text().then((text) => answers.push(text), () => {}); });
    await about.reload();
    await about.getByRole('button', { name: 'Save a copy of the key' }).click();
    await expect(about.getByRole('status')).toContainText('Move it to a USB stick');
    await expect(about.getByText(lies)).toBeVisible();
    expect([readFileSync(lies, 'utf8').trim(), answers.length > 1, answers.some((text) => text.includes(key))]).toEqual([key, true, false]);
    if (process.env.PICTURES) for (const theme of ['light', 'dark'] as const) { await about.emulateMedia({ colorScheme: theme }); await about.screenshot({ path: `test-results/own/key-${theme}.png` }); }
    await about.getByRole('button', { name: 'Go to my mail' }).click();
    await expect(about.locator('.row[data-row]', { hasText: 'Paper samples' })).toBeVisible();
    expect(wrong).toEqual([]);
    await Promise.all([tab.goto('about:blank'), about.goto('about:blank')]);
    window.type('q');
    expect(await window.ended).toBe(0);
  } finally { await outside.stop(); }
});
