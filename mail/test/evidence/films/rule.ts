import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { INES, MAYA, OSCAR, pdf, studio, type File, type Letter } from '../letters.ts';
import { showLies } from '../window.ts';
import { DESK, signIn, until, world } from '../world.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR, PETRA = { name: 'Petra Holm', email: 'petra@harbourprint.example' }, OFFICE = { name: 'Harbour Print', email: 'office@harbourprint.example' }, PARCELS = { name: 'Quick Parcel', email: 'no-reply@quickparcel.example' };
const PROOF = 'Proof of the cover', CALENDAR = 'Proof of the calendar', POSTER = 'Proof of the poster', ALWAYS = 'Always do this with such mail';
const file = (name: string): File => ({ name: `${name}.pdf`, type: 'application/pdf', bytes: pdf('Harbour Print', name) });
/** What the printer has written in the last weeks: three people, some of it with a file, some of that a proof. */
const PRINTER: Letter[] = [
  { id: 'invitation-1', from: OSCAR, subject: 'Proof of the invitation', text: 'Hi Maya,\n\nHere is the proof of the invitation.\n\nOscar', at: Date.now() - 12 * DAY, folder: 'Archive', files: [file('Proof of the invitation')] },
  { id: 'colours-1', from: PETRA, subject: 'Colours for the shop bags', text: 'Hello Maya,\n\nI have put the colours into one sheet.\n\nPetra', at: Date.now() - 5 * DAY, folder: 'Archive', files: [file('Colours')] },
  { id: 'notebook-1', from: PETRA, subject: 'Second proof of the notebook', text: 'Hello Maya,\n\nThe line is straight now.\n\nPetra', at: Date.now() - 9 * DAY, folder: 'Archive', files: [file('Second proof of the notebook')] },
  { id: 'bill-1', from: OFFICE, subject: 'Invoice 318', text: 'Dear Maya,\n\nyour invoice for December is attached.\n\nHarbour Print', at: Date.now() - 2 * DAY, folder: 'Archive', files: [file('Invoice 318')] },
  { id: 'closed-1', from: OFFICE, subject: 'Open until the 30th', text: 'Dear Maya,\n\nwe print until the 30th of December.\n\nHarbour Print', at: Date.now() - 7 * DAY, folder: 'Archive' },
  { id: 'cal-1', from: OSCAR, subject: CALENDAR, text: 'Hi Maya,\n\nThe calendar is set. Shall I make a proof of it?\n\nOscar', at: Date.now() - 26 * HOUR },
  { id: 'cal-2', from: MAYA, to: [OSCAR], subject: `Re: ${CALENDAR}`, text: 'Hi Oscar,\n\nyes, please. When do we get it?\n\nMaya', at: Date.now() - 25 * HOUR, answers: ['cal-1'], folder: 'Sent' },
];
test('a rule by hand', ({ browser }) => make(new Film('27-a-rule-by-hand', 'A rule by hand', browser), async (film) => {
  const letters = [...studio().filter((one) => !/^(cover|walk|bags|type|library|fair|trip|invoice|sheet)-/.test(one.id) && !(one.id.startsWith('before-') && one.folder === 'INBOX')), ...PRINTER], it = await world(5924, { letters });
  try {
    // Two rules are there from before. The newest one stands on top.
    const made = (from: { name: string; email: string }, then: object) => it.ask('newRule', { params: { id: it.id.studio }, in: { key: crypto.randomUUID(), when: { from }, then } }), clients = (await it.ask('me')).labels.find((one: { name: string; mailbox: string }) => one.name === 'Clients') as { id: string };
    await made(PARCELS, { place: 'out' });
    await made(INES, { label: clients.id });
    const context = await browser.newContext(DESK), page = await signIn(await context.newPage(), it.url, 'Maya'), hand = new Hand(page), other = await context.newPage();
    const says = page.locator('.rule-says'), fits = page.locator('.rule-fits [role="status"]'), kept = page.locator('.kept-rule'), sentences = page.locator('.kept-rule > p:first-child'), word = (what: string) => says.getByRole('button', { name: new RegExp(`^${what}: `) });
    const at = (id: string) => { const one = it.house.lies(MAYA.email).find((mail) => mail.messageId === `${id}@made-up.example`); return one && (one.labels[0] ?? one.place); };
    /** How many of the mails of this film fit, counted here and not by Email. */
    const printers = letters.filter((one) => one.from.email.endsWith('@harbourprint.example') && one.at > Date.now() - 91 * DAY), counts = [printers.filter((one) => one.from.email === OSCAR.email), printers, printers.filter((one) => one.files), printers.filter((one) => one.files && /proof/i.test(one.subject))].map((some) => some.length);
    const fit = async (n: number) => { await expect(fits).toContainText(`${n} mails of the last three months fit`); await page.waitForTimeout(700); };
    const FILED = 'Mail from everybody at harbourprint.example with a file and “proof” in the subject goes to the folder Suppliers and leaves the inbox.', LEAVES = 'Mail from Quick Parcel leaves the inbox.', FOR_INES = 'Mail from Ines Duarte goes to the folder Clients and leaves the inbox.';
    film.hear(page);
    await expect(hand.row(PROOF)).toBeVisible();
    await page.bringToFront();
    film.aside = 'Two other rules are there from before';
    await film.open(hand);
    await film.step('A rule begins with a mail: “Always do this with such mail”', async (see) => {
      await hand.open(PROOF);
      await hand.more(ALWAYS);
      await see('the sentence begins with who wrote it', () => expect(says).toHaveText('Mail from Oscar Lind leaves the inbox.'));
      await see(`${counts[0]} mails of Oscar fit`, () => fit(counts[0]!));
    }, 'begins-with-a-mail');
    await film.step('Not only Oscar: everybody at this firm', async (see) => {
      await hand.press(word('Whose mail'));
      await hand.choose('Everybody at harbourprint.example');
      await see('the word has changed', () => expect(says).toHaveText('Mail from everybody at harbourprint.example leaves the inbox.'));
      await see(`${counts[1]} mails fit now`, () => fit(counts[1]!));
    }, 'everybody-at-the-firm');
    await film.step('Only mail with a file', async (see) => {
      await hand.press(hand.button('Only some of it'));
      await hand.choose('With a file');
      await see('the sentence says it', () => expect(says).toHaveText('Mail from everybody at harbourprint.example with a file leaves the inbox.'));
      await see(`${counts[2]} mails fit now`, () => fit(counts[2]!));
    }, 'with-a-file');
    await film.step('Only with this word in the subject', async (see) => {
      await hand.press(hand.button('Only some of it'));
      await hand.choose('With words in the subject');
      await hand.type('proof');
      await page.waitForTimeout(300);
      await page.keyboard.press('Enter');
      await see('the sentence says it', () => expect(says).toHaveText('Mail from everybody at harbourprint.example with a file and “proof” in the subject leaves the inbox.'));
      await see(`${counts[3]} mails fit now`, () => fit(counts[3]!));
    }, 'with-a-word-in-the-subject');
    await film.step('And it goes into a folder', async (see) => {
      await hand.press(hand.button('Do more with it'));
      await hand.choose('Put it into a folder');
      await hand.choose('Suppliers');
      await see('the whole rule is one sentence', () => expect(says).toHaveText(FILED));
      await page.waitForTimeout(1500);
    }, 'into-a-folder');
    film.aside = 'Settings, Rules';
    await film.step('In the settings all rules stand in their order', async (see) => {
      await hand.press(hand.button('Always do this'));
      await expect(hand.toasts).toContainText('New mail like this is filed from now on.');
      await hand.settings();
      await hand.down('Rules');
      await see('the new one stands on top, above the two from before', () => expect(sentences).toHaveText([FILED, FOR_INES, LEAVES]));
      await page.waitForTimeout(800);
    }, 'in-the-settings');
    await film.step('The upper one wins, so she puts one above another', async (see) => {
      await hand.press(hand.button('Move this rule up').last());
      await see('the one for parcels is the second now', async () => { await expect(sentences).toHaveText([FILED, LEAVES, FOR_INES]); await expect(hand.toasts).toContainText('The rule moved up.'); });
    }, 'one-above-another');
    await film.step('She changes one: parcels are marked read too', async (see) => {
      await hand.press(hand.button('Change this rule').nth(1));
      await hand.press(hand.button('Do more with it'));
      await hand.choose('Mark it read');
      await page.waitForTimeout(700);
      await hand.press(hand.button('Save', page.getByRole('dialog', { name: 'Change the rule' })));
      await see('the sentence in the settings has changed', () => expect(sentences).toHaveText([FILED, 'Mail from Quick Parcel leaves the inbox and is marked read.', FOR_INES]));
    }, 'one-is-changed');
    await film.step('She removes one', async (see) => {
      await hand.press(hand.button('Remove this rule').nth(1));
      await see('it is gone, and there is a way back', async () => { await expect(sentences).toHaveText([FILED, FOR_INES]); await expect(hand.toasts).toContainText('The rule is removed.'); });
    }, 'one-is-removed');
    await film.step('Undo brings it back to its place', async (see) => {
      await hand.undo();
      await see('it stands where it stood', () => expect(sentences).toHaveText([FILED, 'Mail from Quick Parcel leaves the inbox and is marked read.', FOR_INES]));
    }, 'it-is-back');
    film.aside = 'Labels and folders';
    await film.step('The folder of a rule is deleted', async (see) => {
      const folders = page.getByRole('dialog', { name: 'Labels and folders' });
      await hand.press(hand.button('All places, mailboxes and labels'));
      await hand.press(hand.button('Change labels and folders'));
      await hand.press(folders.getByRole('button', { name: 'Delete Clients' }));
      await page.waitForTimeout(700);
      await hand.press(folders.getByRole('button', { name: 'Delete', exact: true }));
      await see('Clients is gone', async () => { await expect(hand.toasts).toContainText('The folder Clients is deleted.'); await expect(folders.getByRole('button', { name: 'Delete Clients' })).toHaveCount(0); });
      await hand.press(folders.getByRole('button', { name: 'Close' }));
    });
    film.aside = 'Settings, Rules';
    await film.step('The settings were open all the time: what the rule says now', async (see) => {
      await see('it says at once that its folder is not there any more', () => expect(kept.last()).toContainText('Clients is not there any more', { timeout: 4000 }));
    });
    await film.step('The settings, opened anew: the rule says what is wrong with it', async (see) => {
      await hand.press(hand.button('Close the settings'));
      await hand.settings();
      await hand.down('Rules');
      await see('it does nothing without its folder, and says what to do', () => expect(kept.last()).toContainText('Clients is not there any more, so this rule does nothing. Change it, or remove it.'));
      await see('the other two go on', () => expect(kept.filter({ hasText: 'is not there any more' })).toHaveCount(1));
      await page.waitForTimeout(800);
    }, 'what-is-wrong');
    film.aside = 'The mail server is a real one, on this machine';
    await film.step('She waits for an answer of Oscar', async (see) => {
      await hand.press(hand.button('Close the settings'));
      await hand.open(CALENDAR);
      await hand.more('Remind me if nobody answers');
      await hand.press(page.getByRole('dialog', { name: 'Remind me if nobody answers' }).getByRole('button', { name: /^In three days/ }));
      await see('the thread says that she waits', () => expect(page.locator('.wait-chip')).toHaveText(/^Reminds you .+, if nobody answers$/));
      await hand.over(hand.thread);
    }, 'she-waits');
    await film.step('Two proofs come in from Oscar, and one of them is the answer', async (see) => {
      await it.house.deliver(MAYA.email, [{ id: 'poster-1', from: OSCAR, subject: POSTER, text: 'Hi Maya,\n\nHere is the proof of the poster.\n\nOscar', at: Date.now(), unread: true, files: [file(POSTER)] }]);
      await until(() => at('poster-1') === 'Suppliers', 'the other one did not come into its folder', 15_000);
      await it.house.deliver(MAYA.email, [{ id: 'cal-3', from: OSCAR, subject: `Re: ${CALENDAR}`, text: 'Hi Maya,\n\nhere it is. Please look at the holidays in May.\n\nOscar', at: Date.now(), answers: ['cal-1', 'cal-2'], unread: true, files: [file(CALENDAR)] }]);
      await see('the answer is there, in the inbox', async () => { await expect(hand.words('Please look at the holidays in May.')).toBeVisible(); await expect(hand.row(CALENDAR)).toBeInViewport(); });
      await see('no rule has touched it, though the sentence fits', () => expect(page.locator('.ruled')).toHaveCount(0));
      await see('the other one does not stand in the inbox', () => expect(hand.row(POSTER)).toHaveCount(0));
      await page.waitForTimeout(800);
    }, 'the-answer-stays');
    await film.step('On the mail server: the answer in the inbox, the other one in the folder', async (see) => {
      await showLies(other, MAYA.email, it.house.lies(MAYA.email), 'Suppliers', [`Re: ${CALENDAR}`, POSTER]);
      await film.front(other);
      await see('they lie where Email shows them', async () => { await expect(other.locator('.in > div').first().locator('mark')).toHaveText(`Re: ${CALENDAR}`); await expect(other.locator('.in > div').nth(1).locator('mark')).toHaveText(POSTER); });
      await other.waitForTimeout(1000);
    }, 'on-the-mail-server');
    await film.finish();
    await context.close();
  } finally { await it.close(); }
}));
