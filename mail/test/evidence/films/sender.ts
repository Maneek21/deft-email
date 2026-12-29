import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { MAYA } from '../letters.ts';
import { bring, PAT, SUBJECT } from '../sender.ts';
import { DESK, enter, until, world } from '../world.ts';

test('whom a mail is from', ({ browser }) => make(new Film('38-whom-a-mail-is-from', 'Whom a mail is from', browser), async (film) => {
  const it = await world(5936);
  try {
    const page = await enter(browser, it.url, 'Maya', DESK), hand = new Hand(page), from = page.locator('.message-org').last();
    film.hear(page);
    await expect(hand.rows.first()).toBeVisible();
    await film.open(hand);
    await film.step('A mail comes. Its sender wrote a remark into the address', async (see) => {
      await bring(it);
      await see('it stands in the list with the name of its sender', () => expect(hand.row(SUBJECT)).toContainText(PAT.name));
    });
    await film.step('She opens it', async (see) => {
      await hand.open(SUBJECT);
      await see('beside the name stands the address it is truly from', () => expect(from).toHaveText(PAT.email));
    }, 'the-address-it-is-from');
    await film.step('She looks at who that is', async (see) => {
      const card = page.getByRole('region', { name: 'Contact' });
      await hand.over(card);
      await see('the card beside the mail has the same address', () => expect(card).toContainText(PAT.email));
    }, 'the-card-of-the-sender');
    await film.step('She looks at all addresses', async (see) => {
      await hand.press(page.locator('.message-to button').last());
      await see('there it is the same one', () => expect(page.locator('dl.who').getByText(PAT.email)).toBeVisible());
      await see('the address out of the remark is nowhere', async () => { expect(await page.locator('body').innerText()).not.toContain('bea@home.example'); });
    }, 'all-addresses');
    await film.step('She answers', async (see) => {
      await hand.answer();
      await hand.say('Hi Pat,', '', 'Yes, Thursday is fine.', '', 'Maya');
      await see('the answer is saved', () => expect(page.getByText(/^Saved \d/)).toBeVisible());
    });
    await film.step('She sends it', async (see) => {
      await hand.press(hand.button('Send'));
      const [went] = await until(() => { const all = it.house.went(); return all.length ? all : null; }, 'the answer did not leave', 40_000);
      await see('another mail server got it, for the true sender and nobody else', () => { expect(went!.to).toEqual([PAT.email]); expect(Buffer.from(went!.wire).toString('utf8')).toContain('Yes, Thursday is fine.'); });
      await see('it stands in the thread', () => expect(hand.messages).toHaveCount(2));
    }, 'the-answer-went-to-the-true-sender');
    await film.step('A search for the address', async (see) => {
      await page.keyboard.press('Escape');
      await hand.fill(page.getByRole('searchbox'), `from:${PAT.email}`);
      await page.keyboard.press('Enter');
      await see('it finds the mail', () => expect(hand.row(SUBJECT)).toBeVisible());
    }, 'the-search-finds-it');
    await film.finish();
    expect(MAYA.email).not.toBe(PAT.email);
  } finally { await it.close(); }
}));
