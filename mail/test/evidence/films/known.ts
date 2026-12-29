import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, IVO, MAYA } from '../letters.ts';
import { showMail } from '../window.ts';
import { enter, until, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', TRIP = 'Your trip on Friday', PROOF = 'Proof of the cover', SAMPLES = 'Samples for the shop window', SAYS = 'The new samples are here. Come by whenever you like.';
test('coming from another program', ({ browser }) => make(new Film('30-coming-from-another-program', 'Coming from another program', browser), async (film) => {
  const it = await world(5927);
  try {
    const page = await enter(browser, it.url, 'Maya'), hand = new Hand(page), other = await page.context().newPage(), field = page.getByRole('searchbox', { name: 'Search mail' }), commands = page.getByRole('combobox', { name: 'Search commands and mail' }), option = page.getByRole('option'), menu = page.getByRole('menu', { name: 'More' }), chosen = page.locator('.row[data-chosen="true"]');
    /** What lies in her mailbox, as the mail server left it on its disk. */
    const lies = (subject: string) => it.house.lies(MAYA.email).filter((one) => new RegExp(`^Subject: (Re: )?${subject}\\r?$`, 'm').test(Buffer.from(one.raw).toString('latin1'))).map((one) => `${one.messageId} in ${one.place}`).sort();
    /** Every mail of these threads, each with its place. */
    const places = (subjects: string[]) => subjects.flatMap(lies);
    const at = (subject: string, place: string) => until(() => { const all = lies(subject); return all.length > 0 && all.every((one) => one.endsWith(` in ${place}`)); }, `“${subject}” is not in ${place}`, 15_000);
    /** Mail with this subject in the mailbox of somebody else. */
    const got = (email: string) => it.house.lies(email).filter((one) => Buffer.from(one.raw).toString('latin1').includes(`Subject: ${SAMPLES}`));
    film.hear(page);
    await page.bringToFront();
    await expect(hand.row(PAPER)).toBeVisible();
    await film.open(hand);
    await film.step('Search with “from:”', async (see) => {
      await hand.press(field);
      await hand.type('from:');
      await page.waitForTimeout(900);
      await see('as long as no name stands behind it, nobody is told that nothing was found', async () => { await expect(page.locator('.search-help')).toBeVisible(); await expect(page.getByText('Nothing found')).toHaveCount(0); });
    }, 'from-begun');
    await film.step('And the first letters of a name', async (see) => {
      await hand.type('osc');
      await see('the mail from Oscar is found', async () => { await expect(page.locator('.search-line')).toContainText(/\d+ threads found/); await expect(page.locator('.search-line')).toHaveAttribute('aria-busy', 'false'); await expect(hand.row(PROOF)).toBeInViewport(); });
      await see('and nothing but mail from Oscar', async () => { const names = await hand.rows.locator('.row-names').allTextContents(); expect(names.length).toBeGreaterThan(2); for (const one of names) expect(one).toContain('Oscar'); });
    }, 'from-the-first-letters');
    await film.step('Ctrl K, and “trash”', async (see) => {
      await hand.press(hand.button('Close search'));
      await page.keyboard.press('Control+k');
      await expect(commands).toBeFocused();
      await hand.type('trash');
      await see('the bin stands first, although it has another name here', () => expect(option.first()).toContainText('Bin'));
    }, 'ctrl-k-trash');
    await film.step('“vacation”', async (see) => {
      await page.keyboard.press('Control+a');
      await hand.type('vacation');
      await see('Out of office stands first', () => expect(option.first()).toContainText('Out of office'));
    }, 'ctrl-k-vacation');
    await film.step('Words that are no command', async (see) => {
      await page.keyboard.press('Control+a');
      await hand.type('cooler shade');
      await see('no command fits, and all mail can be searched for them', async () => { await expect(option).toHaveCount(1); await expect(option).toHaveText('Search all mail for “cooler shade”'); });
    }, 'ctrl-k-other-words');
    await film.step('Enter: the search of all mail', async (see) => {
      await page.keyboard.press('Enter');
      await see('the words stand in the search, and the cursor too', async () => { await expect(field).toHaveValue('cooler shade'); await expect(field).toBeFocused(); });
      await see('the mail that has them is found', async () => { await expect(page.locator('.search-line')).toContainText('1 thread found'); await expect(hand.row(PAPER)).toBeInViewport(); await expect(page.locator('.rows mark').first()).toBeVisible(); });
    }, 'search-of-all-mail');
    await film.step('The right mouse button on a row', async (see) => {
      await hand.press(hand.button('Close search'));
      await hand.open(PAPER);
      await hand.press(hand.row(TRIP).locator('[data-main]'), { button: 'right' });
      await see('its menu is there, and the row is marked', async () => { await expect(menu.getByRole('menuitem', { name: 'Archive' })).toBeVisible(); await expect(hand.row(TRIP)).toHaveAttribute('data-asked', 'true'); });
    }, 'menu-of-a-row');
    await film.step('Archive, from that menu', async (see) => {
      await hand.press(menu.getByRole('menuitem', { name: 'Archive' }));
      await see('that row is gone, and the mail that was open is still open', async () => { await expect(hand.row(TRIP)).toHaveCount(0); await expect(hand.toasts).toContainText('Thread archived.'); await expect(hand.thread).toHaveAttribute('aria-label', PAPER); await expect(hand.row(PAPER)).toBeVisible(); });
      await see('it lies in the archive of the mail server', () => at(TRIP, 'archive'));
    }, 'archived-from-the-menu');
    let some: string[] = [], before: string[] = [];
    await film.step('Open one, then Shift and a press on another', async (see) => {
      await hand.open(PROOF);
      const all = await hand.rows.locator('.row-subject').evaluateAll((rows) => rows.map((one) => one.firstChild!.textContent!)), from = all.indexOf(PROOF);
      some = all.slice(from, from + 3); before = places(some);
      await hand.press(hand.row(some[2]!).locator('[data-main]'), { modifiers: ['Shift'] });
      await see('all from the open one to that one are chosen', async () => { await expect(chosen).toHaveCount(3); for (const one of some) await expect(hand.row(one)).toHaveAttribute('data-chosen', 'true'); await expect(page.locator('.chosen-bar')).toContainText('3'); });
    }, 'chosen-with-shift');
    await film.step('The key Delete', async (see) => {
      await page.keyboard.press('Delete');
      await see('all three are gone, with a way back', async () => { await expect(hand.toasts).toContainText('3 threads moved to the bin.'); for (const one of some) await expect(hand.row(one)).toHaveCount(0); });
      await see('they lie in the bin of the mail server', async () => { for (const one of some) await at(one, 'bin'); });
    }, 'deleted-by-key');
    await film.step('Undo', async (see) => {
      await hand.undo();
      await see('all three are back', async () => { for (const one of some) await expect(hand.row(one)).toBeInViewport(); });
      await see('on the mail server every mail of them lies where it lay before', () => until(() => String(places(some)) === String(before), 'they do not', 15_000));
    }, 'delete-undone');
    await film.step('A new mail: Tab goes from the people to the subject', async (see) => {
      await hand.press(hand.button('New message'));
      await expect(page.getByLabel('To', { exact: true })).toBeFocused();
      await hand.type(`${BEA.email},`);
      await page.keyboard.press('Tab');
      await see('the cursor stands in the subject', () => expect(page.getByLabel('Subject')).toBeFocused());
      await hand.type(SAMPLES);
      await page.keyboard.press('Tab');
      await see('and after it in the text', () => expect(hand.editor).toBeFocused());
      await hand.say('Hi Bea,', '', SAYS, '', 'Maya');
    }, 'tab-to-the-subject');
    await film.step('Ctrl, Shift and C: a line for Cc', async (see) => {
      await page.keyboard.press('Control+Shift+C');
      await see('it is there, with the cursor in it', () => expect(page.getByLabel('Cc', { exact: true })).toBeFocused());
      await hand.type(`${IVO.email},`);
      await hand.saved();
      await see('Bea stands in To, and Ivo in Cc', async () => { await expect(hand.composer.locator('.to-chip')).toHaveCount(2); for (const name of ['Bea', 'Ivo']) await expect(hand.composer.locator('.to-chip', { hasText: name })).toBeVisible(); });
    }, 'cc-by-key');
    await film.step('Send it', async (see) => {
      await hand.send();
      await see('there is time to take it back', () => expect(hand.toasts).toContainText(/Sending in \d s/));
      await see('then it has gone', () => expect(hand.toasts).toContainText('Sent.', { timeout: 20_000 }));
    }, 'new-mail-sent');
    await film.step('The same mail in the mailbox of Bea', async (see) => {
      const there = await until(() => got(BEA.email)[0], 'it did not come to Bea', 20_000);
      await showMail(other, `The mailbox ${BEA.email}`, there.raw);
      await film.front(other);
      await see('Bea has it, word for word, with Ivo in Cc', async () => { await expect(other.getByText(SAYS)).toBeVisible(); await expect(other.getByText(`${MAYA.name} <${MAYA.email}>`)).toBeVisible(); await expect(other.getByText(IVO.email)).toBeVisible(); });
      await see('she has it once, and so has Ivo', () => until(() => got(BEA.email).length === 1 && got(IVO.email).length === 1, 'they do not have it once'));
    }, 'new-mail-at-bea');
    await film.finish();
    await page.context().close();
  } finally { await it.close(); }
}));
