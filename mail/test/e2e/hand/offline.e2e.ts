/** The page opens without a line, from a store that holds its files and nothing else. A new version of the server brings its page at once, and where the worker is broken everything is as without it. */
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { startFakeDeft } from '../../fake-deft/index.ts';
import { rig, type Rig } from '../../help/server.ts';
import { line, update, type Line } from './line.ts';
import { expect, isPhone, test as base } from '../site.ts';

type World = { one: Rig; line: Line; /** Their Deft, which lies on the same site. */ deft: Line; url: string; folder: string; /** Another version of the server, with its page. */ update(title: string): Promise<void>; enter(context: BrowserContext): Promise<Page>; id: string };
const test = base.extend<{ world: World }>({
  world: async ({ site, context }, use, info) => {
    const folder = join(mkdtempSync(join(tmpdir(), 'deft-email-line-')), 'page'), port = 5900 + info.parallelIndex, url = `http://127.0.0.1:${port}`;
    cpSync(site, folder, { recursive: true });
    const small = await startFakeDeft(), deft = await line(port + 10, () => Number(new URL(small.url).port)), one = await rig({ page: folder, deft: small, config: { url, deft: { url: `http://127.0.0.1:${port + 10}`, api: small.url } } }), between = await line(port, () => Number(new URL(one.running.url).port)), maya = await one.signIn('u_maya');
    const { box, id } = one.connect('u_maya', 'maya@studio.example');
    box.deliver({ from: { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, subject: 'Paper samples', text: 'The three samples have arrived.' });
    box.deliver({ from: { name: 'Oscar Lind', email: 'oscar@harbourprint.example' }, subject: 'Proof of the cover', text: 'Here is the proof.', unread: false });
    await one.live(id);
    await context.addInitScript(([kept, port]) => { if (window === top && location.port === port && !localStorage.getItem('deft-email:session')) localStorage.setItem('deft-email:session', kept!); }, [JSON.stringify({ session: maya.session, until: Date.now() + 90 * 86_400_000, who: null, name: '' }), String(port)]);
    await use({ one, line: between, deft, url, folder, id, update: (title) => one.restart(() => update(folder, title)), enter: async (into) => { const page = await into.newPage(); await page.goto(url); await expect(row(page, 'Paper samples')).toBeVisible(); return page; } });
    for (const page of context.pages()) await page.goto('about:blank').catch(() => {});
    await between.stop(); await deft.stop(); await one.stop(); await small.stop();
    rmSync(join(folder, '..'), { recursive: true, force: true });
  },
});
const row = (page: Page, subject: string) => page.locator('.row[data-row]', { hasText: subject });
/** The worker has the page with this title, and it is the one that counts. */
const stored = (page: Page, title = 'Email') => expect.poll(() => page.evaluate(async () => {
  const at = await navigator.serviceWorker.getRegistration(), names = await caches.keys();
  if (!at?.active || at.installing || at.waiting) return null;
  for (const name of names.reverse()) { const one = await (await caches.open(name)).match('/index.html'); if (one) return /<title>(.*)<\/title>/.exec(await one.text())?.[1]; }
  return null;
}), { timeout: 15_000 }).toBe(title);
/** How often the page is loaded from now on. */
const loads = (page: Page) => { let n = 0; page.on('domcontentloaded', () => { n++; }); return () => n; };
/** The person looks at something else, or is back. */
const looks = (page: Page, on: boolean) => page.evaluate((state) => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: state }); Object.defineProperty(document, 'hidden', { configurable: true, value: state === 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); }, on ? 'visible' : 'hidden');

test('without a line the page opens with the mail that is kept on this device, at the list and at a thread', async ({ world, context }) => {
  const page = await world.enter(context);
  await row(page, 'Paper samples').locator('[data-main]').click();
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('The three samples')).toBeVisible();
  const thread = await page.evaluate(() => document.querySelector<HTMLElement>('.row[data-current="true"]')?.dataset.row) ?? world.one.store.mail(world.id).list({ list: 'inbox', limit: 9 }).find((it) => it.subject === 'Paper samples')!.id;
  await stored(page);
  await world.line.cut();
  await page.reload();
  await expect(row(page, 'Proof of the cover')).toBeVisible();
  await expect(page.getByText(/You are offline|Email does not answer/).first()).toBeVisible();
  // A thread by its address, in a new tab, with its text.
  const tab = await context.newPage();
  await tab.goto(`${world.url}/t/${encodeURIComponent(thread)}`);
  await expect(tab.locator('.mail-frame').last().contentFrame().getByText('The three samples')).toBeVisible();
  // What was not on the screen before is here too: every part of the page.
  if (isPhone(tab)) { await tab.getByRole('button', { name: 'Back to the list' }).click(); await tab.getByRole('button', { name: 'Places' }).click(); await tab.getByRole('button', { name: 'More options' }).click(); } else await tab.getByRole('button', { name: /more options/ }).click();
  await tab.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(tab.getByRole('heading', { name: 'This device' })).toBeVisible();
  // The line is back, and so is the server.
  await world.line.mend();
  await page.reload();
  await expect(row(page, 'Paper samples')).toBeVisible();
});

test('the store holds the files of the page and nothing else, and the server is always asked for everything else', async ({ world, context }) => {
  const page = await world.enter(context);
  await stored(page);
  const from: { path: string; worker: boolean }[] = [];
  context.on('response', (answer) => { const { pathname, origin } = new URL(answer.url()); if (origin === world.url) from.push({ path: pathname, worker: answer.fromServiceWorker() }); });
  await page.reload();
  await row(page, 'Paper samples').locator('[data-main]').click();
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('The three samples')).toBeVisible();
  await page.waitForTimeout(500);
  const held = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((one) => new URL(one.url).pathname)))).flat());
  expect(held.length).toBeGreaterThan(30);
  expect(held.filter((path) => path !== '/index.html' && !path.startsWith('/assets/'))).toEqual([]);
  expect(from.filter((one) => one.path.startsWith('/api/')).length).toBeGreaterThan(4);
  expect(from.filter((one) => one.path.startsWith('/api/') && one.worker)).toEqual([]);
  expect(from.filter((one) => one.path.startsWith('/assets/') && !one.worker)).toEqual([]);
  // The way back from Deft, and a file behind a signed address, with the line cut: nothing of ours answers.
  await world.line.cut();
  for (const path of ['/signed-in?code=a&state=b', '/api/signed/abc', '/api/me', '/mcp']) expect([path, await (await context.newPage()).goto(world.url + path).then(() => 'came', () => 'nobody')]).toEqual([path, 'nobody']);
});

test('the way back from Deft asks the server once', async ({ world, context }) => {
  const page = await world.enter(context);
  await stored(page);
  world.line.asked.length = 0;
  await page.goto(`${world.url}/signed-in?code=a&state=b`);
  await expect(row(page, 'Paper samples')).toBeVisible();
  expect(world.line.asked.filter((one) => one.path.startsWith('/signed-in')).length).toBe(1);
  world.line.asked.length = 0;
  await page.goto(`${world.url}/`);
  await expect(row(page, 'Paper samples')).toBeVisible();
  expect(world.line.asked.filter((one) => one.path === '/').length).toBe(1);
});

test('a new version of the server: its page is there with the next load, once, and what was being written stays', async ({ world, context }) => {
  const page = await world.enter(context);
  await stored(page);
  await page.getByRole('button', { name: isPhone(page) ? 'Write' : 'New message', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message' }).click();
  await page.keyboard.type('Half a sen');
  await world.update('Email 2');
  // It goes on with the old page, also with parts it did not need so far.
  await page.keyboard.type('tence');
  await looks(page, false); await page.waitForTimeout(500); await looks(page, true);
  await expect(page).toHaveTitle('Email');
  const n = loads(page);
  await page.reload();
  await expect(page).toHaveTitle('Email 2');
  await stored(page, 'Email 2');
  await page.waitForTimeout(500);
  expect(n()).toBe(1);
  if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('dialog').getByRole('button', { name: /^Drafts/ }).click(); } else await page.getByRole('button', { name: /^Drafts/ }).click();
  await expect(page.locator('.row', { hasText: 'Half a sentence' })).toBeVisible();
  // Only the page before stays beside the new one.
  await world.update('Email 3');
  await page.reload();
  await stored(page, 'Email 3');
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBe(2);
});

test('an open page takes the new version by itself while nobody looks, at the same thread, and only once', async ({ world, context }) => {
  const page = await world.enter(context);
  await row(page, 'Paper samples').locator('[data-main]').click();
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('The three samples')).toBeVisible();
  await expect.poll(() => world.one.store.mail(world.id).counts('inbox')).toMatchObject({ needs: { unread: 0 }, rest: { unread: 0 } });
  await stored(page);
  await world.update('Email 2');
  const n = loads(page), check = () => page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
  await check();
  await page.waitForTimeout(1500);
  // The person looks at it, so it stays as it is.
  await expect(page).toHaveTitle('Email');
  await looks(page, false);
  await expect(page).toHaveTitle('Email 2');
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('The three samples')).toBeVisible();
  await page.waitForTimeout(4000);
  expect(n()).toBe(1);
  // Something in between gives out an old page for ever. Nobody runs in a circle.
  world.line.how.says = { what: /^\/(t\/.*)?$/, status: 200, text: await (await fetch(`${world.url}/`)).text(), type: 'text/html; charset=utf-8' };
  await world.update('Email 3');
  await looks(page, true); await check(); await page.waitForTimeout(1500); await looks(page, false);
  await expect.poll(n).toBe(2);
  await page.waitForTimeout(3000);
  await looks(page, true); await looks(page, false);
  await page.waitForTimeout(1000);
  expect(n()).toBe(2);
});

test('a server that takes too long, or a proxy that says it is away: the page is there after a moment, and the next load brings the new one', async ({ world, context }) => {
  const page = await world.enter(context);
  await stored(page);
  let began = 0;
  for (const status of [502, 503]) { world.line.how.says = { what: /./, status, text: 'Bad gateway' }; began = Date.now(); await page.reload({ waitUntil: 'commit' }); await expect(row(page, 'Paper samples')).toBeVisible(); expect(Date.now() - began).toBeLessThan(3000); }
  world.line.how.says = null;
  world.line.how.slow = { what: /^\/$/, ms: 20_000 };
  began = Date.now();
  await page.reload({ waitUntil: 'commit' });
  await expect(row(page, 'Paper samples')).toBeVisible();
  expect(Date.now() - began).toBeLessThan(8000);
  world.line.how.slow = null;
  // An update in the meantime, and a load that still has to do with the old page. The one after that has the new one.
  await world.update('Email 2');
  world.line.how.slow = { what: /^\/$/, ms: 4000 };
  await page.reload({ waitUntil: 'commit' });
  await expect(row(page, 'Paper samples')).toBeVisible();
  await stored(page, 'Email 2');
  await page.reload({ waitUntil: 'commit' });
  await expect(page).toHaveTitle('Email 2');
  await expect(row(page, 'Paper samples')).toBeVisible();
});

test.describe('a worker that is broken or missing', () => {
  for (const [name, says] of [['is not there', { status: 404 }], ['is a page of a proxy', { status: 200, text: '<html>Sign in to the network</html>' }], ['is no program', { status: 200, text: 'this is not (', type: 'text/javascript' }], ['fails', { status: 200, text: 'throw new Error("no")', type: 'text/javascript' }]] as const) {
    test(`it ${name}: Email goes on as without it`, async ({ world, context }) => {
      world.line.how.says = { what: /^\/worker\.js/, ...says };
      const page = await world.enter(context), wrong: string[] = [];
      page.on('pageerror', (error) => wrong.push(String(error)));
      await expect.poll(() => world.line.asked.some((one) => one.path === '/worker.js'), { timeout: 10_000 }).toBe(true);
      await page.reload();
      await row(page, 'Paper samples').locator('[data-main]').click();
      await expect(page.locator('.mail-frame').last().contentFrame().getByText('The three samples')).toBeVisible();
      expect([wrong, await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active ?? null)]).toEqual([[], null]);
    });
  }
  test('its store is empty, or the browser does not open it: the server is asked', async ({ world, context }) => {
    const page = await world.enter(context);
    await stored(page);
    await page.evaluate(async () => { for (const name of await caches.keys()) await caches.delete(name); });
    await page.reload();
    await expect(row(page, 'Paper samples')).toBeVisible();
    const [worker] = context.serviceWorkers();
    await worker!.evaluate(() => { for (const name of ['match', 'open', 'keys']) Object.defineProperty(caches, name, { value: () => Promise.reject(new Error('no')) }); });
    await page.reload();
    await expect(row(page, 'Paper samples')).toBeVisible();
  });
  test('a file is missing while it is installed: the one before stays, whole', async ({ world, context }) => {
    const page = await world.enter(context);
    await stored(page);
    await world.update('Email 2');
    world.line.how.says = { what: /\/assets\/Rail-/, status: 404 };
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update().catch(() => {}); });
    await page.waitForTimeout(1000);
    await world.line.cut();
    await page.reload();
    await expect(page).toHaveTitle('Email');
    await expect(row(page, 'Paper samples')).toBeVisible();
  });
});

test('in a frame of Deft nothing is different: no worker is made there, and none that is there answers', async ({ world, context }) => {
  // On the same site the frame shares everything with a tab of Email.
  const around = `${world.one.config.deft.url}/around`;
  world.deft.how.says = { what: /^\/around/, status: 200, text: `<!doctype html><title>Deft</title><iframe src="${world.url}/" style="width:900px;height:600px"></iframe>` };
  const deft = await context.newPage(), root = deft.frameLocator('iframe').locator('#root');
  await deft.goto(around);
  await expect(root).not.toBeEmpty();
  await deft.waitForTimeout(3000);
  expect(await deft.frames()[1]!.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  const tab = await world.enter(context);
  await stored(tab);
  const from: boolean[] = [];
  context.on('response', (answer) => { const { pathname } = new URL(answer.url()); if (pathname.startsWith('/assets/') || pathname === '/') from.push(answer.fromServiceWorker()); });
  await deft.reload();
  await expect(root).not.toBeEmpty();
  // It is one that the worker could answer.
  expect(await deft.frames()[1]!.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await deft.waitForTimeout(500);
  expect([from.length > 3, from.includes(true)]).toEqual([true, false]);
  // Without a line the frame does not open, as it always was.
  await world.line.cut();
  await deft.reload();
  await deft.waitForTimeout(1000);
  expect(await deft.frames()[1]!.evaluate(() => document.getElementById('root') !== null).catch(() => false)).toBe(false);
});
