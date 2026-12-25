/**
 * How quick it is for the person: the page as it is built, the real server with 100,000 mails, 5,000 threads in the page, and 50 ms added to every file and answer. Each number is that of 95 of 100 tries.
 * The machine does nothing else meanwhile: `npx playwright test --project=speed`, as a job of its own does it. The numbers come out in one table.
 */
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { BrowserContext, Page } from '@playwright/test';
import { FORM, type View } from '../../../server/content/kept.ts';
import type { NewMail } from '../../../server/store/mailbox.ts';
import { LOOK } from '../../../server/sync/keep.ts';
import { at95, current, far, press, usable } from '../../../web/e2e/measure.ts';
import { mailbox, WORDS } from '../../help/many.ts';
import { rig, until, type Rig } from '../../help/server.ts';
import { expect, test } from '../site.ts';

const MAILS = Number(process.env.MAILS ?? 100_000), THREADS = Math.min(5000, MAILS / 20), RUNS = Number(process.env.SPEED_RUNS ?? 100), LOADS = Number(process.env.LOAD_RUNS ?? 40);
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const table: { what: string; took: number; limit: number; half: number; slowest: number; runs: number }[] = [];
const began = Date.now(), at = (what: string) => console.log(`${((Date.now() - began) / 1000).toFixed(0)} s: ${what}`);
const note = (what: string, all: number[], limit: number) => { at(what); const sorted = [...all].sort((a, b) => a - b); table.push({ what, took: at95(all), limit, half: sorted[all.length >> 1]!, slowest: sorted.at(-1)!, runs: all.length }); };

// A picture of each browser that is closed costs the time that is measured here.
test.use({ screenshot: 'off', video: 'off' });
test('what a person waits for', async ({ browser, site }, info) => {
  test.skip(info.config.workers > 1, 'measured alone: npx playwright test --project=speed --workers=1');
  test.setTimeout(14 * 60_000);
  const port = 5790, one = await rig({ page: site, config: { port, url: `http://localhost:${port}` } });
  try {
    const maya = await one.signIn('u_maya'), big = one.connect('u_maya', 'maya@studio.example'), small = one.connect('u_maya', 'hello@studio.example', { style: 'folders' }), quiet = one.connect('u_maya', 'press@studio.example', { style: 'folders' });
    // The large one lies on the server already, all of it from the last four weeks: that is what the page keeps on the device.
    // and its provider takes everything that is done to it. The last one never calls.
    const open = big.box.open.bind(big.box), silent = quiet.box.open.bind(quiet.box);
    big.box.open = () => { const real = open(); return { ...real, apply: async (refs) => refs.map((ref) => ({ ref, ok: true, newRef: ref, text: null })) }; };
    quiet.box.open = () => ({ ...silent(), watch: undefined });
    for (const { id } of [big, small, quiet]) await one.live(id);
    // What is searched for is in the mail: a sender with a word of one mail, which few have, and two words that thousands have.
    const file = one.store.mail(big.id), asks: string[] = [];
    for (let some: NewMail[] = [], left = mailbox(MAILS, 1, Date.now() - 28 * 86_400_000, Math.floor(28 * 86_400_000 / MAILS)); ;) { const next = left.next(); if (!next.done) { some.push(whole(next.value)); const { from, text } = next.value.read; if (asks.length < RUNS / 2 && from.name.startsWith('Person') && next.value.remote.place === 'inbox') asks.push(asks.length % 2 ? `${WORDS[asks.length % 20]} ${WORDS[(asks.length * 7 + 3) % 20]}` : `${text.split(' ')[3]} ${from.email.split('@')[0]}`); } if (some.length === 1000 || (next.done && some.length)) { file.put(some, { filling: true }); some = []; await new Promise((go) => setImmediate(go)); } if (next.done) break; }
    expect((file.db.prepare('SELECT count(*) AS n FROM messages').get() as { n: number }).n).toBe(MAILS);
    at(`${MAILS} mails are on the server`);
    const session = JSON.stringify({ session: maya.session, until: Date.now() + 90 * 86_400_000, who: null, name: '' });
    const enter = async (more: object = {}): Promise<BrowserContext> => { const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Europe/Berlin', locale: 'en-US', reducedMotion: 'reduce', ...more }); await context.addInitScript((kept) => { if (window === top && location.protocol === 'http:' && !localStorage.getItem('deft-email:session')) localStorage.setItem('deft-email:session', kept); }, session); return context; };

    const cold: number[] = [];
    for (let i = 0; i < LOADS; i++) { const context = await enter(), page = await context.newPage(); await far(page); await page.goto(one.config.url, { waitUntil: 'commit' }); cold.push(await usable(page)); await context.close(); }
    note('the list is usable, cold', cold, 2000);

    // 5,000 threads in the page: somebody has read on for a long time.
    const context = await enter(), page = await context.newPage(), wrong: string[] = [];
    page.on('pageerror', (error) => wrong.push(String(error)));
    await far(page);
    await page.goto(one.config.url);
    await usable(page);
    await load(page);
    at(`${THREADS} threads are in the page`);
    await page.locator('.rows').evaluate((el) => { el.scrollTop = 0; });
    await page.waitForTimeout(1000);
    const next: number[] = [], opened: number[] = [], archived: number[] = [], found: number[] = [];
    await page.keyboard.press('j');
    for (let i = 0; i < RUNS; i++) { const { next: id } = await current(page); next.push(await press(page, 'j', `document.querySelector('.row[data-row="${id}"]')?.dataset.current === 'true'`)); await page.waitForTimeout(60); }
    note('the next one by key', next, 50);
    const text = `(() => { const frame = document.querySelector('.message:last-child .mail-frame'); return frame && frame.contentDocument.body?.textContent.trim().length > 0 && frame.offsetHeight > 0 && document.querySelector('.thread')?.dataset.seen !== 'yes'; })()`;
    for (let i = 0; i < RUNS; i++) {
      // The thread on the screen is marked, so that only the text of another one counts.
      await page.evaluate(() => document.querySelector<HTMLElement>('.thread')!.setAttribute('data-seen', 'yes'));
      opened.push(await press(page, i % 2 ? 'k' : 'j', text));
      await page.waitForTimeout(60);
    }
    note('a stored thread opens', opened, 100);
    for (let i = 0; i < RUNS; i++) { const { id } = await current(page); archived.push(await press(page, 'e', `!document.querySelector('.row[data-row="${id}"]')`)); await page.waitForTimeout(60); }
    note('archive reacts', archived, 50);
    expect(wrong).toEqual([]);

    // From the last letter to the first hits. Every question is another one, so that nothing was kept from the one before.
    const field = page.getByRole('searchbox', { name: 'Search mail' });
    for (const word of asks) {
      await field.fill('');
      await page.keyboard.press('Escape');
      await field.click();
      await page.keyboard.type(word.slice(0, -1));
      await page.waitForTimeout(500);
      found.push(await press(page, word.at(-1)!, `document.querySelector('.search-line')?.getAttribute('aria-busy') === 'false' && document.querySelector('.row[data-row]') !== null`));
    }
    note('the first hits of a search', found, 200);
    await field.fill('');
    await page.keyboard.press('Escape');

    // New mail, without a press, for somebody who looks at the top of the list.
    await page.locator('.rows').evaluate((el) => { el.scrollTop = 0; });
    const comes = async (box: typeof small.box, i: number, name: string) => { const subject = `${name} ${i}`, at = performance.now(); box.deliver({ subject, text: 'Here it is.' }); await page.locator('.row[data-row]', { hasText: subject }).first().waitFor({ timeout: 40_000 }); return performance.now() - at; };
    const called: number[] = [], asked: number[] = [];
    for (let i = 0; i < 20; i++) called.push(await comes(small.box, i, 'Called for'));
    note('new mail is here, the provider calls', called, 30_000);
    for (let i = 0; i < (process.env.CI ? 4 : 1); i++) asked.push(await comes(quiet.box, i, 'Asked for'));
    note(`new mail is here, the provider is asked every ${LOOK.ms / 1000} s`, asked, 30_000);

    const warm: number[] = [];
    for (let i = 0; i < LOADS; i++) { await page.reload({ waitUntil: 'commit' }); warm.push(await usable(page)); }
    note('the list is usable, warm', warm, 1000);
    await context.close();
    const pocket = await enter(PHONE), phone = await pocket.newPage(), slow: number[] = [];
    await phone.goto(one.config.url);
    await usable(phone);
    await phone.waitForTimeout(5000);
    await far(phone, 4);
    for (let i = 0; i < LOADS; i++) { await phone.reload({ waitUntil: 'commit' }); slow.push(await usable(phone)); }
    note('the list is usable, warm, on a phone four times slower', slow, 1500);
    await pocket.close();
  } finally {
    const ms = (n: number) => `${Math.round(n)} ms`, lines = [`${MAILS.toLocaleString('en-US')} mails on the server, ${THREADS.toLocaleString('en-US')} threads in the page, 50 ms added`, '', '| What | 95 of 100 within | Limit | Half within | Slowest | Tries |', '| --- | --- | --- | --- | --- | --- |', ...table.map((it) => `| ${it.what} | ${ms(it.took)} | ${ms(it.limit)} | ${ms(it.half)} | ${ms(it.slowest)} | ${it.runs} |`), '', ...weight(site)].join('\n');
    console.log(`\n${lines}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines}\n`);
    await one.stop();
  }
  expect(table.length).toBe(9);
  expect(table.filter((it) => it.took >= it.limit).map((it) => `${it.what}: ${it.took.toFixed(0)} ms`)).toEqual([]);
});

/** As a mail lies on the server that was fetched whole and read. */
function whole({ remote, read }: NewMail): NewMail {
  const view: View = { form: FORM, html: `<p>${read.text}</p>`, quoted: null, text: read.text, invite: null, pictures: 0, unsubscribe: null, warning: null, list: false, automatic: false, operation: null, draft: null, cut: false, unread: null }, raw = Buffer.from(`${Buffer.from(remote.headers!).toString()}\r\n${read.text}`);
  return { remote: { ...remote, raw }, read: { ...read, parts: { view, outside: [], raw } } };
}
/** Reads on until so many threads are in the page. */
async function load(page: Page): Promise<void> {
  const rows = () => page.evaluate(async () => {
    let n = 0;
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((go) => { const ask = indexedDB.open(name!); ask.onsuccess = () => go(ask.result); });
      if (db.objectStoreNames.contains('rows')) n += await new Promise<number>((go) => { const ask = db.transaction('rows').objectStore('rows').count(); ask.onsuccess = () => go(ask.result); });
      db.close();
    }
    return n;
  });
  await until(async () => { for (let i = 0; i < 10; i++) { await page.locator('.rows').evaluate((el) => { el.scrollTop = 1e9; }); await page.waitForTimeout(120); } return await rows() >= THREADS; }, 'the page did not read on so far', 240_000);
}
/** What the page weighs. */
function weight(site: string): string[] {
  const all = readdirSync(site, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && /\.(js|css)$/.test(one.name)).map((one) => ({ name: one.name, bytes: readFileSync(join(one.parentPath, one.name)) })), html = readFileSync(join(site, 'index.html'), 'utf8');
  const packed = (some: typeof all) => some.reduce((sum, one) => sum + gzipSync(one.bytes).length, 0) / 1024, first = all.filter((one) => html.includes(one.name));
  return [`The page: ${packed(first).toFixed(0)} KB of script and style before the first list, packed, and ${packed(all.filter((one) => !first.includes(one))).toFixed(0)} KB in ${all.length - first.length} files when they are needed.`];
}
