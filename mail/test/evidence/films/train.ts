import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { INES, IVO, MAYA } from '../letters.ts';
import { showMail } from '../window.ts';
import { enter, kept, PHONE, until, world } from '../world.ts';

const PHOTOS = 'Photos from the workshop', ANSWER = 'Hi Ivo, the one with the window goes on the back cover.', NEXT = 'The review is at three';
test('on a train', ({ browser }) => make(new Film('31-on-a-train', 'On a train', browser), async (film) => {
  const it = await world(5928);
  try {
    const page = await enter(browser, it.url, 'Maya', { ...PHONE, colorScheme: 'dark' }), context = page.context(), hand = new Hand(page, true), other = await context.newPage(), notice = page.locator('.notice'), row = hand.row(PHOTOS);
    /** The answer in the mailbox of Ivo. */
    const got = () => it.house.lies(IVO.email).filter((one) => Buffer.from(one.raw).toString('latin1').includes(`Subject: Re: ${PHOTOS}`));
    /** Where the threads stand that are in the middle of the screen, to the point. */
    const places = () => page.evaluate('[...document.querySelectorAll(".row[data-row]")].map((one) => [one.dataset.row, Math.round(one.getBoundingClientRect().top)]).filter(([, top]) => top > 250 && top < 700).map(String)') as Promise<string[]>;
    const stay = async (before: string[]) => { expect(before.length).toBeGreaterThan(3); await page.waitForTimeout(400); expect(await places()).toEqual(before); };
    const knowsItsLine = () => page.evaluate('navigator.onLine') as Promise<boolean>;
    film.hear(page);
    await page.bringToFront();
    await expect(hand.rows.first()).toBeVisible();
    await kept(page, 8);
    await film.open(hand);
    let before: string[] = [];
    await film.step('She reads down her list', async (see) => {
      await see('it is dark', () => expect(page.locator('html')).toHaveClass('dark'));
      for (let i = 0; i < 2; i++) await hand.drag(200, 640, 0, -330);
      await see('the older mail is under her thumb', () => expect(row).toBeInViewport());
      before = await places();
    });
    await film.step('The line is gone', async (see) => {
      await context.setOffline(true);
      await see('the page says that she is offline, and that she can go on', () => expect(notice).toHaveText(/^You are offline\. You can read, write and sort\. Everything goes out when you are back online\.$/));
      await see('every thread stays where it was', () => stay(before));
    }, 'train-line-gone');
    await film.step('She opens a mail and answers', async (see) => {
      await hand.open(PHOTOS);
      await see('its words are here', () => expect(hand.words('The one with the open window')).toBeVisible());
      await hand.answer();
      await hand.say(ANSWER);
      await see('what she writes is kept on this phone', () => expect(page.locator('.saved').first()).toHaveText('Saved on this device'));
    }, 'train-answer');
    await film.step('She presses Send', async (see) => {
      await hand.send();
      await see('the thread says that it waits, and for what', () => expect(page.locator('.waits-line')).toContainText('Your reply waits to go out. It goes when you are back online.'));
    }, 'train-sent');
    await film.step('Back in the list', async (see) => {
      await hand.press(hand.button('Back to the list'));
      await see('it says “Waits to go out” there, and not that it is a draft', async () => { await expect(row).toBeInViewport(); await expect(row).toContainText('Waits to go out'); await expect(row).not.toContainText('Draft'); });
      await see('the notice counts it', () => expect(notice).toContainText('1 change goes out when you are back online.'));
      await see('nothing lies in the mailbox of Ivo', () => !it.house.lies(IVO.email).length);
    }, 'train-waits-to-go-out');
    await film.step('The line is back, and it goes', async (see) => {
      await context.setOffline(false);
      await see('the notice goes by itself', () => expect(notice).toHaveCount(0, { timeout: 25_000 }));
      await see('nothing waits any more', () => expect(page.getByText('Waits to go out')).toHaveCount(0));
      await see('it has come to Ivo, once', () => until(() => got().length === 1, 'it did not come', 25_000));
    }, 'train-line-back');
    await film.step('The same mail in the mailbox of Ivo', async (see) => {
      await showMail(other, `The mailbox ${IVO.email}`, got()[0]!.raw);
      await film.front(other);
      await see('Ivo has it, word for word, from Maya', async () => { await expect(other.getByText(ANSWER)).toBeVisible(); await expect(other.getByText(`${MAYA.name} <${MAYA.email}>`)).toBeVisible(); });
      await see('he has it once', () => it.house.lies(IVO.email).length === 1);
    }, 'train-at-ivo');
    await film.front(page);
    let back = () => {}, started = Promise.resolve();
    await film.step('Now Email is away, and the phone has its line', async (see) => {
      before = await places();
      started = it.one.restart(() => new Promise<void>((go) => { back = go; }));
      await see('the page says that it is Email, and not the phone', async () => { await expect(notice).toContainText('Email does not answer.', { timeout: 20_000 }); await expect(notice).toContainText('when it answers again.'); await expect(page.getByText('You are offline')).toHaveCount(0); });
      await see('the phone has its line', knowsItsLine);
      await see('every thread stays where it was', () => stay(before));
    }, 'train-email-away');
    await film.step('Email answers again', async (see) => {
      await it.house.deliver(MAYA.email, [{ id: 'review-2', from: INES, subject: NEXT, text: 'Hello Maya,\n\nthe review is at three now. Can you come?\n\nInes', at: Date.now(), unread: true }]);
      back();
      await started;
      await see('the notice goes by itself', () => expect(notice).toHaveCount(0, { timeout: 25_000 }));
      for (let i = 0; i < 3; i++) await hand.drag(200, 200, 0, 480);
      await see('the mail that came meanwhile is there', () => expect(hand.row(NEXT)).toBeInViewport({ timeout: 25_000 }));
      await see('Ivo still has the answer once', () => got().length === 1);
    }, 'train-email-back');
    await film.finish();
    await context.close();
  } finally { await it.close(); }
}));
