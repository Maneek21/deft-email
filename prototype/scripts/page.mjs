import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const { chromium } = createRequire(import.meta.url)('playwright');
export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const url = (query = '') => `file://${join(root, 'dist-single/index.html')}?${query}`;
export const DESK = { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' };
export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' };
/** A few pages at a time, one for each processor, up to four. */
export async function pool(list, run, size = 4) { const left = [...list]; await Promise.all(Array.from({ length: size }, async () => { for (let next = left.shift(); next; next = left.shift()) await run(next); })); }
export async function open(browser, options, query) {
  const context = await browser.newContext(options), page = await context.newPage(), errors = [];
  page.on('pageerror', (error) => errors.push(error.message)); page.on('console', (one) => { if (one.type() === 'error') errors.push(one.text()); });
  await page.goto(url(/theme=/.test(query) ? query : `theme=light&${query}`)); await page.waitForSelector('.panel > *'); await page.evaluate(() => document.fonts.ready);
  return { page, errors, close: () => context.close() };
}
