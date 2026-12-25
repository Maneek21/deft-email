/** Every state, in one visit: WCAG 2.2 AA, light and dark, desktop and phone. And whether it fits: nothing is lost sideways, on a phone every target is big enough for a thumb, also at 320 px, which is 1280 px enlarged four times. */
import { expect } from '@playwright/test';
import { wrong } from './axe.ts';
import { enter, fits, STATES } from './states.ts';
import { isPhone, sideways, small, test } from './page.ts';

for (const state of STATES) test(`axe ${state.name}`, async ({ page, site, quiet }, info) => {
  test.skip(!fits(state, info.project.name === 'phone'));
  await enter(state, page, site, 'system');
  expect(await wrong(page, 'all'), 'light').toEqual([]);
  // The same state in both: the device changes its colours while the page is open.
  await page.emulateMedia({ colorScheme: 'dark' });
  if (!state.by) await expect(page.locator('html')).toHaveClass(/dark/);
  // Colours are measured when nothing fades any more.
  await page.waitForTimeout(60);
  expect(await wrong(page, 'colours'), 'dark').toEqual([]);
  if (state.noisy) quiet.length = 0;
  if (state.by) return;
  expect(await sideways(page)).toEqual([]);
  if (!isPhone(page)) return;
  expect(await small(page)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForTimeout(100);
  expect(await sideways(page), 'at 320 px').toEqual([]);
});
