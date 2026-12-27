/** Every state of writing, sending, searching and setting up. Pictures and the accessibility check walk through them with the others. */
import { expect, type Page } from '@playwright/test';
import { composer, editor, file, fresh, goTo, openSettings, reply, saved, send, stop, toasts, twoPlaces } from './hand.ts';
import { isPhone, openRow, row, settled, turn } from './page.ts';
import type { State } from './states.ts';

type Go = (page: Page) => Promise<void>;
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const writing = (then?: Go, words = 'Dear Mr. Stone,\n\nWould Thursday suit you?'): Go => async (page) => { await reply(page); if (words) await page.keyboard.type(words); await then?.(page); };
const tool = async (page: Page, name: string) => { if (!(await button(page, name).isVisible())) { await button(page, 'More tools').click(); await page.getByRole('menuitem', { name }).or(page.getByRole('menuitemcheckbox', { name })).click(); } else await button(page, name).click(); };
/** Reply all and Forward stand in the menu on a phone. */
const other = async (page: Page, id: string, name: string) => { await openRow(page, id); if (isPhone(page)) { await button(page, 'More').last().click(); await page.getByRole('menuitem', { name }).click(); } else await button(page, name).first().click(); await expect(composer(page)).toBeVisible(); };
const person = (email: string, is: string, text: string | null = null) => ({ email, is, text }), ravi = 'ravi@anandillustration.example';
const out = (thread: string | null, more: Record<string, unknown>): Go => async (page) => { await turn(page, 'onItsWay', thread, more); if (thread) await openRow(page, thread); };
const offline: Go = async (page) => { await turn(page, 'offline', true); await page.waitForTimeout(150); };
const search = (words: string, then?: Go): Go => async (page) => { if (isPhone(page)) await button(page, 'Search').click(); else await page.keyboard.press('/'); await expect(page.getByRole('searchbox', { name: 'Search mail' })).toBeFocused(); if (words) { await page.keyboard.type(words); await expect(page.locator('.search-line, .empty').first()).toBeVisible(); } await then?.(page); };
const connect = (address: string, then?: Go): Go => async (page) => { await page.getByLabel('Email address').fill(address); await page.keyboard.press('Enter'); await expect(page.getByRole('heading', { name: /^Connect/ })).toBeVisible(); await then?.(page); };
const backup = (one: Record<string, unknown>): Go => async (page) => { await page.evaluate((now) => { window.standIn.backup = now; }, one); await openSettings(page); await page.locator('#set-server').scrollIntoViewIfNeeded(); };

export const WRITE_STATES: State[] = [
  { name: '60-reply', go: writing() },
  { name: '61-reply-all', go: (page) => other(page, 'home', 'Reply all') },
  { name: '62-forward', go: (page) => other(page, 'home', 'Forward') },
  { name: '63-new-message', go: fresh },
  { name: '64-people-offered', go: async (page) => { await fresh(page); await page.keyboard.type('am'); await expect(page.getByRole('option', { name: /Amara Oduya/ })).toBeVisible(); } },
  { name: '65-people-wrong', go: async (page) => { await fresh(page); await page.keyboard.type('felix@northgatecycles.example, tom at home,'); await expect(page.locator('.composer')).toContainText('tom at home'); await editor(page).click(); await send(page); await expect(stop(page)).toBeVisible(); } },
  { name: '66-copies', go: async (page) => { await fresh(page); await button(page, /Cc/).first().click(); await expect(page.getByRole('combobox', { name: 'Cc', exact: true })).toBeVisible(); } },
  { name: '67-with-looks', go: writing(async (page) => { await tool(page, 'Bold'); await page.keyboard.type('Bold words'); await tool(page, 'Bold'); await page.keyboard.press('Enter'); await tool(page, 'List'); await page.keyboard.type('one\ntwo'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await tool(page, 'Quote'); await page.keyboard.type('She said so.'); }, '') },
  { name: '68-link', go: writing(async (page) => { await page.keyboard.press('Shift+Control+ArrowLeft'); await page.keyboard.press('Control+k'); await expect(page.getByRole('textbox', { name: /address/i })).toBeFocused(); }) },
  { name: '69-files-go-up', go: writing(async (page) => { await page.evaluate(() => { window.standIn.fileMs = 60_000; }); await page.getByLabel('Files to attach').setInputFiles([file('plan.pdf'), file('a very long name of a file that nobody would read to its end.pdf')]); await expect(page.getByRole('progressbar').first()).toBeVisible(); }) },
  { name: '70-file-refused', go: writing(async (page) => { await page.evaluate(() => { window.standIn.fileMs = 10; window.standIn.refuseFile = { text: 'This file can not be sent.', fix: null }; }); await page.getByLabel('Files to attach').setInputFiles([file('plan.pdf')]); await expect(page.getByRole('list', { name: 'Files of this mail' }).getByRole('alert')).toBeVisible(); }) },
  { name: '71-quoted-open', go: writing(async (page) => { await composer(page).getByRole('button', { name: 'Show the quoted mail' }).click(); await page.waitForTimeout(200); }) },
  { name: '72-nothing-attached', go: writing(async (page) => { await send(page); await expect(stop(page)).toBeVisible(); }, 'The plan is attached.') },
  { name: '73-someone-new', go: writing(async (page) => { await composer(page).locator('.who-line').click(); await page.getByRole('combobox', { name: 'To' }).fill('felix@northgatecycles.example,'); await editor(page).click(); await send(page); await expect(stop(page)).toBeVisible(); }) },
  { name: '74-send-later', go: writing(async (page) => { await button(page, 'Send later').click(); await expect(page.getByRole('dialog', { name: 'Send later' })).toBeVisible(); }) },
  { name: '75-sending', go: writing(async (page) => { await send(page); await expect(toasts(page)).toContainText('Sending in'); }) },
  { name: '76-scheduled', go: writing(async (page) => { await button(page, 'Send later').click(); await page.getByRole('button', { name: /Tomorrow morning/ }).click(); await expect(page.locator('.message').last()).toContainText('Goes out tomorrow'); }) },
  { name: '77-waits-offline', go: writing(async (page) => { await saved(page); await offline(page); await send(page); await expect(page.locator('.waits-line')).toBeVisible(); }) },
  { name: '78-saved-here', go: writing(async (page) => { await saved(page); await offline(page); await page.keyboard.type(' And more.'); await expect(page.locator('.saved').first()).toHaveText('Saved on this device'); }) },
  { name: '79-not-saved', go: writing(async (page) => { await saved(page); await page.evaluate(() => { window.standIn.refuseNext = { text: 'This mailbox is read only for you.', fix: null, of: 'saveDraft', stays: true }; }); await page.keyboard.insertText(' Two.'); await expect(page.locator('.saved').first()).toHaveText('Not saved'); }) },
  { name: '80-changed-elsewhere', go: writing((page) => twoPlaces(page)) },
  { name: '81-two-versions', go: writing(async (page) => { await twoPlaces(page); await stop(page).getByRole('button', { name: 'Look at both' }).click(); await expect(page.locator('.version-text')).toHaveCount(2); }) },
  { name: '82-written-by-defty', go: async (page) => { await turn(page, 'draftBy', 'lead', 'Defty', 'Dear Mr. Stone, Thursday at 10 works.', 'He asked for a call this week.'); await openRow(page, 'lead'); await button(page, 'Read the draft').click(); await expect(composer(page)).toContainText('Written by Defty'); } },
  { name: '83-may-have-gone', go: async (page) => { await out('ravi', { state: 'unsure' })(page); await button(page, 'Back to a draft').click(); await expect(stop(page)).toBeVisible(); } },
  { name: '84-refused', go: out('ravi', { state: 'refused', text: 'Their mailbox is full.', fix: 'Write to them another way.', people: [person(ravi, 'refused')] }) },
  { name: '85-unsure', go: out('ravi', { state: 'unsure', people: [person(ravi, 'unsure')] }) },
  { name: '86-late', go: out('ravi', { state: 'on-hold', hold: 'late', text: 'You pressed Send more than an hour ago.' }) },
  { name: '87-partly', go: out('ravi', { state: 'partly', to: [{ name: 'Ravi Anand', email: ravi }, { name: 'Lena Quist', email: 'lena@quistphoto.example' }], people: [person(ravi, 'accepted'), person('lena@quistphoto.example', 'refused', 'There is no such mailbox.')] }) },
  { name: '88-drafts', go: async (page) => { await reply(page); await page.keyboard.type('Half a thought'); await saved(page); await button(page, 'Close, keep as draft').click(); await goTo(page, 'Drafts'); await expect(page.locator('.row').first()).toBeVisible(); } },
  { name: '89-scheduled-list', go: async (page) => { await writing(async () => { await button(page, 'Send later').click(); await page.getByRole('button', { name: /Tomorrow morning/ }).click(); })(page); await turn(page, 'onItsWay', 'ravi', { state: 'unsure', people: [person(ravi, 'unsure')] }); await goTo(page, 'Scheduled'); await expect(page.locator('.row').nth(1)).toBeVisible(); } },
  { name: '90-new-one-for-later', go: async (page) => { await fresh(page); await page.keyboard.type('felix@northgatecycles.example\n'); await page.getByLabel('Subject').fill('Monday'); await editor(page).click(); await page.keyboard.type('See you.'); await button(page, 'Send later').click(); await page.getByRole('button', { name: /Monday morning/ }).click(); await goTo(page, 'Scheduled'); await page.locator('.row', { hasText: 'Monday' }).locator('[data-main]').click(); await expect(composer(page)).toContainText('Goes out later'); } },
  { name: '91-keyboard-open', on: 'phone', size: { width: 390, height: 480 }, go: writing() },
  { name: '92-small-phone-reply', on: 'phone', size: { width: 320, height: 640 }, go: writing() },
  { name: '93-search-help', go: search('') },
  { name: '94-search-hits', go: search('invoice') },
  { name: '95-search-asks', go: async (page) => { await turn(page, 'askProvider', 1000, 'po'); await search('invoice')(page); await expect(page.getByText(/still looking/i)).toBeVisible(); } },
  { name: '96-search-nothing', go: search('zeppelin') },
  { name: '97-first-run', query: 'state=first-run', go: async (page) => { await expect(page.getByLabel('Email address')).toBeFocused(); } },
  { name: '98-password', query: 'state=first-run', go: connect('ines@saltmarsh.example') },
  { name: '99-password-wrong', query: 'state=first-run', go: connect('ines@saltmarsh.example', async (page) => { await page.getByLabel('Password', { exact: true }).fill('wrong'); await page.keyboard.press('Enter'); await expect(page.getByRole('alert')).toContainText('did not take'); }) },
  { name: '100-google', query: 'state=first-run', go: connect('ines@gmail.example') },
  { name: '101-app-password', query: 'state=first-run', go: connect('ines@gmail.example', async (page) => { await button(page, 'Use an app password instead').click(); await expect(page.locator('.steps li')).toHaveCount(3); }) },
  { name: '102-own-servers', query: 'state=first-run', go: connect('ines@own.example', async (page) => { await button(page, 'Connect').click(); await expect(page.getByRole('alert')).toBeVisible(); }) },
  { name: '103-sign-in-again', query: 'state=expired', go: async (page) => { await button(page, 'Sign in again').click(); await expect(page.getByRole('heading', { name: 'Sign in to Accounts again' })).toBeVisible(); } },
  { name: '103-sign-in-again-long', query: 'state=expired', go: async (page) => { await page.evaluate(() => { const here = window.standIn as unknown as { boxes: { id: string; name: string }[]; box(id: string): object; tell(event: object): void }; here.boxes.find((one) => one.id === 'accounts')!.name = 'accounts.and.invoices@saltmarsh-studio.example'; here.tell({ is: 'mailbox', mailbox: here.box('accounts') }); }); await button(page, 'Sign in again').click(); const title = page.getByRole('heading', { name: /^Sign in to accounts\.and\.invoices/ }); await expect(title).toBeVisible(); expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1); } },
  { name: '104-settings', go: openSettings },
  { name: '105-settings-mailbox', go: async (page) => { await openSettings(page); const box = page.locator('.set-box').first(); await box.getByRole('button').first().click(); await box.getByRole('button', { name: 'Add an address' }).click(); await page.getByLabel('Email address', { exact: true }).fill('nobody'); await page.keyboard.press('Enter'); await box.getByRole('button', { name: 'Show them' }).click(); await box.getByRole('button', { name: 'Disconnect this mailbox' }).click(); await expect(box.getByText('Nobody is blocked.')).toBeVisible(); } },
  { name: '106-backup-well', go: async (page) => { await openSettings(page); await expect(page.getByText('Everything is backed up.')).toBeVisible(); await page.locator('#set-server').scrollIntoViewIfNeeded(); } },
  { name: '107-backup-trouble', go: backup({ problem: 'The folder is full.' }) },
  { name: '108-invitation-waits', go: async (page) => { await openRow(page, 'walk'); await turn(page, 'offline', true); await page.waitForTimeout(1500); await page.getByRole('region', { name: 'Invitation' }).getByRole('button', { name: 'Yes' }).click(); await expect(page.getByRole('region', { name: 'Invitation' })).toContainText('when Email answers again'); } },
  { name: '110-text-kept-back', go: async (page) => { await turn(page, 'keepBack', 'lead'); await row(page, 'lead').locator('[data-main]').click(); await expect(page.getByRole('note')).toBeVisible(); } },
  { name: '111-only-readable', go: async (page) => { await turn(page, 'may', 'accounts', 'read'); await openRow(page, 'po'); await expect(page.locator('.only-read')).toBeVisible(); } },
  { name: '112-cannot-send', go: async (page) => { await turn(page, 'cannotSend', 'accounts'); await expect(page.getByRole('alert')).toContainText('does not work'); } },
  { name: '113-too-big', go: writing(async (page) => { await turn(page, 'largest', 1024 * 1024); await page.getByLabel('Files to attach').setInputFiles([file('plan.pdf', 2 * 1024 * 1024)]); await expect(stop(page)).toContainText('This mail is too big'); }) },
  { name: '114-servers-found', query: 'state=first-run', go: connect('ines@found.example') },
  { name: '115-quote-left-out', go: writing(async (page) => { await button(page, 'Leave the quoted mail out').click(); await expect(button(page, 'Quote the mail you answer')).toBeVisible(); }) },
  { name: '116-provider-refused', go: async (page) => { await openRow(page, 'ravi'); await button(page, 'Star').first().click(); await settled(page); await turn(page, 'refuse', 'ravi'); await expect(toasts(page)).toContainText('did not do'); } },
  { name: '117-left-as-it-is', go: async (page) => { await out('ravi', { state: 'partly', closed: true, people: [person(ravi, 'accepted'), person('lena@quistphoto.example', 'refused', 'There is no such mailbox.')] })(page); await expect(page.locator('.message').last()).toContainText('did not get it'); } },
  { name: '118-who-is-blocked', go: async (page) => { await openSettings(page); const box = page.locator('.set-box').first(); await box.getByRole('button').first().click(); await button(page, 'Show them').first().click(); await expect(box).toContainText('Nobody is blocked.'); } },
  { name: '109-leave-by-mail', go: async (page) => { await openRow(page, 'numbers'); await button(page, 'Unsubscribe').click(); await expect(page.getByRole('dialog')).toContainText('A mail goes from you to'); } },
];
