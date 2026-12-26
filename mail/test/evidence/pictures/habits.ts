import { expect, test, type Page } from '@playwright/test';
import { make, Part } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA } from '../letters.ts';
import { DESK, enter, kept, later, PHONE, until, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', PARCEL = 'My parcel has not come', REMIND = 'Remind me if nobody answers', DAY = 86_400_000;
test('reminders and saved replies', ({ browser }) => make(new Part('18-reminders-and-replies', 'Reminders and saved replies, in every state', browser), async (part) => {
  const it = await world(5918, { boxes: ['studio', 'hello'] });
  try {
    const her = await it.hanne(), begin = async (page: Page) => { part.hear(page); await expect(new Hand(page).row(PAPER)).toBeVisible(); await kept(page, 8); return page; };
    const page = part.page = await begin(await enter(browser, it.url, 'Maya')), hand = new Hand(page), bell = page.getByRole('dialog', { name: REMIND });
    const tool = async (one: Hand) => { const button = one.button('Saved replies', one.composer); if (await button.isVisible()) return one.press(button); await one.press(one.button('More tools', one.composer)); await one.choose('Saved replies'); };
    await part.step('Nothing waits yet', async (see) => {
      await hand.goTo('Waiting');
      await see('it is said how a thread comes here', async () => { await expect(page.getByText('You are not waiting for an answer')).toBeVisible(); await expect(page.getByText(`Choose “${REMIND}” when you write`)).toBeVisible(); });
    }, 'nothing-waits');
    await part.step('A reminder for a day before the mail goes', async (see) => {
      await hand.goTo('Inbox');
      await hand.open(PAPER);
      await hand.answer();
      await hand.say('Hi Bea,', '', 'I ask the mill on Monday.', '', 'Maya');
      await hand.press(hand.button(REMIND, hand.composer));
      await page.locator('#pick-time').fill(it.field(Date.now() + DAY));
      await hand.press(bell.getByRole('button', { name: 'Remind me', exact: true }));
      await hand.press(hand.button('Send later', hand.composer));
      await page.locator('#pick-time').fill(it.field(Date.now() + 3 * DAY));
      await hand.press(page.getByRole('dialog', { name: 'Send later' }).getByRole('button', { name: 'Send', exact: true }));
      await see('she is told, and can choose another day', async () => { await expect(hand.composer).toContainText('The day of your reminder comes before this mail goes.'); await expect(hand.button('Choose another day', hand.composer)).toBeVisible(); });
      await see('nothing has been sent', () => it.row<{ n: number }>('SELECT count(*) AS n FROM outgoing')!.n === 0 && !it.house.lies(BEA.email).length);
    }, 'reminder-too-early');
    await part.step('A reply cannot be kept without a line', async (see) => {
      const keep = page.getByRole('dialog', { name: 'Save as reply' });
      await tool(hand);
      await hand.choose('Save as reply');
      await hand.type('I ask the mill');
      await page.context().setOffline(true);
      await hand.press(hand.button('Save', keep));
      await see('the card stays with its name, and says why', async () => { await expect(keep.getByRole('alert')).toBeVisible(); await expect(keep.getByLabel('Name')).toHaveValue('I ask the mill'); });
      await see('the server has none', () => it.row<{ n: number }>('SELECT count(*) AS n FROM replies')!.n === 0);
    }, 'not-kept-without-a-line');
    await page.context().setOffline(false);
    await page.context().close();

    for (const [name, html] of [['Thank you', '<div>Hi {first name},</div><div>thank you, that is all I need.</div>'], ['A price', '<div>Hi {first name},</div><div>one costs <b>4.10</b>, from 1,000 on <b>3.80</b>.</div>']] as const) await it.ask('newReply', { in: { key: crypto.randomUUID(), name, html, mailbox: null } });
    const share = async (may: string) => { const { list, people } = await it.ask('access', { params: { id: it.id.hello } }) as { list: string; people: { id: string; may: string }[] }; await it.ask('setAccess', { params: { id: it.id.hello }, in: { from: list, people: [...people.filter((one) => one.id !== 'u_hanne').map(({ id, may: was }) => ({ id, may: was })), { id: 'u_hanne', may }] } }); };
    await share('read');
    await it.ask('newReply', { in: { key: crypto.randomUUID(), name: 'Where is my parcel?', html: '<div>Hi {first name},</div><div>I am sorry. We ask the post today and tell you tomorrow.</div>', mailbox: it.id.hello } });

    const dark = part.page = await begin(await enter(browser, it.url, 'Maya', { ...DESK, colorScheme: 'dark' })), late = new Hand(dark);
    await part.step('Saved replies in the settings, dark', async (see) => {
      await late.settings();
      await dark.locator('#set-replies').evaluate((el: { scrollIntoView(how: object): void }) => el.scrollIntoView({ block: 'start' }));
      await see('her own, and those for everybody who sends from Studio', async () => { await expect(dark.locator('.kept-reply strong')).toHaveText(['Thank you', 'A price', 'Where is my parcel?']); await expect(dark.getByRole('group', { name: 'Everybody who sends from Studio' })).toContainText('Where is my parcel?'); });
      await see('it is dark', () => expect(dark.locator('html')).toHaveClass('dark'));
    }, 'replies-in-the-settings-dark');
    await part.step('One is changed, dark', async (see) => {
      await late.press(late.button('Change A price'));
      await see('it is written with the same tools as a mail', async () => { await expect(dark.getByRole('form', { name: 'Change A price' }).getByRole('textbox', { name: 'Text' })).toContainText('from 1,000 on'); await expect(dark.getByRole('form', { name: 'Change A price' })).toContainText('becomes the first name of the one you write to'); });
    }, 'reply-changed-dark');
    await part.step('Called with a slash, dark', async (see) => {
      await dark.keyboard.press('Escape');
      await dark.goto(it.url);
      await late.open(PARCEL);
      await late.answer();
      await late.type('/');
      await see('all three are offered', () => expect(dark.getByRole('option')).toHaveCount(3));
    }, 'slash-dark');
    await part.step('The bell, dark', async (see) => {
      await dark.keyboard.press('Escape');
      await dark.keyboard.press('Backspace');
      await late.press(late.button(REMIND, late.composer));
      await see('three days and any other time are offered', async () => { await expect(dark.getByRole('dialog', { name: REMIND }).getByRole('button', { name: /^In three days/ })).toBeVisible(); await expect(dark.locator('#pick-time')).toBeVisible(); });
    }, 'bell-dark');
    await dark.context().close();

    const hers = part.page = await enter(browser, it.url, 'Hanne'), hanne = new Hand(hers);
    part.hear(hers);
    await part.step('A colleague who may only read', async (see) => {
      await expect(hanne.row(PARCEL)).toBeVisible();
      await hanne.settings();
      await hers.locator('#set-replies').evaluate((el: { scrollIntoView(how: object): void }) => el.scrollIntoView({ block: 'start' }));
      await see('the replies of the studio are not shown to her', async () => { await expect(hers.locator('.kept-reply')).toHaveCount(0); await expect(hers.getByText('Where is my parcel?')).toHaveCount(0); });
      await see('the server gives her none, and takes none from her', async () => { expect((await her.ask('replies')).body.replies).toEqual([]); expect((await her.ask('newReply', { in: { key: crypto.randomUUID(), name: 'Mine', html: '<div>Mine</div>', mailbox: it.id.hello } })).status).not.toBe(200); });
    }, 'replies-only-read');
    await share('reply');
    await part.step('A colleague who may send', async (see) => {
      await see('she can use it as soon as she may send, without a press', () => expect(hers.locator('.kept-reply')).toContainText('Where is my parcel?', { timeout: 25_000 }));
      await see('but not change it', async () => { for (const name of ['Change', 'Delete']) await expect(hanne.button(`${name} Where is my parcel?`)).toHaveCount(0); const { id } = (await her.ask('replies')).body.replies[0]; expect((await her.ask('dropReply', { params: { id } })).status).not.toBe(200); expect(it.row<{ n: number }>('SELECT count(*) AS n FROM replies WHERE mailbox IS NOT NULL')!.n).toBe(1); });
    }, 'replies-may-send');
    await hers.context().close();

    const small = part.page = await begin(await enter(browser, it.url, 'Maya', PHONE)), thumb = new Hand(small, true), back = async () => { while (await thumb.button('Back to the list').count()) await thumb.press(thumb.button('Back to the list')); };
    await part.step('The bell on a phone', async (see) => {
      await thumb.open(PAPER);
      const on = thumb.button(/^Go on/);
      if (await on.count()) await thumb.press(on.first()); else await thumb.answer();
      const other = small.getByRole('button', { name: 'Do not remind me' });
      if (await other.count()) await thumb.press(other.first());
      await thumb.press(thumb.button(REMIND, thumb.composer));
      await see('the days are offered at the thumb', () => expect(small.getByRole('dialog', { name: REMIND }).getByRole('button', { name: /^In three days/ })).toBeInViewport());
    }, 'phone-bell');
    await part.step('It is chosen, on a phone', async (see) => {
      await thumb.press(small.getByRole('dialog', { name: REMIND }).getByRole('button', { name: /^In three days/ }));
      await see('it says when', () => expect(small.locator('.remind-line')).toContainText('three days after it goes'));
    }, 'phone-reminder-chosen');
    await part.step('Saved replies on a phone', async (see) => {
      await tool(thumb);
      await see('hers are there', async () => { for (const name of [/^Thank you/, /^A price/]) await expect(small.getByRole('menuitem', { name })).toBeInViewport(); });
    }, 'phone-saved-replies');
    await part.step('Waiting, on a phone', async (see) => {
      await small.keyboard.press('Escape');
      await thumb.saved();
      await thumb.send();
      await expect(small.locator('.wait-chip')).toHaveText(/^Reminds you/, { timeout: 25_000 });
      await back();
      await thumb.goTo('Waiting');
      await see('the thread stands there with its day', () => expect(thumb.row(PAPER)).toContainText('Reminds you'));
    }, 'phone-waiting');
    await part.step('Nobody has answered, on a phone', async (see) => {
      await later(it, small, 3 * DAY);
      it.one.deps.inside.emit('check', it.id.studio);
      await thumb.goTo('Inbox');
      await see('it stands at the top of the inbox and says since when', async () => { await expect(thumb.rows.first()).toContainText('Nobody has answered since', { timeout: 30_000 }); await expect(thumb.rows.first()).toContainText(PAPER); });
    }, 'phone-nobody-has-answered');
    await part.step('Its thread, on a phone', async (see) => {
      await thumb.open(PAPER);
      await see('it says the same', () => expect(small.locator('.wait-chip')).toContainText('Nobody has answered since'));
      await until(() => it.house.lies(BEA.email).length === 1, 'it did not come to Bea');
    }, 'phone-nobody-has-answered-thread');
    await part.step('Saved replies in the settings, on a phone', async (see) => {
      await back();
      await thumb.settings();
      await small.locator('#set-replies').evaluate((el: { scrollIntoView(how: object): void }) => el.scrollIntoView({ block: 'start' }));
      await see('each can be moved, changed and deleted', async () => { await expect(small.locator('.kept-reply')).toHaveCount(3); await expect(thumb.button('Change Thank you')).toBeInViewport(); });
    }, 'phone-replies-in-the-settings');
    await small.context().close();
  } finally { await it.close(); }
}));
