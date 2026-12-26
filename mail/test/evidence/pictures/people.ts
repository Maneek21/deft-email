import { expect, test } from '@playwright/test';
import { make, Part } from '../film.ts';
import { Hand } from '../hand.ts';
import { MAYA } from '../letters.ts';
import { enter, until, world } from '../world.ts';

const PARCEL = 'My parcel has not come', SHELVES = 'The shelves for the shop';
test('who sees what', ({ browser }) => make(new Part('9-who-sees-what', 'Who sees what', browser), async (part) => {
  const it = await world(5909, { boxes: ['studio', 'hello'] });
  try {
    const her = await it.hanne(), page = part.page = await enter(browser, it.url, 'Hanne'), hand = new Hand(page), { threads } = await it.ask('threads', { in: { where: 'inbox', mailbox: it.id.hello, limit: 200 } }) as { threads: { id: string; subject: string }[] }, parcel = threads.find((one) => one.subject === PARCEL)!.id;
    part.hear(page);
    await part.step('A colleague without the right', async (see) => {
      await see('Hanne has her own mail', () => expect(hand.row(SHELVES)).toBeInViewport());
      await see('of the mailboxes of Maya there is no trace', async () => { await expect(hand.rows).toHaveCount(3); expect(await page.content()).not.toMatch(new RegExp(`${PARCEL}|${MAYA.email}`)); });
      await see('the server gives her nothing of it either', async () => (await her.ask('threads', { in: { where: 'inbox', limit: 200 } })).body.threads.length === 3);
    }, 'colleague-without-the-right');
    await part.step('The same colleague with the address of the thread', async (see) => {
      await page.goto(`${it.url}/t/${parcel}`);
      await see('she is told that it is not there for her, and reads no word of it', async () => { await expect(hand.toasts).toContainText('The mail in that address is not here.'); expect(await page.content()).not.toContain('I ordered two notebooks'); });
      await see('the server answers as if it did not exist', async () => (await her.ask('thread', { params: { id: parcel } })).status === 404);
    }, 'colleague-with-the-address');
    await part.step('A colleague who may only read', async (see) => {
      const { list, people } = await it.ask('access', { params: { id: it.id.hello } }) as { list: string; people: { id: string; may: string }[] };
      await it.ask('setAccess', { params: { id: it.id.hello }, in: { from: list, people: [...people.map(({ id, may }) => ({ id, may })), { id: 'u_hanne', may: 'read' }] } });
      await page.goto(it.url);
      await hand.open(PARCEL);
      await see('Hanne reads the mail of the studio', () => expect(hand.words('I ordered two notebooks')).toBeVisible());
      await see('she is told whom to ask', () => expect(page.locator('.only-read')).toContainText('You can read this mailbox. To answer or sort its mail, ask the person who looks after it.'));
      await see('nothing is offered that she may not do', async () => { for (const name of ['Reply', 'Forward', 'Archive', 'Delete', 'Snooze']) await expect(hand.thread.getByRole('button', { name, exact: true })).toHaveCount(0); });
      await see('the server lets her write nothing there', async () => (await her.ask('newDraft', { in: { mode: 'new', mailbox: it.id.hello, key: crypto.randomUUID() } })).status === 404);
    }, 'colleague-who-may-only-read');
    await part.step('Somebody who was taken out of Deft', async (see) => {
      it.one.deft.remove('u_hanne');
      // The server believes a yes of Deft for five minutes.
      it.one.clock.ahead += 6 * 60_000;
      await see('she is told that Deft does not let her in any more', () => expect(page.getByRole('heading', { name: 'You cannot use Email here any more' })).toBeVisible({ timeout: 40_000 }));
      await see('no mail is left on the page and on the device', async () => { expect(await page.content()).not.toMatch(new RegExp(`${PARCEL}|${SHELVES}`)); await until(async () => await page.evaluate('indexedDB.databases().then((all) => all.length)') === 0, 'something is left on the device'); });
      await see('her session opens nothing any more', async () => (await her.ask('me')).status !== 200);
    }, 'removed-from-deft');
    await page.context().close();
  } finally { await it.close(); }
}));
