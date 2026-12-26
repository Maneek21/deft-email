/** Looking for mail, on the stand-in. */
import { expect, type Page } from '@playwright/test';
import { toasts } from './hand.ts';
import { current, heard, isPhone, lines, open, row, settled, shown, standInOnly, test, turn } from './page.ts';

const field = (page: Page) => page.getByRole('searchbox', { name: 'Search mail' }), line = (page: Page) => page.locator('.search-line');
const begin = async (page: Page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Search' }).click(); else await page.keyboard.press('/'); await expect(field(page)).toBeFocused(); };

test('help for the words, then hits while typing, with the words marked', async ({ page }) => {
  await open(page);
  await begin(page);
  await expect(page.locator('.search-help')).toContainText('from:amarawho wrote it');
  await page.getByRole('button', { name: /has:file/ }).click();
  await expect(field(page)).toHaveValue('has:file ');
  await expect(field(page)).toBeFocused();
  await expect(line(page)).toContainText(/\d+ threads found/);
  await field(page).fill('');
  await page.keyboard.type('invoice kes', { delay: 25 });
  await expect(line(page)).toContainText('1 thread found');
  await expect(page.locator('.rows .row')).toContainText('Paid: invoice 2037');
  expect(await page.locator('.rows .row mark').allInnerTexts()).toContain('invoice');
  // One question for the whole word, not one for each letter.
  const asked = (await lines(page)).filter((one) => one.line.startsWith('GET /api/search')).map((one) => new URL(one.line.slice(4), 'http://x').searchParams.get('q'));
  expect(asked.length).toBeLessThan(8);
  expect(asked.at(-1)).toBe('invoice kes');
  await page.getByRole('button', { name: 'From Marcus Hale' }).click();
  await expect(field(page)).toHaveValue('invoice from:"Marcus Hale" ');
  await expect(line(page)).toContainText('found');
});

test('a hit opens at the message where the words stand, and the keys go through the hits', async ({ page }) => {
  await open(page);
  await begin(page);
  await page.keyboard.type('homes');
  await expect(line(page)).toContainText('found');
  const hits = await shown(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('.thread')).toBeVisible();
  const words = page.locator('.mail-frame').filter({ visible: true }).first().contentFrame().getByText(/homes/).first();
  await expect(words).toBeVisible();
  if (isPhone(page)) {
    await page.getByRole('button', { name: 'Back to the list' }).click();
    await expect(field(page)).toHaveValue('homes');
    expect(await shown(page)).toEqual(hits);
  } else {
    expect(await current(page)).toBe(hits[0]);
    if (hits.length > 1) { await page.keyboard.press('j'); expect(await current(page)).toBe(hits[1]); }
  }
});

test('what is found can be sorted like any other mail', async ({ page }) => {
  await open(page);
  await begin(page);
  await page.keyboard.type('subject:"Invoice 2041"');
  await expect(row(page, 'po')).toBeVisible();
  if (isPhone(page)) { await row(page, 'po').locator('[data-main]').click(); await page.getByRole('button', { name: 'Archive' }).click(); } else { await page.keyboard.press('ArrowDown'); expect(await current(page)).toBe('po'); await page.keyboard.press('e'); }
  await expect(page.locator('.toasts')).toContainText('Thread archived.');
  await settled(page);
  expect((await heard(page)).filter((one) => one.body?.do === 'move')).toHaveLength(1);
  // The hits stay as they are: it was found, wherever it lies now.
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('subject:"Invoice 2041"');
  await expect(row(page, 'po')).toBeVisible();
});

test('while the provider still looks it says so, and what it finds comes in by itself', async ({ page }) => {
  await open(page);
  await turn(page, 'askProvider', 2, 'po');
  await begin(page);
  await page.keyboard.type('invoice');
  await expect(line(page)).toContainText('Still looking at your mail provider');
  const before = await page.locator('.rows .row[data-row]').count();
  await expect(line(page)).not.toContainText('Still looking', { timeout: 10_000 });
  await expect(row(page, 'po')).toBeVisible();
  expect(await page.locator('.rows .row[data-row]').count()).toBe(before + 1);
});

test('one mailbox or all, nothing found, and no answer', async ({ page }) => {
  await open(page);
  if (isPhone(page)) { await page.getByRole('button', { name: /change mailbox/ }).click(); await page.getByRole('menuitem', { name: /Hello/ }).click(); } else await page.keyboard.press('3');
  await begin(page);
  await page.keyboard.type('invoice');
  await expect(page.getByRole('heading', { name: 'Nothing found' })).toBeVisible();
  await expect(line(page)).toContainText('Nothing found in Hello');
  await page.getByRole('button', { name: 'Look in all mailboxes' }).click();
  await expect(row(page, 'po')).toBeVisible();
  await field(page).fill('zzz');
  await expect(page.getByText('Check the spelling, or use fewer words.')).toBeVisible();
  await turn(page, 'offline', true);
  await field(page).fill('invoice');
  await expect(line(page)).toContainText('found on this device');
  await expect(row(page, 'po')).toBeVisible();
});

test('a long list of hits is read on while scrolling', async ({ page }) => {
  await open(page, 'rows=400');
  await begin(page);
  await page.keyboard.type('photos');
  await expect(line(page)).toContainText(/More than \d+ threads found|\d+ threads found/);
  await field(page).fill('the');
  // The answer to this question, and not the one that still stands there.
  await expect(line(page)).toHaveAttribute('aria-busy', 'false');
  await expect(line(page)).toContainText('More than 50 threads found');
  await page.locator('.rows').evaluate((el) => { el.scrollTop = 1e6; });
  await expect(line(page)).toContainText('More than 100 threads found');
});

test('Enter opens a hit of this place, also right after looking in all mailboxes', async ({ page }) => {
  await open(page);
  if (isPhone(page)) { await page.getByRole('button', { name: /change mailbox/ }).click(); await page.getByRole('menuitem', { name: /Accounts/ }).click(); } else await page.keyboard.press('4');
  await begin(page);
  await page.keyboard.type('the');
  await expect(line(page)).toContainText(/found in Accounts/);
  const [old] = await shown(page);
  // In one step: the hits of the one mailbox are still on the screen.
  await page.evaluate(() => { [...document.querySelectorAll<HTMLElement>('.search-line button')].find((one) => one.textContent === 'Look in all mailboxes')!.click(); const field = document.querySelector<HTMLElement>('#mail-search')!; field.focus(); field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  await expect(page.locator('.thread')).toBeVisible();
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(line(page)).toContainText(/found$/);
  const [first] = await shown(page);
  expect(first).not.toBe(old);
  if (!isPhone(page)) expect(await current(page)).toBe(first);
});

/** Every answer to a search takes this long. */
const slowly = (page: Page, ms: number) => page.evaluate((wait) => { const real = window.standIn.fetch; window.standIn.fetch = async (url, init) => { if (/api\/search/.test(String(url))) await new Promise((go) => setTimeout(go, wait)); return real(url, init); }; }, ms);

test('Enter opens a hit of the words that stand in the field now, and never one of the words before', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a server that takes its time');
  await begin(page);
  await page.keyboard.type('invoice');
  await expect(row(page, 'po')).toBeVisible();
  await slowly(page, 900);
  // The hits of "invoice" are still on the screen.
  await field(page).fill('homepage');
  await page.keyboard.press('Enter');
  await expect(row(page, 'po')).toBeVisible();
  await settled(page);
  expect(await current(page)).toBeNull();
  await expect(page.locator('.thread')).toContainText('Homepage, round 3');
  // Whoever types on after Enter has changed their mind.
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await field(page).fill('annual');
  await page.keyboard.press('Enter');
  await page.keyboard.type(' x');
  await page.waitForTimeout(1500);
  await expect(page.locator('.thread')).toHaveCount(isPhone(page) ? 0 : 1);
  if (!isPhone(page)) await expect(page.locator('.thread')).toContainText('Homepage, round 3');
});

test('at the end of the hits the next page comes, also when the first one was asked for again in between', async ({ page }) => {
  await open(page, 'rows=400');
  standInOnly(page, 'a server that says each time where the next page begins');
  await turn(page, 'askProvider', 1, 'po');
  await page.evaluate(() => {
    const real = window.standIn.fetch;
    let n = 0;
    window.standIn.fetch = async (url, init) => {
      const at = new URL(String(url), location.href), cursor = at.searchParams.get('cursor');
      if (at.pathname !== '/api/search') return real(url, init);
      if (cursor) { at.searchParams.set('cursor', cursor.replace(/^\d+~/, '')); if (n < 2) await new Promise((go) => setTimeout(go, 2500)); return real(at.pathname + at.search, init); }
      n++;
      const answer = await real(url, init), body = await answer.json() as { cursor: string | null };
      return Response.json({ ...body, cursor: body.cursor && `${n}~${body.cursor}` });
    };
  });
  await begin(page);
  await page.keyboard.type('the');
  await expect(line(page)).toContainText('More than 50 threads found');
  await page.locator('.rows').evaluate((el) => { el.scrollTop = 1e6; });
  await expect(line(page)).toContainText('More than 100 threads found', { timeout: 8000 });
});

test('while the provider is asked, the pages that were read on stay, with their place', async ({ page }) => {
  await open(page, 'rows=400');
  await turn(page, 'askProvider', 3, 'po');
  await begin(page);
  await page.keyboard.type('the');
  await expect(line(page)).toContainText('More than 50 threads found');
  const rows = page.locator('.rows'), down = () => rows.evaluate((el) => { el.scrollTop = 1e6; });
  await down(); await expect(line(page)).toContainText('More than 100 threads found');
  await down(); await expect(line(page)).toContainText('More than 150 threads found');
  await expect(line(page)).toContainText('Still looking at your mail provider');
  // Everything that stands there from now on, and where a row is.
  await rows.evaluate((el) => { el.scrollTop -= 700; });
  const seen = await page.evaluate(() => { const said: string[] = []; Object.assign(window, { said }); const one = document.querySelector('.search-line')!; new MutationObserver(() => said.push(one.textContent!)).observe(one, { childList: true, subtree: true, characterData: true }); const top = document.querySelector('.rows')!.getBoundingClientRect(), row = [...document.querySelectorAll<HTMLElement>('.row[data-row]')].find((x) => x.getBoundingClientRect().top > top.top + 40)!; return { id: row.dataset.row!, y: row.getBoundingClientRect().top - top.top }; });
  await expect(line(page)).not.toContainText('Still looking', { timeout: 10_000 });
  await settled(page);
  const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);
  expect(said.length).toBeGreaterThan(0);
  expect(said.filter((one) => !/^More than 1[5-9]\d threads found/.test(one))).toEqual([]);
  expect(Math.abs((await page.locator(`.row[data-row="${seen.id}"]`).boundingBox())!.y - (await rows.boundingBox())!.y - seen.y)).toBeLessThan(2);
  // What the provider found is among them.
  await rows.evaluate((el) => { el.scrollTop = 0; });
  await expect(row(page, 'po')).toBeVisible();
});

test('without a line the places, the people, the labels and the days work, and "not" means not', async ({ page }) => {
  await open(page);
  // The texts of the inbox come to this device by themselves.
  await expect.poll(async () => (await heard(page)).filter((one) => one.line.endsWith('/threads/read')).length).toBeGreaterThan(0);
  await page.waitForTimeout(600);
  await turn(page, 'offline', true);
  await expect(page.locator('.notice').first()).toBeVisible();
  await begin(page);
  const finds = async (words: string, some: string[], none: string[] = []) => {
    await field(page).fill(words);
    await expect(line(page)).toContainText('found on this device');
    for (const id of some) await expect(row(page, id), words).toBeVisible();
    for (const id of none) await expect(row(page, id), words).toHaveCount(0);
  };
  await finds('label:print', ['proof'], ['po']);
  await finds('in:clients annual', ['proof']);
  await finds('-label:print in:inbox', ['po'], ['proof']);
  await finds('invoice in:inbox', ['po']);
  await finds('annual newer_than:1w', ['proof']);
  await field(page).fill('annual before:2026-01-01');
  await expect(page.getByRole('heading', { name: 'Nothing found' })).toBeVisible();
  await finds('annual -before:2026-01-01', ['proof']);
  // The words of the mail itself, with the piece where they stand.
  await finds('pressworks', ['proof']);
  await expect(row(page, 'proof').locator('mark').first()).toHaveText(/pressworks/i);
});

test('a hit that is deleted while one searches goes from the hits, and comes back with an undo', async ({ page }) => {
  await open(page);
  await begin(page);
  await page.keyboard.type('invoice');
  await expect(row(page, 'po')).toBeVisible();
  const before = (await shown(page)).length;
  await row(page, 'po').locator('[data-main]').click();
  if (isPhone(page)) { await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Delete' }).click(); } else await page.keyboard.press('#');
  await expect(toasts(page)).toContainText('moved to the bin');
  await expect(row(page, 'po')).toHaveCount(0);
  expect((await shown(page)).length).toBe(before - 1);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'po')).toBeVisible();
});

/** Deletes the thread that is open. On a phone the hits are asked for anew then, with the way back to them. Beside a thread they are when they are asked for again. */
const away = async (page: Page) => { if (isPhone(page)) { await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Delete' }).click(); } else await page.keyboard.press('#'); await expect(toasts(page)).toContainText('moved to the bin'); };
/** From now on the answer to a search is made after `before` ms and comes `after` ms later. */
const slow = (page: Page, before: number, after = 0) => page.evaluate(([before, after]) => { const real = window.standIn.fetch, wait = (ms: number) => new Promise((go) => setTimeout(go, ms)); window.standIn.fetch = async (url, init) => { if (!/api\/search/.test(String(url))) return real(url, init); await wait(before!); const answer = await real(url, init); await wait(after!); Object.assign(window, { answers: ((window as unknown as { answers?: number }).answers ?? 0) + 1 }); return answer; }; }, [before, after]);
/** So many of those have come. */
const answers = (page: Page) => page.evaluate(() => (window as unknown as { answers?: number }).answers ?? 0);
for (const [words, id] of [['invoice', 'po'], ['in:inbox invoice', 'po'], ['in:spam trophy', 'spam1']] as const) test(`a hit that is deleted goes at once, and an undo shows it in its place, also when the hits came without it meanwhile (${words})`, async ({ page }) => {
  await open(page);
  standInOnly(page, 'an answer that is given when the delete is through');
  await begin(page);
  await page.keyboard.type(words);
  await expect(row(page, id)).toBeVisible();
  await expect(line(page)).toHaveAttribute('aria-busy', 'false');
  const before = await shown(page);
  await row(page, id).locator('[data-main]').click();
  await expect(page.locator('.thread')).toBeVisible();
  await slow(page, 700);
  await away(page);
  await expect(row(page, id)).toHaveCount(0);
  if (isPhone(page)) { await expect.poll(() => answers(page)).toBeGreaterThan(0); await expect(line(page)).toHaveAttribute('aria-busy', 'false'); await expect(row(page, id)).toHaveCount(0); }
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, id)).toBeVisible();
  expect(await shown(page)).toEqual(before);
});

test('an undo while an answer without the hit is on its way: it stays', async ({ page }) => {
  await open(page);
  standInOnly(page, 'an answer that is older than the undo');
  test.skip(!isPhone(page), 'Beside a thread the hits are not asked for anew.');
  await begin(page);
  await page.keyboard.type('invoice');
  await expect(row(page, 'po')).toBeVisible();
  const before = await shown(page);
  await row(page, 'po').locator('[data-main]').click();
  await expect(page.locator('.thread')).toBeVisible();
  await slow(page, 300, 1500);
  await away(page);
  await page.waitForTimeout(700);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'po')).toBeVisible();
  await expect.poll(() => answers(page)).toBeGreaterThan(0);
  await page.waitForTimeout(200);
  expect(await shown(page)).toEqual(before);
});

test('a hit that is deleted and taken back is in its place also when more pages were read on', async ({ page }) => {
  await open(page, 'rows=400');
  standInOnly(page, 'an answer that is given when the delete is through');
  test.skip(!isPhone(page), 'Beside a thread the hits are not asked for anew.');
  await begin(page);
  await page.keyboard.type('the');
  await expect(line(page)).toContainText('More than 50 threads found');
  const rows = page.locator('.rows'), top = async () => { await rows.evaluate((el) => { el.scrollTop = 0; }); await settled(page); return (await shown(page)).slice(0, 5); };
  await rows.evaluate((el) => { el.scrollTop = 1e6; });
  await expect(line(page)).toContainText('More than 100 threads found');
  const before = await top();
  await rows.locator('.row[data-row]').nth(1).locator('[data-main]').click();
  await expect(page.locator('.thread')).toBeVisible();
  await slow(page, 300);
  await away(page);
  // The first page, and then both of them once more.
  await expect.poll(() => answers(page)).toBeGreaterThan(1);
  await page.waitForTimeout(200);
  expect(await top()).not.toContain(before[1]);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(top).toEqual(before);
});

test('an undo while the pages of the hits are being read anew: the hit stays in its place', async ({ page }) => {
  await open(page, 'rows=400');
  standInOnly(page, 'an answer that is older than the undo');
  test.skip(!isPhone(page), 'Beside a thread the hits are not asked for anew.');
  await begin(page);
  await page.keyboard.type('the');
  await expect(line(page)).toContainText('More than 50 threads found');
  const rows = page.locator('.rows'), top = async () => { await rows.evaluate((el) => { el.scrollTop = 0; }); await settled(page); return (await shown(page)).slice(0, 5); };
  await rows.evaluate((el) => { el.scrollTop = 1e6; });
  await expect(line(page)).toContainText('More than 100 threads found');
  const before = await top();
  await rows.locator('.row[data-row]').nth(1).locator('[data-main]').click();
  await expect(page.locator('.thread')).toBeVisible();
  // The first page is made without the hit, and the undo is through before it comes.
  await slow(page, 300, 1500);
  await away(page);
  await page.waitForTimeout(700);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => answers(page), { timeout: 10_000 }).toBeGreaterThan(1);
  await page.waitForTimeout(200);
  expect(await top()).toEqual(before);
});

test('a thread that goes while its hit is on the way does not come back with the answer', async ({ page }) => {
  await open(page);
  standInOnly(page, 'an answer that is older than what was told');
  await page.evaluate(() => {
    const real = window.standIn.fetch;
    window.standIn.fetch = async (url, init) => {
      const answer = await real(url, init);
      if (/api\/search/.test(String(url))) { window.standIn.tell({ is: 'threads', rows: [], gone: ['po'], arrived: [] }); await new Promise((go) => setTimeout(go, 200)); }
      return answer;
    };
  });
  await begin(page);
  await page.keyboard.type('invoice');
  await expect(line(page)).toContainText('found');
  await expect(row(page, 'po')).toHaveCount(0);
});
