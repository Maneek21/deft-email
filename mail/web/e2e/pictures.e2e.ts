/// <reference types="node" />
/** A picture of every state, light and dark, into `mail/test-results/pictures`. They are not committed. */
import { fits, STATES } from './states.ts';
import { isPhone, open, test } from './page.ts';

// Only when somebody asks for them: even one that is left out opens a page first.
if (process.env.PICTURES) for (const theme of ['light', 'dark']) for (const state of STATES) test(`picture ${state.name} ${theme}`, async ({ page }, info) => {
  test.skip(!fits(state, info.project.name === 'phone'));
  if (state.size) await page.setViewportSize(state.size);
  await open(page, `theme=${theme}&${state.query ?? ''}`);
  await state.go?.(page);
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${import.meta.dirname}/../../test-results/pictures/${state.name}-${isPhone(page) ? 'phone-' : ''}${theme}.png` });
});
