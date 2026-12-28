import { expect, test } from '@playwright/test';
import PostalMime from 'postal-mime';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { INES, IVO, MAYA } from '../letters.ts';
import { besideMicrosoft, fill, HER, letters } from '../microsoft.ts';
import { showMicrosoft } from '../window.ts';
import { DESK, signIn, until } from '../world.ts';

/** The words of a mail of ours, line by line, without the one that it answers. */
const plain = (html: string) => html.replace(/<blockquote[^]*$/, '').replace(/\r?\n/g, '').replace(/<br\s*\/?><\/div>|<\/div>|<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\n*On [^\n]* wrote:\s*$/, '').trim();
const MOVE = 'Can we move Thursday to 14:00?', LUNCH = 'Lunch on Thursday', PAPER = 'Paper samples for the spring book', ANSWER = '14:00 is fine. See you on Thursday.';
test('a mailbox at Microsoft', ({ browser }) => make(new Film('20-a-mailbox-at-microsoft', 'A mailbox at Microsoft', browser), async (film) => {
  const it = await besideMicrosoft(5922);
  try {
    const box = it.microsoft.account(HER.email, HER.name, { personal: true });
    await fill(box);
    const context = await browser.newContext(DESK), page = await signIn(await context.newPage(), it.url, 'Maya'), hand = new Hand(page), go = hand.button('Continue with Microsoft'), no = page.locator('.first-box').getByRole('alert');
    const place = (id: string) => box.mails().find((one) => one.messageId === `${id}@made-up.example`)?.place, all = letters();
    film.hear(page);
    await expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible();
    film.aside = 'Microsoft is made up, on this machine, and so is the answer whose mail outlook.example is';
    await film.open(hand);
    const types = async () => { await hand.fill(page.getByLabel('Email address'), HER.email); await hand.press(hand.button('Continue')); await expect(go).toBeVisible(); };
    await film.step('She types her address', async (see) => {
      await types();
      await see('Email knows that this mail is at Microsoft, and asks for no password', async () => { await expect(page.getByRole('heading', { name: 'Connect Microsoft' })).toBeVisible(); await expect(page.locator('input[type=password]')).toHaveCount(0); });
    }, 'connect-microsoft');
    await film.step('First she says no: Cancel on the page of Microsoft', async (see) => {
      await hand.press(go);
      await see('the page of the made-up Microsoft asks', () => expect(page).toHaveTitle('Made-up Microsoft'));
      await page.waitForTimeout(1500);
      await hand.press(page.getByRole('link', { name: 'Cancel', exact: true }));
      await see('Email says what happened, and what to do', () => expect(no).toContainText('Nobody agreed on the page of Microsoft. Try again.'));
      await see('nothing is connected', () => it.boxes() === 0);
      await page.waitForTimeout(1500);
    }, 'nobody-agreed');
    await film.step('Once more, and now she agrees', async (see) => {
      await types();
      await hand.press(go);
      await expect(page).toHaveTitle('Made-up Microsoft');
      await page.waitForTimeout(1000);
      await hand.press(page.getByRole('link', { name: `Accept as ${HER.email}`, exact: true }));
      await see('her mail comes in', () => expect(hand.row(PAPER)).toBeInViewport({ timeout: 30_000 }));
      await see('as many threads as lie in the inbox at Microsoft', () => expect(hand.rows).toHaveCount(new Set(all.filter((one) => one.folder !== 'Sent').map((one) => one.subject.replace(/^Re: /, ''))).size));
      await see('one mailbox is connected, with this address', () => it.one.store.db.prepare('SELECT email, kind FROM mailboxes').all().every((one: any) => one.email === HER.email && one.kind === 'graph') && it.boxes() === 1);
      await see('nothing more is asked of her: no form to connect a mailbox stands beside the list', () => expect(page.getByRole('heading', { name: 'Connect another mailbox' })).toHaveCount(0, { timeout: 5000 }));
    }, 'the-list-fills');
    await film.step('She reads one', async (see) => {
      await hand.open(LUNCH);
      await see('its words are there', () => expect(hand.words('Would noon suit you?')).toBeVisible());
      await see('Microsoft knows that it is read', () => until(() => box.mails().find((one) => one.messageId === 'lunch-1@made-up.example')?.unread === false, 'it is unread there', 15_000));
    }, 'read');
    await film.step('She archives it', async (see) => {
      await hand.press(hand.button('Archive', hand.bar));
      await see('it is gone from the inbox', async () => { await expect(hand.row(LUNCH)).toHaveCount(0); await expect(hand.toasts).toContainText('Thread archived.'); });
      await see('it lies in the archive at Microsoft', () => until(() => place('lunch-1') === 'archive', 'it is not there', 15_000));
    }, 'archived');
    await film.step('She answers another one', async (see) => {
      await hand.open(MOVE);
      await hand.answer();
      await hand.say('Hello Ines,', '', ANSWER, '', 'Maya');
      await hand.saved();
      await see('every word is saved', () => expect(hand.editor).toContainText(ANSWER));
    }, 'an-answer');
    await film.step('She sends it', async (see) => {
      await hand.send();
      await see('it has gone', () => expect(hand.toasts).toContainText('Sent.', { timeout: 25_000 }));
      await see('Microsoft has sent it once, to Ines', () => { expect(box.went.map((one) => one.to)).toEqual([[INES.email]]); });
    }, 'sent');
    await film.step('The same mailbox, as Microsoft has it', async (see) => {
      const other = await context.newPage(), mails = await Promise.all(box.newest().filter((one) => !one.draft).map(async (one) => { const mail = await PostalMime.parse(await box.write(one)); return { place: box.placeOf(one.folder), from: mail.from?.name || mail.from?.address || '', subject: mail.subject ?? '', unread: !one.read }; })), sent = await PostalMime.parse(box.went[0]!.wire);
      await showMicrosoft(other, HER.email, ([['Inbox', 'inbox'], ['Archive', 'archive'], ['Sent', 'sent']] as const).map(([name, where]) => ({ name, mails: mails.filter((one) => one.place === where) })), { to: sent.to?.map((one) => one.address).join(', ') ?? '', text: plain(sent.html ?? '') });
      await film.front(other);
      await see('what she archived lies in Archive, and her answer in Sent', async () => { expect(box.mails('archive').map((one) => one.subject)).toEqual([LUNCH]); expect(box.mails('sent')[0]!.subject).toBe(`Re: ${MOVE}`); await expect(other.getByText(ANSWER)).toBeVisible(); await expect(other.getByText(IVO.name).first()).toBeVisible(); });
      await see('it is her own address that Ines sees', () => { expect(sent.from).toMatchObject({ address: HER.email, name: MAYA.name }); });
      await other.waitForTimeout(2000);
    }, 'as-microsoft-has-it');
    await film.finish();
    await context.close();
  } finally { await it.close(); }
}));
