/** The phone's own way back: one thing at a time, and never out of the mail while something of it is open. */
import { expect, type Page } from '@playwright/test';
import { isPhone, open, openRow, row, test } from './page.ts';

const step = (page: Page) => page.evaluate(() => (history.state as { step?: number } | null)?.step ?? 0);
/** A menu that comes out of another menu: one closes and one opens in the same moment. */
async function labels(page: Page) {
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Label' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Print' })).toBeVisible();
}

test('back closes the menu, then the thread', async ({ page }) => {
  test.skip(!isPhone(page));
  await open(page);
  await openRow(page, 'ravi');
  await labels(page);
  await expect.poll(() => step(page)).toBe(2);
  await page.goBack();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Print' })).toHaveCount(0);
  await expect(page.locator('.thread')).toBeVisible();
  await page.goBack();
  await expect(row(page, 'ravi')).toBeVisible();
  // Forward opens nothing, and does not count as a step.
  await page.goForward();
  await expect.poll(() => step(page)).toBe(0);
  await expect(row(page, 'ravi')).toBeVisible();
});

test('what is closed on the page leaves the history as it was, however fast it goes', async ({ page }) => {
  test.skip(!isPhone(page));
  await open(page);
  for (let n = 0; n < 8; n++) {
    await openRow(page, 'ravi');
    await labels(page);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Back to the list' }).click();
    await expect(row(page, 'ravi')).toBeVisible();
  }
  await expect.poll(() => step(page)).toBe(0);
  await openRow(page, 'ravi');
  await expect.poll(() => step(page)).toBe(1);
  await page.goBack();
  await expect(row(page, 'ravi')).toBeVisible();
});
