/** Every sentence on the screen is true: what a check of the mail found, what is empty, whose steps these are, and when a mail goes. */
import { expect, type Page } from '@playwright/test';
import { asked, editor, fresh, goTo, openSettings, toasts } from './hand.ts';
import { isPhone, open, openRow, settled, standInOnly, test, turn } from './page.ts';

const note = (page: Page) => page.locator('.list-note');
/** The mailbox says that its look is over only after this. */
const slowLook = (page: Page, ms: number) => page.evaluate((wait) => {
  const real = window.standIn.fetch;
  window.standIn.fetch = async (url, init) => { if (!/\/check$/.test(String(url))) return real(url, init); setTimeout(() => void real(url, init), wait); return Response.json({ ok: true }); };
}, ms);

test('"Check for new mail" says that it checks until every mailbox is done, and then that nothing came', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a mailbox that takes its time');
  await slowLook(page, 2500);
  await page.getByRole('button', { name: 'Check for new mail' }).click();
  await expect(note(page)).toContainText('Checking for new mail');
  await page.waitForTimeout(1200);
  await expect(note(page)).toContainText('Checking for new mail');
  await expect(toasts(page)).not.toContainText('No new mail.');
  await expect(toasts(page)).toContainText('No new mail.');
  await expect(note(page)).toContainText('Checked');
});

test('mail into a thread that was here already is new mail too', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a mailbox that takes its time');
  await slowLook(page, 900);
  await page.getByRole('button', { name: 'Check for new mail' }).click();
  await turn(page, 'arriveOn', 'numbers', 'One more letter.');
  await expect(note(page)).toContainText('Checked');
  await settled(page);
  await expect(toasts(page)).not.toContainText('No new mail.');
});

test('on the real server too', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Check for new mail' }).click();
  await expect(toasts(page)).toContainText('No new mail.', { timeout: 10_000 });
});

test('while one mailbox comes in for the first time, what is empty elsewhere says so', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a mailbox that fills');
  await page.evaluate(() => { const world = window.standIn as unknown as { setHealth: (id: string, health: unknown) => void }; world.setHealth('hello', { state: 'filling', done: 12, total: 400 }); });
  await goTo(page, 'Drafts');
  await page.locator('.row [data-main]').first().click();
  await page.getByRole('button', { name: 'Delete this draft' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing in Drafts' })).toBeVisible();
  await expect(page.locator('.skeletons')).toHaveCount(0);
  // Accounts is done long since. Hello is not.
  const box = async (name: string) => { if (isPhone(page)) { await page.getByRole('button', { name: /change mailbox/ }).click(); await page.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click(); } else await page.keyboard.press(name === 'Accounts' ? '4' : '3'); };
  await goTo(page, 'Starred');
  await box('Accounts');
  await expect(page.getByRole('heading', { name: 'Nothing in Starred' })).toBeVisible();
  await box('Hello');
  await expect(page.locator('.skeletons')).toBeVisible();
});

test('the steps to sign in always belong to the address on the screen', async ({ page }) => {
  await open(page, 'state=first-run');
  const field = page.getByLabel('Email address');
  await expect(field).toBeVisible();
  await page.evaluate(() => { const real = window.standIn.fetch; window.standIn.fetch = async (url, init) => { if (/guess$/.test(String(url))) await new Promise((go) => setTimeout(go, 700)); return real(url, init); }; });
  await field.fill('ines@gmail.example');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Looking up your provider' })).toBeVisible();
  await field.fill('ines@own.example');
  // Nothing is looked up any more, and nothing comes of the first address.
  await expect(page.getByRole('button', { name: 'Continue' })).toBeEnabled();
  await page.waitForTimeout(1000);
  await expect(field).toHaveValue('ines@own.example');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Connect your mailbox');
  await expect(page.locator('.first-run')).toContainText('ines@own.example');
  await expect(page.locator('.first-run')).not.toContainText('Google');
});

test('a mail for an hour that is left out or comes twice says when it really goes', async ({ page }) => {
  await open(page);
  await fresh(page);
  await page.keyboard.type('felix@northgatecycles.example'); await page.keyboard.press('Enter');
  await page.getByLabel('Subject').fill('Spring');
  await editor(page).click(); await page.keyboard.type('See you then.');
  await page.getByRole('button', { name: 'Send later' }).click();
  const at = page.getByLabel('Another time'), says = page.locator('.pick-time');
  await at.fill('2027-10-31T02:30');
  await expect(says).toContainText('The clocks go back then, and this hour comes twice. It goes out the first time, at 2:30 AM GMT+2.');
  await at.fill('2027-10-31T04:30');
  await expect(says).not.toContainText('The clocks');
  await at.fill('2027-03-28T02:30');
  await expect(says).toContainText('The clocks go forward then, and this hour is left out. It goes out at 3:30 AM.');
  await says.getByRole('button', { name: 'Send' }).click();
  await expect(toasts(page)).toContainText('Mar 28, 2027, 3:30 AM');
  const [one] = await asked(page, /\/send$/);
  expect(one!.body!.at).toBe(Date.parse('2027-03-28T01:30:00Z'));
});

test('the settings and the question before signing out say what a device without a line keeps', async ({ page }) => {
  const words = 'A device without a connection can not be emptied from afar.';
  await open(page);
  await openSettings(page);
  await expect(page.getByRole('region', { name: 'You', exact: true })).toContainText(words);
  await page.getByRole('region', { name: 'You', exact: true }).getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('dialog', { name: 'Sign out of Email?' })).toContainText(words);
});

test('the two halves of an event are equally wide, also after the settings came', async ({ page, isMobile }) => {
  test.skip(isMobile);
  await open(page);
  await openSettings(page);
  await page.keyboard.press('Escape');
  await openRow(page, 'walk');
  await page.getByRole('button', { name: 'Put it in my calendar' }).click();
  const wide = (name: string) => page.getByRole('dialog').getByLabel(name).evaluate((el) => Math.round(el.getBoundingClientRect().width));
  expect(await wide('Begins')).toBe(await wide('Ends'));
});

test('a colleague is shown with their picture, and with a letter when it can not be had', async ({ page }) => {
  await open(page);
  // The page itself asks nobody but its own server for one.
  const asked: string[] = [];
  page.on('request', (one) => { if (one.resourceType() === 'image' && !one.url().startsWith('data:')) asked.push(new URL(one.url()).origin); });
  await openRow(page, 'proof');
  const drawn = () => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.thread img.avatar')].map((one) => one.naturalWidth > 0));
  await expect.poll(drawn).toContain(true);
  expect(asked.filter((one) => one !== new URL(page.url()).origin)).toEqual([]);
  // It is gone, or there is no line.
  await page.evaluate(() => { document.querySelectorAll('.thread img.avatar').forEach((one) => one.dispatchEvent(new Event('error'))); });
  await expect(page.locator('.thread img.avatar')).toHaveCount(0);
  await expect(page.locator('.thread .message .avatar').first()).toHaveText(/^[A-Z]$/);
});
