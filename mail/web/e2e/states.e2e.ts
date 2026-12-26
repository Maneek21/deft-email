/** Every state, in one visit: WCAG 2.2 AA, light and dark, desktop and phone. And whether it fits: nothing is lost sideways, on a phone every target is big enough for a thumb, also at 320 px, which is 1280 px enlarged four times. */
import { expect } from '@playwright/test';
import { wrong } from './axe.ts';
import { enter, fits, STATES } from './states.ts';
import { isPhone, open, openRow, sideways, small, standInOnly, test } from './page.ts';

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

test('while the first mail comes in nobody is told that nothing needs them', async ({ page }) => {
  test.skip(isPhone(page));
  standInOnly(page, 'a mailbox that stops in the middle of its first fill');
  await open(page, 'state=filling&steps=2');
  const title = page.locator('.nothing .place-title');
  await expect(title).toHaveText(/threads? needs? you/);
  // What came until now is nothing for this person to do. More can come any moment.
  await page.evaluate(() => {
    const here = window.standIn as unknown as { threads: Map<string, { hidden?: boolean; group: string; version: number }>; changed(all: unknown[]): void }, all = [...here.threads.values()].filter((one) => !one.hidden);
    for (const one of all) { one.group = 'rest'; one.version++; }
    here.changed(all);
  });
  await expect(title).toHaveText('Your mail is coming in');
  await page.evaluate(() => { for (const one of (window.standIn as unknown as { threads: Map<string, { group: string }> }).threads.values()) one.group = 'rest'; window.standIn.turn('fillStep', 1000); });
  await expect(title).toHaveText('Nothing needs you');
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
