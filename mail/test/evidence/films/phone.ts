import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { INES, MAYA } from '../letters.ts';
import { enter, PHONE, until, world } from '../world.ts';

const MOVE = 'Can we move Thursday to 14:00?', LUNCH = 'Lunch on Thursday', PROOF = 'Proof of the cover';
test('on a phone', ({ browser }) => make(new Film('6-on-a-phone', 'On a phone', browser), async (film) => {
  const it = await world(5906);
  try {
    const page = await enter(browser, it.url, 'Maya', PHONE), hand = new Hand(page, true), lies = (id: string) => it.house.lies(MAYA.email).find((one) => one.messageId === `${id}@made-up.example`);
    film.hear(page);
    await expect(hand.row(MOVE)).toBeVisible();
    await film.open(hand);
    await film.step('The list', async (see) => {
      await see('what needs her comes first', async () => { await expect(page.getByRole('button', { name: /^Needs you/ })).toBeVisible(); await expect(hand.rows.first()).toContainText(MOVE); });
      await see('it fits the phone', async () => { const box = (await page.locator('.list').boundingBox())!; expect(box.width).toBeLessThanOrEqual(390); });
    }, 'phone-list');
    await film.step('With a finger to the older mail and back', async (see) => {
      const old = hand.row('Your table at the fair');
      for (let i = 0; i < 2; i++) await hand.drag(200, 650, 0, -480);
      await see('older mail comes into view', () => expect(old).toBeInViewport());
      for (let i = 0; i < 3; i++) await hand.drag(200, 200, 0, 480);
      await see('and the newest is there again', () => expect(hand.row(MOVE)).toBeInViewport());
    });
    await film.step('A thread', async (see) => {
      await hand.open(MOVE);
      await see('its words are there, with everything one can do under the thumb', async () => { await expect(hand.words('Would 14:00 work for the review instead?')).toBeVisible(); await expect(hand.button('Reply', hand.bar)).toBeVisible(); });
    }, 'phone-thread');
    await film.step('An answer', async (see) => {
      await hand.answer();
      await hand.say('Hello Ines,', '', '14:00 is fine. See you on Thursday.', '', 'Maya');
      await hand.saved();
      await see('every word is saved', () => expect(hand.editor).toContainText('14:00 is fine.'));
    }, 'phone-answer');
    await film.step('Send it', async (see) => {
      await hand.send();
      await see('it stands in the thread, and can be taken back', async () => { await expect(hand.messages).toHaveCount(2); await expect(hand.toasts).toContainText(/Sending in \d s/); });
    }, 'phone-sent');
    await film.step('Swipe right: archive', async (see) => {
      await hand.press(hand.button('Back to the list'));
      await expect(hand.row(PROOF)).toBeVisible();
      await hand.swipe(hand.row(PROOF), 230);
      await see('it is gone from the list, with a way back', async () => { await expect(hand.row(PROOF)).toHaveCount(0); await expect(hand.toasts).toContainText('Thread archived.'); });
      await see('it lies in the archive of the mail server', () => until(() => lies('proof-1')?.place === 'archive', 'it is not there', 15_000));
    }, 'phone-swiped-away');
    await film.step('Swipe left: snooze', async (see) => {
      await see('the answer has gone meanwhile, its thread no longer needs her, and the list stays where it was', async () => { await expect(hand.toasts).toContainText('Sent.', { timeout: 15_000 }); await expect(page.getByRole('button', { name: /^Needs you/ })).toBeInViewport(); await expect(hand.rows.first()).not.toContainText(MOVE); });
      await page.waitForTimeout(600);
      await hand.swipe(hand.row(LUNCH), -230);
      await expect(page.locator('.menu')).toContainText('Tomorrow morning');
      await page.waitForTimeout(700);
      await hand.choose(/^Tomorrow morning/);
      await see('it is gone until tomorrow', async () => { await expect(hand.row(LUNCH)).toHaveCount(0); await expect(hand.toasts).toContainText('Snoozed until tomorrow, 8:00 AM.'); });
    }, 'phone-snoozed');
    await film.step('Search', async (see) => {
      await hand.press(hand.button('Search'));
      await hand.type('grey');
      await see('the hits are there, with the words marked', async () => { await expect(page.locator('.search-line')).toContainText(/\d+ threads? found/); await expect(page.locator('.rows mark').first()).toBeVisible(); await expect(hand.row('Cooler grey, 120 g')).toBeInViewport(); });
    }, 'phone-search');
    await film.step('The answer has gone meanwhile', async (see) => {
      await hand.press(hand.button('Close search'));
      await hand.goTo('Sent');
      await see('it stands in Sent', () => expect(hand.row(MOVE)).toBeInViewport());
      await see('the mail server of Ines took it once', () => until(() => it.house.went().filter((one) => one.to.includes(INES.email)).length === 1, 'it did not go', 20_000));
    }, 'phone-sent-list');
    await film.finish();
    await page.context().close();
  } finally { await it.close(); }
}));
