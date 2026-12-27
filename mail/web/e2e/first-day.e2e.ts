/** What somebody expects who comes from another mail program and opens this one for the first time. */
import { expect, type Page } from '@playwright/test';
import { isPhone, open, openRow, test } from './page.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const wider = async (page: Page) => { await page.setViewportSize({ width: 1440, height: 900 }); await button(page, 'Wide menu').click(); };

test('the menu has the same places with names and without, and all of the row with one\'s own name opens what is behind it', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const places = () => page.locator('.sidebar .places .nav-row').evaluateAll((all) => all.map((one) => (one.getAttribute('aria-label') ?? one.textContent!).replace(/[,\d].*/, '').trim())), narrow = await places();
  await wider(page);
  expect((await places()).slice(0, 9)).toEqual([...narrow.slice(0, 8), 'More']);
  await page.locator('.sidebar').getByText('Ines Marlow').click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
});
test('on a phone nobody is offered the keys of a keyboard', async ({ page }) => {
  await open(page);
  if (isPhone(page)) await button(page, 'Places').click();
  await button(page, /more options/).click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Keyboard shortcuts' })).toHaveCount(isPhone(page) ? 0 : 1);
});
test('a large screen begins with a menu that has names, and what somebody has chosen stays', async ({ page }) => {
  test.skip(isPhone(page));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await expect(page.locator('.sidebar').getByText('Clients')).toBeVisible();
  // There is room for the details beside it all the same.
  await page.locator('.row [data-main]').first().click();
  await expect(page.locator('aside.rail')).toBeVisible();
  await button(page, 'Narrow menu').click();
  await expect(button(page, 'Wide menu')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Wide menu')).toBeVisible();
  // On a smaller one the mail needs the room.
  await page.evaluate(() => { localStorage.removeItem('deft-email:look'); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(button(page, 'Wide menu')).toBeVisible();
});
test('what is written is as wide as what is read, however large the screen is', async ({ page }) => {
  test.skip(isPhone(page));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await openRow(page, 'proof');
  const wide = async (what: string) => { const { x, width } = (await page.locator(what).boundingBox())!; return [x, x + width]; }, [from = 0, to = 0] = await wide('.messages');
  await page.keyboard.press('r');
  const [left = 0, right = 0] = await wide('.composer');
  expect([from - left, right - to]).toEqual([8, 8]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await expect(page.locator('.composer.fresh .subject')).toBeVisible();
  expect((await wide('.composer.fresh .split'))[1]).toBeLessThan(to + 30);
});
test('a sender that is no person is called by the whole name', async ({ page }) => {
  await open(page);
  await openRow(page, 'gutter');
  await expect(button(page, 'Always from The Gutter')).toBeVisible();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.locator('.rich')).toHaveAttribute('data-placeholder', 'Write to The Gutter');
});
