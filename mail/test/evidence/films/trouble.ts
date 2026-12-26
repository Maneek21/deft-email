import { expect, test } from '@playwright/test';
import { HOST } from '../../../server/providers/imap/test/rig.ts';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, friday, INES, MAYA, NOBODY, OSCAR, studio } from '../letters.ts';
import { enter, kept, until, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', LUNCH = 'Lunch on Thursday', MOVE = 'Can we move Thursday to 14:00?', FRIDAY = 'Who comes on Friday?';
test('when things go wrong', ({ browser }) => make(new Film('5-when-things-go-wrong', 'When things go wrong', browser), async (film) => {
  const it = await world(5905, { boxes: [], letters: [...studio(), friday()] });
  try {
    const page = await enter(browser, it.url, 'Maya'), context = page.context(), hand = new Hand(page), password = page.getByLabel('Password', { exact: true }), notice = page.locator('.notice');
    const lies = (id: string) => it.house.lies(MAYA.email).find((one) => one.messageId === `${id}@made-up.example`), went = (subject: string) => it.house.went().filter((one) => Buffer.from(one.wire).toString('latin1').includes(`Subject: Re: ${subject}`)), at = (email: string, subject: string) => it.house.lies(email).filter((one) => Buffer.from(one.raw).toString('latin1').includes(`Subject: Re: ${subject}`));
    film.hear(page);
    await expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible();
    await hand.press(hand.button('Continue'));
    for (const [name, { port }] of [['Incoming mail (IMAP)', it.house.servers.imap], ['Outgoing mail (SMTP)', it.house.servers.smtp]] as const) { const door = page.getByRole('group', { name }); await hand.fill(door.getByLabel('Server'), HOST); await hand.fill(door.getByLabel('Port'), String(port)); }
    await film.open(hand);
    await film.step('A wrong password', async (see) => {
      await hand.fill(password, 'not this one');
      await hand.press(hand.button('Connect'));
      await see('she is told what is wrong, and the cursor stands where it is put right', async () => { await expect(page.getByRole('alert')).toContainText('did not accept this address and password'); await expect(password).toBeFocused(); });
      await see('nothing is connected', () => it.row<{ n: number }>('SELECT count(*) AS n FROM mailboxes')!.n === 0);
    }, 'wrong-password');
    await film.step('The right one', async (see) => {
      await hand.fill(password, it.house.password);
      await hand.press(hand.button('Connect'));
      await see('her mail is there', () => expect(hand.row(PAPER)).toBeInViewport({ timeout: 30_000 }));
      await kept(page, 8);
    }, 'right-password');
    await film.step('The line is gone', async (see) => {
      await context.setOffline(true);
      await see('the page says so, and the mail stays', async () => { await expect(notice.filter({ hasText: 'You are offline.' })).toBeVisible(); await expect(hand.row(PAPER)).toBeInViewport(); });
    }, 'offline');
    await film.step('She reads, archives and answers all the same', async (see) => {
      await hand.open(LUNCH);
      await hand.press(hand.button('Archive', hand.bar));
      await hand.open(PAPER);
      await expect(hand.words('Does that change the price?')).toBeVisible();
      await hand.answer();
      await hand.say('Hi Bea, I write from the train. You get the price tonight.');
      await expect(page.locator('.saved').first()).toHaveText('Saved on this device');
      await hand.send();
      await see('the answer waits, and says for what', () => expect(page.locator('.waits-line')).toContainText('Your reply waits to go out. It goes when you are back online.'));
      await see('nothing has reached the mail server', () => lies('lunch-1')?.place === 'inbox' && !at(BEA.email, PAPER).length);
    }, 'answered-offline');
    await film.step('The line is back', async (see) => {
      await context.setOffline(false);
      await see('the page goes on by itself', async () => { await expect(notice).toHaveCount(0, { timeout: 25_000 }); await expect(page.locator('.waits-line')).toHaveCount(0); await expect(hand.messages).toHaveCount(4); });
      await see('what was archived without a line lies in the archive of the mail server', () => until(() => lies('lunch-1')?.place === 'archive', 'it is not there', 15_000));
    }, 'back-online');
    await film.step('One of three people is refused', async (see) => {
      await hand.open(FRIDAY);
      await hand.answer(true);
      await hand.say('I come too.');
      await hand.saved();
      await hand.send();
      await see('she is told who did not get it, and why', async () => { await expect(hand.messages.last().locator('.notice')).toContainText(`${NOBODY.email} did not get it. Everyone else has it.`, { timeout: 25_000 }); await expect(hand.messages.last().getByRole('list', { name: 'Who got it' })).toContainText('There is no such person here'); });
      await see('the two others have it once', () => until(() => at(BEA.email, FRIDAY).length === 1 && went(FRIDAY).filter((one) => one.to.includes(OSCAR.email)).length === 1, 'they do not have it', 15_000));
      await see('the answer from the train has come to Bea once', () => at(BEA.email, PAPER).length === 1);
    }, 'one-refused');
    const inbox = async () => (await it.ask('threads', { in: { where: 'inbox' } })).total as number, before = await inbox();
    await film.step('The mailbox gets another password', async (see) => {
      await it.house.change(MAYA.email, 'a new one');
      await see('the page says that it must sign in again', async () => { await expect(notice.filter({ hasText: 'is signed out.' })).toBeVisible({ timeout: 30_000 }); await expect(notice.getByRole('button', { name: 'Sign in again' })).toBeVisible(); });
    }, 'signed-out');
    await film.step('Sign in again', async (see) => {
      await hand.press(notice.getByRole('button', { name: 'Sign in again' }));
      await hand.fill(password, 'a new one');
      await hand.press(hand.button('Sign in'));
      await see('it is connected again, and nothing is missing', async () => { await expect(hand.toasts).toContainText('is connected again.', { timeout: 20_000 }); await expect(notice.filter({ hasText: 'is signed out.' })).toHaveCount(0); await expect(hand.row(PAPER)).toBeInViewport(); expect(await inbox()).toBe(before); });
    }, 'signed-in-again');
    let back = () => {}, started = Promise.resolve();
    await film.step('The server stops in the middle of a sentence', async (see) => {
      await hand.open(MOVE);
      await hand.answer();
      await hand.say('Hello Ines, 14:00 is');
      await hand.saved();
      started = it.one.restart(() => new Promise<void>((go) => { back = go; }));
      await hand.type(' fine for me.');
      await see('she writes on, and the page says that Email does not answer', async () => { await expect(notice.filter({ hasText: 'Email does not answer.' })).toBeVisible(); await expect(hand.editor).toHaveText('Hello Ines, 14:00 is fine for me.'); });
      await see('every word is kept on this device', () => expect(page.locator('.saved').first()).toHaveText('Saved on this device'));
    }, 'server-off');
    await film.step('It is started anew, and the answer goes', async (see) => {
      back();
      await started;
      await expect(notice).toHaveCount(0, { timeout: 25_000 });
      await hand.saved();
      await see('no word is lost', () => expect(hand.editor).toHaveText('Hello Ines, 14:00 is fine for me.'));
      await hand.send();
      await see('the mail server of Ines took it once, with the whole sentence', () => until(() => { const all = went(MOVE); return all.length === 1 && all[0]!.to.includes(INES.email) && Buffer.from(all[0]!.wire).toString('latin1').replace(/=\r?\n/g, '').includes('14:00 is fine for me.'); }, 'it did not go', 25_000));
      await see('it stands in the thread', () => expect(hand.messages).toHaveCount(2));
    }, 'server-back');
    await film.finish();
    await context.close();
  } finally { await it.close(); }
}));
