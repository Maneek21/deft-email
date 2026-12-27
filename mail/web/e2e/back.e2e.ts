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

test('back from a thread the list stands where it stood', async ({ page }) => {
  test.skip(!isPhone(page));
  await open(page);
  const list = page.locator('.rows'), at = () => list.evaluate((el) => Math.round(el.scrollTop)), opens = async () => {
    // One in the middle, so that it is in sight and nothing has to be scrolled for it.
    await list.evaluate((el) => { const { top } = el.getBoundingClientRect(), row = [...el.querySelectorAll<HTMLElement>('.row[data-row]')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).find((one) => one.getBoundingClientRect().top > top + 150)!; row.querySelector<HTMLElement>('[data-main]')!.click(); });
    await expect(page.locator('.thread')).toBeVisible();
    await expect(list).toHaveCount(0);
  };
  await list.evaluate((el) => { el.scrollTop = 500; });
  await expect.poll(at).toBe(500);
  await opens();
  await page.goBack();
  await expect.poll(at).toBe(500);
  // The one that is filed from its thread goes, and the others stay under the eyes.
  await opens();
  await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Archive' }).click();
  await expect(list).toBeVisible();
  expect(Math.abs((await at()) - 500)).toBeLessThan(120);
});
