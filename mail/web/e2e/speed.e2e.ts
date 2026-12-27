/**
 * Speed is a feature: 5,000 threads, 50 ms added to every answer, 95 of 100. Measured inside the page, from the time the browser
 * gave the key to the moment the frame with the change was painted.
 */
import { expect, type Page } from '@playwright/test';
import { editor, reply, saved } from './hand.ts';
import { at95, current, far, press, say, usable } from './measure.ts';
import { open, test } from './page.ts';

// Under `npm run e2e` other tests run beside it, and the machine would be measured.
test.beforeEach(({}, info) => { test.skip(info.config.workers > 1 && info.project.name !== 'speed', 'measured alone: npx playwright test -c web/playwright.config.ts --project=speed'); }); // eslint-disable-line no-empty-pattern
const RUNS = Number(process.env.SPEED_RUNS ?? 100), QUERY = 'rows=5000&slow=50';
/** The texts of the inbox have come to this device. */
const stored = async (page: Page) => { await expect.poll(() => page.evaluate(async () => { const n = window.standIn.heard.filter((one) => one.line.endsWith('/threads/read')).length; await new Promise((go) => setTimeout(go, 400)); return n > 0 && n === window.standIn.heard.filter((one) => one.line.endsWith('/threads/read')).length; }), { timeout: 60_000 }).toBe(true); };

test('next by key, a stored thread to painted text, archive', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, QUERY, false);
  await stored(page);
  await page.locator('.rows').evaluate((el) => { el.scrollTop = 1e6; });
  await page.waitForTimeout(500);
  await page.locator('.rows').evaluate((el) => { el.scrollTop = 0; });
  await page.keyboard.press('j');
  const text = `(() => { const frame = document.querySelector('.message:last-child .mail-frame'), title = document.querySelector('.thread')?.getAttribute('aria-label'); return frame && title !== null && frame.contentDocument.body?.textContent.trim().length > 0 && frame.offsetHeight > 0 && document.querySelector('.thread')?.dataset.seen !== 'yes'; })()`;
  const next: number[] = [], opened: number[] = [], archived: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const { next: id } = await current(page);
    next.push(await press(page, 'j', `document.querySelector('.row[data-row="${id}"]')?.dataset.current === 'true'`));
    await page.waitForTimeout(60);
  }
  say('next by key', next, 50);
  for (let i = 0; i < RUNS; i++) {
    // The thread on the screen is marked, so that only the text of another one counts.
    await page.evaluate(() => document.querySelector<HTMLElement>('.thread')!.setAttribute('data-seen', 'yes'));
    opened.push(await press(page, i % 2 ? 'k' : 'j', text));
    await page.waitForTimeout(60);
  }
  say('stored thread to painted text', opened, 100);
  for (let i = 0; i < RUNS; i++) {
    const { id } = await current(page);
    archived.push(await press(page, 'e', `!document.querySelector('.row[data-row="${id}"]')`));
    await page.waitForTimeout(60);
  }
  say('archive', archived, 50);
  expect(at95(next)).toBeLessThan(50);
  expect(at95(opened)).toBeLessThan(100);
  expect(at95(archived)).toBeLessThan(50);
});

/** Twenty pages of paragraphs, with bold words, links and a list in between, as somebody would have pasted them. */
const PAGES = Array.from({ length: 20 }, (_, page) => `<div><b>Page ${page + 1}</b></div>${Array.from({ length: 8 }, (_, i) => `<div>${'The walls of the second room are painted, so this is a good moment to look at it before the posters are final. '.repeat(4)}<i>Bring comfortable shoes</i> and <a href="https://deft.example/${page}/${i}">the plan</a>.</div><div><br></div>`).join('')}<ul><li>one</li><li>two</li></ul>`).join('');

test('typing in a mail of twenty pages', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, QUERY, false);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await reply(page, await page.evaluate(() => document.querySelector<HTMLElement>('.row[data-row]')!.dataset.row!));
  await page.evaluate((html) => { const data = new DataTransfer(); data.setData('text/html', html); data.setData('text/plain', 'x'); document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }, PAGES);
  await expect(editor(page).locator('li')).toHaveCount(40);
  await saved(page);
  expect(await editor(page).evaluate((el) => el.textContent!.length)).toBeGreaterThan(20 * 3000);
  // From the key to the painted frame, for every key, also while the draft is saved in between.
  await page.evaluate(() => { const took: number[] = []; Object.assign(window, { keys: took }); addEventListener('keydown', (event) => { requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = () => took.push(performance.now() - event.timeStamp); channel.port2.postMessage(0); }); }, true); });
  const words = 'a line that is written while the mail is long and nothing may hold up the hand of the one who writes ';
  for (const [name, at] of [['at the end', null], ['in the middle', 10]] as const) {
    if (at !== null) await editor(page).locator('b').nth(at).click();
    await page.keyboard.press('End');
    await page.evaluate(() => { (window as unknown as { keys: number[] }).keys.length = 0; });
    for (let i = 0; i < RUNS; i++) {
      if (i % 25 === 24) { await page.keyboard.press('Enter'); await page.waitForTimeout(700); } else await page.keyboard.press(words[i % words.length] === ' ' ? 'Space' : words[i % words.length]!);
      await page.waitForTimeout(40);
    }
    const all = await page.evaluate(() => (window as unknown as { keys: number[] }).keys);
    say(`typing in twenty pages, ${name}`, all, 50);
    expect(all.length).toBeGreaterThanOrEqual(RUNS);
    expect(at95(all)).toBeLessThan(50);
  }
  await saved(page);
});

for (const [name, limit] of [['cold', 2000], ['warm', 1000]] as const) test(`usable list, ${name}`, async ({ browser, site }) => {
  test.setTimeout(240_000);
  const all: number[] = [], runs = Math.min(RUNS, Number(process.env.LOAD_RUNS ?? 100));
  let context = await browser.newContext({ baseURL: site }), page = await context.newPage();
  // Cold: nothing kept, no cache.
  if (name === 'warm') { await open(page, QUERY, false); await stored(page); await far(page); }
  for (let i = 0; i < runs; i++) {
    if (name === 'cold') { await context.close(); context = await browser.newContext({ baseURL: site }); page = await context.newPage(); await far(page); await page.goto(`/stand-in.html?${QUERY}`, { waitUntil: 'commit' }); } else await page.reload({ waitUntil: 'commit' });
    all.push(await usable(page));
  }
  await context.close();
  say(`usable list ${name}`, all, limit);
  expect(at95(all)).toBeLessThan(limit);
});
