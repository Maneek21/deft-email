/** Looking for mail, on the stand-in. */
import { expect, type Page } from '@playwright/test';
import { current, heard, isPhone, open, row, settled, shown, test, turn } from './page.ts';

const field = (page: Page) => page.getByRole('searchbox', { name: 'Search mail' }), line = (page: Page) => page.locator('.search-line');
const begin = async (page: Page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Search' }).click(); else await page.keyboard.press('/'); await expect(field(page)).toBeFocused(); };

test('help for the words, then hits while typing, with the words marked', async ({ page }) => {
  await open(page);
  await begin(page);
  await expect(page.locator('.search-help')).toContainText('from:amarawho wrote it');
  await page.getByRole('button', { name: /has:file/ }).click();
  await expect(field(page)).toHaveValue('has:file ');
  await expect(field(page)).toBeFocused();
  await expect(line(page)).toContainText(/\d+ threads found/);
  await field(page).fill('');
  await page.keyboard.type('invoice kes', { delay: 25 });
  await expect(line(page)).toContainText('1 thread found');
  await expect(page.locator('.rows .row')).toContainText('Paid: invoice 2037');
  expect(await page.locator('.rows .row mark').allInnerTexts()).toContain('invoice');
  // One question for the whole word, not one for each letter.
  const asked = await page.evaluate(() => window.standIn.heard.filter((one) => one.line.startsWith('GET /api/search')).map((one) => new URL(one.line.slice(4), 'http://x').searchParams.get('q')));
  expect(asked.length).toBeLessThan(8);
  expect(asked.at(-1)).toBe('invoice kes');
  await page.getByRole('button', { name: 'From Marcus Hale' }).click();
  await expect(field(page)).toHaveValue('invoice from:"Marcus Hale" ');
  await expect(line(page)).toContainText('found');
});

test('a hit opens at the message where the words stand, and the keys go through the hits', async ({ page }) => {
  await open(page);
  await begin(page);
  await page.keyboard.type('homes');
  await expect(line(page)).toContainText('found');
  const hits = await shown(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('.thread')).toBeVisible();
  const words = page.locator('.mail-frame').filter({ visible: true }).first().contentFrame().getByText(/homes/).first();
  await expect(words).toBeVisible();
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'Back to the list' }).click();
    await expect(field(page)).toHaveValue('homes');
    expect(await shown(page)).toEqual(hits);
  } else {
    expect(await current(page)).toBe(hits[0]);
    if (hits.length > 1) { await page.keyboard.press('j'); expect(await current(page)).toBe(hits[1]); }
  }
});

test('what is found can be sorted like any other mail', async ({ page }) => {
  await open(page);
  await begin(page);
  await page.keyboard.type('subject:"Invoice 2041"');
  await expect(row(page, 'po')).toBeVisible();
  if (isPhone(page)) { await row(page, 'po').locator('[data-main]').click(); await page.getByRole('button', { name: 'Archive' }).click(); } else { await page.keyboard.press('ArrowDown'); expect(await current(page)).toBe('po'); await page.keyboard.press('e'); }
  await expect(page.locator('.toasts')).toContainText('Thread archived.');
  await settled(page);
  expect((await heard(page)).filter((one) => one.body?.do === 'move')).toHaveLength(1);
  // The hits stay as they are: it was found, wherever it lies now.
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('subject:"Invoice 2041"');
  await expect(row(page, 'po')).toBeVisible();
});

test('while the provider still looks it says so, and what it finds comes in by itself', async ({ page }) => {
  await open(page);
  await turn(page, 'askProvider', 2, 'po');
  await begin(page);
  await page.keyboard.type('invoice');
  await expect(line(page)).toContainText('Still looking at your provider');
  const before = await page.locator('.rows .row[data-row]').count();
  await expect(line(page)).not.toContainText('Still looking', { timeout: 10_000 });
  await expect(row(page, 'po')).toBeVisible();
  expect(await page.locator('.rows .row[data-row]').count()).toBe(before + 1);
});

test('one mailbox or all, nothing found, and no answer', async ({ page }) => {
  await open(page);
  if (isPhone(page)) { await page.getByRole('button', { name: /change mailbox/ }).click(); await page.getByRole('menuitem', { name: /Hello/ }).click(); } else await page.keyboard.press('3');
  await begin(page);
  await page.keyboard.type('invoice');
  await expect(page.getByRole('heading', { name: 'Nothing found' })).toBeVisible();
  await expect(line(page)).toContainText('Nothing found in Hello');
  await page.getByRole('button', { name: 'Look in all mailboxes' }).click();
  await expect(row(page, 'po')).toBeVisible();
  await field(page).fill('zzz');
  await expect(page.getByText('Check the spelling, or use fewer words.')).toBeVisible();
  await turn(page, 'offline', true);
  await field(page).fill('invoice');
  await expect(line(page)).toContainText('found on this device');
  await expect(row(page, 'po')).toBeVisible();
});

test('a long list of hits is read on while scrolling', async ({ page }) => {
  await open(page, 'rows=400');
  await begin(page);
  await page.keyboard.type('photos');
  await expect(line(page)).toContainText(/More than \d+ threads found|\d+ threads found/);
  await field(page).fill('the');
  await expect(line(page)).toContainText('More than 50 threads found');
  await page.locator('.rows').evaluate((el) => { el.scrollTop = 1e6; });
  await expect(line(page)).toContainText('More than 100 threads found');
});
