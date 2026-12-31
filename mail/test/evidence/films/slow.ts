import { randomUUID as uuid } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { INES } from '../letters.ts';
import { enter, PHONE, until, world } from '../world.ts';

const MOVE = 'Can we move Thursday to 14:00?', LATER = 'The sheets for the fair';
test('a part of the page that does not come', ({ browser }) => make(new Film('41-a-part-that-does-not-come', 'A part of the page that does not come', browser), async (film) => {
  const it = await world(5941);
  try {
    // On her computer she has written a mail that goes out in two days.
    const begun = await it.ask('newDraft', { in: { key: uuid(), mode: 'new', mailbox: it.id.studio, to: [INES], subject: LATER, html: '<div>Hi Ines, here they are.</div>' } });
    await it.ask('send', { params: { id: begun.id }, in: { revision: begun.revision, key: uuid(), at: Date.now() + 48 * 3_600_000 } });
    // Her browser has no helper that keeps the files of the page, as in a private window. Where it has one, the file comes from there and nothing is missing.
    const page = await enter(browser, it.url, 'Maya', { ...PHONE, serviceWorkers: 'block' }), hand = new Hand(page, true), alert = page.locator('.list').getByRole('alert'), waits = page.getByText('Your reply waits to go out.');
    let away = false;
    // On a slow line one file of the page can get lost while everything else comes.
    await page.route('**/assets/mail-more-*.js*', (route) => (away ? route.abort() : route.continue()));
    film.hear(page);
    await expect(hand.row(MOVE)).toBeVisible();
    await film.open(hand);
    await film.step('In a private window she begins an answer', async (see) => {
      await hand.open(MOVE);
      await hand.answer();
      await hand.say('Hi Ines,', '', '14:00 is fine.', '', 'Maya');
      await hand.saved();
      await hand.press(hand.button('Close, keep as draft'));
      await see('the draft waits in the thread', () => expect(hand.button(/^Go on/)).toBeVisible());
    });
    await film.step('She opens Email anew. One file of the page is lost', async (see) => {
      away = true;
      await page.goto(it.url);
      await see('the inbox is there all the same', () => expect(hand.row(MOVE)).toBeVisible());
    });
    await film.step('Scheduled needs that file, and says so', async (see) => {
      await hand.goTo('Scheduled');
      await see('it says what is missing, and what helps', async () => { await expect(alert).toContainText('This part could not be loaded'); await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible(); });
    }, 'scheduled-says-so');
    await film.step('The file comes. Scheduled goes on by itself', async (see) => {
      away = false;
      await see('the mail for later is there, without a press', async () => { await expect(alert).toHaveCount(0, { timeout: 25_000 }); await expect(page.locator('.list .row').first()).toContainText(LATER); });
    }, 'scheduled-is-there');
    await film.step('Once more without it: she presses Send', async (see) => {
      away = true;
      await page.goto(it.url);
      await hand.open(MOVE);
      await hand.press(hand.button(/^Go on/));
      await expect(hand.editor).toContainText('14:00 is fine.');
      await hand.send();
      await see('the mail waits, and can still be stopped', async () => { await expect(waits).toBeVisible(); await expect(hand.button('Stop and edit')).toBeVisible(); });
    }, 'the-mail-waits');
    await film.step('It keeps waiting, and nothing is given up', async (see) => {
      await page.waitForTimeout(12_000);
      await see('it still waits, and nothing has left', async () => { await expect(waits).toBeVisible(); expect(it.house.went()).toEqual([]); });
    });
    await film.step('The file comes, and the mail goes out', async (see) => {
      away = false;
      const [went] = await until(() => { const all = it.house.went(); return all.length ? all : null; }, 'the answer did not leave', 60_000);
      await see('another mail server got it', () => { expect(went!.to).toEqual([INES.email]); });
      await page.waitForTimeout(2500);
      await see('once', () => { expect(it.house.went()).toHaveLength(1); });
      await see('it stands in the thread', () => expect(hand.messages).toHaveCount(2));
    }, 'it-went-once');
    await film.finish();
  } finally { await it.close(); }
}));
