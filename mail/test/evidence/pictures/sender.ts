import { expect, test } from '@playwright/test';
import { make, Part } from '../film.ts';
import { Hand } from '../hand.ts';
import { bring, PAT, SUBJECT } from '../sender.ts';
import { DESK, enter, PHONE, world } from '../world.ts';

const LOOKS = [['desk-light', DESK], ['desk-dark', { ...DESK, colorScheme: 'dark' }], ['phone-light', PHONE], ['phone-dark', { ...PHONE, colorScheme: 'dark' }]] as const;
test('whom a mail is from, in pictures', ({ browser }) => make(new Part('39-whom-a-mail-is-from-in-pictures', 'Whom a mail is from, on a desk and a phone, by day and in the dark', browser), async (part) => {
  const it = await world(5937);
  try {
    await bring(it);
    for (const [name, options] of LOOKS) {
      const page = part.page = await enter(browser, it.url, 'Maya', { ...options, deviceScaleFactor: 1 }), hand = new Hand(page, name.startsWith('phone'));
      part.hear(page);
      await part.step(`The mail is open: ${name.replace('-', ', ')}`, async (see) => {
        await hand.open(SUBJECT);
        await hand.press(page.locator('.message-to button').last());
        await see('the address it is truly from', () => expect(page.locator('dl.who').getByText(PAT.email)).toBeVisible());
        await see('the one out of the remark is nowhere', async () => { expect(await page.locator('body').innerText()).not.toContain('bea@home.example'); });
      }, `sender-${name}`);
      await page.context().close();
    }
  } finally { await it.close(); }
}));
