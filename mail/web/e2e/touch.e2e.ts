/** What a finger expects on a phone: back closes what is on top, a long press chooses, and nothing lies under the keyboard. */
import { expect, type Page } from '@playwright/test';
import { command, composer, editor, fresh, reply, toasts } from './hand.ts';
import { open, openRow, row, standInOnly, test, turn } from './page.ts';

test.skip(({ isMobile }) => !isMobile, 'Fingers are for a phone.');

const step = (page: Page) => page.evaluate(() => (history.state as { step?: number } | null)?.step ?? 0);
const steps = (page: Page, n: number) => expect.poll(() => step(page)).toBe(n);
const bar = (page: Page) => page.locator('.chosen-bar'), list = (page: Page) => page.locator('.list'), settings = (page: Page) => page.getByRole('heading', { name: 'Settings', level: 1 });
const places = async (page: Page) => { await page.getByRole('button', { name: 'Places' }).click(); await expect(page.getByRole('dialog', { name: 'Places' })).toBeVisible(); };
const toSettings = async (page: Page) => { await places(page); await page.getByRole('button', { name: 'More options' }).click(); await page.getByRole('menuitem', { name: 'Settings' }).click(); await expect(settings(page)).toBeVisible(); };

test('back closes the menu of a button, then the sheet it is in', async ({ page }) => {
  await open(page);
  await places(page);
  await page.getByRole('button', { name: 'More options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await steps(page, 2);
  await page.goBack();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Places' })).toBeVisible();
  await page.goBack();
  await expect(page.locator('.dialog')).toHaveCount(0);
  await expect(list(page)).toBeVisible();
  await steps(page, 0);
});

test('back leaves the settings and what was opened out of them, one after the other', async ({ page }) => {
  await open(page);
  await toSettings(page);
  await steps(page, 1);
  await page.getByRole('button', { name: 'Connect a mailbox' }).click();
  await expect(page.getByLabel('Email address')).toBeVisible();
  await page.goBack();
  await expect(settings(page)).toBeVisible();
  await steps(page, 1);
  await page.goBack();
  await expect(row(page, 'proof')).toBeVisible();
  await steps(page, 0);
  // From a notice in the list there are no settings in between.
  await turn(page, 'mailboxOut', 'accounts');
  await page.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page.getByRole('heading', { name: /Sign in to Accounts again/ })).toBeVisible();
  await steps(page, 1);
  await page.goBack();
  await expect(row(page, 'proof')).toBeVisible();
  // Settings that were opened with a key over an open thread lead back to it.
  await openRow(page, 'ravi');
  await command(page, 'settings');
  await page.keyboard.press('Enter');
  await expect(settings(page)).toBeVisible();
  await steps(page, 2);
  await page.goBack();
  await expect(page.locator('.thread')).toBeVisible();
  await page.goBack();
  await expect(row(page, 'ravi')).toBeVisible();
});

test('back lets go of chosen rows, then of the search, and closes a hit before both', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.keyboard.type('invoice');
  await expect(row(page, 'po')).toBeVisible();
  await row(page, 'po').locator('[data-main]').click();
  await expect(page.locator('.thread')).toBeVisible();
  await steps(page, 2);
  await page.goBack();
  await expect(page.getByRole('searchbox')).toHaveValue('invoice');
  await row(page, 'po').locator('[data-main]').click({ delay: 600 });
  await expect(bar(page)).toContainText('1');
  await steps(page, 2);
  await page.goBack();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('searchbox')).toHaveValue('invoice');
  await page.goBack();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await expect(row(page, 'proof')).toBeVisible();
  await steps(page, 0);
});

test('back puts a new message away and keeps it, and an answer before its thread', async ({ page }) => {
  await open(page);
  await fresh(page);
  await page.getByLabel('Subject').fill('Benches');
  await page.goBack();
  await expect(composer(page)).toHaveCount(0);
  await expect(list(page)).toBeVisible();
  await expect(toasts(page)).toContainText('Drafts');
  await reply(page, 'home');
  await page.keyboard.type('One word.');
  await steps(page, 2);
  await page.goBack();
  await expect(composer(page)).toHaveCount(0);
  await expect(page.locator('.thread')).toBeVisible();
  await page.goBack();
  await expect(row(page, 'home')).toBeVisible();
  await openRow(page, 'home');
  await page.getByRole('button', { name: 'Go on' }).click();
  await expect(editor(page)).toContainText('One word.');
});

test('an address that comes while the page takes a step off the history opens its thread', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  await steps(page, 1);
  // After a new load nothing is open, and the page goes back that step by itself.
  await page.goBack();
  const id = (await row(page, 'proof').getAttribute('data-row'))!;
  await openRow(page, 'ravi');
  await page.addInitScript((one) => { const { go } = History.prototype; History.prototype.go = function (n) { History.prototype.go = go; go.call(this, n); location.hash = `#/t/${one}`; }; }, id);
  await page.reload();
  await expect(page.locator('.thread')).toHaveAttribute('aria-label', /proof for sign-off/);
  await steps(page, 1);
  await page.goBack();
  await expect(list(page)).toBeVisible();
  // And it stays there: no step of the page itself is left over.
  await page.waitForTimeout(700);
  await expect(list(page)).toBeVisible();
  await steps(page, 0);
});

test('in a tab that was copied, with steps behind it that are not there, back works all the same', async ({ page }) => {
  await open(page);
  await page.evaluate(() => history.replaceState({ step: 9 }, ''));
  await page.reload();
  await expect(row(page, 'ravi')).toBeVisible();
  await openRow(page, 'ravi');
  await steps(page, 1);
  await page.goBack();
  await expect(row(page, 'ravi')).toBeVisible();
  await expect(page.locator('.thread')).toHaveCount(0);
  await steps(page, 0);
});

test('a slow phone counts each step once', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Label' })).toBeVisible();
  await steps(page, 2);
  // Every drawing takes long, and what was pushed is counted.
  await page.evaluate(() => {
    const real = history.pushState.bind(history), seen = window as unknown as { pushed: number };
    seen.pushed = 0;
    history.pushState = (...all) => { seen.pushed++; real(...all); };
    const slow = () => { const end = performance.now() + 120; while (performance.now() < end) { /* busy */ } requestAnimationFrame(slow); };
    requestAnimationFrame(slow);
  });
  await page.goBack();
  await expect(page.getByRole('menuitem', { name: 'Label' })).toHaveCount(0);
  await steps(page, 1);
  await page.goBack();
  await expect(row(page, 'ravi')).toBeVisible();
  await steps(page, 0);
  expect(await page.evaluate(() => (window as unknown as { pushed: number }).pushed)).toBe(0);
});

test('a long press chooses the row, and a finger that stays longer does not take that back', async ({ page }) => {
  await open(page);
  await row(page, 'proof').locator('[data-main]').click({ delay: 1500 });
  await expect(bar(page)).toContainText('1');
  // Another long one on the same row leaves it chosen too. A short press takes it back.
  await row(page, 'proof').locator('[data-main]').click({ delay: 1500 });
  await expect(bar(page)).toContainText('1');
  await row(page, 'proof').locator('[data-main]').click();
  await expect(bar(page)).toHaveCount(0);
  // With a true finger.
  const box = (await row(page, 'lead').boundingBox())!, client = await page.context().newCDPSession(page), touchPoints = [{ x: box.x + 150, y: box.y + box.height / 2 }];
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  await expect(bar(page)).toContainText('1');
  await page.waitForTimeout(700);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(100);
  await expect(bar(page)).toContainText('1');
  await expect(page.locator('.thread')).toHaveCount(0);
});

test('messages, menus and windows stay above the keyboard, and below what has slid away', async ({ page }) => {
  await open(page);
  standInOnly(page, 'one phone is enough');
  await openRow(page, 'ravi');
  // The page keeps its size, the keyboard lies over it, and what is seen has moved down.
  await page.evaluate(() => { const view = window.visualViewport!; Object.defineProperty(view, 'height', { configurable: true, get: () => 508 }); Object.defineProperty(view, 'offsetTop', { configurable: true, get: () => 60 }); view.dispatchEvent(new Event('resize')); });
  const seen = async (what: string) => { await page.locator(what).last().evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished))); const box = (await page.locator(what).last().boundingBox())!; expect(box.y, what).toBeGreaterThanOrEqual(60); expect(box.y + box.height, what).toBeLessThanOrEqual(568); };
  await page.getByRole('button', { name: 'Star' }).click();
  await expect(toasts(page)).toContainText('Undo');
  await seen('.toast');
  await page.getByRole('button', { name: 'Snooze' }).click();
  await expect(page.getByLabel('Another time')).toBeVisible();
  await seen('.menu');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Task' }).click();
  await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible();
  await seen('.dialog');
});

test('a message never lies over what a menu offers', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Label' }).click();
  for (const name of ['Clients', 'Print', 'Family']) await page.getByRole('menuitemcheckbox', { name }).click();
  await expect(toasts(page)).toContainText('Label Family added.');
  await page.locator('.menu').evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
  const menu = (await page.locator('.menu').boundingBox())!, last = (await page.locator('.toast').last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(menu.y + 1);
  // A tall window has its way out at the top, and there it lies further down.
  await page.goBack();
  await expect(page.locator('.menu')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show details' }).click();
  await expect(page.locator('.toast').last()).toBeVisible();
  await page.getByRole('dialog', { name: 'Details' }).getByRole('button', { name: 'Close' }).click({ timeout: 1000 });
  await expect(page.locator('.dialog')).toHaveCount(0);
});
