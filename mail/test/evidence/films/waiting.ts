import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, MAYA } from '../letters.ts';
import { enter, kept, later, until, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', RUNS = 'SELECT count(*) AS n FROM reminders WHERE since IS NOT NULL AND back_at IS NULL';
test('waiting for an answer', ({ browser }) => make(new Film('16-if-nobody-answers', 'If nobody answers', browser), async (film) => {
  const it = await world(5916);
  try {
    const page = await enter(browser, it.url, 'Maya'), hand = new Hand(page), chip = page.locator('.wait-chip'), running = () => it.row<{ n: number }>(RUNS)!.n;
    const bea = (id: string, subject: string, text: string, headers = {}) => it.house.deliver(MAYA.email, [{ id, from: BEA, subject, text, at: Date.now() + it.one.clock.ahead, answers: ['paper-1', 'paper-2', 'paper-3'], unread: true, headers }]);
    film.hear(page);
    await expect(hand.row(PAPER)).toBeVisible();
    await kept(page, 8);
    await film.open(hand);
    await film.step('An answer, and the bell beside Send', async (see) => {
      await hand.open(PAPER);
      await hand.answer();
      await hand.say('Hi Bea,', '', 'Yes: 4.10 for each instead of 4.60. Shall I order the paper for 1,200?', '', 'Maya');
      await hand.press(hand.button('Remind me if nobody answers', hand.composer));
      await see('three days are offered, and any other time', async () => { const menu = page.getByRole('dialog', { name: 'Remind me if nobody answers' }); for (const name of [/^Tomorrow morning/, /^In three days/, /^Next week/]) await expect(menu.getByRole('button', { name })).toBeVisible(); await expect(menu.getByLabel('Another time')).toBeVisible(); });
    }, 'the-bell');
    await film.step('In three days', async (see) => {
      await hand.press(page.getByRole('dialog', { name: 'Remind me if nobody answers' }).getByRole('button', { name: /^In three days/ }));
      await see('the answer says when she is reminded', () => expect(page.locator('.remind-line')).toContainText('Reminds you three days after it goes, if nobody answers.'));
      await hand.saved();
    }, 'reminder-chosen');
    await film.step('It goes out', async (see) => {
      await hand.send();
      await see('Bea has it once', () => until(() => it.house.lies(BEA.email).length === 1, 'it did not come to Bea', 20_000));
      await see('the thread says when she is reminded', () => expect(chip).toHaveText(/^Reminds you .+, if nobody answers$/));
    }, 'the-thread-waits');
    await film.step('Out of the inbox, and not forgotten', async (see) => {
      await hand.press(hand.button('Archive', hand.bar));
      await see('it has left the inbox', () => expect(hand.row(PAPER)).toHaveCount(0));
      await hand.goTo('Waiting');
      await see('it stands under Waiting, with its day', () => expect(hand.row(PAPER)).toContainText(/Reminds you/));
    }, 'waiting');
    await film.step('Three days later (the clocks are set ahead)', async (see) => {
      await hand.goTo('Inbox');
      await see('until then it is not in the inbox', () => expect(hand.row(PAPER)).toHaveCount(0));
      await later(it, page, 3 * 86_400_000);
      it.one.deps.inside.emit('check', it.id.studio);
      await see('it is back at the top of the inbox, and says why', async () => { await expect(hand.rows.first()).toContainText('Nobody has answered since', { timeout: 30_000 }); await expect(hand.rows.first()).toContainText(PAPER); });
    }, 'back-at-the-top');
    await film.step('She waits for another week', async (see) => {
      await hand.open(PAPER);
      await see('the open thread says the same', () => expect(chip).toContainText('Nobody has answered since'));
      await hand.press(chip);
      await hand.press(page.getByRole('dialog', { name: 'Remind me if nobody answers' }).getByRole('button', { name: /^Next week/ }));
      await see('she is told the new day', () => expect(hand.toasts).toContainText('If nobody answers, you are reminded'));
      await see('the server has it', () => until(() => running() === 1));
    }, 'another-week');
    await film.step('An automatic reply is no answer', async (see) => {
      await hand.goTo('Waiting');
      await hand.open(PAPER);
      await bea('away-1', `Automatic reply: ${PAPER}`, 'I am away until Monday, and read no mail until then.\n\nBea', { 'Auto-Submitted': 'auto-replied' });
      await see('it has come', () => expect(hand.words('I am away until Monday')).toBeVisible());
      await see('and she still waits', async () => { await expect(chip).toHaveText(/^Reminds you .+, if nobody answers$/); expect(running()).toBe(1); });
    }, 'automatic-reply');
    await film.step('Bea answers', async (see) => {
      await bea('paper-9', `Re: ${PAPER}`, 'Hi Maya,\n\nyes, please order it. 1,200 it is.\n\nBea');
      await see('her answer is there', () => expect(hand.words('1,200 it is.')).toBeVisible());
      await see('nobody waits any more', async () => { await expect(chip).toHaveCount(0); await until(() => running() === 0); });
    }, 'bea-has-answered');
    await film.step('Another week later nothing comes', async (see) => {
      await later(it, page, 8 * 86_400_000);
      it.one.deps.inside.emit('check', it.id.studio);
      await hand.goTo('Waiting');
      await see('nothing waits', () => expect(page.getByText('You are not waiting for an answer')).toBeVisible());
      await hand.goTo('Inbox');
      await see('the answer lies in the inbox like any other mail', async () => { await expect(hand.row(PAPER)).toBeVisible(); await expect(page.getByText('has answered since')).toHaveCount(0); });
    }, 'nothing-more');
    await film.finish();
    await page.context().close();
  } finally { await it.close(); }
}));
