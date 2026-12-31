/** No dead end: what is missing, broken or gone says so in its own place, and there is a way on. */
import { expect, type Page } from '@playwright/test';
import { asked, composer, editor, fresh, goTo, openSettings, reply, saved, send, toasts } from './hand.ts';
import { drafts, isPhone, open, openRow, row, settled, standInOnly, test, turn } from './page.ts';

type Inside = { threads: Map<string, { version: number; messages: { invite: { start: number; end: number } | null }[] }>; tell: (event: unknown) => void };
/** Nobody has this thread any more. */
const takeAway = (page: Page, id: string) => page.evaluate((one) => { const world = window.standIn as unknown as Inside; world.threads.delete(one); world.tell({ is: 'threads', rows: [], gone: [one], arrived: [] }); }, id);
const again = (page: Page) => page.getByRole('button', { name: 'Try again' });

test('a window that can not be loaded says so, the mail goes on, and trying again brings it', async ({ page, quiet }) => {
  await page.route('**/assets/Overlays-*.js*', (route) => route.abort());
  await open(page);
  await openRow(page, 'ravi');
  if (isPhone(page)) await page.getByRole('button', { name: 'Task' }).click(); else await page.keyboard.press('t');
  const window_ = page.getByRole('alertdialog');
  await expect(window_).toContainText('This window could not be loaded');
  await page.keyboard.press('Escape');
  await expect(window_).toHaveCount(0);
  await expect(page.locator('.thread')).toBeVisible();
  if (isPhone(page)) await page.getByRole('button', { name: 'Task' }).click(); else await page.keyboard.press('t');
  await expect(window_).toBeVisible();
  await page.unroute('**/assets/Overlays-*.js*');
  await again(page).click();
  await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible();
  // The browser itself says that a file did not come.
  quiet.length = 0;
});

test('the line goes right after the list came: when it is back, a thread opens and what was pressed goes out, in the same page', async ({ page, quiet }) => {
  let away = true, loads = 0;
  // All files that are asked for after the list. The search by its looks: the picture on its button has the same name, and is there before.
  await page.route(/\/assets\/((Thread|Rail|SignIn|Overlays|Floating|Seldom|Settings|Connect|Toasts|Notices|Places|ThreadBar|Empty|motion|answer|away|going|out|saving|written|upload|signing|reading|copy-more|mail-more|tidy|allow|notify)-|search-[^/]+\.css)/, (route) => (away ? route.abort() : route.continue()));
  page.on('load', () => { loads++; });
  await open(page);
  await row(page, 'proof').locator('[data-main]').click();
  await expect(page.getByRole('alert').first()).toContainText('This part could not be loaded');
  if (isPhone(page)) {
    // It has the whole screen, and a way out of its own.
    await page.getByRole('button', { name: 'Back to the list' }).click();
    await row(page, 'proof').locator('[data-main]').click();
    await expect(page.getByRole('alert').first()).toContainText('This part could not be loaded');
  } else await page.keyboard.press('e');
  await settled(page);
  expect(await asked(page, /\/actions$/)).toEqual([]);
  away = false;
  if (!isPhone(page)) await expect.poll(async () => { await page.clock.runFor(5000); return (await asked(page, /\/actions$/)).filter((one) => one.body?.do === 'move').length; }, { timeout: 10_000 }).toBe(1);
  await again(page).first().click();
  await expect.poll(async () => { await page.clock.runFor(2000); return page.locator('.thread .message').count(); }, { timeout: 10_000 }).toBeGreaterThan(0);
  expect(loads).toBe(1);
  quiet.length = 0;
});

test('Drafts and Scheduled say when the part they need does not come, and show what there is as soon as it does', async ({ page, quiet }) => {
  let away = true;
  await page.route('**/assets/mail-more-*.js*', (route) => (away ? route.abort() : route.continue()));
  await open(page);
  for (const place of ['Drafts', 'Scheduled']) {
    await goTo(page, place);
    await expect(page.locator('.list').getByRole('alert')).toContainText(/This part could not be loaded\s*Email may have been updated meanwhile\./);
    await expect(page.locator('.list .skeletons')).toHaveCount(0);
  }
  // The way out is the page anew: it knows the names of the files as they are now.
  await Promise.all([page.waitForEvent('load'), again(page).click()]);
  await expect(page.locator('.list')).toBeVisible();
  await goTo(page, 'Drafts');
  await expect(page.locator('.list').getByRole('alert')).toBeVisible();
  away = false;
  await expect.poll(async () => { await page.clock.runFor(5000); return page.locator('.list').getByRole('alert').count(); }, { timeout: 10_000 }).toBe(0);
  await expect(page.locator('.list .skeletons')).toHaveCount(0);
  quiet.length = 0;
});

test('a draft that is here already is not taken for all of them while the part that brings the others does not come', async ({ page, quiet }) => {
  let away = true;
  await page.route('**/assets/mail-more-*.js*', (route) => (away ? route.abort() : route.continue()));
  await open(page);
  await fresh(page);
  await page.getByLabel('Subject').fill('Plan');
  await saved(page);
  await page.getByRole('button', { name: 'Close, keep as draft' }).click();
  await goTo(page, 'Drafts');
  const says = page.locator('.list').getByRole('alert'), mine = page.locator('.list .row').filter({ hasText: 'Plan' });
  await expect(says).toContainText(/This part could not be loaded\s*Email may have been updated meanwhile\./);
  await expect(again(page)).toBeInViewport();
  // Both are to be seen, the words above it.
  await expect(mine).toBeInViewport();
  const over = (await says.boundingBox())!, under = (await mine.boundingBox())!;
  expect(over.y + over.height).toBeLessThanOrEqual(under.y + 1);
  away = false;
  await expect.poll(async () => { await page.clock.runFor(5000); return says.count(); }, { timeout: 10_000 }).toBe(0);
  await expect(mine).toBeInViewport();
  quiet.length = 0;
});

test('an editor that was opened before its file was here stays the same one, whatever changes around it', async ({ page }) => {
  await page.route('**/assets/Thread-*.js*', async (route) => { await new Promise((go) => setTimeout(go, 600)); await route.continue(); });
  await open(page);
  await fresh(page);
  await page.getByLabel('Subject').fill('Plan');
  await editor(page).click();
  await page.keyboard.type('One');
  await editor(page).evaluate((el) => { (el as HTMLElement).dataset.same = 'yes'; });
  await turn(page, 'offline', true);
  await page.evaluate(() => { dispatchEvent(new Event('offline')); });
  await page.keyboard.type(' two');
  await turn(page, 'offline', false);
  await page.evaluate(() => { dispatchEvent(new Event('online')); });
  await saved(page);
  await page.keyboard.type(' three');
  await expect(editor(page)).toHaveText('One two three');
  await expect(editor(page)).toHaveAttribute('data-same', 'yes');
  await expect(editor(page)).toBeFocused();
});

test('after an update of the server the page is loaded anew, when somebody tries again', async ({ page, quiet }) => {
  let gone = true;
  await page.route('**/assets/Settings-*.js*', (route) => (gone ? route.fulfill({ status: 404, body: 'Not here.' }) : route.continue()));
  await open(page);
  if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page.getByRole('alert')).toContainText(/This part could not be loaded\s*Email may have been updated meanwhile\./);
  await Promise.all([page.waitForEvent('load'), again(page).click()]);
  gone = false;
  await expect(row(page, 'proof')).toBeVisible();
  await openSettings(page);
  quiet.length = 0;
});

test('the settings and connecting are here before anybody asks, also without a line', async ({ page, quiet }) => {
  const came: string[] = [];
  page.on('requestfinished', (one) => { const [, name] = /assets\/(Settings|Connect)-.*js$/.exec(one.url()) ?? []; if (name) came.push(name); });
  await open(page);
  await expect.poll(() => came.sort()).toEqual(['Connect', 'Settings']);
  await settled(page);
  await page.context().setOffline(true);
  await openSettings(page);
  await page.getByRole('button', { name: 'Connect a mailbox' }).click();
  await expect(page.getByLabel('Email address')).toBeFocused();
  await page.context().setOffline(false);
  // A picture that was not needed before does not come. The browser says so.
  expect(quiet.splice(0).filter((one) => !/ERR_INTERNET_DISCONNECTED/.test(one))).toEqual([]);
});

test('one mail that can not be shown takes nothing else with it', async ({ page, quiet }) => {
  await open(page);
  standInOnly(page, 'a mail with a day that no calendar has');
  await page.evaluate(() => { const held = (window.standIn as unknown as Inside).threads.get('walk')!, { invite } = held.messages.find((one) => one.invite)!; invite!.start = invite!.end = 9e15; held.version++; });
  await page.evaluate(() => { location.hash = '#/t/walk'; });
  await expect(page.locator('.thread')).toContainText('This part does not work right now');
  await expect(page.locator('.mail-frame').last()).toBeVisible();
  if (!isPhone(page)) { await openRow(page, 'proof'); await expect(page.locator('.thread .broken')).toHaveCount(0); }
  quiet.length = 0;
});

test('a draft that is sent or deleted elsewhere while it is open: the thread is there, it is said why, and the keys work', async ({ page }) => {
  await open(page);
  standInOnly(page, 'done in another place');
  const elsewhere = async (what: 'send' | 'drop') => { const { id } = (await drafts(page)).find((one) => one.thread === 'home')!; await page.evaluate(async ([draft, how]) => {
    const { revision } = window.standIn.draftList().find((one) => one.id === draft)!, headers = { authorization: 'Bearer stand-in', 'x-email-server': '1', 'content-type': 'application/json' };
    await window.standIn.fetch(`/api/drafts/${draft}${how === 'send' ? '/send' : ''}`, how === 'send' ? { method: 'POST', headers, body: JSON.stringify({ revision, key: crypto.randomUUID() }) } : { method: 'DELETE', headers });
  }, [id, what] as const); };
  for (const [what, words] of [['drop', 'This draft was deleted in another place.'], ['send', 'This draft was sent from another place.']] as const) {
    await reply(page, 'home');
    await page.keyboard.type('Half a sentence');
    await saved(page);
    await elsewhere(what);
    await expect(composer(page)).toHaveCount(0);
    await expect(page.locator('.thread .message').first()).toBeVisible();
    await expect(toasts(page)).toContainText(words);
    if (isPhone(page)) { await page.getByRole('button', { name: 'Back to the list' }).click(); continue; }
    await page.keyboard.press('s');
    await expect(toasts(page)).toContainText(/Thread starred|Star removed/);
  }
});

test('a draft opens without its thread, and can be written on, sent and deleted', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a thread that is taken away');
  for (const id of ['home', 'ravi']) {
    await reply(page, id);
    await page.keyboard.type(`About ${id}`);
    await saved(page);
    await page.keyboard.press('Escape');
    if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
    await takeAway(page, id);
  }
  await goTo(page, 'Drafts');
  const draft = (words: string) => page.locator('.row', { hasText: words }).locator('[data-main]');
  await draft('About home').click();
  await expect(editor(page)).toContainText('About home');
  await expect(composer(page)).toContainText('The mail you answer is not here any more. This goes out as a new message.');
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
  const [one] = await asked(page, /\/send$/);
  expect(one).toBeDefined();
  await goTo(page, 'Drafts');
  await draft('About ravi').click();
  await expect(editor(page)).toContainText('About ravi');
  await composer(page).getByRole('button', { name: 'Delete this draft' }).click();
  await expect(composer(page)).toHaveCount(0);
  await expect(toasts(page)).toContainText('Draft deleted.');
  await expect(draft('About ravi')).toHaveCount(0);
});

test('without a line a draft opens whose thread is not on this device, and stays when the line is back', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a draft of a thread that was never here');
  await turn(page, 'draftBy', 'arch4', 'Defty', 'This is what I would say.');
  await goTo(page, 'Drafts');
  await turn(page, 'offline', true);
  await expect(page.locator('.notice').first()).toBeVisible();
  await page.locator('.row', { hasText: 'This is what I would say.' }).locator('[data-main]').click();
  await expect(editor(page)).toContainText('This is what I would say.');
  await editor(page).click();
  await page.keyboard.type('More.');
  await turn(page, 'offline', false);
  await page.clock.runFor(20_000);
  await settled(page);
  await page.keyboard.type(' And more.');
  await expect(editor(page)).toContainText('More. And more.');
});

test('a thread that has no mail yet says that it is being fetched, and shows it when it is there', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a mailbox that still fills');
  await page.evaluate(() => {
    const real = window.standIn.fetch;
    window.standIn.fetch = async (url, init) => {
      const answer = await real(url, init);
      // The texts that the page fetches by itself, to keep them, do not have it either.
      if (/threads\/read$/.test(String(url)) && answer.ok) { const { threads } = await answer.json() as { threads: { id: string }[] }; return Response.json({ threads: threads.filter((one) => one.id !== 'ravi') }); }
      if (!/threads\/ravi$/.test(String(url))) return answer;
      const one = await answer.json() as { messages: unknown[] };
      return Response.json({ ...one, messages: [] });
    };
    Object.assign(window, { back: () => { window.standIn.fetch = real; } });
  });
  // The text that lies on this device is older than this row.
  await turn(page, 'arriveOn', 'ravi', 'One more thing.');
  await page.evaluate(() => { location.hash = '#/t/ravi'; });
  await expect(page.locator('.thread')).toContainText('This mail is still being fetched.');
  await page.evaluate(() => { (window as unknown as { back: () => void }).back(); });
  await turn(page, 'arriveOn', 'ravi', 'And another.');
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('And another.')).toBeVisible();
});

test('an address that means nothing opens the inbox', async ({ page }) => {
  await open(page);
  const inbox = async () => { await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible(); await expect(row(page, 'proof')).toBeVisible(); expect(new URL(page.url()).hash).toBe(''); };
  for (const words of ['#/t/%E0%A4%A', '#/nowhere', '#/t/']) { await page.evaluate((hash) => { location.hash = hash; }, words); await inbox(); }
  await page.evaluate(() => { location.hash = '#/t/nobody-has-this'; });
  await expect(toasts(page)).toContainText('The mail in that address is not here.');
  await inbox();
});
