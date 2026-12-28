import { expect, test } from '@playwright/test';
import { otherClient } from '../../../server/providers/imap/test/other.ts';
import type { Mail } from '../../../server/providers/imap/test/rig.ts';
import { make, Part } from '../film.ts';
import { again, ends, LINE, news } from '../forms.ts';
import { Hand } from '../hand.ts';
import { IVO, MAYA, studio, type Letter } from '../letters.ts';
import { places } from '../typed.ts';
import { DESK, enter, PHONE, world } from '../world.ts';

const LUNCH = 'Lunch on Thursday', TASK = 'Ask for the cooler grey';
/** On a phone, by day and in the dark, and on a desk in the dark. */
const LOOKS = [['phone-light', 'The key of the shop', { ...PHONE, colorScheme: 'light' }], ['phone-dark', 'The lamp over the table', { ...PHONE, colorScheme: 'dark' }], ['desk-dark', 'The chair by the window', { ...DESK, colorScheme: 'dark' }]] as const;
test('forms stay when the sign-in runs out, in pictures', ({ browser }) => make(new Part('37-forms-stay-in-pictures', 'A form when the sign-in runs out, on a phone and in the dark', browser), async (part) => {
  const letters: Letter[] = LOOKS.map(([name, subject], i) => ({ id: `goes-${name}`, from: IVO, to: [MAYA], subject, text: 'Hi Maya,\n\nCould you see to it this week?\n\nIvo', at: Date.now() - (i + 1) * 60_000 }));
  const it = await world(5937, { letters: [...studio(), ...letters] });
  try {
    for (const [name, subject, options] of LOOKS) {
      const page = await enter(browser, it.url, 'Maya', { ...options, deviceScaleFactor: 1 }), hand = new Hand(page, name.startsWith('phone')), { card, title, text } = places(page), how = name.replace('-', ', '), now = () => page, locked = page.getByRole('heading', { name: 'Welcome back, Maya' });
      const begins = async (words: string) => { await hand.press(hand.touch ? hand.button('Task', hand.bar) : hand.button('Make a task', hand.bar)); await title.fill(words); };
      part.hear(page);
      await expect(hand.rows.first()).toBeVisible();
      await hand.open(LUNCH);
      await begins(`${TASK}, ${how}`);
      await hand.press(card.getByLabel('Quote the mail'));
      await text.fill('Three sheets, 120 g.');
      await part.step(`The sign-in has run out: ${how}`, async (see) => {
        ends(it);
        await hand.press(card.getByRole('button', { name: /^Create task/ }));
        await see('her mail is locked, and nothing was made', async () => { await expect(locked).toBeVisible(); expect(it.one.deft.tasks).toHaveLength(0); });
      }, `run-out-${name}`, now);
      await part.step(`The form is there again: ${how}`, async (see) => {
        await again(hand, it.url);
        await see('it says so, and every word stands in the form', async () => { await expect(hand.toasts).toContainText(LINE); await expect(title).toHaveValue(`${TASK}, ${how}`); await expect(text).toHaveValue('Three sheets, 120 g.'); });
      }, `there-again-${name}`, now);
      await hand.press(card.getByRole('button', { name: 'Cancel', exact: true }));
      await hand.press(page.getByRole('dialog', { name: 'Throw it away?' }).getByRole('button', { name: /^Throw/ }));
      await expect(card).toHaveCount(0);
      await part.step(`Its mail is gone meanwhile: ${how}`, async (see) => {
        await page.goto(it.url);
        await hand.open(subject);
        await begins(`See to it, ${how}`);
        ends(it);
        const line = await otherClient({ imaps: it.house.servers.imap.port, user: MAYA.email, password: it.house.password } as Mail);
        try { await line.mailboxOpen('INBOX'); await line.messageDelete({ subject }); } finally { await line.logout(); }
        await expect(locked).toBeVisible({ timeout: 40_000 });
        await again(hand, it.url);
        await see('it says why there is no form, with a button that copies the words', async () => { await expect(news(page)).toContainText('its mail is not here any more.'); await expect(hand.button('Copy it', news(page))).toBeInViewport({ ratio: 1 }); await expect(hand.row(subject)).toHaveCount(0); });
      }, `its-mail-is-gone-${name}`, now);
      await page.context().close();
    }
  } finally { await it.close(); }
}));
