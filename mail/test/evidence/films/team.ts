import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { HELLO, IVO } from '../letters.ts';
import { showDeft } from '../window.ts';
import { DESK, enter, until, world } from '../world.ts';

const PARCEL = 'My parcel has not come', HALF = { ...DESK, viewport: { width: 960, height: 960 } };
test('with the team', ({ browser }) => make(new Film('4-with-the-team', 'With the team: Maya on the left, Hanne on the right', browser), async (film) => {
  const it = await world(5904, { boxes: ['hello'] });
  try {
    await it.hanne();
    const page = await enter(browser, it.url, 'Maya', HALF), maya = new Hand(page), hers = await enter(browser, it.url, 'Hanne', HALF), hanne = new Hand(hers), { deft } = it.one;
    const list = page.getByRole('dialog', { name: /^Who uses/ }), card = page.getByRole('dialog', { name: 'New task' });
    film.hear(page); film.hear(hers);
    await expect(maya.row(PARCEL)).toBeVisible();
    await expect(hanne.row('The shelves for the shop')).toBeVisible();
    await film.open(maya, hanne);
    await film.step('Maya makes a task of a mail', async (see) => {
      await maya.open(PARCEL);
      await maya.press(maya.button('Make a task', maya.bar));
      await maya.fill(page.locator('#task-title'), 'Find the parcel of Ivo Marsh');
      await card.getByLabel('Person').selectOption({ label: 'Hanne Vik' });
      await card.getByLabel('Project').selectOption({ label: 'Print room' });
      await maya.press(card.getByLabel('Quote the mail'));
      await see('she sees what goes to Deft, and who will see it there', async () => { await expect(card).toContainText('Text of the task'); await expect(card).toContainText('Everyone in Studio'); });
      await see('nothing is in Deft yet', () => deft.tasks.length === 0);
    }, 'a-task-from-a-mail');
    await film.step('The task is in Deft', async (see) => {
      await maya.press(card.getByRole('button', { name: /^Create task/ }));
      await see('the mail shows its task', () => expect(page.locator('.links a.chip')).toHaveText('Find the parcel of Ivo Marsh'));
      await see('Deft has it once, for Hanne', () => deft.tasks.length === 1 && deft.tasks[0]!.assignee_name === 'Hanne Vik');
    }, 'the-task-is-made');
    await film.step('The mail becomes a page', async (see) => {
      await maya.press(maya.button('Save to Knowledge', maya.bar));
      const save = page.getByRole('dialog', { name: 'Save to Knowledge' });
      await maya.fill(page.locator('#save-title'), 'When a parcel is lost');
      await save.getByLabel('Who reads it').selectOption({ label: 'Everyone in Studio, but no guests' });
      await maya.press(save.getByRole('button', { name: /^Save/ }));
      await see('the mail shows its page', () => expect(page.locator('.links a.chip')).toHaveCount(2));
      await see('Deft has it once', () => deft.pages.length === 1);
    }, 'a-page-from-a-mail');
    await film.step('Both, as Deft has them', async (see) => {
      const other = await page.context().newPage(), plain = (text: unknown) => String(text ?? '').replace(/<br>/g, '\n').replace(/<\/p>/g, '\n\n').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
      await showDeft(other, 'Deft, workspace Studio', deft.tasks.map((one) => ({ key: String(one.task_key), title: String(one.title), about: `For ${String(one.assignee_name)}, in ${String(one.project_name)}`, text: plain(one.description) })), deft.pages.map((one) => ({ title: one.title, text: one.content })));
      await film.front(other);
      await see('the task and the page have the words of the mail, and the way back to it', async () => { await expect(other.getByText(/Task PRT-1: Find the parcel/)).toBeVisible(); await expect(other.getByText('Page: When a parcel is lost')).toBeVisible(); await expect(other.getByText(/I ordered two notebooks/)).toHaveCount(2); await expect(other.getByText(new RegExp(`${it.url}/`))).toHaveCount(2); });
    }, 'both-in-deft');
    await film.step('Maya shares the mailbox with Hanne', async (see) => {
      await film.front(page);
      await maya.settings();
      await maya.press(page.getByRole('button', { name: 'Share it', exact: true }));
      await maya.press(page.getByLabel('Add somebody of your workspace'));
      await maya.type('hanne');
      await maya.press(list.getByRole('button', { name: /^Hanne/ }));
      await page.getByLabel(/^What Hanne .* may do$/).selectOption({ label: 'Read, sort and send' });
      await maya.press(page.getByRole('button', { name: /^Share it with Hanne/ }));
      await see('Hanne is in the list, with what she may do', async () => { await expect(list.getByRole('status').filter({ hasText: 'sees this mailbox now.' })).toBeVisible(); await expect(list.getByLabel(/^What Hanne .* may do$/)).toHaveValue('reply'); });
    }, 'shared');
    await film.step('Hanne has its mail at once', async (see) => {
      await see('the mail of the studio stands beside her own, without a press', async () => { await expect(hanne.row(PARCEL)).toBeInViewport(); await expect(hanne.row('The shelves for the shop')).toBeInViewport(); });
      await hanne.open(PARCEL);
      await see('she sees the task and the page too', () => expect(hers.locator('.links a.chip')).toHaveCount(2));
    }, 'hanne-sees-it', () => hers);
    await film.step('Hanne answers, and Maya sees it', async (see) => {
      await maya.press(maya.button('Close', list));
      await page.keyboard.press('Escape');
      await maya.open(PARCEL);
      await hanne.answer();
      await hanne.say('Hello Ivo,', '', 'I found it: it is at the post office in your street. They keep it until Friday.', '', 'Hanne');
      await see('Maya sees that Hanne is writing', () => expect(page.getByText(/^Hanne.* is writing a reply/)).toBeVisible());
    }, 'hanne-is-writing');
    await film.step('It goes out from the studio', async (see) => {
      await hanne.saved();
      await hanne.send();
      await see('the answer stands in the thread for both', async () => { await expect(hanne.messages).toHaveCount(2); await expect(maya.messages).toHaveCount(2); });
      await see('Ivo has it once, from the address of the studio', async () => { const all = await until(() => { const some = it.house.lies(IVO.email); return some.length && some; }, 'it did not come to Ivo', 20_000); expect(all.length).toBe(1); expect(Buffer.from(all[0]!.raw).toString('latin1')).toMatch(new RegExp(`^From: .*${HELLO.email}`, 'm')); });
    }, 'answered-from-the-studio');
    await film.step('Maya takes the mailbox back', async (see) => {
      await maya.settings();
      await maya.press(page.getByRole('button', { name: 'Change', exact: true }));
      await maya.press(page.getByRole('button', { name: /^Take Hanne/ }));
      await see('it is gone from the page of Hanne at once, and she is told', async () => { await expect(hanne.toasts).toContainText(/You do not see Studio any more/); await expect(hanne.row(PARCEL)).toHaveCount(0); await expect(hers.getByText(PARCEL)).toHaveCount(0); });
      await see('her own mail is still there', () => expect(hanne.row('The shelves for the shop')).toBeInViewport());
    }, 'taken-away-again', () => hers);
    await film.finish();
    for (const one of [page, hers]) await one.context().close();
  } finally { await it.close(); }
}));
