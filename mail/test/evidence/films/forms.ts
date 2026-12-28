import { expect, test } from '@playwright/test';
import { otherClient } from '../../../server/providers/imap/test/other.ts';
import type { Mail } from '../../../server/providers/imap/test/rig.ts';
import { Film, make } from '../film.ts';
import { again, ends, LINE, news } from '../forms.ts';
import { Hand } from '../hand.ts';
import { MAYA } from '../letters.ts';
import { places } from '../typed.ts';
import { showDeft } from '../window.ts';
import { DESK, enter, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', TRIP = 'Your trip on Friday', TASK = 'Ask for the cooler grey', SHEETS = 'Three sheets, 120 g.', TICKET = 'Print the ticket for Friday', SIGNS = 'Maya Lindqvist, on Fridays from home', SAYS = 'Bea needs 1,200 copies now, not 900. She asks whether that changes the price.';
const plain = (text: unknown) => String(text ?? '').replace(/<br>/g, '\n').replace(/<\/p>/g, '\n\n').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
test('forms stay when the sign-in runs out', ({ browser }) => make(new Film('36-forms-stay', 'A form stays when the sign-in runs out', browser), async (film) => {
  const it = await world(5936);
  it.one.deft.defty.knows = true;
  it.one.deft.defty.answer = SAYS;
  try {
    const page = await enter(browser, it.url, 'Maya', DESK), context = page.context(), hand = new Hand(page), { deft } = it.one, { card, title, text, defty, wish } = places(page), create = card.getByRole('button', { name: /^Create task/ });
    const locked = page.getByRole('heading', { name: 'Welcome back, Maya' }), box = page.locator('.set-box').first(), signature = box.getByRole('textbox', { name: 'Signature' }), save = box.locator('.set-signature').getByRole('button', { name: 'Save' }), answer = defty.getByText(SAYS);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: it.url });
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
    await film.step('She makes a task out of a mail', async (see) => {
      await hand.press(hand.button('Make a task', hand.bar));
      await hand.fill(title, TASK);
      await card.getByLabel('Person').selectOption({ label: 'Hanne Vik' });
      await card.getByLabel('Project').selectOption({ label: 'Print room' });
      await hand.press(card.getByLabel('Quote the mail'));
      await hand.fill(text, SHEETS);
      await see('it is not in Deft yet', () => deft.tasks.length === 0);
    });
    await film.step('She presses “Create task”, and her sign-in has run out', async (see) => {
      ends(it);
      await hand.press(create);
      await see('her mail is locked until she signs in', () => expect(locked).toBeVisible());
      await see('the task was not made', () => deft.tasks.length === 0);
    }, 'the-sign-in-has-run-out');
    await film.step('She signs in again', async (see) => {
      await again(hand, it.url);
      await see('it says that what she was typing is here', () => expect(hand.toasts).toContainText(LINE));
      await see('every word and every choice of the task is there', async () => { await expect(title).toHaveValue(TASK); await expect(text).toHaveValue(SHEETS); await expect(card.getByLabel('Person').locator('option:checked')).toHaveText(/Hanne Vik/); await expect(card.getByLabel('Project').locator('option:checked')).toHaveText(/Print room/); });
      await see('nothing was made by itself', () => deft.tasks.length === 0);
    }, 'the-task-is-there-again');
    await film.step('Now it is in Deft, once', async (see) => {
      await hand.press(create);
      await see('the mail shows its task', () => expect(page.locator('.links a.chip')).toHaveText(TASK));
      const other = await context.newPage();
      await showDeft(other, 'Deft, workspace Studio', deft.tasks.map((one) => ({ key: String(one.task_key), title: String(one.title), about: `For ${String(one.assignee_name)}, in ${String(one.project_name)}`, text: plain(one.description) })), []);
      await film.front(other);
      await see('Deft has it once, with her words', async () => { await expect(other.getByText(SHEETS)).toBeVisible(); expect(deft.tasks).toHaveLength(1); });
    }, 'in-deft-once');
    await film.step('A signature, and again the sign-in runs out', async (see) => {
      await film.front(page);
      await hand.settings();
      // The only mailbox stands open by itself.
      await expect(signature).toBeVisible();
      await hand.press(signature);
      await hand.type(SIGNS);
      ends(it);
      await hand.press(save);
      await see('her mail is locked', () => expect(locked).toBeVisible());
      await see('it says that her words are kept', () => expect(page.getByText('1 thing you wrote or changed is kept on this device')).toBeVisible());
    });
    await film.step('She signs in', async (see) => {
      await again(hand, it.url);
      await see('the settings are open at the same place, with her words and the cursor in them', async () => { await expect(signature).toHaveText(SIGNS); await expect(signature).toBeFocused(); await expect(signature).toBeInViewport(); });
      await see('it is not saved yet', () => expect(save).toBeEnabled());
    }, 'the-signature-is-there-again');
    await film.step('She saves it', async (see) => {
      await hand.press(save);
      await see('now it is saved', async () => { await expect(hand.toasts).toContainText('Saved.'); expect(it.row<{ signature: string }>('SELECT signature FROM mailboxes WHERE id = ?', it.id.studio)!.signature).toContain(SIGNS); });
    });
    await film.step('She begins a task for another mail', async (see) => {
      await page.goto(it.url);
      await hand.open(TRIP);
      await hand.press(hand.button('Make a task', hand.bar));
      await hand.fill(title, TICKET);
      await see('it is not made yet', () => deft.tasks.length === 1);
    });
    await film.step('The sign-in runs out, and another program deletes that mail', async (see) => {
      ends(it);
      const line = await otherClient({ imaps: it.house.servers.imap.port, user: MAYA.email, password: it.house.password } as Mail);
      try { await line.mailboxOpen('INBOX'); await line.messageDelete({ subject: TRIP }); } finally { await line.logout(); }
      await see('it lies no more on the mail server', () => !it.house.lies(MAYA.email).some((one) => Buffer.from(one.raw).toString('latin1').includes(`Subject: ${TRIP}`)));
      await see('her mail is locked', () => expect(locked).toBeVisible({ timeout: 40_000 }));
      await see('it says that her words are kept', () => expect(page.getByText('1 thing you wrote or changed is kept on this device')).toBeVisible());
    });
    await film.step('She signs in: that mail is gone, her words are not', async (see) => {
      await again(hand, it.url);
      await see('it says why there is no form for them', async () => { await expect(news(page)).toContainText('What you were typing is kept.'); await expect(news(page)).toContainText('its mail is not here any more.'); await expect(hand.row(TRIP)).toHaveCount(0); });
      await hand.press(hand.button('Copy it', news(page)));
      await see('one press copies them', async () => { await expect(hand.button('Copied', news(page))).toBeVisible(); expect(await page.evaluate('navigator.clipboard.readText()')).toContain(TICKET); });
    }, 'its-mail-is-gone');
    await film.step('A question to Defty', async (see) => {
      await hand.open(PAPER);
      await hand.press(hand.button('Ask Defty'));
      await hand.press(wish);
      await hand.type('What does Bea want now?');
      await hand.press(hand.button('Ask', defty));
      await see('Defty answers', () => expect(answer).toBeVisible());
    }, 'defty-answers');
    await film.step('She closes it, and opens it again', async (see) => {
      await hand.press(hand.button('Close Defty', defty));
      await expect(defty).toHaveCount(0);
      await page.waitForTimeout(700);
      await hand.press(hand.button('Ask Defty'));
      await see('the answer is still there', () => expect(answer).toBeVisible());
      await see('Defty was asked once', () => deft.defty.questions.length === 1);
    }, 'the-answer-is-still-there');
    await film.finish();
    await context.close();
  } finally { await it.close(); }
}));
