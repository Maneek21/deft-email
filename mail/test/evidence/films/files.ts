import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { IVO, MAYA, studio, type Letter } from '../letters.ts';
import { showLies } from '../window.ts';
import { DESK, signIn, until, world } from '../world.ts';

const HOUR = 3_600_000, MILL = { name: 'Papermill', email: 'invoices@papermill.example' }, NEW = 'Invoice 2047', COFFEE = 'Coffee before the fair?', SHEETS = ['Five papers for winter', 'What a fold can carry'];
const letter = (id: string, subject: string, hours: number, text: string): Letter => ({ id, from: MILL, subject, text: `Dear Maya,\n\n${text}\n\nPapermill`, at: Date.now() - hours * HOUR, unread: hours < 30 });
/** Three that she archives by hand, and three that still lie there when the rule is made. */
const BY_HAND = [letter('mill-6', 'Invoice 2046', 1.1, 'your invoice for 200 sheets is attached to the parcel.'), letter('mill-5', 'Your order has left the mill', 4, 'your 200 sheets are on their way. They reach you on Tuesday.'), letter('mill-4', 'Invoice 2045', 27, 'this is your invoice for the grey card. It is due in thirty days.')];
const STILL = [letter('mill-3', 'Prices for the spring', 52, 'from March on a sheet of number 14 costs 1.90.'), letter('mill-2', 'Invoice 2044', 75, 'this is your invoice for November. It is due in thirty days.'), letter('mill-1', 'We are closed between the years', 98, 'the mill rests from the 24th until the 2nd of January.')];

test('mail that files itself', ({ browser }) => make(new Film('26-mail-that-files-itself', 'Mail that files itself', browser), async (film) => {
  const it = await world(5923, { letters: [...studio().filter((one) => !/^(proof|invoice|cover|walk|bags|type|library|fair|trip)-/.test(one.id) && !(one.id.startsWith('before-') && one.folder === 'INBOX')), ...BY_HAND, ...STILL] });
  try {
    const context = await browser.newContext(DESK), page = await signIn(await context.newPage(), it.url, 'Maya'), hand = new Hand(page), other = await context.newPage();
    const says = page.locator('.rule-says'), fits = page.locator('.rule-fits'), line = page.locator('.ruled'), always = hand.button('Always do this');
    const lies = (id: string) => it.house.lies(MAYA.email).find((one) => one.messageId === `${id}@made-up.example`), at = (id: string) => { const one = lies(id); return one && (one.labels[0] ?? one.place); }, all = (some: Letter[], where: string) => until(() => some.every((one) => at(one.id) === where), `not all of it lies in ${where}`, 15_000);
    const rules = async () => (await it.ask('rules', { params: { id: it.id.studio }, in: { since: 0 } })).rules as unknown[];
    /** What lies in the inbox and in the folder, read from the disk. */
    const show = async (mark: string[]) => { await showLies(other, MAYA.email, it.house.lies(MAYA.email), 'Suppliers', mark); await film.front(other); };
    film.hear(page);
    await expect(hand.row(BY_HAND[0]!.subject)).toBeVisible();
    await page.bringToFront();
    film.aside = 'The mail server is a real one, on this machine';
    await film.open(hand);
    await film.step('Three mails of the paper mill: she archives each by hand', async (see) => {
      for (const { subject, id } of BY_HAND) {
        await hand.open(subject);
        await hand.press(hand.button('Archive', hand.bar));
        await expect(hand.row(subject)).toHaveCount(0);
        if (id !== BY_HAND.at(-1)!.id) expect(await hand.toasts.getByText('Always do this').count()).toBe(0);
      }
      await see('after the third Email asks whether it should always do so', () => expect(hand.toasts).toContainText('Always do this with mail from Papermill?'));
      await see('all three lie in the archive of the mail server', () => all(BY_HAND, 'archive'));
      await hand.over(hand.toasts.getByRole('button', { name: 'Always', exact: true }));
      await page.waitForTimeout(1000);
    }, 'the-question');
    await film.step('Always: a window says in one sentence what will happen', async (see) => {
      await hand.press(hand.toasts.getByRole('button', { name: 'Always', exact: true }));
      await see('the sentence says what she did three times', () => expect(says).toHaveText('Mail from Papermill leaves the inbox.'));
      await see('under it stands how much mail it fits, and the newest of it', async () => { await expect(fits).toContainText('6 mails of the last three months fit. The newest:'); await expect(fits.getByRole('listitem')).toHaveCount(3); await expect(fits).toContainText(BY_HAND[0]!.subject); });
      await page.waitForTimeout(2000);
    }, 'the-sentence');
    await film.step('She adds where it goes: the folder Suppliers', async (see) => {
      await hand.press(hand.button('Do more with it'));
      await hand.choose('Put it into a folder');
      await hand.choose('Suppliers');
      await see('the sentence says it', () => expect(says).toHaveText('Mail from Papermill goes to the folder Suppliers and leaves the inbox.'));
      await page.waitForTimeout(1200);
    }, 'with-its-folder');
    await film.step('The same with what lies in the inbox now', async (see) => {
      await hand.press(page.getByRole('checkbox', { name: 'Do the same with the 3 that lie in the inbox now' }));
      await page.waitForTimeout(600);
      await hand.press(always);
      await see('it is said what was done', () => expect(hand.toasts).toContainText('3 mails filed, and new mail like this from now on.'));
      await see('they are gone from the inbox', async () => { for (const { subject } of STILL) await expect(hand.row(subject)).toHaveCount(0); });
      await see('all three lie in the folder on the mail server', () => all(STILL, 'Suppliers'));
    }, 'the-rule-is-kept');
    // Whether a row with these words has stood in the list, if only for a moment.
    await page.evaluate(`(() => { window.seen = []; new MutationObserver(() => { for (const one of document.querySelectorAll('.row[data-row] .row-subject')) { const words = one.textContent; if (!window.seen.includes(words)) window.seen.push(words); } }).observe(document.body, { subtree: true, childList: true, characterData: true }); })()`);
    const stood = () => page.evaluate('window.seen') as Promise<string[]>;
    await film.step('New mail: one from the mill, and right after it one from Ivo', async (see) => {
      await page.waitForTimeout(600);
      await it.house.deliver(MAYA.email, [letter('mill-7', NEW, 0, 'your invoice for the grey card lies in the parcel. It is due in thirty days.')]);
      await it.house.deliver(MAYA.email, [{ id: 'coffee-1', from: IVO, subject: COFFEE, text: 'Hi Maya,\n\nshall we have a coffee before the fair opens?\n\nIvo', at: Date.now(), unread: true }]);
      await see('the one from Ivo stands in the inbox', () => expect(hand.row(COFFEE)).toBeInViewport());
      await see('the one from the mill lies in its folder on the mail server', () => until(() => at('mill-7') === 'Suppliers', 'it is not there', 15_000));
      await see('it has not stood in the inbox, not even for a moment', async () => { expect(await stood()).toContain(COFFEE); expect((await stood()).filter((one) => one.startsWith(NEW))).toEqual([]); });
      await page.waitForTimeout(800);
    }, 'only-the-other-one-is-in-the-inbox');
    await film.step('On the mail server', async (see) => {
      await show([NEW, COFFEE]);
      await see('the new invoice lies in Suppliers, and the mail of Ivo in the inbox', async () => { await expect(other.getByText('Folder Suppliers · 4')).toBeVisible(); await expect(other.locator('.in > div').nth(1)).toContainText(NEW); await expect(other.locator('.in > div').first()).toContainText(COFFEE); await expect(other.locator('.in > div').first()).not.toContainText(NEW); });
      await other.waitForTimeout(1200);
    }, 'filed-on-the-mail-server');
    await film.step('She opens it: a line says that a rule has moved it', async (see) => {
      await film.front(page);
      await hand.goTo('Suppliers');
      await hand.open(NEW);
      await see('what the rule did stands under the subject', () => expect(line).toContainText('A rule took this out of the inbox and put it into the folder Suppliers.'));
      await page.waitForTimeout(700);
    }, 'the-line');
    await film.step('One press shows which rule it was', async (see) => {
      await hand.press(hand.button('Change the rule', line));
      await see('it is the one she made', () => expect(says).toHaveText('Mail from Papermill goes to the folder Suppliers and leaves the inbox.'));
      await page.waitForTimeout(1000);
    }, 'which-rule');
    await film.step('She puts this one back', async (see) => {
      await hand.press(hand.button('Cancel'));
      await hand.press(hand.button('Put it back', line));
      await see('it is said that no rule takes it again', () => expect(hand.toasts).toContainText('Back in the inbox. No rule takes it away again.'));
      await hand.goTo('Inbox');
      await see('it lies in the inbox', () => expect(hand.row(NEW)).toBeInViewport());
      await see('and in the inbox of the mail server', () => until(() => at('mill-7') === 'inbox', 'it is not there', 15_000));
    }, 'put-back');
    await film.step('On the mail server it lies in the inbox too', async (see) => {
      await show([NEW]);
      await see('the invoice stands under Inbox, and the other three in the folder', async () => { await expect(other.locator('.in > div').first().locator('mark')).toHaveText(NEW); await expect(other.getByText('Folder Suppliers · 3')).toBeVisible(); });
      await other.waitForTimeout(700);
    }, 'back-on-the-mail-server');
    await film.step('A second rule, for a letter that comes each week', async (see) => {
      await film.front(page);
      await hand.open(SHEETS[0]!);
      await hand.more('Always do this with such mail');
      await expect(says).toHaveText('Mail from The Weekly Sheet leaves the inbox.');
      await hand.press(page.getByRole('checkbox', { name: 'Do the same with the 2 that lie in the inbox now' }));
      await hand.press(always);
      await see('both that lay there are filed', async () => { await expect(hand.toasts).toContainText('2 mails filed, and new mail like this from now on.'); for (const subject of SHEETS) await expect(hand.row(subject)).toHaveCount(0); });
      await see('they lie in the archive of the mail server', () => until(() => at('sheet-1') === 'archive' && at('sheet-2') === 'archive', 'they are not there', 15_000));
    }, 'a-second-rule');
    await film.step('Undo: one press takes back what was filed, and the rule', async (see) => {
      await hand.undo();
      await see('both lie in the inbox again', async () => { for (const subject of SHEETS) await expect(hand.row(subject)).toBeVisible(); });
      await see('on the mail server too', () => until(() => at('sheet-1') === 'inbox' && at('sheet-2') === 'inbox', 'they are not there', 15_000));
      await see('of the two rules only the first is left', () => until(async () => (await rules()).length === 1, 'there are others'));
    }, 'undone');
    await film.finish();
    await context.close();
  } finally { await it.close(); }
}));
