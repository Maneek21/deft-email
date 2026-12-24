/** Inside a frame in a made-up Deft on another address, as FRAME.md says. */
import { expect, type Page } from '@playwright/test';
import { DAY, isPhone, test } from './page.ts';

/** The same site under two names is two addresses to a browser. */
const openDeft = async (page: Page, site: string, query = '') => { await page.clock.install({ time: DAY }); await page.goto(`${site.replace('127.0.0.1', 'localhost')}/e2e/deft.html?email=${encodeURIComponent(site)}&${query}`); return page.frameLocator('iframe[title="Email"]'); };
const signedOut = `more=${encodeURIComponent('state=signed-out')}`;

test('Deft hands over a code, and the mail opens without a second menu', async ({ page, site }) => {
  test.skip(isPhone(page));
  const email = await openDeft(page, site, signedOut);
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
  await page.waitForTimeout(500);
  await expect(email.locator('.row, .list')).toHaveCount(0);
  await page.clock.fastForward(12_000);
  await expect(email.getByText('Deft does not answer.')).toBeVisible({ timeout: 15_000 });
});
test('when another person comes in Deft, the mail is gone at once', async ({ page, site }) => {
  test.skip(isPhone(page));
  const email = await openDeft(page, site);
  await expect(email.locator('.row[data-row="proof"]')).toBeVisible();
  await page.evaluate(() => (window as unknown as { turn: (now: unknown) => void }).turn(null));
  await expect(email.getByText('You are signed out of Deft.')).toBeVisible();
  await expect(email.locator('.row')).toHaveCount(0);
});
