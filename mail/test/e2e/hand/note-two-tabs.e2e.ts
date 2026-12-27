/**
 * A copy of one cell of typing.e2e.ts, `note twotabs slow`, with more steps for the run in which the note is not found. The table itself is not changed.
 *
 * The steps of the cell: a note is begun in tab 1. Tab 2 is opened, shows the same begun note, more is typed there, "Add note" is pressed, and 1.5 seconds later that tab is closed. Then tab 1 is looked at.
 * The server does everything at once and answers after three seconds (`slow`).
 * More steps when tab 1 and the server do not have it: what stands in the field of tab 1, what the server has, what the store of the browser holds under `waiting`; ten seconds (or `WATCH`, in ms) in which nothing is touched;
 * then Email in a new tab of the same browser, 30 seconds, and whether the note is on the server and on the page.
 *
 * `ORDER=during`: tab 2 is opened while the first press of tab 1 (the mail is read) still waits for its answer. `ORDER=after`: when that has come. Without it tab 2 is opened at once, as in the table, and either can happen.
 *
 * It measures and never fails because of what it finds: the outcome is a note at the test, and all that was seen is attached as `seen`.
 */
import type { Page, Route } from '@playwright/test';
import { expect, test as base, until, type Way } from '../ways/hands.ts';

const PAPER = 'Paper samples for the spring book', PATIENCE = 12_000, { ORDER } = process.env, WATCH = Number(process.env.WATCH ?? 10_000);
const test = base.extend({});
test.use({ begin: { ends: false } });

const note = (page: Page) => page.getByRole('textbox', { name: 'Private note' });
const notes = (way: Way, words: string) => (way.one.store.db.prepare('SELECT text FROM notes').pluck().all() as string[]).filter((one) => one.includes(words));
const field = async (page: Page) => (await note(page).first().isVisible().catch(() => false) ? note(page).first().inputValue().catch(() => null) : null);
const holds = async (page: Page, words: string, ms: number) => { for (const end = Date.now() + ms; ;) { if ((await field(page))?.includes(words)) return true; if (Date.now() > end) return false; await page.waitForTimeout(100); } };
/** The words beside the mail, also a note that says "Saving". */
const beside = async (page: Page) => (await page.getByRole('region', { name: 'Private notes' }).innerText().catch(() => '')).replace(/\s+/g, ' ');

async function open(way: Way, page: Page): Promise<void> {
  const row = way.in(page).row(PAPER);
  await row.locator('[data-main]').click({ timeout: PATIENCE * 2 });
  await expect(page.locator('.thread')).toHaveAttribute('aria-label', new RegExp(PAPER), { timeout: PATIENCE * 2 });
  await expect(page.locator('.mail-frame').first()).toBeAttached({ timeout: PATIENCE * 2 });
  if (!await note(page).count()) await page.keyboard.press('Shift+N');
  await expect(note(page)).toBeVisible({ timeout: PATIENCE * 2 });
}
async function type(page: Page, words: string): Promise<void> { await note(page).click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type(words); }
/** What this browser keeps: the presses that wait, and the notes that are begun. */
const kept = (page: Page) => page.evaluate(async () => {
  const waiting: unknown[] = [];
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue;
    const db = await new Promise<IDBDatabase>((done, fail) => { const ask = indexedDB.open(name); ask.onsuccess = () => done(ask.result); ask.onerror = () => fail(ask.error!); });
    if (db.objectStoreNames.contains('waiting')) waiting.push(...await new Promise<unknown[]>((done, fail) => { const ask = db.transaction('waiting').objectStore('waiting').getAll(); ask.onsuccess = () => done(ask.result); ask.onerror = () => fail(ask.error!); }));
    db.close();
  }
  return { waiting, begun: Object.entries(localStorage).filter(([name]) => /note/i.test(name)) };
});

let count = 5000;
test('two tabs, the same note, and the second one is closed', async ({ way }, info) => {
  test.setTimeout(240_000 + WATCH);
  way.watch.quietly(/./);
  const one = way.page, context = one.context(), words = `Quince ${++count}`, seen: Record<string, unknown> = { words }, began = Date.now(), at = () => Date.now() - began;
  const calls: string[] = [];
  let two: Page | null = null;
  const whose = (page: Page | null) => (page === one ? 'tab 1' : page === two ? 'tab 2' : 'new tab');
  // Who is asked for, the notes, and everything that was pressed.
  const told = (method: string, pathname: string) => pathname.startsWith('/api/') && (method !== 'GET' || /^\/api\/(me|threads\/[^/]+\/notes)$/.test(pathname));
  context.on('request', (ask) => { const { pathname } = new URL(ask.url()); if (told(ask.method(), pathname)) calls.push(`${at()} ${whose(ask.serviceWorker() ? null : ask.frame().page())} asks ${ask.method()} ${pathname.replace(/threads\/[^/]+/, 'threads/:id')}`); });
  context.on('response', (answer) => { const ask = answer.request(), { pathname } = new URL(answer.url()); if (told(ask.method(), pathname)) calls.push(`${at()} ${whose(ask.serviceWorker() ? null : ask.frame().page())} hears ${answer.status()} ${ask.method()} ${pathname.replace(/threads\/[^/]+/, 'threads/:id')}`); });
  // The line of the table: `slow`. It is quick while the note is begun.
  let slow = false;
  await context.route((url) => url.origin === new URL(way.url).origin && !url.pathname.startsWith('/api/events'), async (route: Route) => {
    try {
      if (!slow || !new URL(route.request().url()).pathname.startsWith('/api/')) return await route.continue();
      const answer = await route.fetch(); await new Promise((go) => setTimeout(go, 3000)); await route.fulfill({ response: answer });
    } catch { /* The page has gone meanwhile. */ }
  });
  await open(way, one);
  slow = true;
  await type(one, words);

  // Tab 1 marks the mail as read when it opens it. That press lies in the store until its answer is here, three seconds later.
  const pressed = async () => (await kept(one)).waiting.length > 0;
  if (ORDER === 'during') await until(pressed, 'tab 1 has pressed nothing', 2500);
  if (ORDER === 'after') { await one.waitForTimeout(1000); await until(async () => !await pressed(), 'the press of tab 1 has no answer', 20_000); }
  seen['waiting when tab 2 is opened'] = (await kept(one)).waiting;

  two = await context.newPage();
  await two.goto(way.url);
  await expect(two.locator('.row[data-row]').first()).toBeVisible({ timeout: PATIENCE * 3 });
  calls.push(`${at()} tab 2 shows its list`);
  await open(way, two);
  await type(two, 'Medlar 7');
  seen['tab 2 before Add note'] = await field(two);
  await two.getByRole('button', { name: 'Add note', exact: true }).first().click({ timeout: 2000 }).then(() => { calls.push(`${at()} Add note is pressed in tab 2`); }, () => { calls.push(`${at()} Add note could not be pressed`); });
  await two.waitForTimeout(1500);
  seen['tab 2 right before it closes'] = await beside(two);
  seen['server right before tab 2 closes'] = notes(way, words);
  seen['waiting right before tab 2 closes'] = (await kept(two)).waiting;
  await two.close();
  calls.push(`${at()} tab 2 is closed`);

  // As the table looks for it.
  await one.waitForTimeout(500);
  let there = await holds(one, words, 300);
  if (!there) { await open(way, one).catch(() => {}); there = await holds(one, words, PATIENCE * 0.6); }
  const saved = notes(way, words).length > 0, is = there || saved ? 'kept' : 'LOST';
  seen['field of tab 1'] = await field(one);
  seen['beside the mail in tab 1'] = await beside(one);
  seen.server = notes(way, words);
  Object.assign(seen, await kept(one));
  if (is === 'LOST') {
    calls.push(`${at()} it is LOST`);
    await info.attach('tab 1', { body: await one.screenshot(), contentType: 'image/png' });
    seen['server after nothing was touched'] = await until(() => notes(way, words).length > 0, '', WATCH).then(() => notes(way, words), () => []);
    const next = await context.newPage();
    calls.push(`${at()} a new tab is opened`);
    await next.goto(way.url);
    const goes = Date.now();
    let after: number | null = null;
    while (Date.now() - goes < 30_000) { if (after === null && notes(way, words).length) after = Date.now() - goes; await next.waitForTimeout(100); }
    seen['the note was on the server, ms after the new tab'] = after;
    await open(way, next).catch((error: Error) => { seen['the new tab'] = error.message.split('\n')[0]; });
    await next.waitForTimeout(4000);
    seen['server after the new tab'] = notes(way, words);
    seen['beside the mail in the new tab'] = await beside(next);
    seen['beside the mail in tab 1, after the new tab'] = await beside(one);
    seen['waiting after the new tab'] = (await kept(next)).waiting;
    await info.attach('new tab', { body: await next.screenshot(), contentType: 'image/png' });
  }
  seen.calls = calls;
  const back = is === 'LOST' ? `, and after a new tab ${(seen['server after the new tab'] as string[]).length ? 'the server has it' : 'the server does not have it'}` : '';
  info.annotations.push({ type: 'outcome', description: `${is}${back}` }, { type: 'seen', description: JSON.stringify(seen) });
  await info.attach('seen', { body: JSON.stringify(seen, null, 2), contentType: 'application/json' });
  way.watch.wrong.length = 0;
});
