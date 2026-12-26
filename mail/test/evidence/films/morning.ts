import { expect, test, type Locator } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { HOME, MAYA } from '../letters.ts';
import { beforeMinute, enter, until, world } from '../world.ts';

const MOVE = 'Can we move Thursday to 14:00?', LUNCH = 'Lunch on Thursday', PAPER = 'Paper samples for the spring book', BILL = 'Your bill for November', TABLE = 'Your table at the fair', MANY = ['Five papers for winter', 'Your trip on Friday', 'Your parcel is on its way'];
test('a morning of mail', ({ browser }) => make(new Film('2-a-morning', 'A morning of mail', browser), async (film) => {
  const it = await world(5902, { boxes: ['studio', 'home'] });
  try {
    const page = await enter(browser, it.url, 'Maya'), hand = new Hand(page), lies = (id: string) => it.house.lies(MAYA.email).find((one) => one.messageId === `${id}@made-up.example`);
    /** What the mail server or Google says, not what Email says. */
    const at = (id: string, place: string) => until(() => lies(id)?.place === place, `${id} lies in ${lies(id)?.place}`, 15_000);
    film.hear(page);
    await expect(hand.row(PAPER)).toBeVisible();
    // The mail that is put off comes back at a full minute. So the film begins at a moment that leaves little to wait for.
    await beforeMinute(56);
    await film.open(hand);
    await film.step('Read a mail', async (see) => {
      await hand.open(MOVE);
      await see('its words are there', () => expect(hand.words('Would 14:00 work for the review instead?')).toBeVisible());
      await see('the mail server knows that it is read', () => until(() => lies('move-1')?.unread === false, 'it is unread there', 15_000));
    }, 'read');
    await film.step('Archive it', async (see) => {
      await hand.press(hand.button('Archive', hand.bar));
      await see('it is gone from the inbox', () => expect(hand.row(MOVE)).toHaveCount(0));
      await see('the page says so, with a way back', () => expect(hand.toasts).toContainText('Thread archived.'));
      await see('it lies in the archive of the mail server', () => at('move-1', 'archive'));
    }, 'archived');
    let back = 0, came = Promise.resolve(0);
    await film.step('Snooze one until a time you choose', async (see) => {
      await hand.open(LUNCH);
      await hand.press(hand.button('Snooze', hand.bar));
      back = Math.ceil((Date.now() + 30_000) / 60_000) * 60_000;
      await page.getByLabel('Another time').fill(it.field(back));
      await hand.press(page.locator('.menu').getByRole('button', { name: 'Snooze', exact: true }));
      await see('it is gone from the inbox until then', async () => { await expect(hand.row(LUNCH)).toHaveCount(0); await expect(hand.toasts).toContainText(/Snoozed until today, \d+:\d\d AM/); });
      await hand.goTo('Snoozed');
      await see('it waits in Snoozed, and says until when', () => expect(hand.row(LUNCH)).toContainText(/Back today, \d+:\d\d AM/));
      await see('the server knows the minute', () => until(() => it.row<{ until: number }>('SELECT until FROM snoozes')?.until === back, 'it does not', 10_000));
    }, 'snoozed');
    await film.step('Star one', async (see) => {
      await hand.goTo('Inbox');
      await expect(hand.row(LUNCH)).toHaveCount(0);
      came = hand.row(LUNCH).waitFor({ timeout: 110_000 }).then(() => Date.now());
      came.catch(() => {});
      await hand.open(PAPER);
      await hand.press(hand.button('Star', hand.bar));
      await see('it has its star', () => expect(hand.row(PAPER).getByRole('img', { name: 'Starred' })).toBeVisible());
      await see('the mail server has the star too', () => until(() => lies('paper-3')?.starred, 'no star there', 15_000));
    }, 'starred');
    await film.step('Put a label on one', async (see) => {
      await hand.open(BILL);
      await hand.more('Label');
      await hand.choose('Money');
      await see('the label is on it', () => expect(page.getByRole('menuitemcheckbox', { name: 'Money' })).toBeChecked());
      await page.keyboard.press('Escape');
      await see('it stands under the subject and in the list', async () => { await expect(page.locator('.thread .links')).toContainText('Money'); await expect(hand.row(BILL)).toContainText('Money'); });
      await see(`the provider of ${HOME.email} has the label`, () => until(() => it.account.mails().find((one) => one.messageId === 'energy-1@made-up.example')?.labels.length === 1, 'no label there', 15_000));
    }, 'label');
    await film.step('Move one into a folder', async (see) => {
      await hand.open(TABLE);
      await hand.more('Move to');
      await hand.choose('Clients');
      await see('it is gone from the inbox', async () => { await expect(hand.toasts).toContainText('Moved to Clients.'); await expect(hand.row(TABLE)).toHaveCount(0); });
      await see('it lies in that folder on the mail server', () => until(() => String(lies('fair-1')?.labels) === 'Clients', `it lies in ${lies('fair-1')?.labels}`, 15_000));
      await hand.goTo('Clients');
      await see('it stands in the list of that folder', () => expect(hand.row(TABLE)).toBeInViewport());
    }, 'moved');
    await film.step('Many at once', async (see) => {
      await hand.goTo('Inbox');
      const chosen: Locator = page.locator('.chosen-bar');
      for (const one of MANY) { await hand.row(one).scrollIntoViewIfNeeded(); await hand.row(one).hover(); await hand.press(hand.row(one).getByRole('checkbox')); }
      await expect(chosen).toContainText('3');
      await hand.press(chosen.getByRole('button', { name: 'Archive' }));
      await see('three are archived in one step', async () => { await expect(hand.toasts).toContainText('3 threads archived.'); for (const one of MANY) await expect(hand.row(one)).toHaveCount(0); });
      await see('all three lie in the archive of the mail server', async () => { for (const id of ['sheet-1', 'trip-1', 'parcel-1']) await at(id, 'archive'); });
    }, 'many-at-once');
    await film.step('Undo', async (see) => {
      await hand.undo();
      await see('all three are back with one press', async () => { for (const one of MANY) await expect(hand.row(one)).toBeInViewport(); });
      await see('on the mail server too', async () => { for (const id of ['sheet-1', 'trip-1', 'parcel-1']) await at(id, 'inbox'); });
    }, 'undone');
    await film.step('Search', async (see) => {
      await hand.press(page.getByRole('searchbox', { name: 'Search mail' }));
      await hand.type('from:tomás grey');
      await see('the mail with these words is found, also in the archive', async () => { await expect(page.locator('.search-line')).toContainText(/\d+ threads? found/); await expect(hand.row('Cooler grey, 120 g')).toBeInViewport(); await expect(hand.row(PAPER)).toHaveCount(0); });
      await see('the words are marked', () => expect(page.locator('.rows mark').first()).toBeVisible());
    }, 'search');
    await film.step('Next by key: J, J, J', async (see) => {
      await hand.press(hand.button('Close search'));
      await hand.open(PAPER);
      const seen: string[] = [];
      for (let i = 0; i < 3; i++) { await page.keyboard.press('j'); await page.waitForTimeout(700); await expect(page.locator('.mail-frame').first()).toBeVisible(); seen.push(await hand.thread.getAttribute('aria-label') ?? ''); }
      await see('each press opens the next mail, with its text', () => { expect(new Set(seen).size).toBe(3); expect(seen).not.toContain(PAPER); });
    }, 'next-by-key');
    await film.step('The snoozed mail is back by itself', async (see) => {
      await see('it stands in the inbox again at its minute, and not before', async () => { expect(await came).toBeGreaterThanOrEqual(back); });
      await hand.open(LUNCH);
      await see('it stands at the top, and is there to be answered', async () => { await expect(hand.row(LUNCH)).toBeInViewport(); await expect(hand.words('Would noon suit you?')).toBeVisible(); });
    }, 'back-from-snooze');
    await film.finish();
    await page.context().close();
  } finally { await it.close(); }
}));
