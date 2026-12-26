import { expect, test, type Browser, type Page } from '@playwright/test';
import { make, Part, type See } from '../film.ts';
import { Hand } from '../hand.ts';
import { DESK, enter, PHONE, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', SHEET = 'Five papers for winter', WALK = 'A walk through the new rooms';
/** How well the words of the mail that is open stand out from their ground, as WCAG counts it. 4.5 is the least for words. */
const contrast = (page: Page) => page.evaluate(`(() => {
  const bright = (colour) => { const [r, g, b] = colour.match(/[\\d.]+/g).map((one) => { const c = one / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const frame = [...document.querySelectorAll('.mail-frame')].at(-1), words = bright(getComputedStyle(frame.contentDocument.getElementById('mail')).color), ground = bright(getComputedStyle(document.querySelector('.main') ?? document.body).backgroundColor);
  return (Math.max(words, ground) + 0.05) / (Math.min(words, ground) + 0.05);
})()`) as Promise<number>;

/** The main screens, each as it is by day and in the dark, exactly as large as the window. */
const screens = (browser: Browser, name: string, title: string, touch: boolean) => make(new Part(name, title, browser), async (part) => {
  const it = await world(touch ? 5908 : 5907, { boxes: ['studio', 'home'] }), options = { ...(touch ? PHONE : DESK), deviceScaleFactor: 1 }, on = touch ? 'phone' : 'desk', themes = ['light', 'dark'] as const;
  try {
    /** The same on a page that is light and on one that is dark. */
    const both = async (pages: Page[], what: string, picture: string, go: (hand: Hand) => Promise<void>, says: string, look: (hand: Hand) => Promise<unknown>) => {
      for (const [i, theme] of themes.entries()) {
        const page = part.page = pages[i]!, hand = new Hand(page, touch);
        await part.step(`${what}, ${theme}`, async (see: See) => { await go(hand); await see(says, () => look(hand)); await see(`it is ${theme}`, () => expect(page.locator('html')).toHaveClass(theme)); }, `${on}-${picture}-${theme}`);
      }
    };
    const strangers = await Promise.all(themes.map(async (colorScheme) => (await browser.newContext({ ...options, colorScheme })).newPage()));
    for (const page of strangers) part.hear(page);
    await both(strangers, 'The sign-in', 'sign-in', async ({ page }) => { await page.goto(it.url); }, 'one signs in with Deft', ({ page }) => expect(page.getByRole('button', { name: 'Sign in with Deft' })).toBeVisible());
    for (const page of strangers) await page.context().close();

    const pages = [await enter(browser, it.url, 'Maya', { ...options, colorScheme: 'light' }), await enter(browser, it.url, 'Maya', { ...options, colorScheme: 'dark' })], list = async (hand: Hand) => { if (touch && await hand.button('Back to the list').count()) await hand.press(hand.button('Back to the list')); };
    for (const page of pages) part.hear(page);
    await both(pages, 'The inbox', 'inbox', async (hand) => { await expect(hand.row(PAPER)).toBeVisible(); }, 'the mail stands in three groups', async ({ page }) => { for (const group of ['Needs you', 'Waiting on others', 'Everything else']) await expect(page.getByRole('button', { name: new RegExp(`^${group}`) }).first()).toBeAttached(); });
    await both(pages, 'A thread', 'thread', async (hand) => { await hand.open(PAPER); await hand.press(hand.page.locator('.message.folded button').first()); }, 'its mails are there, with the picture in the text, and can be read', async (hand) => { await expect(hand.messages).toHaveCount(3); await expect(hand.page.locator('.mail-frame').first().contentFrame().getByAltText('Three greys side by side')).toBeVisible(); await expect(hand.words('Does that change the price?')).toBeAttached(); expect(await contrast(hand.page)).toBeGreaterThan(4.5); });
    // On the second page the answer that was begun on the first is there already.
    let begun = false;
    await both(pages, 'An answer', 'writing', async (hand) => {
      if (begun) return hand.press(hand.button(/^Go on/));
      await hand.answer(); await hand.say('Hi Bea,', '', 'Yes, a little less for each. I send you the list today.', '', 'Maya'); await hand.saved();
      begun = true;
    }, 'what is written is saved', async (hand) => { await expect(hand.editor).toContainText('I send you the list today.'); await expect(hand.page.locator('.saved').first()).toHaveText(/^Saved/); });
    for (const page of pages) { const hand = new Hand(page, touch); await hand.press(hand.button('Close, keep as draft')); await list(hand); }
    await both(pages, 'A letter with looks of its own', 'letter', (hand) => hand.open(SHEET), 'the letter looks as its sender made it', (hand) => expect(hand.words('Cold light is kind to rough paper.')).toBeVisible());
    for (const page of pages) await list(new Hand(page, touch));
    await both(pages, 'An invitation', 'invitation', (hand) => hand.open(WALK), 'it can be answered with one press', async ({ page }) => { const card = page.getByRole('region', { name: 'Invitation' }); await expect(card).toContainText('Tidewater Museum'); for (const name of ['Yes', 'Maybe', 'No']) await expect(card.getByRole('button', { name, exact: true })).toBeVisible(); });
    for (const page of pages) await list(new Hand(page, touch));
    await both(pages, 'Search', 'search', async (hand) => { await hand.press(touch ? hand.button('Search') : hand.page.getByRole('searchbox', { name: 'Search mail' })); await hand.type('from:bea chapter'); }, 'the hits have their words marked', async ({ page }) => { await expect(page.locator('.search-line')).toContainText(/\d+ threads found/); await expect(page.locator('.rows mark').first()).toBeVisible(); });
    for (const page of pages) { const hand = new Hand(page, touch); await hand.press(hand.button('Close search')); }
    await both(pages, 'Places, mailboxes and labels', 'places', (hand) => hand.press(touch ? hand.button('Places') : hand.button('All places, mailboxes and labels')), 'both mailboxes, a folder and a label are in the menu', async ({ page }) => { const menu = page.getByRole('dialog', { name: 'Places', exact: true }); for (const name of ['Work', 'Home', 'Clients', 'Money']) await expect(menu.getByRole('button', { name: new RegExp(`^${name}`) }).first()).toBeAttached(); });
    for (const page of pages) await page.keyboard.press('Escape');
    await both(pages, 'Settings', 'settings', (hand) => hand.settings(), 'both mailboxes stand there', ({ page }) => expect(page.locator('.set-box')).toHaveCount(2));
    await both(pages, 'Connect another mailbox', 'connect', (hand) => hand.press(hand.button('Connect a mailbox')), 'one begins with the address', ({ page }) => expect(page.getByLabel('Email address')).toBeVisible());
    for (const page of pages) { await page.goto(it.url); await expect(new Hand(page, touch).row(PAPER)).toBeVisible(); }
    if (!touch) await both(pages, 'The keys', 'keys', ({ page }) => page.keyboard.press('?'), 'every key and what it does', async ({ page }) => { for (const words of ['Archive', 'Snooze', 'Reply all', 'Undo']) await expect(page.getByRole('dialog')).toContainText(words); });

    const page = part.page = await enter(browser, it.url, 'Maya', options), hand = new Hand(page, touch);
    await part.step('Light turns to dark while a mail is open', async (see) => {
      await hand.open(PAPER);
      await see('in the light its words can be read', async () => { expect(await contrast(page)).toBeGreaterThan(4.5); });
      await page.emulateMedia({ colorScheme: 'dark' });
      await see('the page turns dark by itself', () => expect(page.locator('html')).toHaveClass('dark'));
      await see('in the dark the words of the open mail can still be read', () => expect.poll(() => contrast(page), { timeout: 5000 }).toBeGreaterThan(4.5));
    }, `${on}-turned-dark`);
    for (const one of [...pages, page]) await one.context().close();
  } finally { await it.close(); }
});
test('screens on a desk', ({ browser }) => screens(browser, '7-screens-on-a-desk', 'The main screens at 1440 by 960', false));
test('screens on a phone', ({ browser }) => screens(browser, '8-screens-on-a-phone', 'The main screens at 390 by 844, with a finger', true));
