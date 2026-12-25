/** The page enlarged, with letters twice as large, with the lines far apart, and with the keyboard of a phone open: everything is still there, and nothing lies over something else. */
import { expect, type Page } from '@playwright/test';
import { editor, openSettings, reply } from './hand.ts';
import { bring } from './odd-mail.ts';
import { isPhone, open, openRow, sideways, test } from './page.ts';

/** Words that are cut without a sign: their box is too small for them, and no dots say so. */
const cut = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main *, .sidebar *, .dialog *, .menu *, .toasts *')].filter((el) => {
  if (!el.checkVisibility() || el.closest('svg, .sr-only, [aria-hidden="true"], .rows, iframe') || ![...el.childNodes].some((one) => one.nodeType === 3 && one.textContent!.trim())) return false;
  const style = getComputedStyle(el), hides = (value: string) => value === 'hidden' || value === 'clip';
  return (hides(style.overflowY) && el.scrollHeight > el.clientHeight + parseFloat(style.fontSize) * 0.15) || (hides(style.overflowX) && style.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1);
}).map((el) => `${el.className || el.tagName}: ${el.textContent!.trim().slice(0, 40)}`));
/** Lines of a row or a button that lie over each other, or stand out of it. */
const over = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  for (const row of [...document.querySelectorAll<HTMLElement>('.row-main')].slice(0, 6)) {
    const box = row.getBoundingClientRect(), lines = [...row.children].map((one) => one.getBoundingClientRect());
    lines.forEach((line, i) => { if (line.bottom > box.bottom + 1 || line.top < box.top - 1 || (i && line.top < lines[i - 1]!.bottom - 2)) out.push(`${row.textContent!.slice(0, 30)} line ${i + 1}`); });
  }
  for (const el of document.querySelectorAll<HTMLElement>('main button, .sidebar button, .dialog button')) {
    const box = el.getBoundingClientRect(), words = document.createRange();
    if (!el.checkVisibility() || el.closest('.rows') || !box.height || !el.innerText.trim()) continue;
    words.selectNodeContents(el);
    const text = words.getBoundingClientRect();
    // A letter of the titles is higher than its line.
    if (Math.max(box.top - text.top, text.bottom - box.bottom) > Math.max(4, parseFloat(getComputedStyle(el).fontSize) * 0.4)) out.push(`button ${el.getAttribute('aria-label') ?? el.innerText.trim().slice(0, 30)} ${Math.round(text.height)}>${Math.round(box.height)}`);
  }
  return out;
});
const whole = async (page: Page, where: string) => { expect(await sideways(page), where).toEqual([]); expect(await cut(page), where).toEqual([]); expect(await over(page), where).toEqual([]); };
/** The screens of a day, and the settings. */
const walk = async (page: Page, look: (where: string) => Promise<void>) => {
  await look('the list');
  await openRow(page, 'proof'); await look('a thread');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await openSettings(page); await look('the settings');
};

for (const [name, size] of [['200%', { width: 640, height: 400 }], ['400%', { width: 320, height: 256 }]] as const) test(`at ${name} everything is there`, async ({ page }) => {
  test.skip(isPhone(page), 'A phone has this size already.');
  await page.setViewportSize(size);
  await open(page);
  await walk(page, async (where) => { await whole(page, where); });
  // Room to read and to write is left.
  await page.getByRole('button', { name: 'Back to your mail' }).click();
  await reply(page, 'lead');
  await page.keyboard.type('Thursday suits me.');
  await expect(editor(page)).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeInViewport();
  await whole(page, 'the editor');
});
/** The setting of the browser for the size of letters. */
const letters = async (page: Page, size: number) => { const cdp = await page.context().newCDPSession(page); await cdp.send('Page.setFontSizes', { fontSizes: { standard: size, fixed: Math.round(size * 0.8) } }); };
test('with letters twice as large nothing is cut and no line lies over another', async ({ page }) => {
  // The same page on a screen twice as wide, so that all columns are there. A phone has one column anyway.
  if (!isPhone(page)) await page.setViewportSize({ width: 2560, height: 1600 });
  await letters(page, 32);
  await open(page);
  await bring(page, 'odd-long', 'odd-japanese');
  expect(await page.locator('.row-names').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(27);
  await walk(page, (where) => whole(page, where));
});
test('larger letters leave one column on a desk, as enlarging does', async ({ page }) => {
  test.skip(isPhone(page));
  await letters(page, 32);
  await open(page);
  await expect(page.locator('.bottom')).toBeVisible();
  await expect(page.locator('.sidebar')).toHaveCount(0);
  await whole(page, 'the list');
  await openRow(page, 'proof');
  await expect(page.locator('.list')).toHaveCount(0);
  await whole(page, 'a thread');
});
test('with the lines, words and letters far apart nothing is cut', async ({ page }) => {
  await open(page);
  await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; }' });
  await page.waitForTimeout(150);
  await walk(page, (where) => whole(page, where));
});
