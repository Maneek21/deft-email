/** The page opens without a line, from a store that holds its files and nothing else. A new version of the server brings its page at once, and where the worker is broken everything is as without it. */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, isPhone, loads, looks, row, stored, test, visit, type World } from './world.ts';

test('without a line the page opens with the mail that is kept on this device, at the list, at a thread and out of Deft', async ({ world, context }) => {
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
  // Out of Deft into a window of its own: for the person whose mail is here, and for nobody else.
  for (const [person, there] of [['u_maya', true], ['u_hanne', false]] as const) {
    const own = await context.newPage();
    await own.goto(`${world.url}/for#${person}.w_studio`);
    if (there) await expect(row(own, 'Paper samples')).toBeVisible(); else await expect(own.getByRole('alert')).toContainText('Email could not be reached.');
    if (!there) await expect(own.locator('.row')).toHaveCount(0);
    await own.close();
  }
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
  // The way back from Deft, and a file behind a signed address, with the line cut: nothing of ours answers.
  await world.line.cut();
  for (const path of ['/signed-in?code=a&state=b', '/api/signed/abc', '/api/me', '/mcp']) expect([path, await (await context.newPage()).goto(world.url + path).then(() => 'came', () => 'nobody')]).toEqual([path, 'nobody']);
});

for (const past of [true, false]) test(`the way back from Deft, a file behind a signed address and the list ask the server once each, ${past ? 'past the worker' : 'also in a browser that cannot go past it'}`, async ({ world, context }) => {
  if (!past) world.line.how.says = { what: /^\/worker\.js/, status: 200, text: (await (await fetch(`${world.url}/worker.js`)).text()).replaceAll('addRoutes', 'addNothing'), type: 'text/javascript' };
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
  world.line.asked.length = 0;
  await visit(await context.newPage(), `${world.url}/api/signed/abc`, world.line);
  expect(world.line.asked.filter((one) => one.path.startsWith('/api/signed')).length).toBe(1);
});

test('a new version of the server: its page is there with the next load, once, and what was being written stays', async ({ world, context }) => {
  const page = await world.enter(context);
  await stored(page);
  await page.reload();
  await expect(row(page, 'Paper samples')).toBeVisible();
  await page.getByRole('button', { name: isPhone(page) ? 'Write' : 'New message', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message' }).click();
  await page.keyboard.type('Half a sen');
  await world.update('Email 2');
  await page.keyboard.type('tence');
  // The worker of the new page is there already. It goes on with the old one, also with parts it asks for only now, which the server does not have any more.
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
  await stored(page, 'Email 2');
  const part = await page.evaluate(async () => { const old = (await (await caches.open((await caches.keys())[0]!)).keys()).map((one) => new URL(one.url).pathname).find((path) => /SignIn-.*js$/.test(path))!; return [(await fetch(old, { cache: 'reload' })).status, old] as const; });
  expect([part[0], (await fetch(world.url + part[1])).status]).toEqual([200, 404]);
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
  await expect(page).toHaveTitle('Email 3');
  await stored(page, 'Email 3');
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(2);
});

test('an open page takes the new version by itself while nobody looks, at the same thread, and only once', async ({ world, context }) => {
  // Most of it is waiting for what must not happen.
  test.setTimeout(60_000);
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
  // A note that was begun is kept, and still the page is not taken from under it.
  const note = async (words: string) => { if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click(); await page.getByRole('textbox', { name: 'Private note' }).fill(words); if (isPhone(page)) { await page.getByRole('textbox', { name: 'Private note' }).blur(); await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0); } };
  await note('She pays la');
  await looks(page, false); await page.waitForTimeout(1000); await looks(page, true);
  expect(n()).toBe(0);
  await note('');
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
  // Two servers answer by turns, and one of them is older.
  for (const title of ['Email 2', 'Email 3']) { await world.update(title); await looks(page, true); await check(); await page.waitForTimeout(1500); await looks(page, false); await page.waitForTimeout(1000); }
  expect(n()).toBe(2);
});

/** What a person can have open and would miss. `over`: how it ends without anything lost. */
const BUSY: Record<string, { go: (page: Page) => Promise<void>; over: (page: Page) => Promise<void> }> = {
  'a reminder is being chosen': {
    go: async (page) => { await row(page, 'Waits for you').locator('[data-main]').click(); await expect(page.locator('.mail-frame').last()).toBeVisible(); await page.getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name: 'Remind me if nobody answers' }).click(); await expect(page.getByRole('dialog', { name: 'Remind me if nobody answers' })).toBeVisible(); },
    over: async (page) => { await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0); },
  },
  'a saved reply is being written in the settings': {
    go: async (page) => { await settings(page); await page.getByRole('button', { name: 'New saved reply' }).click(); await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Opening hours'); await page.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.type('We are open from nine'); },
    over: async (page) => { await page.getByRole('button', { name: 'Cancel' }).click(); await page.getByRole('button', { name: 'Throw it away' }).click(); await page.getByRole('button', { name: /^(Close the settings|Back to your mail)$/ }).click(); },
  },
  'a saved reply was deleted, and only the message brings it back': {
    go: async (page) => { await settings(page); await page.getByRole('button', { name: 'Delete Thank you' }).click(); await expect(page.locator('.toast')).toContainText('is deleted'); await page.getByRole('button', { name: /^(Close the settings|Back to your mail)$/ }).click(); },
    over: async (page) => { await page.locator('.toast').getByRole('button', { name: 'Close this message' }).click(); },
  },
};
const settings = async (page: Page) => { if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click(); await page.getByRole('menuitem', { name: 'Settings' }).click(); await expect(page.getByRole('heading', { name: 'Saved replies' })).toBeVisible(); };
for (const [what, { go, over }] of Object.entries(BUSY)) test(`a new version waits while ${what}`, async ({ world, context }) => {
  world.deliver({ from: { name: 'Maya', email: 'maya@studio.example' }, to: [{ name: 'Bea Oduya', email: 'bea@lanternbooks.example' }], subject: 'Waits for you', text: 'Would Thursday suit you?', place: 'sent' });
  world.deliver({ from: { name: 'Maya', email: 'maya@studio.example' }, subject: 'Waits for you', text: 'Would Thursday suit you?', unread: false });
  await world.one.signIn('u_maya').then((maya) => maya.ask('newReply', { in: { key: crypto.randomUUID(), name: 'Thank you', html: '<div>Thank you.</div>', mailbox: null } }));
  const page = await world.enter(context), n = loads(page);
  await stored(page);
  await go(page);
  await world.update('Email 2');
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
  await stored(page, 'Email 2');
  await looks(page, false);
  await page.waitForTimeout(1000);
  expect(n()).toBe(0);
  await looks(page, true);
  await over(page);
  await looks(page, false);
  await expect(page).toHaveTitle('Email 2');
  await expect.poll(n).toBe(1);
});

test('whoever connects their first mailbox is not disturbed by a new version', async ({ world, context }) => {
  const page = await world.enter(context), maya = await world.one.signIn('u_maya', world.one.page());
  await stored(page);
  expect((await maya.ask('removeMailbox', { params: { id: world.id }, in: { sure: 'yes' } })).status).toBe(200);
  const address = page.getByRole('textbox', { name: 'Email address' });
  await address.fill('maya@papermill');
  // The message about the mailbox would hold a new page back as well.
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 20_000 });
  await world.update('Email 2');
  const n = loads(page);
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
  await stored(page, 'Email 2');
  await looks(page, false); await page.waitForTimeout(1500); await looks(page, true);
  expect(n()).toBe(0);
  await expect(address).toHaveValue('maya@papermill');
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

test('a newer version that was ready before the page could listen: the page takes it by itself all the same', async ({ world, context }) => {
  const page = await world.enter(context);
  await stored(page);
  await world.update('Email 2');
  world.line.how.slow = { what: /^\/$/, ms: 5000 };
  await page.reload({ waitUntil: 'commit' });
  await expect(row(page, 'Paper samples')).toBeVisible();
  await expect(page).toHaveTitle('Email');
  await stored(page, 'Email 2');
  world.line.how.slow = null;
  await expect.poll(async () => { try { await looks(page, true); await looks(page, false); return await page.title(); } catch { return null; } }, { timeout: 15_000 }).toBe('Email 2');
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
  test('its store is empty, or the browser does not open it: the server is asked', async ({ world, context, browserName }) => {
    const page = await world.enter(context);
    await stored(page);
    await page.evaluate(async () => { for (const name of await caches.keys()) await caches.delete(name); });
    await page.reload();
    await expect(row(page, 'Paper samples')).toBeVisible();
    // Only in Chromium a test can reach into it.
    if (browserName !== 'chromium') return;
    const [worker] = context.serviceWorkers();
    await worker!.evaluate(() => { for (const name of ['match', 'open', 'keys']) Object.defineProperty(caches, name, { value: () => Promise.reject(new Error('no')) }); });
    await page.reload();
    await expect(row(page, 'Paper samples')).toBeVisible();
  });
  for (const [name, says] of [['is missing', { status: 404, text: 'Not here', type: 'text/plain' }], ['is a page of a proxy', { status: 200, text: '<html>Sign in to the network</html>' }]] as const) {
    test(`one of its files ${name}: the one before stays, whole`, async ({ world, context }) => {
      const page = await world.enter(context);
      await stored(page);
      await world.update('Email 2');
      world.line.how.says = { what: /\/assets\/Rail-/, ...says };
      await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update().catch(() => {}); });
      await page.waitForTimeout(1000);
      await world.line.cut();
      await page.reload();
      await expect(page).toHaveTitle('Email');
      await expect(row(page, 'Paper samples')).toBeVisible();
    });
  }
});

/** A page of Deft with Email in a frame, where Maya is signed in. It lies on the same site, so the frame shares everything with a tab of Email. */
async function around(world: World, context: BrowserContext) {
  world.deft.how.says = { what: /^\/around/, status: 200, text: `<!doctype html><title>Deft</title><iframe src="${world.url}/" style="width:900px;height:600px"></iframe><script>
    const frame = document.querySelector('iframe');
    addEventListener('message', ({ data, source }) => { if (source === frame.contentWindow && data.say === 'ready') frame.contentWindow.postMessage({ is: 'deft', v: 1, say: 'now', person: 'u_maya', workspace: 'w_studio', look: 'light', shown: true }, '${world.url}'); });</script>` };
  const page = await context.newPage(), { session } = await world.one.signIn('u_maya'), deft = world.one.config.deft.url;
  await page.addInitScript(([kept, at]) => { if (location.origin === at && !localStorage.getItem('deft-email:session')) localStorage.setItem('deft-email:session', kept!); }, [JSON.stringify({ session, until: Date.now() + 86_400_000, who: { deft, person: 'u_maya', workspace: 'w_studio' }, name: 'Maya' }), world.url]);
  await visit(page, `${deft}/around`, world.deft);
  await expect(page.frameLocator('iframe').locator('.row[data-row]', { hasText: 'Paper samples' })).toBeVisible();
  return page;
}
test('in a frame of Deft no worker is made', async ({ world, context }) => {
  const deft = await around(world, context);
  await deft.waitForTimeout(4000);
  expect(await deft.frames()[1]!.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  expect(world.line.asked.filter((one) => one.path === '/worker.js')).toEqual([]);
});
test('in a frame of Deft no worker answers that is there from a tab', async ({ world, context, browserName }) => {
  await stored(await world.enter(context));
  world.line.asked.length = 0;
  const deft = await around(world, context);
  expect(world.line.asked.filter((one) => one.path === '/').length).toBe(1);
  // Chromium gives the frame the worker of the tab. The others give it none, so there is nothing more to see.
  if (browserName !== 'chromium') return;
  expect(await deft.frames()[1]!.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  // Without a line the frame does not open, as it always was.
  await world.line.cut();
  await deft.reload();
  await deft.waitForTimeout(1000);
  expect(await deft.frames()[1]!.evaluate(() => document.getElementById('root') !== null).catch(() => false)).toBe(false);
});
