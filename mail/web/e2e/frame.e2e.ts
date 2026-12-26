/** Inside a frame in a made-up Deft on another address, as FRAME.md says. The whole way, with signing in, is in test/e2e/inside. */
import { expect, type Page } from '@playwright/test';
import { DAY, isPhone, test } from './page.ts';

/** The same site under two names is two addresses to a browser. */
const openDeft = async (page: Page, site: string, query = '') => { await page.clock.install({ time: DAY }); await page.goto(`${site.replace('127.0.0.1', 'localhost')}/e2e/deft.html?email=${encodeURIComponent(site)}&${query}`); return page.frameLocator('iframe[title="Email"]'); };
type Deft = { heard: { say: string }[]; say(words: object): void; turn(next: object): void };
const heard = (page: Page) => page.evaluate(() => (window as unknown as Deft).heard), turnDeft = (page: Page, next: object) => page.evaluate((one) => (window as unknown as Deft).turn(one), next);

test('the mail of the person that Deft names opens without a second menu', async ({ page, site }) => {
  test.skip(isPhone(page));
  const email = await openDeft(page, site);
  await expect(email.locator('.row[data-row="proof"]')).toBeVisible();
  await expect(email.locator('.sidebar')).toHaveCount(0);
  await email.getByRole('button', { name: /places and mailboxes/ }).click();
  await expect(email.getByRole('dialog').getByRole('button', { name: 'Accounts Shared' })).toBeVisible();
  await expect(email.getByRole('dialog').getByRole('button', { name: 'More options' })).toBeVisible();
});
test('nothing of the mail is shown while Deft says nothing', async ({ page, site }) => {
  test.skip(isPhone(page));
  const email = await openDeft(page, site, 'silent');
  await expect(email.getByText('Opening your mail')).toBeVisible();
  // It has asked, and there was no answer.
  await expect.poll(async () => (await heard(page)).length).toBeGreaterThan(0);
  await expect(email.locator('.row, .list')).toHaveCount(0);
  await page.clock.fastForward(12_000);
  await expect(email.getByText('Deft does not answer')).toBeVisible({ timeout: 15_000 });
  // An answer that comes later still counts.
  await turnDeft(page, {});
  await expect(email.locator('.row[data-row="proof"]')).toBeVisible();
});
test('when another person comes in Deft, the mail is gone at once', async ({ page, site }) => {
  test.skip(isPhone(page));
  const email = await openDeft(page, site);
  await expect(email.locator('.row[data-row="proof"]')).toBeVisible();
  await turnDeft(page, { person: 'tomas' });
  await expect(email.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/for#tomas.saltmarsh.back');
  await expect(email.locator('.row')).toHaveCount(0);
  await turnDeft(page, { person: 'ines' });
  await expect(email.locator('.row[data-row="proof"]')).toBeVisible();
});
test('each thing that came out of a mail is opened by Deft, which hears its kind and its id and no address, and so are the places where one looks for it', async ({ page, site }) => {
  const email = await openDeft(page, site), chips = email.locator('.links a.chip');
  await email.locator('.row[data-row="proof"] [data-main]').click();
  await expect(email.locator('.thread')).toBeVisible();
  const inFrame = page.frames().find((one) => one.url().includes('stand-in.html'))!, ids = await inFrame.evaluate(() => (['task', 'page', 'file', 'event'] as const).map((kind) => (window.standIn as unknown as { link(...it: unknown[]): { ref: string } }).link(kind, 'proof', crypto.randomUUID(), `A ${kind}`, 'Only you').ref));
  await expect(chips).toHaveCount(4);
  for (const kind of ['task', 'page', 'file', 'event']) await chips.filter({ hasText: `A ${kind}` }).click();
  const opened = ['task', 'page', 'file', 'event'].map((what, i): object => ({ is: 'deft-app', v: 1, say: 'open', what, id: ids[i] }));
  // Beside the mail stands the same, where there is room for it.
  if (!isPhone(page)) { await page.setViewportSize({ width: 1600, height: 900 }); await email.getByRole('complementary', { name: 'Details' }).getByRole('link', { name: /A page/ }).click(); opened.push(opened[1]!); }
  // Nobody knows whether it was made. Without an id Deft opens the place.
  await inFrame.evaluate(() => { window.standIn.loseDeft = 'too much since'; });
  await email.getByRole('button', { name: isPhone(page) ? 'Task' : 'Make a task', exact: true }).first().click();
  await email.locator('#task-title').fill('Look at the proof');
  await email.getByRole('button', { name: /^Create task/ }).click();
  await email.getByRole('button', { name: 'Look in Deft' }).click();
  await expect.poll(async () => (await heard(page)).filter((one) => one.say === 'open')).toEqual([...opened, { is: 'deft-app', v: 1, say: 'open', what: 'task' }]);
});
test('what a device can do is set in a tab of its own, not in the frame', async ({ page, site }) => {
  test.skip(isPhone(page));
  const email = await openDeft(page, site), settings = email.getByRole('heading', { name: 'Settings', level: 1 }), about = page.getByRole('heading', { name: 'This device' });
  await expect(email.locator('.row[data-row="proof"]')).toBeVisible();
  await email.getByRole('button', { name: /places and mailboxes/ }).click();
  await email.getByRole('dialog').getByRole('button', { name: 'More options' }).click();
  await email.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(settings).toBeVisible();
  await expect(email.getByRole('heading', { level: 2 }).first()).toBeVisible();
  await expect(email.getByRole('heading', { name: 'This device' })).toHaveCount(0);
  // The same page, by itself.
  await page.goto(`${site}/`);
  await page.locator('.row[data-row="proof"]').waitFor();
  await page.getByRole('button', { name: 'More options' }).first().click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(about).toBeVisible();
});
