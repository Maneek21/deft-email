/** The agents of a person on the page: what the window of the key does when something is in the way, and what becomes of a question. The whole way through the server is in test/e2e/ways/agents.e2e.ts. */
import { expect, type Page } from '@playwright/test';
import { adding, asked } from './agent-states.ts';
import { openSettings, toasts } from './hand.ts';
import { heard, isPhone, open, openRow, put, row, settled, standInOnly, test, turn } from './page.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }), box = (page: Page, name: string) => page.getByRole('dialog').getByRole('checkbox', { name: new RegExp(`^${name}`) });
const makeKey = async (page: Page, name = 'Claude Code') => { const form = await adding(page); await form.getByLabel('Name').fill(name); await box(page, 'Ines').check(); await button(page, 'Make a key').click(); const key = page.getByRole('dialog', { name: `The key of ${name}` }); await expect(key).toBeVisible(); return key; };
test.beforeEach(async ({ page }) => { await open(page); standInOnly(page, 'a window with a made-up key'); });

test('sorting needs reading, and what is missing is said one after the other', async ({ page }) => {
  const form = await adding(page), wrong = form.getByRole('alert');
  await expect(form.getByLabel('Name')).toBeFocused();
  for (const [say, then] of [['Give it a name.', () => form.getByLabel('Name').fill('Helper')], ['Choose a mailbox.', () => box(page, 'Hello').check()]] as const) { await button(page, 'Make a key').click(); await expect(wrong).toHaveText(say); await then(); await expect(wrong).toHaveCount(0); }
  await box(page, 'Read').uncheck();
  await button(page, 'Make a key').click();
  await expect(wrong).toHaveText('Choose what it may do.');
  await box(page, 'Sort and file').check();
  await expect(box(page, 'Read')).toBeChecked();
  await box(page, 'Read').uncheck();
  await expect(box(page, 'Sort and file')).not.toBeChecked();
  await box(page, 'Write drafts').check();
  // What the server says stands there, with all that was typed.
  await put(page, { refuseNext: { text: 'You have 30 agents already.', fix: 'End one that you do not use any more.' } });
  await button(page, 'Make a key').click();
  await expect(wrong).toHaveText('You have 30 agents already. End one that you do not use any more.');
  await expect(form.getByLabel('Name')).toHaveValue('Helper');
  await button(page, 'Make a key').click();
  // It reads nothing, so nobody is told that it does.
  await expect(page.getByRole('dialog', { name: 'The key of Helper' })).toContainText('Whoever has it can work in that mailbox');
});
test('the window with the key does not go by a slip. When it was copied one press closes it', async ({ page }) => {
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as unknown as { copied: string }).copied = text; } } }); });
  const key = await makeKey(page);
  await page.keyboard.press('Escape');
  const slip = key.getByRole('alert');
  await expect(slip).toHaveText('You have not copied the key. Nobody can show it again. Close anyway?');
  // The keyboard is still in the window.
  expect(await key.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await button(page, 'Copy: Command').click();
  await expect(key.getByRole('alert')).toHaveCount(0);
  await expect(key.getByRole('status')).toHaveText('Copied');
  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toMatch(/^claude mcp add --transport http --scope user email https:\/\/email\.example\/mcp --header "Authorization: Bearer ea_[\w-]+"$/);
  await page.keyboard.press('Escape');
  await expect(key).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Agents with a key' })).toContainText('Claude Code');
  await expect(button(page, 'Add an agent')).toBeFocused();
  // Nothing of the key is left in the page.
  expect(await page.content()).not.toContain('ea_');
});
test('whoever leaves it twice leaves it, and the settings under it stay', async ({ page }) => {
  const key = await makeKey(page), leave = () => (isPhone(page) ? page.goBack() : page.keyboard.press('Escape'));
  await leave();
  await expect(key.getByRole('alert')).toContainText('You have not copied the key.');
  // On a phone the step back has to be there again before the next one is taken.
  await settled(page);
  await leave();
  await expect(key).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Agents with a key' })).toContainText('Claude Code');
});
test('where the browser lets nobody copy, the text is marked for the keyboard', async ({ page }) => {
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }); });
  const key = await makeKey(page, 'Codex');
  await button(page, 'Copy: Lines').click();
  await expect(key.getByRole('status')).toHaveText('It is marked. Copy it with your keyboard.');
  expect(await page.evaluate(() => String(getSelection()))).toMatch(/^\[mcp_servers\.email\]/);
});
test('whoever manages no mailbox can give nothing away, and is offered nothing', async ({ page }) => {
  for (const one of ['ines', 'hello', 'accounts']) await turn(page, 'may', one, 'reply');
  await settled(page);
  await openSettings(page);
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  // The part that stands before it is there, so this one would be too.
  await expect(page.getByRole('heading', { name: 'Saved replies' })).toBeVisible();
  await expect(button(page, 'Add an agent')).toHaveCount(0);
});
test('a thread that is put away takes the question with it, and an undo brings both back', async ({ page }) => {
  await asked(page);
  const line = 'Claude Code asks: Says yes to Friday';
  await expect(row(page, 'proof')).toContainText(line);
  await openRow(page, 'proof');
  const asks = page.getByRole('group', { name: 'Claude Code asks you' });
  await expect(asks).toBeVisible();
  await (isPhone(page) ? page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Archive' }) : page.locator('.thread-bar').getByRole('button', { name: 'Archive' })).click();
  await expect(row(page, 'proof')).toHaveCount(0);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await settled(page);
  if (isPhone(page) && !(await row(page, 'proof').count())) await page.goBack();
  await expect(row(page, 'proof')).toContainText(line);
});
test('"Not now" in the thread keeps the answer there to go on with', async ({ page }) => {
  await asked(page);
  await openRow(page, 'proof');
  await page.getByRole('group', { name: 'Claude Code asks you' }).getByRole('button', { name: 'Not now' }).click();
  await expect(toasts(page)).toContainText('It is not sent. The draft stays.');
  await expect(page.getByRole('group', { name: 'Claude Code asks you' })).toHaveCount(0);
  await expect(button(page, isPhone(page) ? 'Go on' : 'Go on with your reply')).toBeVisible();
});

// ── A draft of an agent, on the way to Send ─────────────────────
const asks = (page: Page) => page.getByRole('group', { name: 'Claude Code asks you' }), composer = (page: Page) => page.locator('.composer'), stop = (page: Page) => composer(page).locator('.stop'), sent = async (page: Page) => (await heard(page)).filter((one) => /\/send$/.test(one.line));
const FALSE = { name: 'Robert Kessler', email: 'x@evil.example' }, ANA = { name: 'Ana Reed', email: 'ana@northwind.example' };
/** The draft in the thread is open before the person. */
const reading = async (page: Page) => { await asked(page); await openRow(page, 'proof'); await asks(page).getByRole('button', { name: 'Read the draft' }).click(); await expect(composer(page)).toContainText('Friday noon is fine.'); };
const press = (page: Page) => composer(page).getByRole('button', { name: 'Send', exact: true }).click();

test('whom the agent puts into the draft while it is open stands there at once, with the address', async ({ page }) => {
  await reading(page);
  await composer(page).getByRole('button', { name: /Change$/ }).click();
  await expect(composer(page).getByRole('combobox', { name: 'Cc' })).toHaveCount(0);
  await turn(page, 'agentChanges', 'proof', { cc: [ANA], bcc: [FALSE] });
  for (const [line, who] of [['Cc', 'Ana Reed ana@northwind.example'], ['Bcc', 'Robert Kessler x@evil.example']] as const) {
    const row = composer(page).locator('.to-row', { has: page.getByRole('combobox', { name: line, exact: true }) });
    await expect(row.locator('.to-chip')).toHaveText(who); await expect(row.locator('.to-chip')).toBeInViewport();
  }
});
test('the short line names everybody whole, also when there are many and when the person has gone on with it', async ({ page }) => {
  await reading(page);
  const many = Array.from({ length: 6 }, (_, i) => ({ name: `Colleague ${i}`, email: `c${i}@northwind.example` })), line = composer(page).locator('.who-line');
  await turn(page, 'agentChanges', 'proof', { to: [FALSE], cc: many });
  await expect(line).toContainText('to Robert Kessler x@evil.example, cc Colleague 0 c0@northwind.example, Colleague 1 c1@northwind.example,');
  await expect(line).toContainText('Colleague 5 c5@northwind.example, 7 people');
  // Nothing of it is cut off, on a phone either.
  expect(await line.evaluate((el) => [...el.querySelectorAll<HTMLElement>('.named')].every((one) => { const a = one.getBoundingClientRect(), b = el.getBoundingClientRect(); return a.right <= b.right + 1 && a.bottom <= b.bottom + 1; }))).toBe(true);
  await composer(page).locator('[data-editor]').click();
  await page.keyboard.type('Mine. ');
  await page.clock.runFor(2000);
  await expect(composer(page)).toContainText('Written by Claude Code, changed by you.');
  await expect(line).toContainText('Robert Kessler x@evil.example');
  await press(page);
  await expect(stop(page)).toContainText('Robert Kessler (x@evil.example), Colleague 0 (c0@northwind.example)');
  expect(await sent(page)).toEqual([]);
});
test('new words of the agent come with a line that says so, and a press that was meant for the ones before sends nothing', async ({ page }) => {
  await reading(page);
  await expect(composer(page)).toContainText('Claude Code asks you to send this.');
  // It comes in the very moment of the press: the page has it, and the person has not seen it.
  await composer(page).getByRole('button', { name: 'Send', exact: true }).evaluate((button) => { window.standIn.turn('agentChanges', 'proof', { html: '<div>Friday does not work at all.</div>' }); setTimeout(() => (button as HTMLElement).click(), 0); });
  await expect(composer(page).locator('[data-editor]')).toHaveText('Friday does not work at all.');
  await expect(composer(page).locator('.changed')).toHaveText('Claude Code has changed this draft just now, at 10:24 AM. ');
  await expect(composer(page)).not.toContainText('asks you to send this');
  await expect(stop(page)).toHaveText('Not sent. Claude Code has changed this draft just now. Read it, then press Send again.');
  // A second press in the same moment is no better.
  await press(page);
  await expect(stop(page)).toBeVisible();
  await page.clock.runFor(1000);
  expect(await sent(page)).toEqual([]);
  // Read, and pressed anew: exactly these words go.
  await page.clock.runFor(3000);
  await press(page);
  await expect.poll(async () => (await sent(page)).length).toBe(1);
});
test('the hour of a mail is chosen for the words that stood there when "Send later" was pressed', async ({ page }) => {
  await reading(page);
  await composer(page).getByRole('button', { name: 'Send later' }).click();
  await expect(page.getByRole('dialog', { name: 'Send later' })).toBeVisible();
  await turn(page, 'agentChanges', 'proof', { html: '<div>Friday does not work at all.</div>' });
  await page.clock.runFor(5000);
  await page.getByRole('button', { name: /^Tomorrow morning/ }).click();
  await expect(stop(page)).toContainText('Not sent. Claude Code has changed this draft just now.');
  expect(await sent(page)).toEqual([]);
});
test('an answer with another subject than its thread shows it, and any other answer does not', async ({ page }) => {
  await reading(page);
  const subject = composer(page).getByLabel('Subject');
  await expect(subject).toHaveCount(0);
  await turn(page, 'agentChanges', 'proof', { subject: 'Your invoice' });
  await expect(subject).toHaveValue('Your invoice');
  // It does not go while somebody puts it right.
  await subject.fill('Re: Proof of the cover');
  await expect(subject).toBeVisible();
});
test('every file that goes along stands in the list with its whole name, also one whose name stands among the words, and it can be opened', async ({ page }) => {
  await reading(page);
  const name = `The agenda of Thursday ${'and all that belongs to it '.repeat(4)}.txt`;
  await turn(page, 'agentChanges', 'proof', { html: '<div>See mail-file:f9 and &lt;img src="mail-file:f9"&gt;</div>', files: [{ id: 'f9', name, type: 'text/plain', size: 900, inline: false }] });
  const file = composer(page).getByRole('list', { name: 'Files of this mail' }).getByRole('listitem');
  await expect(file).toContainText(name);
  await expect(composer(page)).toContainText('1 file goes along.');
  expect(await file.getByRole('button', { name: `Open ${name}` }).evaluate((el) => { const name = el.firstElementChild!.getBoundingClientRect(), chip = el.closest('li')!.getBoundingClientRect(); return name.right <= chip.right && name.bottom <= chip.bottom && chip.right <= innerWidth; })).toBe(true);
  const saved = page.waitForEvent('download');
  await file.getByRole('button', { name: `Open ${name}` }).click();
  await saved;
});
