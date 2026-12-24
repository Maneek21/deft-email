/// <reference types="node" />
import { expect, test as base, type Page } from '@playwright/test';
import type { StandIn } from '../src/data/stand-in/server.ts';

declare global { interface Window { standIn: StandIn } }
export type Turn = Parameters<StandIn['turn']>;

/** Tuesday, December 8, 2026, 10:24 AM: the day the made-up mail speaks of. */
export const DAY = new Date('2026-12-08T10:24:00+01:00');
/** A page that fails the test when anything in it goes wrong without a word. */
export const test = base.extend<{ quiet: string[] }>({
  quiet: [async ({ page }, use) => {
    const wrong: string[] = [];
    page.on('pageerror', (error) => wrong.push(String(error.stack ?? error)));
    // The fake clock of the tests wants to run in the frames of the mails too, and may not.
    page.on('console', (one) => { if (one.type() === 'error' && !/Blocked script execution/.test(one.text())) wrong.push(one.text()); });
    await use(wrong);
    expect(wrong).toEqual([]);
  }, { auto: true }],
});
export async function open(page: Page, query = '', clock = true): Promise<void> {
  if (clock) await page.clock.install({ time: DAY });
  await page.goto(`/stand-in.html?${query}`);
  if (!/state=(signed-out|first-run|empty|filling)/.test(query)) await expect(page.locator('.row[data-row]').first()).toBeVisible();
}
export const turn = (page: Page, ...args: Turn) => page.evaluate((all) => window.standIn.turn(...all), args);
export const row = (page: Page, id: string) => page.locator(`.row[data-row="${id}"]`);
/** By its row when that is in view, or else by its address: only the rows in view are in the page. */
export const openRow = async (page: Page, id: string) => { if (await row(page, id).count()) await row(page, id).locator('[data-main]').click(); else await page.evaluate((one) => { location.hash = `#/t/${one}`; }, id); await expect(page.locator('.thread')).toBeVisible(); await expect(page.locator('.mail-frame').first()).toBeAttached(); };
export const shown = (page: Page) => page.$$eval('.row[data-row]', (all) => all.map((one) => (one as HTMLElement).dataset.row!));
export const current = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('.row[data-current="true"]')?.dataset.row ?? null);
export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) <= 720;
/** Everything that was asked with a change in it, as the server heard it. */
export const heard = (page: Page) => page.evaluate(() => window.standIn.heard.filter((one) => !one.line.startsWith('GET')).map((one) => ({ line: one.line, server: one.server, body: one.body as Record<string, unknown> | null })));
/** Nothing waits any more. */
export const settled = async (page: Page) => { await page.waitForTimeout(250); };
