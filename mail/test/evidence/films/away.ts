import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { asksAtGoogle } from '../google.ts';
import { Hand } from '../hand.ts';
import { FAIR, HOME } from '../letters.ts';
import { showReply } from '../window.ts';
import { DESK, signIn, until, world, ZONE } from '../world.ts';

const DAY = 86_400_000, BACK = new Date(Date.now() + 9 * DAY).toLocaleDateString('en-US', { timeZone: ZONE, weekday: 'long', month: 'long', day: 'numeric' });
const WORDS = [`I am at the sea until ${BACK}, and read no mail there.`, 'The house key is with Nils.', 'Maya'], INSIDE = `I am back on ${BACK}. Ruben has the plan of the halls.`, OUTSIDE = `I am away until ${BACK}. Please write to office@bookfair.example.`;
const plain = (html: string) => html.replace(/<br\s*\/?><\/div>|<\/div>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
/** A time as Maya reads it. */
const said = (at: number) => new Date(at).toLocaleString('en-US', { timeZone: ZONE, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
test('out of office', ({ browser }) => make(new Film('28-out-of-office', 'Out of office', browser), async (film) => {
  const it = await world(5925, { boxes: ['home', 'fair', 'shop'] });
  try {
    const context = await browser.newContext(DESK), page = await signIn(await context.newPage(), it.url, 'Maya'), hand = new Hand(page), other = await context.newPage(), { account, office } = it;
    const dialog = page.getByRole('dialog', { name: 'Out of office' }), line = page.locator('.away-line'), words = (name = 'Your words') => dialog.getByRole('textbox', { name }), last = it.field(Date.now() + 9 * DAY).slice(0, 10), end = Date.parse(`${last}T09:00:00Z`) - (Date.parse(`${it.field(0)}Z`)), on = hand.button('Switch it on');
    const opens = async () => { await hand.press(hand.button(/more options/)); await hand.choose('Out of office'); await expect(dialog).toBeVisible(); };
    const days = async () => { const field = dialog.getByLabel('Until', { exact: true }); await hand.press(field); await field.fill(`${last}T09:00`); };
    await asksAtGoogle(context, HOME.email);
    film.hear(page);
    await expect(hand.rows.first()).toBeVisible();
    await page.bringToFront();
    film.aside = 'Google is made up, on this machine';
    await film.open(hand);
    await film.step('Before she goes away: Out of office, in the menu', async (see) => {
      await opens();
      await see('one window has the days and the words, for her mailbox at Google', async () => { await expect(dialog.getByLabel('Mailbox')).toHaveValue(it.id.home); await expect(words()).toBeVisible(); });
    }, 'one-window');
    await film.step('She writes her words, and until when', async (see) => {
      await hand.press(words());
      await hand.say(...WORDS);
      await days();
      await see('both stand there', async () => { await expect(words()).toHaveValue(WORDS.join('\n')); await expect(dialog.getByLabel('Until', { exact: true })).toHaveValue(`${last}T09:00`); });
    }, 'her-words');
    await film.step('Switch it on: Google has to allow this first', async (see) => {
      await hand.press(on);
      await see('Email says so before it sends her there', () => expect(dialog.getByRole('alert')).toContainText('Google has to allow this first. You come back here, and what you wrote stays.'));
      await page.waitForTimeout(600);
    }, 'google-has-to-allow-it');
    await film.step('The page of Google asks, and she says no', async (see) => {
      await hand.press(hand.button('Go to Google'));
      await see('it asks for the one thing more', async () => { await expect(page).toHaveTitle('Made-up Google'); await expect(page.getByText('Change your mail settings, such as the automatic reply')).toBeVisible(); });
      await page.waitForTimeout(1500);
      await hand.over(page.getByRole('link', { name: 'No', exact: true }));
    }, 'the-page-of-google');
    await film.step('Back in Email: it says what happened, and her words are still there', async (see) => {
      await hand.press(page.getByRole('link', { name: 'No', exact: true }));
      await see('Google did not allow it', () => expect(hand.toasts).toContainText('Google did not allow it.'));
      await see('nothing that she wrote is lost', async () => { await expect(words()).toHaveValue(WORDS.join('\n')); await expect(dialog.getByLabel('Until', { exact: true })).toHaveValue(`${last}T09:00`); });
      await see('nothing is switched on at Google', () => !account.vacation.enableAutoReply);
      await page.waitForTimeout(800);
    }, 'she-said-no');
    await film.step('Once more, and now she allows it', async (see) => {
      await hand.press(on);
      await hand.press(hand.button('Go to Google'));
      await expect(page).toHaveTitle('Made-up Google');
      await page.waitForTimeout(500);
      await hand.press(page.getByRole('link', { name: 'Allow', exact: true }));
      await see('she is back in the window with her words', () => expect(words()).toHaveValue(WORDS.join('\n')));
    }, 'allowed');
    await film.step('Now it is on, and a line over the list says so', async (see) => {
      await hand.press(on);
      await see('until when it answers', () => expect(line).toContainText(`Home answers by itself until ${said(end)}.`));
      await page.waitForTimeout(800);
    }, 'it-is-on');
    const atGoogle = () => { const { enableAutoReply = false, startTime, endTime, responseBodyPlainText = '' } = account.vacation; return showReply(other, { title: `The mailbox ${HOME.email} at Google`, about: 'A made-up Google on this machine, asked without Email', rows: [['Vacation responder', enableAutoReply ? 'On' : 'Off'], ['First day', startTime ? said(Number(startTime)) : 'Not set'], ['Last day', endTime ? said(Number(endTime)) : 'Not set']], words: [['Message', responseBodyPlainText]] }); };
    await film.step('Her mailbox at Google has the same', async (see) => {
      await atGoogle();
      await film.front(other);
      await see('it is on there, with her words and her last day', () => { expect(account.vacation).toMatchObject({ enableAutoReply: true, responseBodyPlainText: WORDS.join('\n'), endTime: String(end) }); });
      await other.waitForTimeout(1500);
    }, 'as-google-has-it');
    await film.step('She is back, and switches it off', async (see) => {
      await film.front(page);
      await hand.press(line.getByRole('button'));
      await see('the line is gone', async () => { await expect(line).toHaveCount(0); await expect(hand.toasts).toContainText('Home does not answer by itself any more.'); });
      await see('it is off at Google too', () => !account.vacation.enableAutoReply);
    }, 'switched-off');
    film.aside = 'Microsoft is made up, on this machine';
    await film.step('The same for her mailbox at Microsoft', async (see) => {
      await opens();
      await dialog.getByLabel('Mailbox').selectOption({ label: 'Fair' });
      await see('Microsoft has to allow it before anything can be read', () => expect(dialog.getByRole('alert')).toContainText('Microsoft has to allow this first.'));
      await page.waitForTimeout(500);
      await hand.press(hand.button('Go to Microsoft'));
      await expect(page).toHaveTitle('Made-up Microsoft');
      await page.waitForTimeout(700);
      await hand.press(page.getByRole('link', { name: `Accept as ${FAIR.email}`, exact: true }));
      await see('there are two texts: for the people of her company, and for everybody else', async () => { await expect(words('To people in your company')).toBeVisible(); await expect(words('To everybody else')).toBeVisible(); });
    }, 'two-texts-at-microsoft');
    await film.step('One for her company, one for everybody else', async (see) => {
      await hand.press(words('To people in your company'));
      await hand.type(INSIDE);
      await hand.press(words('To everybody else'));
      await hand.type(OUTSIDE);
      await days();
      await hand.press(on);
      await see('it is on, and the line says until when', () => expect(line).toContainText(`Fair answers by itself until ${said(end)}.`));
    }, 'on-at-microsoft');
    await film.step('Her mailbox at Microsoft has the same', async (see) => {
      const { status, scheduledStartDateTime: from, scheduledEndDateTime: to, internalReplyMessage: inside, externalReplyMessage: outside } = office!.replies, at = (one: { dateTime: string }) => Date.parse(`${one.dateTime.slice(0, 19)}Z`);
      await showReply(other, { title: `The mailbox ${FAIR.email} at Microsoft`, about: 'A made-up Microsoft on this machine, asked without Email', rows: [['Automatic replies', status], ['From', said(at(from))], ['Until', said(at(to))]], words: [['To people in the company', plain(inside)], ['To everybody else', plain(outside)]] });
      await film.front(other);
      await see('both texts and the last day are there', () => { expect([status, at(to), plain(inside), plain(outside)]).toEqual(['scheduled', end, INSIDE, OUTSIDE]); });
      await other.waitForTimeout(1200);
    }, 'as-microsoft-has-it');
    film.aside = 'The mail server of the shop is on this machine, and goes by the name of Gmail’s';
    await film.step('A mailbox with an app password: it is set at the provider', async (see) => {
      await film.front(page);
      await opens();
      await dialog.getByLabel('Mailbox').selectOption({ label: 'Shop' });
      await see('the window says where, and leads to the page of the provider', async () => { await expect(dialog).toContainText('The automatic reply of Shop is set at Gmail, and not here.'); await expect(dialog.getByRole('link', { name: 'Show me where' })).toHaveAttribute('href', 'https://support.google.com/mail/answer/25922'); });
      await hand.over(dialog.getByRole('link', { name: 'Show me where' }));
      await page.waitForTimeout(1000);
    }, 'set-at-the-provider');
    await film.finish();
    await context.close();
  } finally { await it.close(); }
}));
