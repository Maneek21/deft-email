import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, MAYA } from '../letters.ts';
import { showMail, showServer, showStore } from '../window.ts';
import { enter, kept, PAGE, PHONE, until, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', LUNCH = 'Lunch on Thursday', ANSWER = 'Hi Bea, a little less for each. The list comes tonight.';
/** The files that the worker keeps, with the mark of their bytes, and the names of all other stores of page files. */
type Kept = { path: string; type: string; bytes: number; mark: string; text: string }[];
const stored = (page: Page) => page.evaluate(`(async () => {
  const all = [];
  for (const name of await caches.keys()) { const store = await caches.open(name); for (const ask of await store.keys()) {
    const answer = await store.match(ask), bytes = await answer.arrayBuffer(), mark = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((one) => one.toString(16).padStart(2, '0')).join('');
    all.push({ path: new URL(ask.url).pathname, type: answer.headers.get('content-type') ?? '', bytes: bytes.byteLength, mark, text: new TextDecoder().decode(bytes) });
  } }
  return all.sort((a, b) => a.path.localeCompare(b.path));
})()`) as Promise<Kept>;
/** Every file of the page as it was built, by its mark. In the page itself the server writes the address of its Deft (`readPage` in server/http.ts), and nothing else. */
const built = (deft: string) => new Map(readdirSync(PAGE, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => {
  const path = join(one.parentPath, one.name), name = path.slice(PAGE.length), bytes = readFileSync(path);
  return [createHash('sha256').update(name === '/index.html' ? bytes.toString().replace('name="deft-address" content=""', `name="deft-address" content="${deft}"`) : bytes).digest('hex'), name];
}));
test('without a line', ({ browser }) => make(new Film('13-without-a-line', 'Without a line', browser), async (film) => {
  const it = await world(5913);
  try {
    let page = await enter(browser, it.url, 'Maya', PHONE), hand = new Hand(page, true);
    const context = page.context(), aside = await context.newPage(), notice = () => page.locator('.notice');
    /** The server stops, and this starts it again. */
    const stops = () => { let back = () => {}; const started = it.one.restart(() => new Promise<void>((go) => { back = go; })); return async () => { back(); await started; }; };
    /** Whether somebody answers at the address of Email. */
    const answers = () => fetch(it.url).then(() => true, () => false);
    /** She closes Email, sees that nobody answers, and opens it again. */
    const opensAgain = async () => {
      const { screen } = hand;
      await showServer(aside, it.url, await answers());
      await film.front(aside);
      await page.close();
      await aside.waitForTimeout(1800);
      page = await context.newPage(); hand = new Hand(page, true); hand.screen = screen;
      film.hear(page);
      await page.goto(it.url);
      await film.front(page);
    };
    const atBea = () => it.house.lies(BEA.email).find((one) => one.raw.toString().includes(`Re: ${PAPER}`));
    const inPage = () => page.evaluate('document.body.innerText + [...document.querySelectorAll("iframe")].map((one) => one.contentDocument?.body?.innerText ?? "").join(" ")') as Promise<string>;
    film.hear(page);
    await page.bringToFront();
    await expect(hand.row(PAPER)).toBeVisible();
    await kept(page, 8);
    await expect.poll(async () => (await stored(page)).some((one) => one.path === '/index.html'), { timeout: 15_000 }).toBe(true);
    await film.open(hand);
    await film.step('Email is open', async (see) => {
      await see('her mail is there, and the server answers', async () => { await expect(hand.row(PAPER)).toBeInViewport(); expect(await answers()).toBe(true); });
    });
    let starts = stops();
    await film.step('The server goes away', async (see) => {
      await see('the page says so', () => expect(notice().filter({ hasText: 'Email does not answer.' })).toBeVisible({ timeout: 20_000 }));
      await see('nobody answers at its address', async () => !await answers());
    }, 'server-away');
    await film.step('She closes Email and opens it again', async (see) => {
      await opensAgain();
      await see('it opens, although nobody answers', async () => { await expect(hand.row(PAPER)).toBeInViewport(); expect(await answers()).toBe(false); });
      await see('it says that Email does not answer', () => expect(notice().filter({ hasText: 'Email does not answer.' })).toBeVisible());
    }, 'opened-without-a-line');
    await film.step('The mail that was here is read', async (see) => {
      await hand.open(LUNCH);
      await see('its words are there', () => expect(hand.words('Would noon suit you?')).toBeVisible());
    }, 'read-without-a-line');
    await film.step('She answers another one', async (see) => {
      await hand.press(hand.button('Back to the list'));
      await hand.open(PAPER);
      await hand.answer();
      await hand.say(ANSWER);
      await see('every word is kept on this device', () => expect(page.locator('.saved').first()).toHaveText('Saved on this device'));
      await hand.send();
      await see('the answer waits, and says for what', () => expect(page.locator('.waits-line')).toContainText('Your reply waits to go out.'));
      await see('nothing lies in the mailbox of Bea', () => !it.house.lies(BEA.email).length);
    }, 'answer-waits');
    await film.step('The server is back, and the answer goes', async (see) => {
      await starts();
      await see('it waits no more', () => expect(page.locator('.waits-line')).toHaveCount(0, { timeout: 25_000 }));
      await see('it stands in the thread', () => expect(hand.messages).toHaveCount(4));
      await see('it has come to Bea', () => until(atBea, 'it is not there', 25_000));
    }, 'server-back');
    await film.step('The same mail in the mailbox of Bea', async (see) => {
      await showMail(aside, `The mailbox ${BEA.email}`, atBea()!.raw);
      await film.front(aside);
      await see('Bea has it, word for word, from Maya', async () => { await expect(aside.getByText(ANSWER)).toBeVisible(); await expect(aside.getByText(`${MAYA.name} <${MAYA.email}>`)).toBeVisible(); });
      await see('she has it once', () => it.house.lies(BEA.email).length === 1);
    }, 'answer-at-bea');
    await film.step('What the browser keeps to open the page', async (see) => {
      const all = await stored(page), known = built(it.one.config.deft.url), words = [PAPER, LUNCH, ANSWER, 'Would noon suit you?', BEA.email, MAYA.email];
      await showStore(aside, all, all.filter((one) => known.has(one.mark)).length, words.map((one) => ({ words: one, found: all.some((file) => file.text.includes(one)) })));
      await see('each file is one of the page as it was built, to the last byte. Only the address of its Deft was written into index.html', () => { expect(all.length).toBeGreaterThan(30); expect(all.filter((one) => known.get(one.mark) !== one.path).map((one) => one.path)).toEqual([]); });
      await see('none is an answer of the server', () => { expect(all.filter((one) => one.path.startsWith('/api/') || /json/.test(one.type)).map((one) => one.path)).toEqual([]); });
      await see('no word of the mail is in one of them', () => { for (const one of words) expect(all.filter((file) => file.text.includes(one)).map((file) => file.path)).toEqual([]); });
      // Slowly enough to be read, and back to the beginning.
      await aside.waitForTimeout(1500);
      for (let i = 0; i < 6; i++) await aside.mouse.wheel(0, 300);
      await aside.waitForTimeout(700);
      await aside.evaluate('scrollTo({ top: 0, behavior: "smooth" })');
    }, 'page-files', () => aside);
    await film.front(page);
    starts = stops();
    await film.step('Away again, and she signs out', async (see) => {
      await hand.press(hand.button('Back to the list'));
      await see('nobody answers', async () => { await expect(notice().filter({ hasText: 'Email does not answer.' })).toBeVisible({ timeout: 20_000 }); expect(await answers()).toBe(false); });
      await hand.press(hand.button('Places'));
      await hand.press(page.getByRole('dialog').getByRole('button', { name: 'More options' }));
      await hand.choose('Sign out');
      await hand.press(hand.button('Sign out', page.getByRole('dialog')));
      await see('she is signed out, although nobody answers', async () => { await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible(); expect(await answers()).toBe(false); });
    }, 'signed-out-without-a-line');
    await film.step('She opens it again: nothing of her mail can be seen', async (see) => {
      await opensAgain();
      await see('it asks for a sign-in', () => expect(hand.button('Sign in with Deft')).toBeVisible());
      await see('no word of the mail is on the page', async () => { const said = await inPage(); for (const one of [PAPER, LUNCH, ANSWER, BEA.name, MAYA.email]) expect(said).not.toContain(one); });
      await see('the browser has no store with mail any more', async () => await page.evaluate('indexedDB.databases().then((all) => all.length)') === 0);
    }, 'nothing-to-see');
    await film.finish();
    await starts();
    await context.close();
  } finally { await it.close(); }
}));
