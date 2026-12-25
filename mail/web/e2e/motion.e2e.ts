/** What moves, frame by frame: nothing longer than 200 ms, the text one reads stays where it is, and with "less motion" nothing moves at all. */
import { expect, type Page } from '@playwright/test';
import { reply } from './hand.ts';
import { isPhone, open, row, test } from './page.ts';

type Seen = { moves: { name: string; ms: number }[]; places: Record<string, number[]> };
/** Does something, and looks at every frame of the half second after it: what is moving, and where the things of `watch` stand from the moment they are there. */
async function film(page: Page, run: () => Promise<unknown>, watch: Record<string, string> = {}): Promise<Seen> {
  await page.evaluate((all) => {
    const seen = { moves: new Map<string, number>(), places: Object.fromEntries(Object.keys(all).map((name) => [name, [] as number[]])) }, until = performance.now() + 700;
    const look = () => {
      for (const one of document.getAnimations()) {
        const time = one.effect!.getComputedTiming(), of = (one.effect as KeyframeEffect).target, name = `${one instanceof CSSAnimation ? one.animationName : one instanceof CSSTransition ? one.transitionProperty : 'script'} ${of?.className ?? ''}`;
        // A ring that turns and lines that wait are signs, no moves.
        if (time.iterations !== Infinity) seen.moves.set(name, Number(time.duration));
      }
      for (const [name, what] of Object.entries(all)) { const el = document.querySelector(what); if (el) seen.places[name]!.push(Math.round(el.getBoundingClientRect().top)); }
      if (performance.now() < until) requestAnimationFrame(look); else (window as unknown as { film: Seen }).film = { moves: [...seen.moves].map(([name, ms]) => ({ name, ms })), places: seen.places };
    };
    delete (window as unknown as { film?: Seen }).film;
    requestAnimationFrame(look);
  }, watch);
  await run();
  await expect.poll(() => page.evaluate(() => 'film' in window)).toBe(true);
  return page.evaluate(() => (window as unknown as { film: Seen }).film);
}
const button = (page: Page, name: string) => page.locator('main, .toasts').getByRole('button', { name, exact: true }).first();
/** Everything that moves in a day of mail, one after the other. */
const DAY: { name: string; watch?: Record<string, string>; go: (page: Page) => Promise<unknown>; then?: (page: Page) => Promise<unknown> }[] = [
  { name: 'opening a thread', watch: { subject: '.thread-head .place-title', text: '.mail-frame', person: '.rail-person' }, go: (page) => row(page, 'lead').locator('[data-main]').click() },
  { name: 'the editor that opens', watch: { text: '.thread .mail-frame' }, go: (page) => (isPhone(page) ? button(page, 'Reply').click() : page.keyboard.press('r')), then: (page) => page.keyboard.press('Escape') },
  { name: 'a menu', watch: { text: '.thread .mail-frame' }, go: (page) => button(page, 'More').click(), then: (page) => page.keyboard.press('Escape') },
  { name: 'a window', watch: { text: '.thread .mail-frame' }, go: (page) => button(page, isPhone(page) ? 'Task' : 'Make a task').click(), then: (page) => page.keyboard.press('Escape') },
  { name: 'archive, the row that closes and the message', go: (page) => button(page, 'Archive').click() },
  { name: 'undo', go: (page) => page.locator('.toasts').getByRole('button', { name: /^Undo/ }).click() },
];
const still = (places: Record<string, number[]>) => Object.entries(places).filter(([, all]) => new Set(all).size > 1).map(([name, all]) => `${name}: ${[...new Set(all)].join(', ')}`);

test.describe('with motion', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });
  test('nothing moves longer than 200 ms, and the text one reads stays where it is', async ({ page }) => {
    await open(page, 'slow=40', false);
    await page.waitForTimeout(400);
    for (const { name, watch, go, then } of DAY) {
      const { moves, places } = await film(page, () => go(page), watch);
      expect(moves.filter((one) => one.ms > 200), name).toEqual([]);
      expect(still(places), name).toEqual([]);
      await then?.(page);
    }
  });
  test('the rows around one that is archived slide together, and mail that comes by itself moves nothing', async ({ page }) => {
    test.skip(isPhone(page), 'The list is not on the screen while a thread is.');
    await open(page, '', false);
    await page.waitForTimeout(300);
    const slides = ({ moves }: Seen) => moves.filter((one) => one.name.startsWith('script')).length;
    await row(page, 'po').locator('[data-main]').click();
    expect(slides(await film(page, () => button(page, 'Archive').click()))).toBeGreaterThan(0);
    expect(slides(await film(page, () => page.evaluate(() => window.standIn.turn('arrive'))))).toBe(0);
  });
});
test('with "less motion" nothing moves at all', async ({ page }) => {
  await open(page, 'slow=40', false);
  await page.waitForTimeout(400);
  for (const { name, go, then } of DAY) {
    const { moves } = await film(page, () => go(page));
    expect(moves.filter((one) => one.ms > 1), name).toEqual([]);
    await then?.(page);
  }
});
test('the menu of the places comes from below on a phone, whole from its first moment', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await open(page);
  await page.getByRole('button', { name: 'Places' }).click();
  await expect(page.getByRole('dialog', { name: 'Places' })).toBeVisible();
  expect(await page.evaluate(() => [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).flatMap((rule) => (rule instanceof CSSMediaRule ? [...rule.cssRules] : [rule])).filter((rule): rule is CSSKeyframesRule => rule instanceof CSSKeyframesRule && ['up', 'lift'].includes(rule.name)).map((rule) => /opacity/.test(rule.cssText)))).toEqual([false, false]);
});
test('an answer that was sent comes into view', async ({ page }) => {
  await open(page);
  await reply(page, 'lead');
  await page.keyboard.type('Thursday suits me.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.message').last()).toContainText('Goes out in a moment');
  await expect(page.locator('.message').last().locator('.message-from')).toBeInViewport();
});
