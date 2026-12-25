/** What somebody hears who does not see the page: what changed is said, once, and everything has a name that says what it is. */
import { expect, type Page } from '@playwright/test';
import { editor, fresh, reply, send } from './hand.ts';
import { bring } from './odd-mail.ts';
import { isPhone, open, openRow, row, test, turn } from './page.ts';

/** Writes down what a screen reader is told from now on: the words of a live place each time they change, without what is marked as not to be said. */
const listen = (page: Page) => page.evaluate(() => {
  const said: string[] = [], LIVE = '[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]', last = new Map<Element, string>();
  const words = (el: Element): string => { const copy = el.cloneNode(true) as Element; copy.querySelectorAll('[aria-live="off"], [aria-hidden="true"], button, kbd').forEach((one) => one.remove()); return copy.textContent!.replace(/\s+/g, ' ').trim(); };
  for (const el of document.querySelectorAll(LIVE)) last.set(el, words(el));
  new MutationObserver((all) => {
    const places = new Set<Element>();
    for (const { target, addedNodes } of all) {
      const at = target instanceof Element ? target : target.parentElement, live = at?.closest(LIVE);
      if (live && !at!.closest('[aria-live="off"]')) places.add(live);
      for (const node of addedNodes) if (node instanceof Element) { if (node.matches(LIVE)) places.add(node); node.querySelectorAll(LIVE).forEach((one) => places.add(one)); }
    }
    for (const el of places) { if (!el.isConnected || el.closest('[aria-hidden="true"]')) continue; const now = words(el), before = last.get(el) ?? ''; last.set(el, now); if (now && now !== before) said.push(now.startsWith(before) ? now.slice(before.length).trim() : now); }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  Object.assign(window, { said });
});
const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said);
const hears = (page: Page, what: RegExp) => expect.poll(async () => (await said(page)).filter((one) => what.test(one)).length, { message: String(what) }).toBe(1);

test('what is done to mail is said once, and a clock that runs down is not said each second', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await listen(page);
  await page.getByRole('button', { name: 'Star', exact: true }).last().click();
  await hears(page, /^Thread starred\./);
  await page.locator(isPhone(page) ? '.bottom' : '.thread-bar').getByRole('button', { name: 'Archive' }).click();
  await hears(page, /Thread archived\./);
  if (isPhone(page)) await openRow(page, 'lead'); else await row(page, 'lead').locator('[data-main]').click();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await editor(page).fill('Thursday suits me.');
  await send(page);
  await hears(page, /Sending$/);
  await page.waitForTimeout(2300);
  expect((await said(page)).filter((one) => /\d+ s\b/.test(one))).toEqual([]);
});
test('new mail, a lost connection and its return are said', async ({ page }) => {
  await open(page);
  await listen(page);
  await turn(page, 'arrive');
  await hears(page, /^New mail from /);
  await turn(page, 'offline', true);
  await hears(page, /^No answer since /);
  await turn(page, 'offline', false);
  await page.clock.runFor(40_000);
  await hears(page, /^Checked /);
});
test('a search says how much it found, and that it found nothing', async ({ page }) => {
  await open(page);
  if (isPhone(page)) await page.getByRole('button', { name: 'Search' }).click(); else await page.keyboard.press('/');
  await listen(page);
  await page.keyboard.type('invoice');
  await hears(page, /^\d threads found$/);
  await page.getByRole('searchbox').fill('zeppelin');
  await hears(page, /^Nothing found/);
});
test('people that are added, a file that is uploaded and what stops a mail are said', async ({ page }) => {
  await open(page);
  await fresh(page);
  await listen(page);
  await page.keyboard.type('ama');
  await hears(page, /1 person offered\./);
  await page.keyboard.press('Enter');
  await hears(page, /Amara Oduya added\./);
  await send(page);
  await hears(page, /^There is no subject\.|^Nothing is written yet\./);
});
test('a row says everything that it shows, in the order in which one needs it', async ({ page }) => {
  await open(page);
  const name = (id: string) => row(page, id).locator('[data-main]').evaluate((el) => { const copy = el.cloneNode(true) as Element; copy.querySelectorAll('[aria-hidden="true"]').forEach((one) => one.remove()); copy.querySelectorAll('[role="img"]').forEach((one) => one.replaceWith(` ${one.getAttribute('aria-label')} `)); return copy.textContent!.replace(/\s+/g, ' ').trim(); });
  expect(await name('proof')).toMatch(/^Unread\. Marcus Hale, Hanne, 3 messages\. Has a file 9:31 AM ?Annual report: printer's proof for sign-off ?Clients ?Print ?Sign-off needed before the press slot ?Due Tomorrow$/);
  await bring(page, 'odd-no-name');
  expect(await name('odd-no-name')).toMatch(/^Unread\. no-reply.*\(no subject\)/);
});
test('the parts of the page have names, and the title of a thread is its heading', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await expect(page.getByRole('article', { name: 'Annual report: printer\'s proof for sign-off' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Annual report: printer\'s proof for sign-off' })).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Messages' })).toBeVisible();
  await expect(page.frameLocator('.mail-frame').last().locator('html')).toHaveAttribute('lang', '');
  if (isPhone(page)) { await expect(page.getByRole('navigation', { name: 'This thread' })).toBeVisible(); return; }
  await expect(page.getByRole('complementary', { name: 'Menu' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Details' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Threads' })).toBeVisible();
  await reply(page, 'lead');
  await expect(page.getByRole('region', { name: 'Reply' })).toBeVisible();
});
/** Where the keyboard is can be seen on everything that takes it. */
test('whatever has the keyboard shows it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The same looks, without a keyboard.');
  await open(page);
  await openRow(page, 'walk');
  await expect(page.locator('.rail-about')).toContainText('messages');
  const hidden: string[] = [], seen = new Set<string>();
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
  for (let i = 0; i < 70; i++) {
    await page.keyboard.press('Tab');
    const one = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el.tagName === 'IFRAME') return null;
      // The ring stands on the element itself or on the frame around a field.
      const rings = [el, el.parentElement!, el.parentElement!.parentElement!].some((at) => { const { outlineStyle, outlineWidth, boxShadow, borderColor } = getComputedStyle(at); return (outlineStyle !== 'none' && parseFloat(outlineWidth) > 0) || (at !== el && at.matches(':focus-within') && (boxShadow !== 'none' || borderColor !== getComputedStyle(document.body).borderColor) && at.matches('.search, .to-row')); });
      return { name: el.getAttribute('aria-label') ?? el.textContent!.trim().slice(0, 40), rings, inView: el.getBoundingClientRect().bottom > 0 && el.getBoundingClientRect().top < innerHeight };
    });
    if (!one) continue;
    if (seen.has(one.name) && i > 60) break;
    seen.add(one.name);
    if (!one.rings || !one.inView) hidden.push(one.name);
  }
  expect(seen.size).toBeGreaterThan(30);
  expect(hidden).toEqual([]);
});
