/** WCAG 2.2 AA in every state, light and dark, desktop and phone. */
import { AxeBuilder } from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { fits, STATES } from './states.ts';
import { open, test } from './page.ts';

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
});
