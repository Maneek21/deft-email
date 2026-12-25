/** Every state, in one visit: WCAG 2.2 AA, light and dark, desktop and phone. And for writing, searching, setting up, sharing and what goes to Deft, whether it fits a thumb: every target is big enough, and nothing is lost sideways, also at 320 px, which is 1280 px enlarged four times. */
import { AxeBuilder } from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { fits, STATES } from './states.ts';
import { DEFT_STATES } from './deft-states.ts';
import { isPhone, open, sideways, small, test } from './page.ts';
import { WRITE_STATES } from './write-states.ts';

const measured = new Set(['28b-labels', ...[...WRITE_STATES, ...DEFT_STATES].map((one) => one.name)]);

for (const state of STATES) test(`axe ${state.name}`, async ({ page }, info) => {
  test.skip(!fits(state, info.project.name === 'phone'));
  if (state.size) await page.setViewportSize(state.size);
  await open(page, `theme=system&${state.query ?? ''}`);
  await state.go?.(page);
  // The same state in both: the device changes its colours while the page is open.
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^((?!dark).)*$/);
    // Colours are measured when nothing fades any more.
    await page.waitForTimeout(350);
    const { violations } = await new AxeBuilder({ page: page as never }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
    expect(violations.map((one) => `${one.id}: ${one.help}\n   ${one.nodes.slice(0, 4).map((node) => `${node.target.join(' ')} ${node.any.map((x) => x.message).join('; ').slice(0, 160)}`).join('\n   ')}`), theme).toEqual([]);
  }
  if (!measured.has(state.name)) return;
  expect(await sideways(page)).toEqual([]);
  if (!isPhone(page)) return;
  expect(await small(page)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForTimeout(150);
  expect(await sideways(page), 'at 320 px').toEqual([]);
});
