/** Writing, searching, setting up, sharing and what goes to Deft, for a thumb: every target is big enough, and nothing is lost sideways, also at 320 px, which is 1280 px enlarged four times. */
import { expect } from '@playwright/test';
import { isPhone, open, sideways, small, test } from './page.ts';
import { fits } from './states.ts';
import { DEFT_STATES } from './deft-states.ts';
import { WRITE_STATES } from './write-states.ts';

for (const state of [...WRITE_STATES, ...DEFT_STATES]) test(`fits ${state.name}`, async ({ page }, info) => {
  test.skip(!fits(state, info.project.name === 'phone'));
  if (state.size) await page.setViewportSize(state.size);
  await open(page, state.query ?? '');
  await state.go?.(page);
  await page.waitForTimeout(150);
  expect(await sideways(page)).toEqual([]);
  if (!isPhone(page)) return;
  expect(await small(page)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForTimeout(150);
  expect(await sideways(page), 'at 320 px').toEqual([]);
});
