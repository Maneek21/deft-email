/** What people miss on their second day: an answered thread that is out of the way, a time that is typed, a thread that is quiet, a row taken to its place, all rows at once, and the next one under the thumb. */
import { expect, type Page } from '@playwright/test';
import { asked, command, editor, goTo, later, reply, saved, toasts } from './hand.ts';
import { current, heard, isPhone, isReal, open, openRow, row, settled, test, turn } from './page.ts';
import { alwaysArchive, field, hold, mute, nav, take } from './second-states.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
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
  await button(page, 'Send later').click();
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
  await button(page, 'Send later').click();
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
  await button(page, 'Send later').click();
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

// ── Drag, and the box over the list ─────────────────────────────
const card = (page: Page) => page.locator('.drag-card');
const wide = async (page: Page) => { await button(page, 'Wide menu').click(); await expect(nav(page, 'More')).toBeVisible(); await expect(nav(page, /^Tax/)).toBeAttached(); };
test('a row is dragged onto the archive, and comes back with undo', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await open(page);
  await take(page, 'proof', nav(page, 'Archive'));
  await expect(card(page)).toHaveText('1 thread to Archive');
  // What takes it is easy to see, and the rest is quiet.
  await expect(nav(page, 'Archive')).toHaveAttribute('data-over', '');
  await expect(nav(page, /^Snoozed/)).toHaveAttribute('data-takes', '');
  await expect(nav(page, /^Inbox/)).not.toHaveAttribute('data-takes', '');
  expect(await nav(page, 'Starred').evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(0.6);
  await page.mouse.up();
  await expect(card(page)).toHaveCount(0);
  await expect(toasts(page)).toContainText('Thread archived.');
  await expect(row(page, 'proof')).toHaveCount(0);
  // One is still in the inbox: a drop is not a press on the place.
  await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
  await page.keyboard.press('z');
  await expect(row(page, 'proof')).toBeVisible();
  await settled(page);
  expect(await moves(page)).toEqual(['move']);
});
test('a row of a shared mailbox is dragged onto “Given to me”, and onto “Nobody has it” again', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await open(page);
  // One of a mailbox that is not shared is nobody's to give.
  await take(page, 'proof', nav(page, /^Given to me/));
  await expect(nav(page, /^Given to me/)).not.toHaveAttribute('data-takes', '');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await take(page, 'lead', nav(page, /^Given to me/));
  await expect(card(page)).toHaveText('1 thread to you');
  await expect(nav(page, /^Nobody has it/)).not.toHaveAttribute('data-takes', '');
  await page.mouse.up();
  await expect(toasts(page)).toContainText('You have it now.');
  await expect(row(page, 'lead').locator('.row-has')).toHaveAccessibleName('You have it');
  await take(page, 'lead', nav(page, /^Nobody has it/));
  await expect(card(page)).toHaveText('1 thread to nobody');
  await page.mouse.up();
  await expect(toasts(page)).toContainText('Nobody has it now.');
  await settled(page);
  expect((await heard(page)).filter((one) => one.body?.do === 'own').map((one) => (one.body as { person?: string | null }).person)).toEqual([expect.any(String), null]);
});
test('all chosen rows go together, onto a label and into a folder of their mailbox', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await open(page); await wide(page);
  await row(page, 'proof').hover(); await row(page, 'proof').getByRole('checkbox').check(); await row(page, 'ravi').getByRole('checkbox').check();
  await take(page, 'ravi', nav(page, /^Print/));
  await expect(card(page)).toHaveText('2 threads, label Print');
  await page.mouse.up();
  await expect(toasts(page)).toContainText('Label Print added.');
  await expect(row(page, 'ravi')).toContainText('Print');
  await expect(page.locator('.chosen-bar')).toHaveCount(0);
  await settled(page);
  expect((await acts(page, 'label')).map((one) => (one.threads as unknown[]).length)).toEqual([2]);
  // A label of another mailbox does not take it.
  await take(page, 'ravi', nav(page, /^Tax/));
  await expect(card(page)).toHaveText('1 thread');
  await page.mouse.up();
  await settled(page);
  expect(await acts(page, 'label')).toHaveLength(1);
});
test('what is folded opens under the pointer: "More" in the wide menu, and the whole menu in the narrow one', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await open(page);
  await take(page, 'proof', nav(page, 'All places, mailboxes and labels'));
  const places = page.getByRole('dialog', { name: 'Places' });
  await page.clock.runFor(600);
  await expect(places).toBeVisible();
  await hold(page, places.getByRole('button', { name: 'More', exact: true }));
  await page.clock.runFor(600);
  await expect(places.getByRole('button', { name: 'Bin' })).toBeVisible();
  await hold(page, places.getByRole('button', { name: 'Bin' }));
  await expect(card(page)).toHaveText('1 thread to Bin');
  await page.mouse.up();
  await expect(places).toHaveCount(0);
  await expect(toasts(page)).toContainText('Thread moved to the bin.');
  await wide(page);
  await take(page, 'ravi', nav(page, 'More'));
  await page.clock.runFor(600);
  await hold(page, nav(page, 'Spam'));
  await page.mouse.up();
  await expect(toasts(page)).toContainText('Thread marked as spam.');
  await page.clock.runFor(100);
  await expect(nav(page, 'More')).toHaveAttribute('aria-expanded', 'false');
});
test('a place below the edge comes into view while one waits at the edge', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await page.setViewportSize({ width: 1280, height: 480 });
  await open(page); await wide(page);
  const pane = (await page.locator('.side-scroll').boundingBox())!;
  await take(page, 'proof');
  await page.mouse.move(pane.x + 60, pane.y + pane.height - 10, { steps: 4 });
  await expect.poll(async () => { await page.clock.runFor(100); return page.locator('.side-scroll').evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop)); }).toBeLessThan(2);
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(row(page, 'proof')).toBeVisible();
  expect(await moves(page)).toEqual([]);
});
test('onto Snoozed it asks for the time', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await open(page);
  await take(page, 'proof', nav(page, /^Snoozed/));
  await page.mouse.up();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('tom'); await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Snoozed until tomorrow, 8:00 AM.');
  await expect(row(page, 'proof')).toHaveCount(0);
});
test('a press stays a press, and whoever may only read drags nothing', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await open(page);
  const from = (await row(page, 'proof').boundingBox())!;
  await page.mouse.move(from.x + 90, from.y + 20); await page.mouse.down(); await page.mouse.move(from.x + 93, from.y + 22); await page.mouse.up();
  await expect(page.locator('[data-thread-scroll]')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await turn(page, 'may', 'ines', 'read');
  await expect(page.locator('.thread-foot')).toContainText('You can read this mailbox.');
  await page.mouse.move(from.x + 90, from.y + 20); await page.mouse.down(); await page.mouse.move(from.x + 40, from.y + 60, { steps: 5 });
  await expect(card(page)).toHaveCount(0);
  await page.mouse.up();
  // In a window as narrow as a phone a row follows the mouse to the side, as it does a finger.
  await turn(page, 'may', 'ines', 'manage');
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(page.locator('.bottom')).toBeVisible();
  if (!await page.locator('.list').count()) await page.getByRole('button', { name: 'Back to the list' }).click();
  const there = (await row(page, 'ravi').boundingBox())!;
  await page.mouse.move(there.x + 200, there.y + 30); await page.mouse.down(); await page.mouse.move(there.x + 230, there.y + 34, { steps: 4 });
  await expect(card(page)).toHaveCount(0);
  await page.mouse.move(there.x + 200, there.y + 30, { steps: 4 }); await page.mouse.up();
});
test('a finger never drags', async ({ page }) => {
  test.skip(!isPhone(page), 'It is about fingers.');
  await open(page);
  const from = (await row(page, 'proof').boundingBox())!, client = await page.context().newCDPSession(page), y = from.y + from.height / 2;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y }] });
  for (let i = 1; i <= 5; i++) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 100, y: y + i * 12 }] });
  await expect(card(page)).toHaveCount(0);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
});
const box = (page: Page) => page.getByRole('checkbox', { name: 'Choose all' });
test('the box over the list chooses all that is here, then none, and shows some with a line', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await open(page);
  expect(await page.locator('.head-check').evaluate((el) => getComputedStyle(el).opacity)).toBe('0');
  await page.getByRole('heading', { name: 'Inbox' }).hover();
  expect(await page.locator('.head-check').evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  await box(page).click();
  const all = Number(await page.locator('.chosen-bar strong').textContent());
  expect(all).toBeGreaterThan(5);
  await expect(page.locator('.chosen-bar p')).toHaveText(`${all} chosen`);
  await expect(box(page)).toBeChecked();
  await row(page, 'proof').getByRole('checkbox').click();
  await expect(page.locator('.chosen-bar p')).toHaveText(`${all - 1} chosen`);
  expect(await box(page).evaluate((el: HTMLInputElement) => [el.checked, el.indeterminate])).toEqual([false, true]);
  await box(page).click();
  await expect(page.locator('.chosen-bar strong')).toHaveText(String(all));
  await box(page).click();
  await expect(page.locator('.chosen-bar')).toHaveCount(0);
  // It stays under the mouse and keeps the keyboard.
  await expect(box(page)).toBeFocused();
});
test('when more is in the place than is here, the bar says so', async ({ page }) => {
  test.skip(isPhone(page), 'It is for the mouse.');
  await open(page, 'rows=2500');
  await page.keyboard.press('g'); await page.keyboard.press('a');
  await expect(page.getByRole('heading', { name: 'All mail' })).toBeVisible();
  await page.getByRole('heading', { name: 'All mail' }).hover(); await box(page).click();
  const [, n = '', of = ''] = /^([\d,]+) of ([\d,]+) chosen$/.exec((await page.locator('.chosen-bar p').textContent())!) ?? [], count = (text: string) => Number(text.replace(/,/g, ''));
  expect(count(n)).toBeGreaterThan(20); expect(count(of)).toBeGreaterThan(2400); expect(count(of)).toBeGreaterThan(count(n));
  // How many a search would find in the end nobody knows, but that there is more.
  await page.keyboard.press('Escape'); await page.keyboard.press('/'); await page.keyboard.type('the');
  await expect(page.locator('.search-line')).toContainText('More than');
  await page.getByRole('heading', { name: 'Search' }).hover(); await box(page).click();
  await expect(page.locator('.chosen-bar p')).toHaveText(/^\d+ chosen, and there is more$/);
});

// ── The next one, and three small ones ──────────────────────────
test('on a phone the next thread stands below the last mail, and after the last one the way to the list', async ({ page }) => {
  test.skip(!isPhone(page), 'Beside the list nobody needs it.');
  await open(page); await openRow(page, 'proof');
  const next = page.locator('.next-row');
  await expect(next).toContainText('Next'); await expect(next).toContainText('Gita Rao, Tomás'); await expect(next).toContainText('Invoice 2041 has no PO number');
  // It is under the last mail, and as high as a thumb needs.
  expect(await next.evaluate((el) => { const last = document.querySelector('.messages')!.getBoundingClientRect(), { top, height } = el.getBoundingClientRect(); return top >= last.bottom && height >= 44; })).toBe(true);
  await next.click();
  await expect(page.getByRole('heading', { name: 'Invoice 2041 has no PO number', level: 1 })).toBeVisible();
  await expect(page.locator('[data-thread-scroll]')).toBeFocused();
  await page.getByRole('button', { name: 'Back to the list' }).click();
  // The last of a short list.
  await goTo(page, 'Snoozed');
  const last = page.locator('.row[data-row]').last(); await last.locator('[data-main]').click();
  await expect(next).toContainText('That was the last one'); await expect(next).toContainText('To the list');
  await next.click();
  await expect(page.locator('.list')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Snoozed' })).toBeVisible();
});
test('on a desk no row stands below a thread', async ({ page }) => {
  test.skip(isPhone(page), 'It is about a desk.');
  await open(page); await openRow(page, 'proof');
  await expect(page.locator('.message').last()).toBeVisible();
  await expect(page.locator('.next-row')).toHaveCount(0);
});
test('out of office ends on a working day, and its words name the first day back', async ({ page }) => {
  test.skip(isReal(page), 'It is the page that chooses it.');
  const openOn = async (day: string) => { await page.clock.setFixedTime(new Date(day)); await command(page, 'out of office'); await page.keyboard.press('Enter'); const at = await page.getByLabel('Until').inputValue(), words = await page.getByRole('textbox', { name: 'Your words' }).getAttribute('placeholder'); await page.keyboard.press('Escape'); return [at, words]; };
  await open(page); if (!isPhone(page)) await page.keyboard.press('j');
  await expect.poll(() => page.evaluate(() => document.querySelector('.thread, .list') !== null)).toBe(true);
  const back = (day: string) => `I am away until ${day}, and answer then.`;
  expect(await openOn('2026-12-08T10:24:00+01:00')).toEqual(['2026-12-15T09:00', back('Tuesday, December 15')]);
  expect(await openOn('2026-12-12T10:24:00+01:00')).toEqual(['2026-12-21T09:00', back('Monday, December 21')]);
  expect(await openOn('2026-12-13T10:24:00+01:00')).toEqual(['2026-12-21T09:00', back('Monday, December 21')]);
  // Whoever is away until the evening of a Friday is back on Monday.
  await command(page, 'out of office'); await page.keyboard.press('Enter');
  await page.getByLabel('Until').fill('2026-12-18T18:00');
  await expect(page.getByRole('textbox', { name: 'Your words' })).toHaveAttribute('placeholder', back('Monday, December 21'));
});
test('"Save to Knowledge" is its name everywhere, and the card of a task says in words that there is a way back', async ({ page }) => {
  await open(page); await openRow(page, 'proof');
  if (!isPhone(page)) { await button(page, 'Save to Knowledge').hover(); await expect(page.locator('.tooltip')).toContainText('Save to Knowledge'); }
  await button(page, 'More').click();
  await expect(page.getByRole('menuitem', { name: 'Save to Knowledge' })).toBeVisible();
  await page.keyboard.press('Escape');
  if (isPhone(page)) await button(page, 'Task').click(); else await page.keyboard.press('t');
  const task = page.getByRole('dialog', { name: 'New task' });
  await expect(task).toContainText('with a way back to this mail');
  expect(await task.textContent()).not.toMatch(/https?:|press=/);
  // The address still goes along.
  await task.getByRole('button', { name: 'Create task' }).click();
  await expect.poll(async () => (await asked(page, /\/task$/)).map((one) => String(one.body?.text))).toEqual([expect.stringMatching(/^Mail: http\S+\?press=/)]);
});
