import { expect, test } from '@playwright/test';
import { PAUSE } from '../../../server/sync/keep.ts';
import { make, Part } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, HELLO, INES, IVO, MAYA, OSCAR, TOMAS } from '../letters.ts';
import { enter, kept, until, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book';
test('empty, filling, offline and off', ({ browser }) => make(new Part('10-other-states', 'Empty, filling, offline, off', browser), async (part) => {
  const it = await world(5910), { ms } = PAUSE;
  try {
    // A Deft that is quite new has no project yet.
    const projects = it.one.deft.projects.splice(0);
    const page = part.page = await enter(browser, it.url, 'Maya'), hand = new Hand(page), notice = page.locator('.notice');
    part.hear(page);
    await expect(hand.row(PAPER)).toBeVisible();
    await kept(page, 8);
    await part.step('A task, and Deft has no project yet', async (see) => {
      const card = page.getByRole('dialog', { name: 'New task' });
      await hand.open(PAPER);
      await page.keyboard.press('t');
      await see('the card says where to make one', async () => { await expect(card.getByRole('alert')).toContainText('A task needs a project, and there is none in Deft yet. Make one there, then come back.'); await expect(card.getByRole('link', { name: 'Open Deft' })).toBeVisible(); });
    }, 'no-project');
    it.one.deft.projects.push(...projects);
    await page.keyboard.press('Escape');
    await hand.goTo('Inbox');
    await part.step('No hits', async (see) => {
      await hand.press(page.getByRole('searchbox', { name: 'Search mail' }));
      await hand.type('walrus');
      await see('it is said that nothing was found', () => expect(page.getByRole('heading', { name: 'Nothing found' })).toBeVisible());
      await see('nobody is still looking', () => expect(page.locator('.search-line')).not.toContainText('Still looking'));
    }, 'no-hits');
    await hand.press(hand.button('Close search'));
    await part.step('An empty list', async (see) => {
      await hand.goTo('Starred');
      await see('it is said how something comes here', async () => { await expect(page.getByText('Nothing in Starred')).toBeVisible(); await expect(page.getByText('Star a thread to find it here.')).toBeVisible(); });
    }, 'empty-list');
    await part.step('An empty inbox', async (see) => {
      const { threads } = await it.ask('threads', { in: { where: 'inbox', limit: 200 } }) as { threads: { id: string; version: number }[] };
      await it.ask('act', { in: { id: crypto.randomUUID(), do: 'move', to: 'archive', threads: threads.map(({ id, version }) => ({ id, seen: version })) } });
      await hand.goTo('Inbox');
      await see('it is said that all is done', () => expect(page.getByText('Your inbox is empty')).toBeVisible());
      await see('the mail lies in the archive of the mail server', () => until(() => !it.house.lies(MAYA.email).some((one) => one.place === 'inbox'), 'some is still in the inbox', 30_000));
    }, 'empty-inbox');
    await part.step('Offline', async (see) => {
      await hand.goTo('Archive');
      await hand.open(PAPER);
      await page.context().setOffline(true);
      await see('the page says so, and the mail is there', async () => { await expect(notice.filter({ hasText: 'You are offline.' })).toBeVisible(); await expect(hand.words('Does that change the price?')).toBeVisible(); });
    }, 'offline');
    await page.context().setOffline(false);
    await expect(notice).toHaveCount(0, { timeout: 25_000 });
    await part.step('A mailbox that fills', async (see) => {
      // A few thousand mails, so that there is time to look.
      const all = it.house.box(HELLO.email), from = [BEA, IVO, OSCAR, TOMAS, INES], what = ['An order', 'A question about the paper', 'Two notebooks', 'The big calendar', 'Thank you'];
      for (let i = 0; i < 6000; i++) all.deliver({ from: from[i % 5]!, to: [HELLO], subject: `${what[i % 5]}, no. ${6000 - i}`, text: 'Hello,\n\nthis one is from before. It can be read as soon as it is here.', messageId: `old-${i}@made-up.example`, at: Date.now() - (i + 10) * 1_800_000, unread: false });
      await it.ask('connect', { in: { kind: 'password', email: HELLO.email, password: it.house.password, servers: it.house.servers, name: 'Studio' } });
      await hand.goTo('Inbox');
      await see('the newest mail is there already, and the page says how far it is', async () => { await expect(hand.row('An order, no. 6000')).toBeInViewport({ timeout: 20_000 }); await expect(page.getByText(/[\d,]+ .*Newest first/)).toBeVisible(); });
      await see('it has not come to its end yet', () => it.row<{ health: string }>('SELECT health FROM mailboxes WHERE email = ?', HELLO.email)!.health.includes('filling'));
    }, 'filling');
    await part.step('An error: the mail server does not answer', async (see) => {
      await until(() => it.row<{ health: string }>('SELECT health FROM mailboxes WHERE email = ?', HELLO.email)!.health.includes('live'), 'it did not fill', 60_000);
      PAUSE.ms = 50;
      await it.house.close();
      await hand.press(hand.button(/^Check for new mail/));
      await see('the page says which mailbox it is, what is wrong, and that nothing has to be done', () => expect(notice.filter({ hasText: /^Work: .*mail\.example does not answer\..*It is tried again by itself\./ })).toBeVisible({ timeout: 40_000 }));
      await see('the mail that is here can still be read', () => expect(hand.rows.first()).toBeVisible());
    }, 'mail-server-away');
    let back = () => {}, started = Promise.resolve();
    await part.step('The server of Email is off', async (see) => {
      await hand.goTo('Archive');
      await hand.open(PAPER);
      started = it.one.restart(() => new Promise<void>((go) => { back = go; }));
      await see('the page says that Email does not answer', () => expect(notice.filter({ hasText: 'Email does not answer.' })).toBeVisible({ timeout: 30_000 }));
      await see('what is on this device can still be read', () => expect(hand.words('Does that change the price?')).toBeVisible());
    }, 'server-off');
    back();
    await started;
    await page.context().close();
  } finally { PAUSE.ms = ms; await it.close(); }
}));
