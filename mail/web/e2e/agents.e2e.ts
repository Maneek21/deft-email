/** The agents of a person on the page: what the window of the key does when something is in the way, and what becomes of a question. The whole way through the server is in test/e2e/ways/agents.e2e.ts. */
import { expect, type Page } from '@playwright/test';
import { adding, asked, atAgents } from './agent-states.ts';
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
test('an address that was copied is no key, and neither is one that the browser did not copy: the window still asks', async ({ page }) => {
  const clipboard = (works: boolean) => page.evaluate((works) => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { if (!works) throw new Error('no'); } } }); }, works);
  await clipboard(true);
  const key = await makeKey(page, 'My helper'), slip = key.getByRole('alert');
  await key.getByText('Another', { exact: true }).click();
  await button(page, 'Copy: Address').click();
  await expect(key.getByRole('status').first()).toHaveText('Copied');
  await button(page, 'Done').click();
  await expect(slip).toContainText('You have not copied the key.');
  await clipboard(false);
  await button(page, 'Copy: Key').click();
  await expect(key.getByRole('status').last()).toHaveText('It is marked. Copy it with your keyboard.');
  await expect(slip).toBeVisible();
  // With the keyboard it is the person who has it.
  await page.keyboard.press('Control+C');
  await expect(slip).toHaveCount(0);
  await button(page, 'Done').click();
  await expect(key).toHaveCount(0);
});
test('while the key is made the window stays, and a key that nobody can see any more ends', async ({ page }) => {
  await put(page, { slow: 1500 });
  const form = await adding(page), leave = () => (isPhone(page) ? page.goBack() : page.keyboard.press('Escape'));
  await expect(form.getByRole('checkbox').first()).toBeVisible();
  await form.getByLabel('Name').fill('Claude Code'); await box(page, 'Ines').check();
  await button(page, 'Make a key').click();
  await leave();
  await expect(form.getByRole('status')).toHaveText('Your key is being made. It is shown in a moment, and only once.');
  await expect(form.getByLabel('Name')).toHaveValue('Claude Code');
  await page.clock.runFor(4000);
  await expect(page.getByRole('dialog', { name: 'The key of Claude Code' })).toBeVisible();
  await put(page, { slow: 0 });
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } }); });
  await button(page, 'Copy: Command').click();
  await expect(page.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible();
  await button(page, 'Done').click();
  // The page goes somewhere else in that moment, as when a notice was pressed.
  await button(page, 'Add an agent').click();
  await form.getByLabel('Name').fill('Codex'); await box(page, 'Ines').check();
  await put(page, { slow: 1500 });
  await button(page, 'Make a key').click();
  await page.evaluate(() => { location.hash = '#/t/proof'; });
  await expect(form).toHaveCount(0);
  await page.clock.runFor(4000);
  await expect.poll(async () => (await heard(page)).filter((one) => one.line.startsWith('DELETE /api/agents/')).length).toBe(1);
  await expect.poll(() => page.evaluate(() => (window.standIn as unknown as { agents: { name: string }[] }).agents.map((one) => one.name))).toEqual(['Claude Code']);
});
test('what agents did: a refusal in plain words, the whole number of one press, and an undo that goes with its hour', async ({ page }) => {
  await turn(page, 'agentsHere');
  await atAgents(page);
  const log = page.locator('.agent-log');
  await expect(log).toContainText('Codex tried to read a thread it may not open.');
  await expect(log).toContainText('marked as read 4 threads:');
  await expect(log).toContainText('and 1 more');
  await expect(log.getByRole('button', { name: 'Undo' })).toHaveCount(2);
  // Fifty minutes later the one of nine minutes ago still works for a moment, and the one of eleven minutes ago does not.
  await page.clock.runFor(50 * 60_000);
  await expect(log.getByRole('button', { name: 'Undo' })).toHaveCount(1);
  await page.clock.runFor(2 * 60_000);
  await expect(log.getByRole('button', { name: 'Undo' })).toHaveCount(0);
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
test('what was done stays there with its undo, also when the last key has ended and nobody can make one', async ({ page }) => {
  await turn(page, 'agentsHere');
  await page.evaluate(() => { (window.standIn as unknown as { agents: unknown[] }).agents = []; });
  for (const one of ['ines', 'hello', 'accounts']) await turn(page, 'may', one, 'reply');
  await settled(page);
  await atAgents(page);
  await expect(page.locator('.agent-log').getByRole('button', { name: 'Undo' })).toHaveCount(2);
  await expect(button(page, 'Add an agent')).toHaveCount(0);
  await expect(page.getByText('An assistant such as Claude Code')).toHaveCount(0);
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
test('"Not now" closes the draft it was pressed for, and no other one that was opened since', async ({ page }) => {
  await reading(page);
  await put(page, { slow: 20_000 });
  await composer(page).getByRole('button', { name: 'Not now' }).click();
  await turn(page, 'draftBy', null, 'Codex', 'Hello Felix', undefined, 'The other one');
  // Before the answer is there another draft is open.
  await page.evaluate(() => { location.hash = '#/drafts'; });
  await page.locator('.row', { hasText: 'The other one' }).locator('[data-main]').click();
  await expect(composer(page)).toContainText('Hello Felix');
  await expect(toasts(page)).not.toContainText('It is not sent.');
  await page.clock.runFor(21_000);
  await expect(toasts(page)).toContainText('It is not sent. The draft stays.');
  await expect(composer(page)).toContainText('Hello Felix');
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
  await expect(stop(page)).toContainText('has changed this draft since you opened it');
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
test('a change that came while nobody looked is said at the first press, however long ago it was', async ({ page }) => {
  await reading(page);
  await turn(page, 'agentChanges', 'proof', { html: '<div>Friday does not work at all.</div>' });
  await page.clock.runFor(60_000);
  await press(page);
  await expect(stop(page)).toHaveText('Not sent. Claude Code has changed this draft since you opened it. Read it, then press Send again.');
  expect(await sent(page)).toEqual([]);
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
test('under a subject without end the words can still be reached, and the tools stay where they are', async ({ page }) => {
  await reading(page);
  await turn(page, 'agentChanges', 'proof', { subject: 'Your invoice of last week '.repeat(76), cc: Array.from({ length: 30 }, (_, i) => ({ name: `Colleague ${i}`, email: `c${i}@northwind.example` })) });
  const editor = composer(page).locator('[data-editor]'), send = composer(page).getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeInViewport();
  await composer(page).hover();
  await page.mouse.wheel(0, 9000);
  await expect(editor).toBeInViewport();
  await expect(send).toBeInViewport();
  // Neither the head nor the tools lie over the words.
  await editor.click({ position: { x: 5, y: 5 } });
  // What stops the mail is seen, wherever in it the person is.
  await turn(page, 'agentChanges', 'proof', { html: '<div>Friday does not work at all.</div>' });
  await composer(page).evaluate((el) => { el.scrollTop = 0; });
  await page.clock.runFor(60_000);
  await press(page);
  await expect(stop(page)).toContainText('has changed this draft since you opened it');
  await expect(stop(page)).toBeInViewport({ ratio: 1 });
  expect(await composer(page).evaluate((el) => { const foot = el.querySelector('.composer-foot')!.getBoundingClientRect(), stop = el.querySelector('.stop')!.getBoundingClientRect(); return stop.bottom <= foot.top + 1; })).toBe(true);
  await editor.click({ position: { x: 5, y: 5 } });
  await page.keyboard.type('Mine. ');
  await expect(editor).toContainText('Mine. ');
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
