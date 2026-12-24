/** Inside a frame in a made-up Deft on another address, as FRAME.md says. */
import { expect, type Page } from '@playwright/test';
import { DAY, test } from './page.ts';

const EMAIL = 'http://127.0.0.1:5191', DEFT = 'http://localhost:5191';
const openDeft = async (page: Page, query = '') => { await page.clock.install({ time: DAY }); await page.goto(`${DEFT}/e2e/deft.html?email=${encodeURIComponent(EMAIL)}&${query}`); return page.frameLocator('iframe[title="Email"]'); };
const signedOut = `more=${encodeURIComponent('state=signed-out')}`;

test('Deft hands over a code, and the mail opens without a second menu', async ({ page }) => {
  const email = await openDeft(page, signedOut);
  await expect(email.locator('.row[data-row="proof"]')).toBeVisible();
  await expect(email.locator('.sidebar')).toHaveCount(0);
  await email.getByRole('button', { name: /places and mailboxes/ }).click();
  await expect(email.getByRole('dialog').getByRole('button', { name: 'Accounts Shared' })).toBeVisible();
  await expect(email.getByRole('dialog').getByRole('button', { name: 'More options' })).toBeVisible();
});
test('nothing of the mail is shown while Deft says nothing', async ({ page }) => {
  const email = await openDeft(page, 'silent');
  await expect(email.getByText('Opening your mail')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(email.locator('.row, .list')).toHaveCount(0);
  await page.clock.fastForward(12_000);
  await expect(email.getByText('Deft does not answer.')).toBeVisible({ timeout: 15_000 });
});
test('when another person comes in Deft, the mail is gone at once', async ({ page }) => {
  const email = await openDeft(page);
  await expect(email.locator('.row[data-row="proof"]')).toBeVisible();
  await page.evaluate(() => (window as unknown as { turn: (now: unknown) => void }).turn(null));
  await expect(email.getByText('You are signed out of Deft.')).toBeVisible();
  await expect(email.locator('.row')).toHaveCount(0);
});
