/** Every state, in one visit: WCAG 2.2 AA, light and dark, desktop and phone. And whether it fits: nothing is lost sideways, on a phone every target is big enough for a thumb, also at 320 px, which is 1280 px enlarged four times. */
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { enter, fits, STATES, type State } from './states.ts';
import { isPhone, sideways, small, test } from './page.ts';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
/** Everything in light. In the dark only the colours are others, so only they are measured again. */
const wrong = async (page: Page, state: State, theme: 'light' | 'dark') => {
  // Its own page for the last step costs a second each time. Only frames of another address need it.
  const axe = new AxeBuilder({ page: page as never }).setLegacyMode(!state.by), { violations } = await (theme === 'light' ? axe.withTags(TAGS) : axe.withRules(['color-contrast', 'link-in-text-block'])).analyze();
  return violations.map((one) => `${one.id}: ${one.help}\n   ${one.nodes.slice(0, 4).map((node) => `${node.target.join(' ')} ${node.any.map((x) => x.message).join('; ').slice(0, 160)}`).join('\n   ')}`);
};
for (const state of STATES) test(`axe ${state.name}`, async ({ page, site, quiet }, info) => {
  test.skip(!fits(state, info.project.name === 'phone'));
  await enter(state, page, site, 'system');
  // The same state in both: the device changes its colours while the page is open.
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    if (!state.by) await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^((?!dark).)*$/);
    // Colours are measured when nothing fades any more.
    await page.waitForTimeout(60);
    expect(await wrong(page, state, theme), theme).toEqual([]);
  }
  if (state.noisy) quiet.length = 0;
  if (state.by) return;
  expect(await sideways(page)).toEqual([]);
  if (!isPhone(page)) return;
  expect(await small(page)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForTimeout(100);
  expect(await sideways(page), 'at 320 px').toEqual([]);
});
