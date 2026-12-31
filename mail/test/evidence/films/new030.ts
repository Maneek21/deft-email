import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { INES } from '../letters.ts';
import { DESK, enter, until, world } from '../world.ts';

const MOVE = 'Can we move Thursday to 14:00?', ASKS = 'Would 14:00 work for the review instead?';
const PLACE = `(() => {
  const frame = [...document.querySelectorAll('.mail-frame')].at(-1), inside = frame?.contentDocument;
  if (!inside?.body) return null;
  const walk = inside.createTreeWalker(inside.body, 4);
  for (let one = walk.nextNode(); one; one = walk.nextNode()) {
    const from = one.data.indexOf('${ASKS}');
    if (from < 0) continue;
    const range = inside.createRange();
    range.setStart(one, from); range.setEnd(one, from + ${ASKS.length});
    const words = range.getClientRects()[0], box = frame.getBoundingClientRect();
    return words && box.height > words.bottom ? { x: box.x + words.x + words.width / 2, y: box.y + words.y + words.height / 2 } : null;
  }
  return null;
})()`;
test('a mail becomes a task and an event', ({ browser }) => make(new Film('40-a-mail-becomes-a-task-and-an-event', 'A mail becomes a task and an event', browser), async (film) => {
  const it = await world(5940);
  try {
    const page = await enter(browser, it.url, 'Maya', DESK), hand = new Hand(page), { deft } = it.one, links = page.locator('.thread .links a.chip');
    const card = page.getByRole('dialog', { name: 'New task' }), text = card.getByRole('textbox', { name: 'Text of the task' }), event = page.getByRole('dialog', { name: 'New event' });
    film.hear(page);
    await expect(hand.row(MOVE)).toBeVisible();
    await film.open(hand);
    await film.step('She marks a line in a mail', async (see) => {
      await hand.open(MOVE);
      // Looked up from the page: the frame of a mail lets no script run, also none of the tool that films.
      let at: { x: number; y: number } | null = null;
      await expect.poll(async () => (at = await page.evaluate<{ x: number; y: number } | null>(PLACE)) !== null).toBe(true);
      await hand.screen?.point(at!.x, at!.y);
      await page.mouse.move(at!.x, at!.y);
      await page.mouse.click(at!.x, at!.y, { clickCount: 3 });
      await see('the line is marked', async () => { expect(await page.evaluate("[...document.querySelectorAll('.mail-frame')].at(-1).contentDocument.getSelection().toString()")).toContain(ASKS); });
    }, 'a-marked-line');
    await film.step('Task: the marked line stands in it already', async (see) => {
      await hand.press(hand.button('Make a task', hand.bar));
      await see('the card has the line, and says who wrote it', async () => { await expect(text).toHaveValue(new RegExp(`^${INES.name} wrote on [^]*${ASKS.replace('?', '\\?')}`)); });
      await see('nothing is in Deft yet', () => deft.tasks.length === 0);
    }, 'the-line-in-the-task');
    await film.step('Ctrl and Enter: the task is in Deft', async (see) => {
      await hand.press(text);
      await page.keyboard.press('Control+Enter');
      await see('the mail shows its task', () => expect(links).toHaveCount(1));
      await see('Deft has it once, with the line in it', () => deft.tasks.length === 1 && String(deft.tasks[0]!.description).includes('Would 14:00 work'));
    }, 'the-task-is-made');
    await film.step('Event has a button of its own, beside Task', async (see) => {
      await hand.press(hand.button('Make an event', hand.bar));
      await see('the card has the subject of the mail', () => expect(event.locator('#event-title')).toHaveValue(/Thursday/));
    }, 'an-event-from-a-mail');
    await film.step('She allows Email to write into her calendar', async (see) => {
      await hand.press(hand.button('Allow in Deft', event));
      await hand.press(page.getByRole('button', { name: /Allow as Maya/ }));
      await see('the card is there again as it was', () => expect(event.locator('#event-title')).toHaveValue(/Thursday/));
    }, 'the-card-is-back');
    await film.step('The event is in Deft', async (see) => {
      await hand.press(event.getByRole('button', { name: /^(Save|Create|Make)/ }).last());
      await see('the mail shows its task and its event', () => expect(links).toHaveCount(2));
      await see('Deft has it once', () => deft.events.length === 1);
    }, 'the-event-is-made');
    await film.step('She answers. Send is the one button that sends now', async (see) => {
      await hand.answer();
      await hand.say('Hi Ines,', '', '14:00 is fine.', '', 'Maya');
      await hand.saved();
      await see('nothing there sends and files away in one press', async () => { await expect(hand.button('Send', hand.composer)).toHaveCount(1); await expect(hand.composer.getByRole('button', { name: /archive/i })).toHaveCount(0); });
    }, 'one-send');
    await film.step('She sends it', async (see) => {
      await hand.send();
      await see('it stands in the thread, and the thread stays open', async () => { await expect(hand.messages).toHaveCount(2); await expect(hand.thread).toHaveAttribute('aria-label', MOVE); });
      const [went] = await until(() => { const all = it.house.went(); return all.length ? all : null; }, 'the answer did not leave', 40_000);
      await see('another mail server got it, once', () => { expect(went!.to).toEqual([INES.email]); expect(it.house.went()).toHaveLength(1); });
    }, 'sent');
    await film.finish();
  } finally { await it.close(); }
}));
