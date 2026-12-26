/// <reference types="node" />
/** A picture of every state, light and dark, into `mail/test-results/pictures`, with a page that shows them side by side. They are not committed. `PICTURES=2` makes them twice as sharp. */
import { gallery } from './gallery.ts';
import { enter, fits, STATES } from './states.ts';
import { isPhone, test } from './page.ts';

const folder = `${import.meta.dirname}/../../test-results/pictures`, sharp = Number(process.env.PICTURES) || 0;
// Only when somebody asks for them: even one that is left out opens a page first.
if (sharp) {
  test.use({ deviceScaleFactor: sharp });
  for (const theme of ['light', 'dark']) for (const state of STATES) test(`picture ${state.name} ${theme}`, async ({ page, site, quiet }, info) => {
    test.skip(!fits(state, info.project.name === 'phone'));
    await enter(state, page, site, theme);
    // What stands in for something that is on its way shows only when it takes a moment.
    await page.waitForTimeout(await page.locator('.skeleton, .ring').count() ? 450 : 150);
    await page.screenshot({ path: `${folder}/${state.name}-${isPhone(page) ? 'phone-' : ''}${theme}.png` });
    if (state.noisy) quiet.length = 0;
  });
  // Each worker writes it when it is done, so the last one has them all.
  test.afterAll(() => gallery(folder));
}
