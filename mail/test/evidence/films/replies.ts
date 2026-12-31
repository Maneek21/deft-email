import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { HANNE, HELLO, IVO } from '../letters.ts';
import { showMail } from '../window.ts';
import { DESK, enter, until, world } from '../world.ts';

const CALENDAR = 'Do you still sell the calendar?', PARCEL = 'My parcel has not come', HALF = { ...DESK, viewport: { width: 960, height: 960 } };
test('saved replies', ({ browser }) => make(new Film('17-saved-replies', 'Saved replies and names: Maya on the left, Hanne on the right', browser), async (film) => {
  const it = await world(5917, { boxes: ['hello'] });
  try {
    await it.hanne();
    const { list, people } = await it.ask('access', { params: { id: it.id.hello } }) as { list: string; people: { id: string; may: string }[] };
    await it.ask('setAccess', { params: { id: it.id.hello }, in: { from: list, people: [...people.map(({ id, may }) => ({ id, may })), { id: 'u_hanne', may: 'reply' }] } });
    const page = await enter(browser, it.url, 'Maya', HALF), maya = new Hand(page), hers = await enter(browser, it.url, 'Hanne', HALF), hanne = new Hand(hers);
    film.hear(page); film.hear(hers);
    await expect(maya.row(CALENDAR)).toBeVisible();
    await expect(hanne.row(PARCEL)).toBeVisible();
    await film.open(maya, hanne);
    const keep = page.getByRole('dialog', { name: 'Save as reply' }), others = page.getByRole('group', { name: 'Name that others see' });
    await film.step('Maya writes what she often writes', async (see) => {
      await maya.open(CALENDAR);
      await maya.answer();
      await maya.say('Hi {first name},', '', 'thank you for writing. We look at it today and tell you tomorrow.');
      const tool = maya.button('Saved replies', maya.composer);
      if (await tool.isVisible()) await maya.press(tool); else { await maya.press(maya.button('More tools', maya.composer)); await maya.choose('Saved replies'); }
      await see('she has none yet, and can keep this one', async () => { await expect(page.getByText('You have no saved replies yet.')).toBeVisible(); await expect(page.getByRole('menuitem', { name: 'Save as reply' })).toBeVisible(); });
    }, 'no-saved-reply-yet');
    await film.step('She keeps it for everybody who sends from Studio', async (see) => {
      await maya.choose('Save as reply');
      await maya.type('We look at it today');
      await keep.getByLabel('Who can use it').selectOption({ label: 'Everybody who sends from Studio' });
      await see('she sees what is kept, and for whom', async () => { await expect(keep).toContainText('thank you for writing.'); await expect(keep.getByLabel('Who can use it')).toHaveValue(it.id.hello); });
    }, 'save-as-reply');
    await film.step('Whose name do others see?', async (see) => {
      await maya.press(maya.button('Save', keep));
      await see('it is kept', () => expect(maya.toasts).toContainText('Saved as “We look at it today”.'));
      await maya.press(maya.button('Delete this draft', maya.composer));
      await maya.settings();
      // The box of an only mailbox is open already.
      await expect(page.locator('.set-box-head', { hasText: 'Studio' })).toBeVisible();
      if (!await others.isVisible()) await maya.press(page.locator('.set-box-head', { hasText: 'Studio' }));
      await maya.press(others.getByRole('radio', { name: 'Whoever sends it' }));
      await see('from now on it is the one of the colleague who sends it', async () => { await expect(others).toContainText('On mail that you send from here they see “Maya Lindqvist”.'); await until(() => it.one.store.mailbox(it.id.hello)!.names === 'writer'); });
    }, 'name-that-others-see');
    await film.step('Hanne calls it with a slash', async (see) => {
      await hanne.open(PARCEL);
      await hanne.answer();
      await hanne.type('/we');
      await see('the reply that Maya keeps is offered', () => expect(hers.getByRole('option')).toHaveText(/^We look at it today/));
    }, 'called-with-a-slash', () => hers);
    await film.step('It greets Ivo by name', async (see) => {
      await hanne.press(hers.getByRole('option'));
      await see('his first name stands in it', () => expect(hanne.editor).toContainText('Hi Ivo,'));
      await see('she sees under which name it goes', () => expect(hanne.composer.locator('.who-line')).toContainText('as Hanne Vik'));
      await see('nothing has gone yet', () => !it.house.lies(IVO.email).length);
      await hanne.saved();
    }, 'with-his-name', () => hers);
    await film.step('It goes out, and Maya sees who has sent it', async (see) => {
      await page.keyboard.press('Escape');
      await maya.open(PARCEL);
      await hanne.send();
      await see('Ivo has it once', () => until(() => it.house.lies(IVO.email).length === 1, 'it did not come to Ivo', 20_000));
      await see('the team reads who it was', async () => { await expect(maya.messages).toHaveCount(2); await expect(maya.messages.last()).toContainText('Sent by Hanne', { timeout: 30_000 }); });
    }, 'sent-by-hanne');
    await film.step('The same mail, as Ivo has it', async (see) => {
      const other = await page.context().newPage(), { raw } = it.house.lies(IVO.email)[0]!, head = Buffer.from(raw).toString('latin1');
      await showMail(other, 'The mailbox of Ivo', raw);
      await film.front(other);
      await see('it comes from Hanne, at the address of the studio', () => expect(head).toMatch(new RegExp(`^From: "?${HANNE.name}"? <${HELLO.email}>`, 'm')));
      await see('no word in it is only for the team', () => expect(head).not.toMatch(/Sent by|first name/));
    }, 'as-ivo-has-it');
    await film.step('Hanne may use it, and Maya looks after it', async (see) => {
      await film.front(page);
      await maya.settings();
      await hanne.settings();
      for (const one of [page, hers]) await one.locator('#set-replies').evaluate((el: { scrollIntoView(how: object): void }) => el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      await see('both see it in the settings', async () => { for (const one of [page, hers]) await expect(one.locator('.kept-reply')).toContainText('We look at it today'); });
      await see('only Maya can change it', async () => { await expect(maya.button('Change We look at it today')).toBeVisible(); await expect(hanne.button('Change We look at it today')).toHaveCount(0); });
    }, 'only-maya-changes-it', () => hers);
    await film.finish();
    for (const one of [page, hers]) await one.context().close();
  } finally { await it.close(); }
}));
