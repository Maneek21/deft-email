import { expect, test } from '@playwright/test';
import { make, Part } from '../film.ts';
import { Hand } from '../hand.ts';
import { DESK, enter, LOOKS, signIn, world } from '../world.ts';

const MOVE = 'Can we move Thursday to 14:00?', OFF = 'Agents are switched off for mailboxes connected through Google.';
test('what is new in 0.3.0, in pictures', ({ browser }) => make(new Part('42-what-is-new-in-pictures', 'What is new in 0.3.0, on a desk and a phone, by day and in the dark', browser), async (part) => {
  // Whoever runs this server has switched agents off for mailboxes that come through Google.
  const it = await world(5942, { boxes: ['studio', 'home'], config: { gmailApiAgents: false } });
  try {
    await it.hanne();
    for (const { name, on, options } of LOOKS) {
      const page = part.page = await enter(browser, it.url, 'Maya', { ...options, serviceWorkers: 'block' }), hand = new Hand(page, name.startsWith('phone')), list = page.locator('.list');
      part.hear(page);
      await part.step(`An event out of a mail: ${on}`, async (see) => {
        await hand.open(MOVE);
        if (hand.touch) await hand.more('Make an event'); else await hand.press(hand.button('Make an event', hand.bar));
        const card = page.getByRole('dialog', { name: 'New event' });
        await see('the card has the subject of the mail, and nothing is in Deft yet', async () => { await expect(card.locator('#event-title')).toHaveValue(/Thursday/); expect(it.one.deft.events).toEqual([]); });
      }, `event-${name}`);
      await page.goto(it.url);
      await part.step(`Nothing is scheduled: ${on}`, async (see) => {
        await expect(hand.row(MOVE)).toBeVisible();
        await hand.goTo('Scheduled');
        await see('the empty list says so in words', async () => { await expect(list.locator('.empty')).toBeVisible(); await expect(list.getByRole('alert')).toHaveCount(0); });
      }, `scheduled-empty-${name}`);
      await part.step(`A file of the page does not come: ${on}`, async (see) => {
        await page.route('**/assets/mail-more-*.js*', (route) => route.abort());
        await page.goto(it.url);
        await expect(hand.row(MOVE)).toBeVisible();
        await hand.goTo('Drafts');
        await see('the list says so, with a way out', async () => { await expect(list.getByRole('alert')).toContainText('This part could not be loaded'); await expect(list.getByRole('button', { name: 'Try again' })).toBeVisible(); });
      }, `part-missing-${name}`);
      await part.step(`The same, with a draft that is here already: ${on}`, async (see) => {
        await hand.press(hand.touch ? hand.button(/^Write/) : list.locator('.btn.primary'));
        await page.getByLabel('Subject').fill('Paper for the cover');
        await hand.saved();
        await hand.press(hand.button('Close, keep as draft'));
        await hand.goTo('Drafts');
        await see('the draft is there, and the words above it say that this is not all', async () => { await expect(list.locator('.row')).toHaveCount(1); await expect(list.locator('.row')).toContainText('Paper for the cover'); await expect(list.getByRole('alert')).toContainText('This part could not be loaded'); });
        await page.unroute('**/assets/mail-more-*.js*');
      }, `draft-and-words-${name}`);
      // The next picture begins without it.
      for (const { id } of (await it.ask('drafts')).drafts as { id: string }[]) await it.ask('dropDraft', { params: { id } });
      await page.goto(it.url);
      await part.step(`Agents are switched off for Google: ${on}`, async (see) => {
        await expect(hand.row(MOVE)).toBeVisible();
        await hand.agents();
        await hand.press(hand.button('Add an agent'));
        const form = page.getByRole('dialog', { name: 'Add an agent' });
        await see('that mailbox cannot be chosen, and it says why', async () => { await expect(form.getByRole('checkbox', { name: /^Home/ })).toBeDisabled(); await expect(form).toContainText(OFF); await expect(form.getByRole('checkbox', { name: /^Work/ })).toBeEnabled(); });
      }, `agents-off-${name}`);
      await page.context().close();
    }
    for (const [who, may] of [['Hanne', true], ['Maya', false]] as const) {
      const page = part.page = await signIn(await (await browser.newContext({ ...DESK, deviceScaleFactor: 1 })).newPage(), it.url, who), hand = new Hand(page);
      part.hear(page);
      await part.step(may ? 'An owner looks for the backup by name' : 'Somebody who is no admin looks for it', async (see) => {
        await expect(hand.rows.first()).toBeVisible();
        await page.keyboard.press('Control+k');
        await hand.type('backup');
        const found = page.getByRole('dialog', { name: 'Commands' }).getByText('Backup and server');
        await see(may ? 'it is offered' : 'it is not offered', () => expect(found).toHaveCount(may ? 1 : 0));
      }, may ? 'backup-for-an-owner' : 'backup-for-a-member');
      await page.context().close();
    }
  } finally { await it.close(); }
}));
