/** A private note that was begun is not lost: kept with every letter, for one person, beside its thread. */
import { expect, type Page } from '@playwright/test';
import { lostTask, newTask, notKnown } from './deft-states.ts';
import { goTo, openSettings, toasts } from './hand.ts';
import { isPhone, open, openRow, put, settled, standInOnly, test, turn } from './page.ts';

const field = (page: Page) => page.getByRole('textbox', { name: 'Private note' });
/** On a phone the details lie over the mail. */
const details = async (page: Page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click(); await expect(field(page)).toBeVisible(); };
const beside = async (page: Page, id: string) => { await openRow(page, id); await details(page); };
const away = async (page: Page) => { if (!isPhone(page)) return; await page.getByRole('dialog', { name: 'Details' }).getByRole('button', { name: 'Close' }).click(); await page.getByRole('button', { name: 'Back to the list' }).click(); };
const signOut = async (page: Page) => { if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click(); await page.getByRole('menuitem', { name: 'Sign out' }).click(); };
/** Everything this browser keeps outside of the copy, for a word of a note. */
const lies = (page: Page, words: string) => page.evaluate((one) => [localStorage, sessionStorage].some((place) => Object.keys(place).some((key) => key !== 'stand-in' && place.getItem(key)!.includes(one))), words);
/** One more window of the same browser, on the same made-up server as it was then. */
const window2 = async (page: Page) => { const [two] = await Promise.all([page.context().waitForEvent('page'), page.evaluate(() => { window.open(location.href); })]); await expect(two.locator('.row[data-row]').first()).toBeVisible(); return two; };

test('an Enter that still belongs to a word adds no note, also as Safari says it', async ({ page }) => {
  await open(page);
  await beside(page, 'proof');
  await field(page).fill('はい');
  await field(page).dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
  await settled(page);
  await expect(field(page)).toHaveValue('はい');
  await field(page).press('Enter');
  await expect(field(page)).toHaveValue('');
});

test('a note that was begun is there after a reload, beside its own thread, until it is emptied or added', async ({ page }) => {
  await open(page);
  await beside(page, 'proof');
  await field(page).fill('He always pays late.');
  await away(page);
  await beside(page, 'ravi');
  await field(page).fill('Ask her on Friday.');
  await page.reload();
  await beside(page, 'proof');
  await expect(field(page)).toHaveValue('He always pays late.');
  await field(page).fill('');
  await away(page);
  await beside(page, 'ravi');
  await expect(field(page)).toHaveValue('Ask her on Friday.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.locator('.note').last()).toContainText('Ask her on Friday.');
  await settled(page);
  await page.reload();
  for (const id of ['ravi', 'proof']) { await beside(page, id); await expect(field(page)).toHaveValue(''); await away(page); }
});

test('when its thread is one with another now, the note goes along, and of two notes neither is lost', async ({ page }) => {
  standInOnly(page, 'two threads become one');
  await open(page);
  await beside(page, 'ravi');
  await field(page).fill('From the first thread.');
  await away(page);
  await beside(page, 'home');
  await field(page).fill('For the other one.');
  await away(page);
  // Neither of the two that go is open.
  await openRow(page, 'proof');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await turn(page, 'join', 'lena', 'ravi');
  await expect(page.locator('.row[data-row="ravi"]')).toHaveCount(0);
  await expect.poll(async () => { await page.clock.runFor(500); return page.evaluate(() => localStorage.getItem('deft-email:notes')); }).toContain('"lena"');
  await beside(page, 'lena');
  await expect(field(page)).toHaveValue('From the first thread.');
  await away(page);
  await turn(page, 'join', 'lena', 'home');
  await expect.poll(async () => { await page.clock.runFor(500); return page.evaluate(() => localStorage.getItem('deft-email:notes')); }).not.toContain('"home"');
  await page.reload();
  await beside(page, 'lena');
  await expect(field(page)).toHaveValue('From the first thread.\nFor the other one.');
});

test('threads that were joined while this page was closed: the note stands beside the one that is left', async ({ page }) => {
  standInOnly(page, 'two threads become one');
  await open(page);
  await beside(page, 'ravi');
  await field(page).fill('Ask her on Friday.');
  // The page hears nothing of it any more, and is opened anew.
  await page.evaluate(() => { const one = window.standIn as unknown as { tell: () => void }; one.tell = () => {}; });
  await turn(page, 'join', 'lena', 'ravi');
  await page.reload();
  await expect.poll(async () => { await page.clock.runFor(500); return page.evaluate(() => localStorage.getItem('deft-email:notes')); }).toContain('"lena"');
  await beside(page, 'lena');
  await expect(field(page)).toHaveValue('Ask her on Friday.');
});

test('what stands above a mail about something for Deft goes along too', async ({ page }) => {
  standInOnly(page, 'two threads become one');
  await open(page);
  await lostTask(page, 'not made', 'ravi');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click(); else await openRow(page, 'proof');
  await turn(page, 'join', 'lena', 'ravi');
  await openRow(page, 'lena');
  await expect(notKnown(page)).toBeVisible();
  await settled(page);
  await page.reload();
  await openRow(page, 'lena');
  await expect(notKnown(page)).toBeVisible();
  await notKnown(page).getByRole('button', { name: 'Try again' }).click();
  await expect(notKnown(page)).toHaveCount(0);
  await expect(toasts(page)).toContainText('Saved in Deft.');
});

test('a note that is being typed keeps the keyboard and its words when its thread gets another name', async ({ page }) => {
  standInOnly(page, 'two threads become one');
  await open(page);
  await beside(page, 'ravi');
  await field(page).click();
  await page.keyboard.type('Ask her');
  await turn(page, 'join', 'lena', 'ravi');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('deft-email:notes'))).toContain('"lena"');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(' on Friday.');
  await expect(field(page)).toHaveValue('Ask her on Friday.');
  await page.reload();
  await beside(page, 'lena');
  await expect(field(page)).toHaveValue('Ask her on Friday.');
});

test('whoever signs out by hand is told of the notes they have begun, and then nothing of them stays, for nobody', async ({ page }) => {
  await open(page);
  await beside(page, 'proof');
  await field(page).fill('He always pays late.');
  await away(page);
  await settled(page);
  await signOut(page);
  const asks = page.getByRole('dialog', { name: 'Sign out of Email?' });
  await expect(asks.getByRole('alert')).toHaveText('There is 1 private note that you have begun. If you sign out now, it is lost.');
  await expect(asks.getByRole('button', { name: 'Stay signed in' })).toBeFocused();
  await asks.getByRole('button', { name: 'Stay signed in' }).click();
  expect(await lies(page, 'pays late')).toBe(true);
  await signOut(page);
  await asks.getByRole('button', { name: 'Sign out and lose it' }).click();
  await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible();
  expect(await lies(page, 'pays late')).toBe(false);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => !['deft-email:look', 'deft-email:leaving'].includes(key)))).toEqual([]);
});

test('whoever signs out by hand is told of everything else that would be lost with it', async ({ page }) => {
  standInOnly(page, 'an answer of Deft that is lost');
  await open(page, 'defty');
  await openRow(page, 'proof');
  await page.locator('.thread-bar').getByRole('button', { name: 'Ask Defty' }).click();
  await page.locator('.defty').getByRole('textbox').fill('Say yes, and propose Friday');
  await put(page, { loseDeft: 'not made' });
  await newTask(page);
  await page.getByRole('dialog', { name: 'New task' }).getByRole('button', { name: /^Create task/ }).click();
  await expect(page.locator('.unsure')).toHaveCount(1);
  await settled(page);
  const asks = page.getByRole('dialog', { name: 'Sign out of Email?' });
  await openRow(page, 'ravi');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await signOut(page);
  await expect(asks.getByRole('alert')).toHaveText('There is 1 question to Defty that you have begun and 1 thing for Deft that is not settled. If you sign out now, they are lost.');
  await asks.getByRole('button', { name: 'Stay signed in' }).click();
  if (isPhone(page)) return;
  await openSettings(page);
  const box = page.locator('.set-box').first();
  await box.getByRole('button').first().click();
  await box.getByRole('textbox', { name: 'Name in the menu' }).fill('Studio');
  await signOut(page);
  await expect(asks.getByRole('alert')).toHaveText('There is 1 question to Defty that you have begun, 1 thing for Deft that is not settled and 1 form that is not saved. If you sign out now, they are lost.');
  await asks.getByRole('button', { name: 'Sign out and lose them' }).click();
  await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible();
  expect(await lies(page, 'propose Friday')).toBe(false);
});

test('whoever signs out is told of a form in another window too', async ({ page }) => {
  standInOnly(page, 'the second window opens on the same made-up server');
  test.skip(isPhone(page), 'one window at a time there');
  await open(page);
  const two = await window2(page), asks = two.getByRole('dialog', { name: 'Sign out of Email?' });
  await openRow(page, 'proof');
  await newTask(page);
  await page.locator('#task-title').fill('Ask for a cooler grey');
  await signOut(two);
  await expect(asks.getByRole('alert')).toHaveText('There is 1 form that is not saved. If you sign out now, it is lost.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Throw it away' }).click();
  await expect(asks.getByRole('alert')).toHaveCount(0);
});

test('a note that the browser has no room for in another window is named too', async ({ page }) => {
  standInOnly(page, 'the second window opens on the same made-up server');
  test.skip(isPhone(page), 'one window at a time there');
  await open(page);
  const two = await window2(page), asks = two.getByRole('dialog', { name: 'Sign out of Email?' });
  await page.evaluate(() => { const real = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')!.value as (key: string, value: string) => void; Storage.prototype.setItem = function (key, value) { if (this === localStorage && key === 'deft-email:notes') throw new DOMException('No room.', 'QuotaExceededError'); real.call(this, key, value); }; });
  await beside(page, 'proof');
  await field(page).fill('He always pays late.');
  await signOut(two);
  await expect(asks.getByRole('alert')).toHaveText('There is 1 form that is not saved. If you sign out now, it is lost.');
  await field(page).fill('');
  await expect(asks.getByRole('alert')).toHaveCount(0);
});

test('a question to Defty goes along when its thread gets another name', async ({ page }) => {
  standInOnly(page, 'two threads become one');
  await open(page, 'defty');
  await openRow(page, 'ravi');
  await page.locator('.thread-bar').getByRole('button', { name: 'Ask Defty' }).click();
  const field_ = page.locator('.defty').getByRole('textbox');
  await field_.fill('Say yes');
  await turn(page, 'join', 'lena', 'ravi');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('deft-email:notes'))).toContain('"defty lena"');
  await expect(field_).toHaveValue('Say yes');
  await field_.press('End'); await page.keyboard.type(' to Friday');
  await page.reload();
  await openRow(page, 'lena');
  await page.locator('.thread-bar').getByRole('button', { name: 'Ask Defty' }).click();
  await expect(field_).toHaveValue('Say yes to Friday');
});

test('another person who signs in never sees the note, and the one who wrote it finds it again', async ({ page }) => {
  standInOnly(page, 'somebody else signs in');
  const comes = async (who: string) => { await turn(page, 'signOutAll', 'ended'); await turn(page, 'signInAs', who); await page.getByRole('button', { name: 'Sign in with Deft' }).click(); await expect(page.locator('.row[data-row]').first()).toBeVisible(); };
  await open(page);
  await beside(page, 'po');
  const mine = page.locator('#team-note');
  await mine.fill('He always pays late.');
  await comes('tomas');
  await openRow(page, 'po');
  if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click();
  await expect(mine).toHaveValue('');
  await comes('ines');
  await openRow(page, 'po');
  if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click();
  await expect(mine).toHaveValue('He always pays late.');
});

test('two windows leave each other\'s notes alone, and the same one stands in both', async ({ page }) => {
  standInOnly(page, 'the second window opens on the same made-up server');
  test.skip(isPhone(page), 'one window at a time there');
  await open(page);
  await beside(page, 'proof');
  const two = await window2(page);
  await beside(two, 'ravi');
  await field(page).fill('One.');
  await field(two).fill('Two.');
  await goTo(two, 'Inbox');
  await beside(two, 'proof');
  await expect(field(two)).toHaveValue('One.');
  await field(two).click(); await two.keyboard.press('End'); await two.keyboard.type(' And more.');
  await expect(field(page)).toHaveValue('One. And more.');
  await page.reload();
  await beside(page, 'proof');
  await expect(field(page)).toHaveValue('One. And more.');
  await beside(page, 'ravi');
  await expect(field(page)).toHaveValue('Two.');
  // Said in one of them, it is said.
  await field(two).press('Enter');
  await expect(field(two)).toHaveValue('');
  await beside(page, 'proof');
  await expect(field(page)).toHaveValue('');
});
