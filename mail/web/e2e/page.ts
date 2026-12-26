/// <reference types="node" />
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import { build, preview } from 'vite';
import { RealSite } from './real.ts';
import { policy } from './vite.config.ts';
import type { Invite } from '../../shared/types.ts';
import type { StandIn } from '../src/data/stand-in/server.ts';

declare global { interface Window { standIn: StandIn } }
export type Turn = Parameters<StandIn['turn']>;

/** Tuesday, December 8, 2026, 10:24 AM: the day the made-up mail speaks of. */
export const DAY = new Date('2026-12-08T10:24:00+01:00');
const configFile = join(import.meta.dirname, 'vite.config.ts');
/**
 * A page that fails the test when anything in it goes wrong without a word. The built client with the stand-in comes with it, one for
 * each worker, under the page policy of the real server.
 */
export const test = base.extend<{ quiet: string[]; real: boolean; behind: RealSite | null }, { built: string; site: string }>({
  built: [async ({}, use) => { // eslint-disable-line no-empty-pattern
    const outDir = await mkdtemp(join(tmpdir(), 'deft-email-web-'));
    await build({ configFile, build: { outDir, emptyOutDir: true } });
    await use(outDir);
    await rm(outDir, { recursive: true, force: true });
  }, { scope: 'worker' }],
  site: [async ({ built: outDir }, use, { parallelIndex }) => {
    const port = 5200 + parallelIndex;
    const server = await preview({ configFile, build: { outDir }, preview: { port, strictPort: true, host: '127.0.0.1', headers: { 'Content-Security-Policy': policy(`http://localhost:${port}`) } } });
    await use(`http://127.0.0.1:${port}`);
    await server.close();
  }, { scope: 'worker' }],
  baseURL: async ({ site }, use) => use(site),
  /** The same journey on the real server: the projects `real-desk` and `real-phone`. */
  real: [false, { option: true }],
  behind: [async ({ page, built, real }, use, info) => {
    if (!real) { await use(null); return; }
    const one = await RealSite.start(page, built, 5400 + info.parallelIndex, DAY);
    behind.set(page, one);
    await use(one);
    await page.close(); await one.stop();
  }, { auto: true }],
  timezoneId: 'Europe/Berlin', locale: 'en-US', contextOptions: { reducedMotion: 'reduce' },
  quiet: [async ({ page, real }, use) => {
    const wrong: string[] = [];
    // Of every tab.
    page.context().on('weberror', (one) => { const error = one.error(); wrong.push(String(error.stack || error)); });
    // Of the real server the browser says each refusal by itself. The fake clock of the tests wants to run in the frames of the mails too, and may not. 501: a part of the server that another session builds.
    page.on('console', (one) => { if (one.type() === 'error' && !(real ? /Blocked script execution|Failed to load resource/ : /Blocked script execution|status of 501/).test(one.text())) wrong.push(one.text()); });
    await use(wrong);
    expect(wrong).toEqual([]);
  }, { auto: true }],
});
const behind = new WeakMap<Page, RealSite>();
/** One more tab of the same browser. `shown`: as soon as it is there, without waiting for its list. */
export const tab = async (page: Page, shown = true): Promise<Page> => { const site = behind.get(page)!, two = await site.tab(shown); behind.set(two, site); return two; };
/** Leaves a journey that needs something only the stand-in has. */
export const standInOnly = (page: Page, why: string) => { if (behind.has(page)) only(why); };
const only = (why: string): never => { test.skip(true, `Only on the stand-in: ${why}.`); throw new Error('not reached'); };
export async function open(page: Page, query = '', clock = true): Promise<void> {
  const real = behind.get(page);
  if (real && /state=|away|asks|defty/.test(query)) only(query);
  if (clock) await page.clock.install({ time: DAY });
  // Thousands of mails are truly fetched, read and stored there.
  if (real && /rows=/.test(query)) test.setTimeout(90_000);
  if (real) { await real.fill(Number(/rows=(\d+)/.exec(query)?.[1] ?? 0)); await real.open(); } else await page.goto(`/stand-in.html?${query}`);
  if (!/state=(signed-out|first-run|empty|filling)|slow=/.test(query)) await expect(page.locator('.row[data-row]').first()).toBeVisible();
}
export const turn = async (page: Page, ...args: Turn): Promise<void> => {
  const real = behind.get(page);
  if (!real) await page.evaluate((all) => window.standIn.turn(...all), args); else if (!(await real.turn(args[0], args.slice(1)))) only(args[0]);
};
/** Settings of the stand-in, such as `refuseNext`. */
export const put = async (page: Page, what: Partial<Pick<StandIn, 'refuseNext' | 'refuseFile' | 'fileMs' | 'slow' | 'backup' | 'deftAway' | 'moreProjects' | 'loseDeft'>>): Promise<void> => { const real = behind.get(page); if (real) { if (!await real.put(what)) only(Object.keys(what).join(', ')); return; } await page.evaluate((one) => { Object.assign(window.standIn, one); }, what); };
type Held = { id: string; mailbox: string };
type Shelf = { standIn: { threads: Map<string, Held>; tell(event: unknown): void }; away?: Held[] };
/** Somebody takes this mailbox away. From then on none of its mail is handed out, also when a list is asked for once more. */
export const takeAway = async (page: Page, id: string): Promise<void> => {
  const real = behind.get(page);
  if (real) { real.takeAway(id); return; }
  await page.evaluate((id) => {
    const here = window as unknown as Shelf, { threads } = here.standIn;
    here.away = [...threads.values()].filter((one) => one.mailbox === id);
    for (const one of here.away) threads.delete(one.id);
    here.standIn.tell({ is: 'mailbox-gone', id });
  }, id);
};
/** And lets the person in again. */
export const giveBack = async (page: Page, id: string): Promise<void> => {
  const real = behind.get(page);
  if (real) { real.giveBack(id); return; }
  await page.evaluate((id) => { const here = window as unknown as Shelf; for (const one of here.away ?? []) here.standIn.threads.set(one.id, one); window.standIn.turn('shareWith', id, 'jonas', 'read'); }, id);
};
/** Nobody has ever left a note, as in a mailbox that only one person has ever read. */
export const forgetNotes = async (page: Page): Promise<void> => { const real = behind.get(page); if (real) real.rig.store.db.exec('DELETE FROM notes'); else await page.evaluate(() => { (window.standIn as unknown as { notes: unknown[] }).notes = []; }); };
/** The person takes a mailbox out of Email in another page. */
export const disconnect = async (page: Page, id: string): Promise<void> => { const real = behind.get(page); if (real) return real.disconnect(id); await page.evaluate((id) => (window.standIn as unknown as { tell: (event: unknown) => void }).tell({ is: 'mailbox-gone', id }), id); };
/** A mail with an invitation, there before the page asks for it. */
export const invite = async (page: Page, id: string, one: Invite): Promise<void> => {
  const real = behind.get(page);
  if (real) return real.invite(id, one);
  await page.evaluate(([name, one]) => { window.standIn.turn('plant', name, '<p>Planted.</p>'); (window.standIn as unknown as { threads: Map<string, { messages: { invite: unknown }[] }> }).threads.get(name as string)!.messages[0]!.invite = one; }, [id, one] as const);
};
/** The drafts as the server has them. */
export const drafts = async (page: Page): Promise<{ id: string; mailbox: string; thread: string | null; html: string }[]> => behind.get(page)?.drafts() ?? page.evaluate(() => window.standIn.draftList());
/** The page first: what the server then says is new to it. */
export const later = async (page: Page, ms: number): Promise<void> => { await page.clock.fastForward(ms); behind.get(page)?.later(ms); };
export const isReal = (page: Page) => behind.has(page);
/** Agrees on the page of Deft, where there is one. The stand-in sends back at once. */
export const agree = async (page: Page) => { if (behind.has(page)) await page.getByRole('button', { name: /Allow as Ines/ }).click(); };
const ours = (page: Page, id: string) => behind.get(page)?.ours(id) ?? id;
export const row = (page: Page, id: string) => page.locator(`.row[data-row="${ours(page, id)}"]`);
/** By its row when that is in view, or else by its address: only the rows in view are in the page, and a list that was just drawn still drops some. Then the thread before stays until this one has come. */
export const openRow = async (page: Page, id: string) => { const main = row(page, id).locator('[data-main]'); let done = false; while (!done && await main.count()) done = await main.click({ timeout: 2000 }).then(() => true, () => false); if (!done) { await page.evaluate((one) => { location.hash = `#/t/${one}`; }, ours(page, id)); await expect(page.locator(`[data-thread-scroll="${ours(page, id)}"]`)).toBeAttached(); } await expect(page.locator('.thread')).toBeVisible(); await expect(page.locator('.mail-frame').first()).toBeAttached(); };
const named = <T>(page: Page, what: T): T => behind.get(page)?.theirs(what) ?? what;
export const shown = async (page: Page) => named(page, await page.$$eval('.row[data-row]', (all) => all.map((one) => (one as HTMLElement).dataset.row!)));
export const current = async (page: Page) => named(page, await page.evaluate(() => document.querySelector<HTMLElement>('.row[data-current="true"]')?.dataset.row ?? null));
export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) <= 720;
/** Everything that was asked with a change in it, as the server heard it. */
export const heard = async (page: Page) => (await lines(page)).filter((one) => !one.line.startsWith('GET'));
export const lines = async (page: Page) => behind.get(page)?.heard ?? page.evaluate(() => window.standIn.heard.map((one) => ({ line: one.line, server: one.server, body: one.body as Record<string, unknown> | null })));
/** How much the page has written down that the server has not answered yet. What only the person can settle does not count. A tab without a page has no store to look into. */
const waits = async (page: Page): Promise<number> => page.url() === 'about:blank' ? 0 : page.evaluate(async () => {
  let n = 0;
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise<IDBDatabase | null>((go) => { const ask = indexedDB.open(name!); ask.onupgradeneeded = () => ask.transaction!.abort(); ask.onsuccess = () => go(ask.result); ask.onerror = () => go(null); });
    if (db?.objectStoreNames.contains('waiting')) n += await new Promise<number>((go) => { const ask = db.transaction('waiting').objectStore('waiting').getAll(); ask.onsuccess = () => go((ask.result as { open?: unknown }[]).filter((one) => !one.open).length); ask.onerror = () => go(0); });
    db?.close();
  }
  return n;
}).catch(() => 0);
/** Nothing waits any more. What can not go now, without a line for instance, is not waited for long. */
export const settled = async (page: Page) => { await page.waitForTimeout(250); for (let i = 0; i < 25 && await waits(page); i++) await page.waitForTimeout(100); };
/** Everything a finger could press that is smaller than 44 px. */
export const small = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select')].filter((el) => el.checkVisibility() && el.closest('main, .dialog, .menu, .toasts') && /* A link in the text one writes is words. */ !el.closest('[data-editor]')).flatMap((el) => {
  const box = el.getBoundingClientRect(); if (!box.width || !box.height) return [];
  // A target may reach further than it looks: what counts is where a finger still hits it.
  const x = box.left + box.width / 2, y = box.top + box.height / 2, hits = (dx: number, dy: number) => { const at = document.elementFromPoint(x + dx, y + dy); return Boolean(at && (at === el || el.contains(at) || at.closest('label')?.contains(el))); };
  // So is what lies under a message about something that just happened: it goes away by itself.
  const foot = Math.min(innerHeight - 100, (document.querySelector('.toasts > *')?.getBoundingClientRect().top ?? innerHeight) - 24);
  const reach = (dx: number, dy: number) => { let n = 0; while (n < 60 && hits(dx * (n + 1), dy * (n + 1))) n++; return n; };
  // What is half out of view is met whole after a little scrolling. In a list a heading lies over the first line.
  let around = el.parentElement;
  while (around && !(around.scrollHeight > around.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(around).overflowY))) around = around.parentElement;
  const seen = around?.getBoundingClientRect();
  if (seen && (Math.min(box.top, y - 22) < seen.top + (around!.matches('.rows') ? 46 : 0) || Math.max(box.bottom, y + 22) > seen.bottom || y > foot) || !hits(0, 0)) return [];
  const high = 1 + reach(0, -1) + reach(0, 1), wide = 1 + reach(-1, 0) + reach(1, 0);
  return high >= 43 && wide >= 43 ? [] : [`${el.getAttribute('aria-label') ?? el.textContent!.trim().slice(0, 30)} ${wide}x${high}`];
}));
/** What reaches out of the page to the side, where nobody finds it. */
export const sideways = (page: Page) => page.evaluate(() => [...(document.documentElement.scrollWidth > innerWidth ? ['the page itself'] : []), ...[...document.querySelectorAll<HTMLElement>('main button, main a, main input, main textarea, main select, .dialog button, .menu button, .menu input, .toasts button')].filter((el) => { const box = el.getBoundingClientRect(); return el.checkVisibility() && box.width > 0 && !el.closest('[data-swipe="left"], [data-swipe="right"]') && (box.right > innerWidth + 1 || box.left < -1); }).map((el) => el.getAttribute('aria-label') ?? el.textContent ?? '')]);
