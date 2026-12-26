import { expect, test, type Page } from '@playwright/test';
import { computerWith, putTogether, root, world as outside } from '../../../scripts/test/computer.ts';
import { HOST } from '../../../server/providers/imap/test/rig.ts';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, MAYA, studio } from '../letters.ts';
import { showMail, showWindow } from '../window.ts';
import { DESK, mailHouse, until } from '../world.ts';

const RE = 'Re: Paper samples for the spring book', PAPER = 'Paper samples for the spring book';
test('first run', ({ browser }) => make(new Film('1-first-run', 'First run', browser), async (film) => {
  const around = await outside(), house = await mailHouse();
  let stop = async () => {};
  try {
    await house.deliver(MAYA.email, studio(), ['Archive', 'Sent', 'Clients']);
    const computer = await computerWith(around, await putTogether(around, { built: true }), 'maya', 'new'), context = await browser.newContext(DESK), page = await context.newPage(), hand = new Hand(page);
    film.hear(page);
    await showWindow(page, '', '');
    await film.open(hand);
    let program!: ReturnType<typeof computer.start>, address = '';
    await film.step('Start Email', async (see) => {
      await showWindow(page, 'sh start.sh', '');
      program = computer.start(root);
      stop = async () => { program.type('q'); await program.ended; };
      await see('the window says where Email is', async () => { address = (await program.shows(/open this one yourself: (\S+)/))[1]!; });
      await showWindow(page, 'sh start.sh', program.said().trimEnd());
      // There is something to read.
      await page.waitForTimeout(1500);
    }, 'start-email');
    await film.step('Say where your Deft is', async (see) => {
      await page.goto(address);
      await hand.fill(page.getByLabel('Address of your Deft'), around.deft.url);
      await hand.press(hand.button('Continue'));
      await see('Email knows its Deft and asks for the sign-in', () => expect(hand.button('Sign in with Deft')).toBeVisible({ timeout: 30_000 }));
    }, 'sign-in');
    await film.step('Sign in with Deft', async (see) => {
      await hand.press(hand.button('Sign in with Deft'));
      await expect(hand.button(/Allow as Maya/)).toBeVisible();
      // Long enough to see that Deft asks, and for what.
      await page.waitForTimeout(1500);
      await hand.press(hand.button(/Allow as Maya/));
      await see('she is let in, and asked for her mailbox', () => expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible());
    }, 'bring-in-your-mail');
    await film.step('Type the mail servers and the password', async (see) => {
      await hand.press(hand.button('Continue'));
      for (const [name, { port }] of [['Incoming mail (IMAP)', house.servers.imap], ['Outgoing mail (SMTP)', house.servers.smtp]] as const) {
        const door = page.getByRole('group', { name });
        await hand.fill(door.getByLabel('Server'), HOST);
        await hand.fill(door.getByLabel('Port'), String(port));
      }
      await hand.fill(page.getByLabel('Password', { exact: true }), house.password);
      await see('the address and both servers stand there, and the password cannot be read', async () => {
        await expect(page.getByText(MAYA.email)).toBeVisible();
        await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'password');
      });
    }, 'connect-a-mailbox');
    await film.step('Connect: the list fills', async (see) => {
      await hand.press(hand.button('Connect'));
      await see('the newest mail is there, in its groups', async () => { await expect(hand.row(PAPER)).toBeInViewport({ timeout: 30_000 }); await expect(page.getByRole('button', { name: /^Needs you/ })).toBeVisible(); });
      await see('as many threads are in it as in the inbox on the mail server', async () => {
        const there = new Set(studio().filter((one) => one.folder === 'INBOX' || !one.folder).map((one) => one.subject.replace(/^Re: /, ''))).size;
        await expect(page.getByText(/^Checked \d/)).toBeVisible();
        await expect.poll(async () => (await page.locator('.group-count').allTextContents()).reduce((sum, one) => sum + Number.parseInt(one, 10), 0)).toBe(there);
      });
    }, 'the-list-is-filled');
    await film.step('Open the first mail to answer', async (see) => {
      await hand.open(PAPER);
      await see('its words are there', () => expect(hand.words('Does that change the price?')).toBeVisible());
    }, 'the-first-mail');
    await film.step('Answer it', async (see) => {
      await hand.answer();
      await hand.say('Hi Bea,', '', 'Yes, but only a little. I send you the new price today.', '', 'Maya');
      await hand.saved();
      await see('every word is saved', () => expect(hand.editor).toContainText('I send you the new price today.'));
    }, 'the-first-answer');
    await film.step('Send it', async (see) => {
      await hand.send();
      await see('there is time to take it back', () => expect(hand.toasts).toContainText(/Sending in \d+ s/));
    });
    await film.step('It has gone', async (see) => {
      await see('Email says that it was sent', () => expect(hand.toasts).toContainText('Sent.', { timeout: 25_000 }));
      await see('the answer stands in the thread', () => expect(hand.messages).toHaveCount(4));
      await see('the mail server has it in Sent', () => until(() => house.lies(MAYA.email).some((one) => one.place === 'sent' && one.raw.toString().includes(`Subject: ${RE}`)), 'it is not in Sent'));
    }, 'the-answer-went');
    await film.step('The same mail in the mailbox of Bea', async (see) => {
      const other: Page = await context.newPage(), there = await until(() => house.lies(BEA.email).find((one) => one.raw.toString().includes(RE)), 'it did not come to Bea', 20_000);
      await showMail(other, `The mailbox ${BEA.email}`, there.raw);
      await film.front(other);
      await see('Bea has it, word for word, from Maya', async () => { await expect(other.getByText('I send you the new price today.')).toBeVisible(); await expect(other.getByText(`${MAYA.name} <${MAYA.email}>`)).toBeVisible(); });
      await see('Bea has it once', () => house.lies(BEA.email).length === 1);
    }, 'the-same-mail-at-bea');
    await film.finish();
    await context.close();
  } finally { await stop(); await house.close(); await around.stop(); }
}));
