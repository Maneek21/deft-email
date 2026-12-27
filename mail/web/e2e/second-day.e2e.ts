/** What people miss on their second day: an answered thread that is out of the way, a time that is typed, a thread that is quiet, a row taken to its place, all rows at once, and the next one under the thumb. */
import { expect, type Page } from '@playwright/test';
import { asked, command, editor, goTo, later, openSettings, reply, saved, toasts } from './hand.ts';
import { current, heard, isPhone, isReal, open, openRow, row, settled, test, turn } from './page.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** The switch in the preferences. */
const alwaysArchive = async (page: Page) => {
  await openSettings(page);
  await page.getByRole('group', { name: 'Archive a thread when I answer it' }).getByText('On', { exact: true }).click();
  await button(page, isPhone(page) ? 'Back to your mail' : 'Close the settings').click();
};
const sending = async (page: Page) => (await asked(page, /\/send$/)).at(-1)?.body;
/** Where archived mail is. */
const everywhere = async (page: Page) => { if (isPhone(page)) return goTo(page, 'Archive'); await page.keyboard.press('g'); await page.keyboard.press('a'); await expect(page.getByRole('heading', { name: 'All mail' })).toBeVisible(); };
/** Looks for a row down the whole list: only those in view are in the page. */
const listed = async (page: Page, id: string) => { const rows = page.locator('.rows'); await rows.evaluate((el) => el.scrollTo(0, 0)); for (let i = 0; i < 40; i++) { await page.waitForTimeout(20); if (await row(page, id).count()) return true; if (await rows.evaluate((el) => { const { scrollTop } = el; el.scrollBy(0, el.clientHeight / 2); return el.scrollTop === scrollTop; })) return false; } return false; };
const moves = async (page: Page) => (await heard(page)).filter((one) => one.body?.do === 'move' || one.body?.do === 'mute').map((one) => one.body!.do);

// ── After a reply ───────────────────────────────────────────────
test('send and archive, for one time: the thread is out of the inbox with the press, and archived when the mail has gone', async ({ page }) => {
  await open(page); await reply(page);
  await page.keyboard.type('Thursday at 10 works.');
  await expect(button(page, 'Send')).toBeVisible();
  await page.getByRole('button', { name: 'Send later, or send and archive' }).click();
  await page.getByRole('dialog', { name: 'Send later' }).getByRole('button', { name: 'Send and archive' }).click();
  await expect(toasts(page)).toContainText('Sending and archiving');
  await expect(row(page, 'lead')).toHaveCount(0);
  // One goes on as after archiving: beside the list to the next one, on a phone back to the list.
  if (isPhone(page)) await expect(page.locator('.list')).toBeVisible(); else { expect(await current(page)).not.toBe('lead'); expect(await current(page)).not.toBeNull(); }
  await expect.poll(() => sending(page)).toMatchObject({ archive: true });
  await later(page);
  await expect(toasts(page)).toContainText('Sent and archived.');
  // The page asks for nothing more: it is the server that archives.
  expect(await moves(page)).toEqual([]);
  await everywhere(page);
  await expect.poll(() => listed(page, 'lead')).toBe(true);
  await page.reload();
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  expect(await listed(page, 'lead')).toBe(false);
});
test('taken back, the thread is in the inbox again and the answer is a draft', async ({ page }) => {
  await open(page); await alwaysArchive(page); await reply(page);
  await page.keyboard.type('Thursday at 10 works.');
  await button(page, 'Send and archive').click();
  await expect(row(page, 'lead')).toHaveCount(0);
  await expect.poll(() => sending(page)).toMatchObject({ archive: true });
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(editor(page)).toContainText('Thursday at 10 works.');
  await expect(toasts(page)).toContainText('Not sent. It is a draft again.');
  if (isPhone(page)) { await button(page, 'Close, keep as draft').click(); await page.getByRole('button', { name: 'Back to the list' }).click(); }
  await expect(row(page, 'lead')).toBeVisible();
  await later(page);
  await expect(row(page, 'lead')).toBeVisible();
});
test('with the switch on the button says so, and the other way stands there for one time', async ({ page }) => {
  await open(page); await alwaysArchive(page); await reply(page);
  await expect.poll(async () => (await asked(page, /\/settings$/)).at(-1)?.body).toEqual({ archive: true });
  await page.keyboard.type('Thursday at 10 works.');
  await expect(button(page, 'Send and archive')).toBeVisible();
  await expect(button(page, 'Send')).toHaveCount(0);
  await command(page, 'keep in');
  await expect(page.getByRole('option').first()).toHaveText(/Send, keep in the inbox/);
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Sending');
  await expect.poll(async () => (await sending(page)) !== undefined).toBe(true);
  expect(await sending(page)).not.toHaveProperty('archive');
  // The thread stays open, and in the list.
  await expect(page.locator('[data-thread-scroll]')).toBeVisible();
  await later(page);
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(row(page, 'lead')).toBeVisible();
});
test('it is there for an answer in the inbox only: not for a new mail, one that is passed on, or a thread that is archived already', async ({ page }) => {
  await open(page); await alwaysArchive(page); await openRow(page, 'lead');
  if (isPhone(page)) { await button(page, 'More').click(); await page.getByRole('menuitem', { name: 'Forward' }).click(); } else await page.keyboard.press('f');
  await expect(button(page, 'Send')).toBeVisible();
  await expect(button(page, 'Send later')).toBeVisible();
  await button(page, 'Close, keep as draft').click();
  await everywhere(page);
  await openRow(page, 'arch1');
  if (isPhone(page)) await button(page, 'Reply').click(); else await page.keyboard.press('r');
  await expect(editor(page)).toBeFocused();
  await expect(button(page, 'Send')).toBeVisible();
});
test('for later the thread leaves when the mail goes, and not before', async ({ page }) => {
  await open(page); await alwaysArchive(page); await reply(page);
  await page.keyboard.type('Thursday at 10 works.');
  await page.getByRole('button', { name: /^Send later/ }).click();
  await page.getByRole('button', { name: /^Tomorrow morning/ }).click();
  await expect(toasts(page)).toContainText('The thread is archived then.');
  await expect(page.locator('.delivery').first()).toContainText('and this thread is archived');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(row(page, 'lead')).toBeVisible();
  await settled(page);
  await later(page, 24 * 3_600_000);
  await expect(row(page, 'lead')).toHaveCount(0, { timeout: 10_000 });
});
test('an answer that comes in while it can be taken back stays in the inbox', async ({ page }) => {
  await open(page); await alwaysArchive(page); await reply(page);
  await page.keyboard.type('Thursday at 10 works.');
  await button(page, 'Send and archive').click();
  await expect(row(page, 'lead')).toHaveCount(0);
  await expect.poll(() => sending(page)).toMatchObject({ archive: true });
  await turn(page, 'arriveOn', 'lead', 'One more thing.');
  await expect(row(page, 'lead')).toBeVisible();
  await later(page);
  await expect(toasts(page)).toContainText('Sent.');
  await expect(row(page, 'lead')).toBeVisible();
  await expect(row(page, 'lead')).toHaveAttribute('data-unread', 'true');
});
test('refused, it is back in the inbox and says why', async ({ page }) => {
  await open(page); await alwaysArchive(page); await reply(page);
  await turn(page, 'nextSend', isReal(page) ? { people: [{ email: 'henrik@palisadelegal.example', is: 'refused' }] } : { state: 'refused', text: 'The mail server did not take it.' });
  await page.keyboard.type('Thursday at 10 works.');
  await button(page, 'Send and archive').click();
  await expect(row(page, 'lead')).toHaveCount(0);
  await expect.poll(() => sending(page)).toMatchObject({ archive: true });
  await later(page);
  await expect(toasts(page)).toContainText('Not sent.');
  await expect(row(page, 'lead')).toBeVisible();
});
test('without a line it is out of the way at once, says that it waits, and goes when the line is back', async ({ page }) => {
  await open(page); await alwaysArchive(page); await reply(page);
  await page.keyboard.type('Thursday at 10 works.');
  await saved(page); await settled(page);
  await turn(page, 'offline', true);
  await page.keyboard.type(' Or Friday.');
  await expect(page.locator('.saved').first()).toHaveText('Saved on this device');
  await button(page, 'Send and archive').click();
  await expect(row(page, 'lead')).toHaveCount(0);
  await expect(toasts(page)).toContainText(/This goes out when (you are back online|Email answers again)\./);
  await turn(page, 'offline', false);
  await expect.poll(async () => { await later(page, 2000); return sending(page); }, { timeout: 15_000 }).toMatchObject({ archive: true });
});

// ── Mute ────────────────────────────────────────────────────────
const mute = async (page: Page, id: string) => { await openRow(page, id); if (isPhone(page)) { await button(page, 'More').click(); await page.getByRole('menuitem', { name: 'Mute' }).click(); } else await page.keyboard.press('m'); };
test('mute: it leaves the inbox, new mail in it stays out and says nothing, and it can be found', async ({ page }) => {
  await open(page); await mute(page, 'ravi');
  await expect(toasts(page)).toContainText('Muted. New mail in this thread skips the inbox.');
  await expect(row(page, 'ravi')).toHaveCount(0);
  await settled(page);
  expect(await moves(page)).toEqual(['mute']);
  await turn(page, 'arriveOn', 'ravi', 'And one more thing.');
  await turn(page, 'mailFrom', 'after-it', 'dana', 'After it');
  await expect.poll(() => listed(page, 'after-it')).toBe(true);
  expect(await listed(page, 'ravi')).toBe(false);
  await expect(page.locator('[data-announcer]')).not.toContainText('Ravi');
  if (isPhone(page)) await page.getByRole('button', { name: 'Search' }).click(); else await page.keyboard.press('/');
  await page.keyboard.type('is:muted');
  await expect(row(page, 'ravi')).toBeVisible();
  await expect(row(page, 'ravi')).toContainText('Muted');
  await openRow(page, 'ravi');
  // There it ends, and nothing comes back by itself.
  await page.getByRole('button', { name: 'Muted Unmute' }).click();
  await expect(toasts(page)).toContainText('Not muted any more.');
  await settled(page);
  expect((await heard(page)).filter((one) => one.body?.do === 'mute').map((one) => one.body!.on)).toEqual([true, false]);
  await goTo(page, 'Inbox');
  await expect.poll(() => listed(page, 'after-it')).toBe(true);
  expect(await listed(page, 'ravi')).toBe(false);
  await turn(page, 'arriveOn', 'ravi', 'Now it comes back.');
  await expect.poll(() => listed(page, 'ravi')).toBe(true);
});
test('mute is taken back with undo, and ends with an answer', async ({ page }) => {
  await open(page); await mute(page, 'ravi');
  await expect(row(page, 'ravi')).toHaveCount(0);
  await settled(page);
  if (isPhone(page)) await toasts(page).getByRole('button', { name: 'Undo' }).click(); else await page.keyboard.press('z');
  await expect(row(page, 'ravi')).toBeVisible();
  await settled(page);
  await openRow(page, 'ravi');
  await expect(page.locator('.thread-head')).not.toContainText('Muted');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await mute(page, 'ravi'); await settled(page);
  await everywhere(page); await openRow(page, 'ravi');
  await expect(page.locator('.thread-head')).toContainText('Muted');
  if (isPhone(page)) await button(page, 'Reply').click(); else await page.keyboard.press('r');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type('One more thing from me.');
  await button(page, 'Send').click();
  await expect.poll(async () => (await sending(page)) !== undefined).toBe(true);
  await later(page);
  await expect(page.locator('.thread-head')).not.toContainText('Muted');
});
test('mute stands in Ctrl K and in the list of keys', async ({ page }) => {
  test.skip(isPhone(page), 'A phone has no keys.');
  await open(page); await page.keyboard.press('j');
  await command(page, 'mute');
  await expect(page.getByRole('option').first()).toHaveText(/^MuteM$/);
  await page.keyboard.press('Escape'); await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByRole('listitem').filter({ hasText: 'Mute, or not any more' })).toContainText('M');
});

// ── Type a time ─────────────────────────────────────────────────
const HINT = 'Type a time, such as fri 9', field = (page: Page) => page.getByRole('textbox', { name: HINT });
/** The lines that can be taken, from the first one on. */
const lines = async (page: Page) => (await page.locator('.menu .menu-item').allTextContents()).map((one) => one.replace(/Enter$/, ''));
/** On a phone the thumb finds the ready times first. */
const intoField = async (page: Page) => { if (isPhone(page)) { await expect(page.locator('.menu .menu-item').first()).toBeFocused(); await field(page).click(); } await expect(field(page)).toBeFocused(); };
const acts = async (page: Page, what: string) => (await heard(page)).filter((one) => one.body?.do === what).map((one) => one.body!);
test('snooze: a typed time says what it means, and Enter takes it', async ({ page }) => {
  await open(page); await openRow(page, 'ravi');
  if (isPhone(page)) await button(page, 'Snooze').click(); else await page.keyboard.press('b');
  await intoField(page);
  expect(await lines(page)).toEqual(['Later today3:00 PM', 'Tomorrow morning8:00 AM', 'Monday morningDec 14, 8:00 AM']);
  const high = (await page.locator('.menu').boundingBox())!;
  await page.keyboard.type('mor');
  await expect.poll(() => lines(page)).toEqual(['Tomorrow morning8:00 AM', 'Monday morningDec 14, 8:00 AM']);
  await field(page).fill('fri 9');
  await expect.poll(() => lines(page)).toEqual(['Friday, December 11, 9:00 AM']);
  // Nothing jumps while one types.
  expect(await page.locator('.menu').boundingBox()).toEqual(high);
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Snoozed until Fri, Dec 11, 9:00 AM.');
  await expect(row(page, 'ravi')).toHaveCount(0);
  await settled(page);
  expect((await acts(page, 'snooze')).map((one) => one.until)).toEqual([Date.parse('2026-12-11T09:00:00+01:00')]);
});
test('what is not understood, or is over, says so and takes nothing', async ({ page }) => {
  await open(page); await openRow(page, 'ravi');
  if (isPhone(page)) await button(page, 'Snooze').click(); else await page.keyboard.press('b');
  await intoField(page);
  await page.keyboard.type('soon');
  await expect(page.getByRole('dialog', { name: 'Snooze until' }).getByText('Not understood. Try fri 9, 14:30 or jan 24.')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();
  await field(page).fill('2025-01-01');
  await expect(page.getByText('That time is over.')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeVisible();
  // The calendar of the browser is still there.
  await expect(page.getByLabel('Another time')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  await settled(page);
  expect(await acts(page, 'snooze')).toEqual([]);
});
test('the arrows go on from the first line, a letter goes back into the field, and Enter without a word takes the first ready time', async ({ page }) => {
  await open(page); await openRow(page, 'ravi');
  if (isPhone(page)) await button(page, 'Snooze').click(); else await page.keyboard.press('b');
  await intoField(page);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Tomorrow morning/ })).toBeFocused();
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('ArrowDown'); await page.keyboard.type('t');
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('t');
  await field(page).fill('');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Snoozed until today, 3:00 PM.');
});
test('send later and the reminder take a typed time in the same way', async ({ page }) => {
  await open(page); await reply(page);
  await page.keyboard.type('Thursday at 10 works.');
  await button(page, 'Remind me if nobody answers').click();
  await intoField(page); await page.keyboard.type('in 2 weeks'); await page.keyboard.press('Enter');
  await expect(page.locator('.remind-line')).toContainText('Reminds you Tue, Dec 22, 8:00 AM, if nobody answers.');
  await page.getByRole('button', { name: /^Send later/ }).click();
  await intoField(page); await page.keyboard.type('tom 8:30');
  await expect.poll(async () => (await lines(page))[0]).toBe('Wednesday, December 9, 8:30 AM');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Goes out tomorrow, 8:30 AM.');
  await expect.poll(() => sending(page)).toMatchObject({ at: Date.parse('2026-12-09T08:30:00+01:00') });
});
test('3/4 is read as the browser writes a date', async ({ browser, baseURL, page }) => {
  test.skip(isReal(page), 'It is the page that reads it.');
  const seen: string[] = [];
  for (const locale of ['en-US', 'de-DE']) {
    const context = await browser.newContext({ baseURL: baseURL!, locale, timezoneId: 'Europe/Berlin' }), one = await context.newPage();
    await open(one); await openRow(one, 'ravi'); await command(one, 'snooze'); await one.keyboard.press('Enter');
    await field(one).fill('3/4'); seen.push((await lines(one))[0]!);
    await context.close();
  }
  expect(seen).toEqual(['Thursday, Mar 4, 2027, 8:00 AM', 'Saturday, Apr 3, 2027, 8:00 AM']);
});
