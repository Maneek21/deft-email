import { expect, test } from '@playwright/test';
import { make, Part } from '../film.ts';
import { Hand } from '../hand.ts';
import { closes, places } from '../typed.ts';
import { DESK, enter, PHONE, world } from '../world.ts';

const LUNCH = 'Lunch on Thursday', TASK = 'Ask for the cooler grey';
/** On a phone, by day and in the dark, and on a desk in the dark. */
const LOOKS = [['phone-light', { ...PHONE, colorScheme: 'light' }], ['phone-dark', { ...PHONE, colorScheme: 'dark' }], ['desk-dark', { ...DESK, colorScheme: 'dark' }]] as const;
test('nothing typed gets lost, in pictures', ({ browser }) => make(new Part('34-what-was-typed-in-pictures', 'What was typed and is not saved, on a phone and in the dark', browser), async (part) => {
  const it = await world(5931), { deft } = it.one;
  try {
    for (const [name, options] of LOOKS) {
      const page = await enter(browser, it.url, 'Maya', { ...options, deviceScaleFactor: 1 }), hand = new Hand(page, name.startsWith('phone')), { card, title, line, question } = places(page), how = name.replace('-', ', '), now = () => page;
      const begins = async () => { await hand.press(hand.touch ? hand.button('Task', hand.bar) : hand.button('Make a task', hand.bar)); await title.fill(`${TASK}, ${how}`); await card.getByLabel('Project').selectOption({ label: 'Print room' }); };
      part.hear(page);
      await expect(hand.rows.first()).toBeVisible();
      await hand.open(LUNCH);
      await part.step(`The question before a form goes: ${how}`, async (see) => {
        await begins();
        await hand.press(card.getByRole('button', { name: 'Cancel', exact: true }));
        await see('it asks, and lies whole on the screen', async () => { await expect(question).toBeVisible(); await expect(question.getByRole('button', { name: /^Throw/ })).toBeInViewport({ ratio: 1 }); });
      }, `it-asks-first-${name}`, now);
      await part.step(`What Deft refused: ${how}`, async (see) => {
        await hand.press(question.getByRole('button', { name: 'Keep it' }));
        const opens = closes(deft.projects, 'Print room');
        await hand.press(card.getByRole('button', { name: /^Create task/ }));
        await see('it stands above its mail with both ways to go on', async () => { await expect(line).toContainText('was not saved in Deft.'); await expect(hand.button('Open it again', line)).toBeInViewport({ ratio: 1 }); await expect(hand.button('Leave it', line)).toBeInViewport({ ratio: 1 }); });
        opens();
      }, `deft-says-no-${name}`, now);
      await hand.press(hand.button('Leave it', line));
      await expect(line).toHaveCount(0);
      await page.context().close();
    }
  } finally { await it.close(); }
}));
