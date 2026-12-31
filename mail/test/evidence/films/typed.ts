import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { IVO } from '../letters.ts';
import { closes, places } from '../typed.ts';
import { showDeft } from '../window.ts';
import { DESK, enter, world } from '../world.ts';

const LUNCH = 'Lunch on Thursday', PAPER = 'Paper samples for the spring book', NOTE = 'He pays, it is his turn.', WISH = 'Say yes to the grey one, and ask for', TASK = 'Ask for the cooler grey', LINE = 'Three sheets, 120 g.', MAIL = 'The room is booked for all of us.';
const plain = (text: unknown) => String(text ?? '').replace(/<br>/g, '\n').replace(/<\/p>/g, '\n\n').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
test('nothing typed gets lost', ({ browser }) => make(new Film('33-nothing-typed-gets-lost', 'Nothing that was typed gets lost', browser), async (film) => {
  const it = await world(5930);
  it.one.deft.defty.knows = true;
  try {
    const page = await enter(browser, it.url, 'Maya', DESK), context = page.context(), hand = new Hand(page), { deft } = it.one, { note, card, title, text, line, question, leaving, hour, defty, wish } = places(page), create = card.getByRole('button', { name: /^Create task/ });
    film.hear(page);
    await expect(hand.rows.first()).toBeVisible();
    // Before the film: she has allowed Email to ask Defty.
    await hand.open(PAPER);
    await hand.press(hand.button('Ask Defty'));
    await hand.press(hand.button('Allow in Deft', defty));
    await page.getByRole('button', { name: /Allow as Maya/ }).click();
    await page.waitForURL((now) => now.origin === new URL(it.url).origin && !now.search);
    await expect(wish).toBeVisible();
    await hand.press(hand.button('Close Defty', defty));
    await film.open(hand);
    await film.step('She begins a private note', async () => {
      await hand.open(LUNCH);
      await hand.press(note);
      await hand.type(NOTE);
      await expect(note).toHaveValue(NOTE);
    });
    await film.step('The page is loaded anew before she has added it', async (see) => {
      await page.reload();
      await hand.open(LUNCH);
      await see('the note is there, beside its own mail', () => expect(note).toHaveValue(NOTE));
      await see('nobody else has it: it was never added', () => expect(page.locator('.note')).toHaveCount(0));
    }, 'the-note-is-there');
    await film.step('She begins a question to Defty, looks at another mail, and loads the page anew', async (see) => {
      await hand.open(PAPER);
      await hand.press(hand.button('Ask Defty'));
      await hand.press(wish);
      await hand.type(WISH);
      await hand.open(LUNCH);
      await page.reload();
      await hand.open(PAPER);
      await hand.press(hand.button('Ask Defty'));
      await see('her words are still there', () => expect(wish).toHaveValue(WISH));
      await see('Defty was not asked', () => deft.defty.questions.length === 0);
    }, 'the-question-is-there');
    await film.step('A task for Deft, and then the key Escape', async (see) => {
      await hand.press(hand.button('Close Defty', defty));
      await hand.press(hand.button('Make a task', hand.bar));
      await hand.fill(title, TASK);
      await card.getByLabel('Person').selectOption({ label: 'Hanne Vik' });
      await card.getByLabel('Project').selectOption({ label: 'Print room' });
      await hand.press(card.getByLabel('Quote the mail'));
      await hand.fill(text, LINE);
      await page.keyboard.press('Escape');
      await see('it asks before anything goes, and Enter keeps it', async () => { await expect(question).toBeVisible(); await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused(); });
    }, 'it-asks-first');
    await film.step('She keeps it', async (see) => {
      await hand.press(question.getByRole('button', { name: 'Keep it' }));
      await see('every word is still there', async () => { await expect(question).toHaveCount(0); await expect(title).toHaveValue(TASK); await expect(text).toHaveValue(LINE); });
    });
    const opens = closes(deft.projects, 'Print room');
    await film.step('Deft says no: that project was just closed', async (see) => {
      await hand.press(create);
      await see('it stays above its mail, and says why', async () => { await expect(line).toContainText(`“${TASK}” was not saved in Deft.`); await expect(line).toBeInViewport(); });
      await see('nothing is in Deft', () => deft.tasks.length === 0);
    }, 'deft-says-no');
    await film.step('She opens it again', async (see) => {
      opens();
      await hand.press(hand.button('Open it again', line));
      await see('everything that she typed is there', async () => { await expect(title).toHaveValue(TASK); await expect(text).toHaveValue(LINE); await expect(card.getByLabel('Person').locator('option:checked')).toHaveText(/Hanne Vik/); });
    }, 'everything-is-there');
    await film.step('Now it is in Deft, once', async (see) => {
      await hand.press(create);
      await see('the mail shows its task, and the line is gone', async () => { await expect(page.locator('.links a.chip')).toHaveText(TASK); await expect(line).toHaveCount(0); });
      const other = await context.newPage();
      await showDeft(other, 'Deft, workspace Studio', deft.tasks.map((one) => ({ key: String(one.task_key), title: String(one.title), about: `For ${String(one.assignee_name)}, in ${String(one.project_name)}`, text: plain(one.description) })), []);
      await film.front(other);
      await see('Deft has it once, with her words', async () => { await expect(other.getByText(LINE)).toBeVisible(); expect(deft.tasks).toHaveLength(1); });
    }, 'in-deft-once');
    await film.step('A mail for tomorrow, to nobody yet', async (see) => {
      await film.front(page);
      await hand.press(hand.button(/^New message/));
      await hand.press(page.getByLabel('Subject'));
      await hand.type('Thursday');
      await hand.press(hand.editor);
      await hand.type(MAIL);
      await hand.press(hand.button('Send later'));
      await hand.press(page.getByRole('button', { name: /Tomorrow morning/ }));
      await see('it says who is missing, and the hour stays', async () => { await expect(page.locator('.composer .stop')).toContainText('Add someone to send this to.'); await expect(hour).toContainText('once you press Send.'); });
    }, 'the-hour-stays');
    await film.step('She adds Ivo, and presses Send', async (see) => {
      await hand.type(IVO.email);
      await page.keyboard.press('Enter');
      await hand.send();
      await see('it goes tomorrow, and not now', async () => { await expect(hand.toasts).toContainText('Goes out'); expect(it.row<{ state: string }>('SELECT state FROM outgoing')).toEqual({ state: 'scheduled' }); });
      await see('Ivo has nothing yet', () => !it.house.lies(IVO.email).length);
    }, 'it-goes-tomorrow');
    await film.step('She signs out, and the note and the question are still open', async (see) => {
      await hand.press(hand.button(/more options/));
      await hand.choose('Sign out');
      await see('it says what would be lost, and Enter stays', async () => { await expect(leaving).toContainText('There is 1 private note that you have begun and 1 question to Defty that you have begun. If you sign out now, they are lost.'); await expect(leaving.getByRole('button', { name: 'Stay signed in' })).toBeFocused(); });
    }, 'before-she-signs-out');
    await film.finish();
    await context.close();
  } finally { await it.close(); }
}));
