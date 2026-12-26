/**
 * One thin way through everything, with nothing made up in between: the real page, the real server, a small Deft and a mailbox.
 * The mailbox is what differs. Each kind says how mail comes in from outside, where a mail lies now, and what truly went out.
 */
import type { Browser, Locator, Page } from '@playwright/test';
import type { Place } from '../../shared/types.ts';
import { until, type Rig } from '../help/server.ts';
import { expect, isPhone } from './site.ts';

export type Outside = {
  /** A mail from Bea to Maya. `answers`: the Message-ID of the mail before it. */
  deliver(mail: { subject: string; text: string; messageId: string; answers?: string }): Promise<void>;
  /** The places of all copies of a mail, by its Message-ID, as another mail program sees them. */
  places(messageId: string): Promise<Place[]>;
  /** The mails that truly went out. */
  went(): Promise<{ to: string[]; wire: string }[]>;
};
export const SUBJECT = 'Paper samples for the spring book', FIRST = 'journey-1@made-up.example';
/** Called at each step, to take a picture of it. */
export type Look = (step: string, page: Page) => Promise<void>;

export async function signIn(page: Page, url: string, name: string): Promise<void> {
  await page.goto(url);
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await page.getByRole('button', { name: new RegExp(`Allow as ${name}`) }).click();
}
const row = (page: Page, subject: string): Locator => page.locator('.row[data-row]', { hasText: subject });
const toasts = (page: Page) => page.getByRole('region', { name: 'What just happened' });
const waits = (page: Page) => page.locator('.message').getByText('Goes out in a moment');
const frames = (page: Page) => page.locator('.mail-frame');
/** What stands in the editor, line by line. */
const lines = (editor: Locator) => editor.evaluate((field) => [...field.children].map((line) => line.textContent));
/** The browser goes back a step a moment after the page did. A press in that moment is made twice by the tool. */
const toList = async (page: Page) => { if (isPhone(page)) { await page.getByRole('button', { name: 'Back to the list' }).click(); await page.waitForFunction('history.state?.step === 0'); } };
const goTo = async (page: Page, place: string) => {
  if (isPhone(page)) { await page.getByRole('navigation', { name: 'Main actions' }).getByRole('button', { name: 'Places' }).click(); await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${place}`) }).first().click(); }
  else await page.locator('.sidebar').getByRole('button', { name: new RegExp(`^${place}`) }).first().click();
};

export async function journey({ one, page, browser, outside, look = async () => {}, quiet }: { one: Rig; page: Page; browser: Browser; outside: Outside; look?: Look; quiet: (page: Page) => string[] }): Promise<void> {
  const phone = isPhone(page), url = one.config.url;
  quiet(page);

  // Sign in with Deft, and the inbox appears.
  await page.goto(url);
  await expect(page.getByRole('button', { name: 'Sign in with Deft' })).toBeVisible();
  await look('1-sign-in', page);
  await signIn(page, url, 'Maya');
  await expect(row(page, SUBJECT)).toBeVisible();
  // The shortest time to take a mail back, so that nobody waits here.
  await page.evaluate(async (server) => { const { session } = JSON.parse(localStorage.getItem('deft-email:session')!) as { session: string }; await fetch('/api/me/settings', { method: 'PATCH', headers: { authorization: `Bearer ${session}`, 'x-email-server': server, 'content-type': 'application/json' }, body: JSON.stringify({ undoSeconds: 5 }) }); }, one.store.server());
  await look('2-inbox', page);

  // Somebody else signs in, in another browser.
  const others = await browser.newContext({ viewport: page.viewportSize() }), other = await others.newPage(), heard: string[] = [];
  quiet(other);
  other.on('response', (answer) => { if (answer.url().includes('/api/') && !answer.url().includes('/api/events')) void answer.text().then((text) => heard.push(text)).catch(() => {}); });
  await signIn(other, url, 'Hanne');
  await expect(row(other, 'A mail for Hanne')).toBeVisible();

  // Open a mail.
  if (!phone) {
    await row(page, SUBJECT).hover();
    // The buttons lie on nothing: neither on the date nor on the words.
    expect(await row(page, SUBJECT).evaluate((one) => { const from = one.querySelector('.row-actions')!.getBoundingClientRect().left; return [...one.querySelectorAll('.row-1 > *, .row-2 > *')].filter((part) => part.getBoundingClientRect().right > from).map((part) => part.textContent); })).toEqual([]);
    await look('3-row-under-the-pointer', page);
  }
  await row(page, SUBJECT).locator('[data-main]').click();
  await expect(frames(page).last().contentFrame().getByText('The grey one comes out a little warm.')).toBeVisible();
  await look('4-open', page);

  // Archive, and undo. The mailbox outside hears both.
  if (phone) await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Archive' }).click(); else await page.keyboard.press('e');
  await expect(row(page, SUBJECT)).toHaveCount(0);
  await expect(toasts(page)).toContainText('Thread archived.');
  await until(async () => String(await outside.places(FIRST)) === 'archive', 'the archive was not told');
  await look('5-archived', page);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, SUBJECT)).toBeVisible();
  await until(async () => String(await outside.places(FIRST)) === 'inbox', 'the undo was not told');

  // Reply with plain text.
  if (phone) await row(page, SUBJECT).locator('[data-main]').click();
  await expect(frames(page).last()).toBeVisible();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Message' });
  await expect(editor).toBeFocused();
  await page.keyboard.type('Hi Bea,\n\nNumber 14 is cooler <than> this one.\n\nMaya');
  await expect(page.getByText(/^Saved \d/)).toBeVisible();
  await look('6-reply', page);

  // Send, and take it back in the undo time: nothing leaves, and every word is still there.
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(toasts(page)).toContainText(/Sending in \d s/);
  await expect(frames(page).last().contentFrame().getByText('Number 14 is cooler <than> this one.')).toBeVisible();
  await expect(waits(page)).toBeVisible();
  await look('7-sending', page);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(editor).toBeFocused();
  expect(await lines(editor)).toEqual(['Hi Bea,', '', 'Number 14 is cooler <than> this one.', '', 'Maya']);
  await expect(waits(page)).toHaveCount(0);
  await look('8-taken-back', page);

  // Send again, with other words and looks. This time it goes, once.
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Hi Bea,\n\nNumber 14 is ');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('cooler');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('. I send you a sheet.\n\nMaya');
  await expect(page.getByText(/^Saved \d/)).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(waits(page)).toBeVisible();
  expect(await outside.went()).toEqual([]);
  await expect(toasts(page)).toContainText('Sent.', { timeout: 15_000 });
  await expect(waits(page)).toHaveCount(0);
  const went = await outside.went();
  expect(went.map((mail) => mail.to)).toEqual([['bea@lanternbooks.example']]);
  expect(went[0]!.wire).toMatch(new RegExp(`^In-Reply-To: <${FIRST}>\\r?$`, 'm'));
  expect(went[0]!.wire).toContain('<b>cooler</b>');
  const sent = /^Message-ID: <(.+)>\r?$/im.exec(went[0]!.wire)![1]!;
  await until(async () => String(await outside.places(sent)) === 'sent', 'there is not one copy in Sent');
  await until(() => one.store.db.prepare("SELECT state || ' ' || copy FROM outgoing WHERE message_id = ?").pluck().get(`<${sent}>`) === 'accepted filed', 'the copy was not noted');
  await expect(page.locator('.message')).toHaveCount(2);
  if (!phone) await expect(page.locator('.rail')).toContainText('bea@lanternbooks.example');
  await look('9-sent', page);
  await toList(page);
  await goTo(page, 'Sent');
  await expect(row(page, SUBJECT)).toBeVisible();
  await look('10-in-sent', page);

  // An answer arrives by itself, into the same thread.
  await goTo(page, 'Inbox');
  await expect(row(page, SUBJECT)).toBeVisible();
  await outside.deliver({ subject: `Re: ${SUBJECT}`, text: 'Number 14 it is. Thank you!', messageId: 'journey-3@made-up.example', answers: sent });
  await expect(row(page, SUBJECT)).toHaveAttribute('data-unread', 'true');
  await expect(row(page, SUBJECT)).toContainText('Number 14 it is.');
  await look('11-new-mail', page);
  await row(page, SUBJECT).locator('[data-main]').click();
  await expect(page.locator('.message')).toHaveCount(3);
  await expect(frames(page).last().contentFrame().getByText('Number 14 it is. Thank you!')).toBeVisible();
  await look('12-thread', page);

  // The same after a reload.
  await page.reload();
  await expect(row(page, SUBJECT)).toBeVisible();

  // The other person saw nothing of all this, on the screen or on the line.
  await expect(other.locator('.row[data-row]')).toHaveCount(1);
  await other.reload();
  await expect(row(other, 'A mail for Hanne')).toBeVisible();
  await expect(other.locator('.row[data-row]')).toHaveCount(1);
  expect(heard.length).toBeGreaterThan(5);
  for (const text of heard) expect(text).not.toMatch(/spring book|lanternbooks|Number 14/);
  const { mailboxes } = (await one.page(await other.evaluate(() => (JSON.parse(localStorage.getItem('deft-email:session')!) as { session: string }).session)).ask('me')).body;
  expect(mailboxes.map((box: { email: string }) => box.email)).toEqual(['hanne@studio.example']);
  await others.close();
  // The server is stopped next. A page that is still open would rightly complain about that.
  await page.goto('about:blank');
}
