/** What a person does with their mail, with keys on a computer and with a thumb on a phone. */
import { expect, type Locator, type Page } from '@playwright/test';
import { agree, current, heard, isPhone, open, openRow, put, row, settled, shown, sideways, small, standInOnly, test, turn } from './page.ts';

const status = (page: Page) => page.locator('.toasts');
/** Moves a row with a finger. What makes a row follow it is loaded right after the first list, and follows a finger that is there by then. `first`: done with the finger on the row. */
async function swipe(page: Page, id: string, by: number, first?: () => Promise<void>) {
  const box = (await row(page, id).boundingBox())!, client = await page.context().newCDPSession(page), y = box.y + box.height / 2, from = by > 0 ? box.x + 40 : box.x + box.width - 40;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from, y }] });
  const move = (x: number) => client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from + x, y }] });
  await move(by / 8);
  await first?.();
  let i = 0;
  await expect.poll(async () => { await move(by / 8 + (i++ % 2)); return row(page, id).evaluate((one) => Boolean((one as HTMLElement).dataset.swipe)); }, { timeout: 5000 }).toBe(true);
  for (let i = 2; i <= 8; i++) await move((by * i) / 8);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const archive = async (page: Page, id: string) => { if (isPhone(page)) await swipe(page, id, 220); else { await row(page, id).locator('[data-main]').click(); await page.keyboard.press('e'); } await expect(row(page, id)).toHaveCount(0); };

test('read: opening marks it read, and the text is in a frame that runs nothing', async ({ page }) => {
  await open(page);
  await expect(row(page, 'proof')).toHaveAttribute('data-unread', 'true');
  await openRow(page, 'proof');
  const frame = page.locator('.mail-frame').last();
  await expect(frame.contentFrame().getByText('The proof came in from Pressworks')).toBeVisible();
  expect(await frame.getAttribute('sandbox')).not.toContain('allow-scripts');
  const [box, inside] = await Promise.all([frame.boundingBox(), frame.contentFrame().locator('body').evaluate((el) => el.scrollHeight)]);
  expect(Math.abs(box!.height - inside)).toBeLessThan(2);
  await expect.poll(async () => (await heard(page)).filter((one) => one.body?.do === 'read').length).toBe(1);
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(row(page, 'proof')).toHaveAttribute('data-unread', 'false');
});

test('archive, then undo', async ({ page }) => {
  await open(page);
  await archive(page, 'proof');
  await expect(row(page, 'proof')).toHaveCount(0);
  await expect(status(page)).toContainText('Thread archived.');
  if (!isPhone(page)) expect(await current(page)).toBe('po');
  await settled(page);
  if (isPhone(page)) await page.getByRole('button', { name: 'Undo' }).click(); else await page.keyboard.press('z');
  await expect(row(page, 'proof')).toBeVisible();
  await settled(page);
  expect((await heard(page)).filter((one) => /actions/.test(one.line)).map((one) => (one.line.endsWith('/undo') ? 'undo' : one.body!.do)).filter((one) => one !== 'read')).toEqual(['move', 'undo']);
  await page.reload();
  await expect(row(page, 'proof')).toBeVisible();
});

test('many at once', async ({ page }) => {
  await open(page);
  if (isPhone(page)) { await row(page, 'proof').locator('[data-main]').click({ delay: 650 }); await row(page, 'po').locator('[data-main]').click(); await row(page, 'lead').locator('[data-main]').click(); }
  else { await page.keyboard.press('j'); await page.keyboard.press('x'); await page.keyboard.press('Shift+J'); await page.keyboard.press('Shift+J'); }
  await expect(page.locator('.chosen-bar')).toContainText('3');
  await page.locator('.chosen-bar').getByRole('button', { name: 'Archive' }).click();
  await expect(status(page)).toContainText('3 threads archived.');
  await expect.poll(() => shown(page)).not.toEqual(expect.arrayContaining(['po']));
  await settled(page);
  const acts = (await heard(page)).filter((one) => one.body?.do === 'move');
  expect(acts).toHaveLength(1);
  expect((acts[0]!.body!.threads as unknown[]).length).toBe(3);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'po')).toBeVisible();
});

test('a row follows a finger that was on it before the page could move rows', async ({ page }) => {
  test.skip(!isPhone(page));
  let come = () => {};
  const late = new Promise<void>((done) => { come = done; });
  await page.route('**/motion-*.js', async (route) => { await late; await route.continue(); });
  await open(page);
  await swipe(page, 'po', 220, async () => { await expect(row(page, 'po')).not.toHaveAttribute('data-swipe', /./); come(); });
  await expect(status(page)).toContainText('archived');
  await expect(row(page, 'po')).toHaveCount(0);
});
test('a long press counts from the moment the finger came down, also when the page could not choose rows yet', async ({ page }) => {
  test.skip(!isPhone(page));
  let come = () => {};
  const late = new Promise<void>((done) => { come = done; });
  await page.route('**/motion-*.js', async (route) => { await late; await route.continue(); });
  await open(page);
  const box = (await row(page, 'po').boundingBox())!, client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 120, y: box.y + box.height / 2 }] });
  await page.waitForTimeout(600);
  come();
  await expect(page.locator('.chosen-bar')).toBeVisible({ timeout: 2000 });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('.chosen-bar')).toBeVisible();
});
test('a long press chooses also when the page was too busy to look at the clock', async ({ page }) => {
  test.skip(!isPhone(page));
  await open(page);
  const box = (await row(page, 'po').boundingBox())!, client = await page.context().newCDPSession(page);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').some((one) => one.name.includes('/motion-')))).toBe(true);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 120, y: box.y + box.height / 2 }] });
  const busy = page.evaluate(() => { const end = performance.now() + 900; while (performance.now() < end); });
  await page.waitForTimeout(650);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await busy;
  await expect(page.locator('.chosen-bar')).toBeVisible();
  await expect(page.locator('.thread')).toHaveCount(0);
});
test('snooze until tomorrow', async ({ page }) => {
  await open(page);
  if (isPhone(page)) await swipe(page, 'lead', -220); else { await openRow(page, 'lead'); await page.keyboard.press('b'); }
  await page.getByRole('menuitem', { name: /Tomorrow morning/ }).or(page.getByRole('button', { name: /Tomorrow morning/ })).click();
  await expect(status(page)).toContainText('Snoozed until tomorrow, 8:00 AM.');
  await expect(row(page, 'lead')).toHaveCount(0);
  if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: /^Snoozed/ }).click(); } else { await page.keyboard.press('g'); await page.keyboard.press('b'); }
  await expect(row(page, 'lead')).toContainText('Back tomorrow, 8:00 AM');
});

test('label, and the list of the label', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  if (isPhone(page)) { await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('menuitem', { name: 'Label' }).click(); } else await page.keyboard.press('l');
  await page.getByRole('menuitemcheckbox', { name: 'Print' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Print' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.locator('.thread .links')).toContainText('Print');
  if (isPhone(page)) { await page.getByRole('button', { name: 'Back to the list' }).click(); await page.getByRole('button', { name: 'Places' }).click(); } else await page.getByRole('button', { name: /places and mailboxes/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Print/ }).click();
  await expect(row(page, 'ravi')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Print', level: 1 })).toBeVisible();
});

test('offline and back: presses wait, survive a reload, and go out in order', async ({ page }) => {
  await open(page);
  // The texts of the inbox come to this device by themselves.
  await expect.poll(async () => (await heard(page)).filter((one) => one.line.endsWith('/threads/read')).length).toBeGreaterThan(0);
  await page.waitForTimeout(600);
  await turn(page, 'offline', true);
  await expect(page.locator('.notice')).toContainText('You can read, write and sort.');
  await archive(page, 'proof');
  await archive(page, 'po');
  await openRow(page, 'walk');
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('Bring comfortable shoes')).toBeVisible();
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await page.reload();
  await expect(row(page, 'lead')).toBeVisible();
  await expect(row(page, 'proof')).toHaveCount(0);
  await expect(page.locator('.notice')).toContainText('changes go out');
  await turn(page, 'offline', false);
  await expect(page.locator('.notice')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await heard(page)).filter((one) => one.body?.do === 'move').map((one) => (one.body!.threads as { id: string }[])[0]!.id)).toEqual(['proof', 'po']);
  await expect(row(page, 'po')).toHaveCount(0);
});

test('signed out: nothing is shown, and it all comes back after the sign-in', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await settled(page);
  await turn(page, 'signOutAll', 'ended');
  await expect(page.getByRole('heading', { name: 'Welcome back, Ines' })).toBeVisible();
  expect(await page.content()).not.toContain('Pressworks');
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await agree(page);
  await expect(row(page, 'proof')).toBeVisible();
  expect(page.url()).not.toContain('code=');
});

test('a private note that is refused after the page was loaded anew stands in its field again, with all its words', async ({ page }) => {
  standInOnly(page, 'the server refuses a note');
  await open(page);
  const field = page.getByRole('textbox', { name: 'Private note' }), details = async () => { await openRow(page, 'proof'); if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click(); await expect(field).toBeVisible(); };
  await details();
  await turn(page, 'offline', true);
  await field.fill('He is worth it.\nAsk him first.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.locator('.note').last()).toContainText('Saving');
  // It takes some milliseconds until it is written down on this device, and nobody loads the page anew sooner than that.
  await expect.poll(() => page.evaluate(async () => {
    const [one] = await indexedDB.databases(), db = await new Promise<IDBDatabase>((go) => { const ask = indexedDB.open(one!.name!); ask.onsuccess = () => go(ask.result); }), all = await new Promise<unknown[]>((go) => { const ask = db.transaction('waiting').objectStore('waiting').getAll(); ask.onsuccess = () => go(ask.result); });
    db.close();
    return JSON.stringify(all);
  })).toContain('Ask him first.');
  await page.reload();
  await details();
  await expect(field).toHaveValue('');
  await put(page, { refuseNext: { text: 'This note is too much.', fix: null, of: 'addNote' } });
  await turn(page, 'offline', false);
  // In small steps: the message goes again after a while.
  await expect.poll(async () => { await page.clock.runFor(500); return status(page).innerText(); }).toContain('This note is too much.');
  await expect(field).toHaveValue('He is worth it.\nAsk him first.');
});

test('signing out by hand warns about what has not gone out, then leaves nothing', async ({ page }) => {
  await open(page);
  await settled(page);
  await turn(page, 'offline', true);
  await expect(page.locator('.notice')).toContainText('You can read, write and sort.');
  await archive(page, 'proof');
  if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('There is 1 change that has not gone out.');
  await page.getByRole('button', { name: 'Sign out and lose it' }).click();
  await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => !['deft-email:look', 'deft-email:leaving'].includes(key)))).toEqual([]);
});

test('a thread that goes to another group by itself does not take the list along', async ({ page }) => {
  standInOnly(page, 'the group is changed by hand');
  await open(page);
  const rows = page.locator('.rows'), first = page.locator('.row').first(), id = (one: Locator) => one.getAttribute('data-row') as Promise<string>, called = (one: string) => page.locator(`.row[data-row="${one}"]`);
  // As the server says it when an answer has gone.
  const regroup = (thread: string) => page.evaluate((one) => { const there = window.standIn as unknown as { threads: Map<string, { group: string; version: number }>; changed: (all: object[]) => void }, held = there.threads.get(one)!; held.group = 'rest'; held.version++; there.changed([held]); }, thread);
  // Somebody's finger or pointer is on the list.
  await first.hover();
  const top = await id(first), next = await id(page.locator('.row').nth(1));
  await regroup(top);
  await expect.poll(() => id(first)).toBe(next);
  await expect(called(next)).toBeInViewport();
  expect(await rows.evaluate((el) => el.scrollTop)).toBe(0);
  // Further down, what one reads stays where it is.
  await rows.evaluate((el) => { el.scrollTop = 120; });
  await settled(page);
  const [goes, stays] = await rows.evaluate((el) => { const from = el.getBoundingClientRect().top; return [...el.querySelectorAll<HTMLElement>('.row')].map((one) => ({ id: one.dataset.row!, y: one.getBoundingClientRect().top, place: Number(one.ariaPosInSet) })).filter((one) => one.y >= from).slice(0, 2); });
  await regroup(goes!.id);
  await expect(called(stays!.id)).toHaveAttribute('aria-posinset', String(stays!.place - 1));
  expect(Math.abs((await called(stays!.id).boundingBox())!.y - stays!.y)).toBeLessThan(1);
});

test('on a page that stays open after midnight, today is yesterday', async ({ page }) => {
  standInOnly(page, 'the server has another hour');
  await page.clock.install({ time: new Date('2026-12-08T23:59:00+01:00') });
  await open(page, '', false);
  const here = page.locator('.message time').last(), there = row(page, 'lead').locator('time');
  if (!isPhone(page)) await expect(there).toHaveText('8:12 AM');
  await openRow(page, 'lead');
  await expect(here).toHaveText('Today, 8:12 AM');
  // Nobody touches it, and it never slept.
  await page.clock.runFor(100_000);
  await expect(here).toHaveText('Yesterday, 8:12 AM');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(there).toHaveText('Yesterday');
});

test('new mail comes in without a jump, and is said', async ({ page }) => {
  await open(page);
  await page.locator('.rows').evaluate((el) => { el.scrollTop = 300; });
  await settled(page);
  const y = async () => (await row(page, 'home').boundingBox())!.y, before = await y();
  // Every frame is looked at, not only the last one.
  await page.evaluate(() => { const at: number[] = []; Object.assign(window, { at }); const look = () => { const one = document.querySelector('.row[data-row="home"]'); if (one) at.push(one.getBoundingClientRect().top); requestAnimationFrame(look); }; look(); });
  await turn(page, 'arrive');
  await expect(page.getByRole('button', { name: '1 new' })).toBeVisible();
  const moved = await page.evaluate((from) => Math.max(...(window as unknown as { at: number[] }).at.map((one) => Math.abs(one - from))), before);
  expect(moved).toBeLessThan(1);
  await expect(page.locator('[data-announcer]')).toHaveText('New mail from Wren Calloway: Re: Agreement for brand and signs');
  await page.getByRole('button', { name: '1 new' }).click();
  await expect(row(page, 'new1')).toBeInViewport();
  await expect(page.getByRole('button', { name: '1 new' })).toHaveCount(0);
});

test('at the top of the list new mail simply comes in', async ({ page }) => {
  await open(page);
  if (!isPhone(page)) await page.mouse.move(900, 400);
  await turn(page, 'arrive');
  await expect(row(page, 'new1')).toBeInViewport();
});

test('a change the server refuses goes back with its reason', async ({ page }) => {
  await open(page);
  // That it was read is told first, so that the no is about the archive.
  if (!isPhone(page)) { await openRow(page, 'proof'); await page.waitForTimeout(400); await settled(page); }
  await put(page, { refuseNext: { text: 'Accounts is read only for you.', fix: 'Ask Tomás for more.' } });
  if (isPhone(page)) await swipe(page, 'proof', 220); else await page.keyboard.press('e');
  await expect(status(page)).toContainText('Accounts is read only for you. Ask Tomás for more.');
  await expect(status(page)).not.toContainText('archived');
  await expect(row(page, 'proof')).toBeVisible();
});

test('the keys of Gmail work', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const press = async (...keys: string[]) => { for (const key of keys) await page.keyboard.press(key); }, title = page.getByRole('heading', { level: 1 });
  await press('j'); const first = await current(page);
  await press('j', 'k'); expect(await current(page)).toBe(first);
  await press('s'); await expect(row(page, first!).getByRole('img', { name: 'Starred' })).toBeVisible();
  await press('o'); await expect(page.getByRole('region', { name: 'Messages' })).toBeFocused();
  await expect(page.locator('.message').first()).toBeVisible();
  await press('n'); expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.message')))).toBe(true);
  await press('u'); expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.row')))).toBe(true);
  await press('Shift+U'); await expect(row(page, first!)).toHaveAttribute('data-unread', 'true');
  await press('Shift+I'); await expect(row(page, first!)).toHaveAttribute('data-unread', 'false');
  await press('#'); await expect(row(page, first!)).toHaveCount(0); await expect(status(page)).toContainText('moved to the bin');
  await press('z'); await expect(row(page, first!)).toBeVisible();
  await press('!'); await expect(status(page)).toContainText('marked as spam'); await press('z');
  await press(']'); await expect(status(page)).toContainText('archived'); await press('z');
  for (const [keys, name] of [[['g', 's'], 'Starred'], [['g', 'b'], 'Snoozed'], [['g', 'd'], 'Drafts'], [['g', 't'], 'Sent'], [['g', 'a'], 'All mail'], [['g', 'i'], 'Inbox']] as const) { await press(...keys); await expect(title).toHaveText(name); }
  await expect(row(page, 'po')).toBeVisible();
  await press('*', 'a'); await expect(page.locator('.chosen-bar')).toBeVisible(); await press('*', 'n'); await expect(page.locator('.chosen-bar')).toHaveCount(0);
  await press('*', 'u'); await expect(page.locator('.chosen-bar')).toBeVisible(); await press('Escape');
  await press('/'); expect(await page.evaluate(() => document.activeElement?.id)).toBe('mail-search'); await press('Escape');
  await press('?'); await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible(); await press('Escape');
  await press('Control+k'); await expect(page.getByRole('combobox')).toBeFocused(); await page.keyboard.type('scheduled'); await press('Enter'); await expect(title).toHaveText('Scheduled');
});

test('no key does anything while a person types', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  if (isPhone(page)) { await page.getByRole('button', { name: 'Show details' }).click(); }
  const note = page.getByRole('textbox', { name: 'Private note' });
  await settled(page);
  const before = (await heard(page)).length, acts = async () => (await heard(page)).slice(before).filter((one) => /actions/.test(one.line) && one.body?.do !== 'read');
  await note.click();
  await page.keyboard.type('se# !zbvlxjkuo/?gi*a');
  await expect(note).toHaveValue('se# !zbvlxjkuo/?gi*a');
  await settled(page);
  expect(await acts()).toEqual([]);
  if (!isPhone(page)) { await page.locator('#mail-search').click(); await page.keyboard.type('jjee#'); await expect(page.locator('#mail-search')).toHaveValue('jjee#'); expect(await acts()).toEqual([]); }
});

test('keys work while the text of a mail has the keyboard', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await openRow(page, 'proof');
  await page.locator('.mail-frame').last().contentFrame().getByText('Morning both').click();
  await page.keyboard.press('e');
  await expect(status(page)).toContainText('Thread archived.');
});

test('what is marked in a mail is what goes to Knowledge', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await openRow(page, 'proof');
  await page.locator('.mail-frame').last().contentFrame().getByText('Morning both').dblclick({ position: { x: 12, y: 10 } });
  await page.keyboard.press('Shift+S');
  // Who wrote it and when stands before it.
  await expect(page.getByLabel('What to keep')).toHaveValue(/^Marcus Hale wrote on December \d+, 2026.*:\n\nMorning$/);
});

test('pictures from outside load only when asked, the mail\'s own are kept here', async ({ page }) => {
  await open(page);
  await openRow(page, 'gutter');
  const inside = page.locator('.mail-frame').first().contentFrame();
  await expect(inside.getByAltText('The entrance of a museum')).toBeVisible();
  expect(await inside.locator('img[src]').count()).toBe(0);
  expect((await heard(page)).some((one) => one.body?.outside === true)).toBe(false);
  await page.getByRole('button', { name: 'Show pictures' }).click();
  await expect(inside.locator('img[src]')).toHaveCount(2);
  await openRow(page, 'lena');
  await expect(page.locator('.mail-frame').first().contentFrame().locator('img[src^="blob:"]')).toHaveCount(1);
  await settled(page);
  await turn(page, 'offline', true);
  await page.reload();
  await openRow(page, 'lena');
  await expect(page.locator('.mail-frame').first().contentFrame().locator('img[src^="blob:"]')).toHaveCount(1);
});

test('a private note and a task', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click();
  await page.getByRole('textbox', { name: 'Private note' }).fill('He is worth it.');
  await page.keyboard.press('Enter');
  await expect(page.locator('.note')).toContainText('He is worth it.');
  if (isPhone(page)) await page.keyboard.press('Escape');
  await page.getByRole('button', { name: isPhone(page) ? 'Task' : 'Make a task' }).first().click();
  const card = page.getByRole('dialog', { name: 'New task' });
  // In Deft every task is in a project, and the card says who sees it there.
  await expect(card).toContainText('Who sees it: Everyone in Saltmarsh Studio, and guests of the project');
  await card.getByLabel('Project').selectOption('kestrel');
  await card.getByRole('button', { name: 'Create task' }).click();
  await expect(status(page)).toContainText('The task is in Deft.');
});

test('a list to leave with one press', async ({ page }) => {
  await open(page);
  standInOnly(page, 'the list is outside, and nothing goes there from a test');
  await openRow(page, 'gutter');
  await page.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(page.getByRole('dialog')).toContainText('thegutter.example');
  await page.getByRole('dialog').getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(status(page)).toContainText('You have left this list.');
});

test('a long list loads as it is scrolled, and draws only what is seen', async ({ page }) => {
  await open(page, 'rows=5000');
  await expect(page.locator('.group-count').first()).toBeVisible();
  for (let i = 0; i < 12; i++) { await page.locator('.rows').evaluate((el) => { el.scrollTop += 6000; }); await page.waitForTimeout(80); }
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  expect(await page.locator('.row[data-row]').count()).toBeLessThan(40);
  expect(await page.locator('.rows').evaluate((el) => el.scrollTop)).toBeGreaterThan(40_000);
  await expect(page.locator('.group-float')).toContainText('5,036');
});

test('everything can be reached and used with the keyboard alone', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  // The groups come one by one, and j goes to the first row that is there.
  await expect(page.locator('.row[data-row]').first()).toContainText('Annual report');
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  await expect(page.locator('.rail').getByText('messages from them')).toBeVisible();
  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => { const el = document.activeElement as HTMLElement; if (el === document.body) return null; const style = getComputedStyle(el); return { name: el.getAttribute('aria-label') ?? el.textContent!.trim().slice(0, 40) ?? el.tagName, visible: el.matches('iframe') || style.outlineStyle !== 'none' || style.boxShadow !== 'none' || Boolean(el.closest('.search, .palette-field')) }; });
    if (!at) continue;
    expect(at.visible, `no focus ring on ${at.name}`).toBe(true);
    seen.add(at.name);
  }
  for (const name of ['Inbox, 7 need you', 'Archive', 'Snooze', 'Delete', 'More', 'Star', 'Make a task', 'Save to Knowledge', 'Hide details', 'Reply', 'Forward', 'Private note']) expect([...seen]).toContain(name);
});

test('narrow and enlarged: nothing is lost sideways', async ({ page }) => {
  for (const width of [320, 390, 640, 760, 1000]) {
    await page.setViewportSize({ width, height: 700 });
    // A wider page has fewer steps back, and takes them off the history of the browser first.
    await settled(page);
    await open(page, '', width === 320);
    await openRow(page, 'home');
    expect(await sideways(page), `${width} px`).toEqual([]);
  }
});

test('every target is 44 px for a finger', async ({ page }) => {
  test.skip(!isPhone(page));
  await open(page);
  expect(await small(page)).toEqual([]);
  await openRow(page, 'home');
  await settled(page);
  expect(await small(page)).toEqual([]);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  expect(await small(page)).toEqual([]);
});

test('printing puts every message on the paper, unfolded', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await page.evaluate(() => {
    const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { get(this: HTMLIFrameElement) { const view = (real.get as () => Window | null).call(this); if (view && this.className === 'print-frame') view.print = () => { Object.assign(window, { printed: view.document.querySelectorAll('section').length }); }; return view; } });
  });
  await openRow(page, 'home');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Print' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(12);
});

test('on paper stands the older mail under the first message too, and each message keeps its own background', async ({ page }) => {
  test.skip(isPhone(page));
  standInOnly(page, 'two messages made by hand');
  await open(page);
  await page.evaluate(() => {
    const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { get(this: HTMLIFrameElement) {
      const view = (real.get as () => Window | null).call(this);
      if (view && this.className === 'print-frame') view.print = () => {
        const all = [...view.document.querySelectorAll('section')].map((one) => [...one.querySelectorAll('div')].flatMap((part) => part.shadowRoot ? [part.shadowRoot] : []));
        Object.assign(window, { printed: all.map((roots) => ({ text: roots.map((one) => one.textContent).join(' | '), behind: roots.flatMap((one) => [...one.querySelectorAll('td')].map((cell) => view.getComputedStyle(cell).backgroundImage)) })) });
      };
      return view;
    } });
    // Two messages whose files have the same id, as the first file of many mails has. Both quote what came before them.
    window.standIn.turn('plant', 'paper', '<p>First</p>');
    const held = (window.standIn as unknown as { threads: Map<string, { messages: { id: string; html: string; quoted: string | null; files: unknown[] }[] }> }).threads.get('paper')!, [first] = held.messages;
    const cell = '<table><tr><td style="background-image:url(mail-file:p1)">x</td></tr></table>', file = { id: 'p1', name: 'p1.png', type: 'image/png', size: 9, inline: true };
    held.messages = ['First', 'Second'].map((name, i) => ({ ...first!, id: `paper-${i + 1}`, html: `<p>${name}</p>${cell}`, quoted: `<p>Under ${name}</p>`, files: [file] }));
  });
  await openRow(page, 'paper');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Print' }).click();
  const printed = () => page.evaluate(() => (window as unknown as { printed?: { text: string; behind: string[] }[] }).printed);
  await expect.poll(async () => (await printed())?.length).toBe(2);
  const [first, second] = (await printed())!;
  expect(first!.text).toMatch(/First[^]*Under First/);
  // Everything under the later ones stands above them already.
  expect(second!.text).not.toContain('Under Second');
  expect([first!.behind[0], second!.behind[0]]).toEqual([expect.stringMatching(/^url\("blob:/), expect.stringMatching(/^url\("blob:/)]);
  expect(first!.behind[0]).not.toBe(second!.behind[0]);
});
