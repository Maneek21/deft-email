/** Every state, in one visit: WCAG 2.2 AA, light and dark, desktop and phone. And whether it fits: nothing is lost sideways, on a phone every target is big enough for a thumb, also at 320 px, which is 1280 px enlarged four times. */
import { expect } from '@playwright/test';
import { wrong } from './axe.ts';
import { enter, fits, STATES } from './states.ts';
import { isPhone, open, openRow, sideways, small, test } from './page.ts';

test('the colours change while a mail is open, and its words change with them', async ({ page }) => {
  await open(page);
  await openRow(page, 'lead');
  const mail = page.locator('.mail-frame').last();
  await expect(mail).toBeVisible();
  const colours = async () => [await mail.evaluate((el) => getComputedStyle((el as HTMLIFrameElement).contentDocument!.getElementById('mail')!).color), await page.evaluate(() => getComputedStyle(document.body).color)];
  const [light, page_] = await colours();
  expect(light).toBe(page_);
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveClass(colorScheme);
    const [words, around] = await colours();
    expect([colorScheme, words, words === light]).toEqual([colorScheme, around, colorScheme === 'light']);
  }
});

test('while the first mail comes in nobody is told that all is done', async ({ page }) => {
  test.skip(isPhone(page));
  await page.addInitScript(() => {
    const said: string[] = Object.assign(window, { said: [] as string[] }).said;
    new MutationObserver(() => { const now = document.querySelector('.nothing .place-title')?.textContent; if (now && now !== said.at(-1)) said.push(now); }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await open(page, 'state=filling&steps=5');
  await expect(page.locator('.nothing .place-title')).toHaveText(/threads? needs? you/);
  expect((await page.evaluate(() => (window as unknown as { said: string[] }).said)).filter((one) => !/needs? you$/.test(one) || one.startsWith('Nothing'))).toEqual(['Your mail is coming in']);
});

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
