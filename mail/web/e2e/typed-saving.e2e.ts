/** While a form is saved nothing is typed in it, a refusal gives all of it back, and a late answer closes only the window it belongs to. */
import { expect, type Locator, type Page } from '@playwright/test';
import { command, openSettings, reply, toasts } from './hand.ts';
import { openReplies } from './habit-states.ts';
import { ALWAYS, fromThread, openAway, ruleWindow, tried } from './rule-states.ts';
import { newTask } from './deft-states.ts';
import { isPhone, open, openRow, standInOnly, test } from './page.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
/** The next request to this waits until `go`, and then it is done, or refused with these words. */
async function hold(page: Page, what: RegExp): Promise<{ held: () => Promise<void>; go: (no?: string) => Promise<void> }> {
  await page.evaluate((what) => {
    const { standIn } = window, real = standIn.fetch, look = new RegExp(what), one = { held: 0, go: (_: string | null) => {} }, wait = new Promise<string | null>((done) => { one.go = done; });
    Object.assign(window, { hold: one });
    standIn.fetch = async (url, init) => {
      if (!look.test(`${init?.method ?? 'GET'} ${String(url)}`)) return real(url, init);
      standIn.fetch = real; one.held++;
      const no = await wait;
      return no === null ? real(url, init) : Response.json({ error: { code: 'busy-now', text: no, fix: null } }, { status: 409 });
    };
  }, what.source);
  type Held = { hold: { held: number; go: (no: string | null) => void } };
  return { held: () => expect.poll(() => page.evaluate(() => (window as unknown as Held).hold.held)).toBe(1), go: (no) => page.evaluate((no) => (window as unknown as Held).hold.go(no ?? null), no) };
}
/** Enter in the field saves it. What is typed after that goes nowhere, and after a no the keyboard is in the field again, at the same place. */
async function rests(page: Page, what: RegExp, field: Locator, words: string, press: () => Promise<void> = () => page.keyboard.press('Enter'), says = page.getByRole('alert').filter({ hasText: 'This is closed for a moment.' })) {
  await field.fill(words);
  const one = await hold(page, what);
  await press();
  await one.held();
  await page.keyboard.type(' and more');
  await expect(field).toHaveValue(words);
  // Neither does a press into it.
  await field.click({ force: true, timeout: 1000 }).catch(() => {});
  await page.keyboard.type('xyz');
  await expect(field).toHaveValue(words);
  await one.go('This is closed for a moment.');
  await expect(says).toBeVisible();
  await expect(field).toHaveValue(words);
}
const inField = async (page: Page, field: Locator, words: string) => { await expect(field).toBeFocused(); await page.keyboard.press('End'); await page.keyboard.type('!'); await expect(field).toHaveValue(`${words}!`); };
/** Something else lies over it when the answer comes: the commands on a desk. */
const over = async (page: Page) => { await command(page, 'arch'); return page.getByRole('dialog', { name: 'Commands' }); };
const stays = async (page: Page, commands: Locator) => { await expect(commands).toBeVisible(); await expect(page.getByRole('combobox', { name: 'Search commands and mail' })).toHaveValue('arch'); await expect(page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused(); };

test('out of office rests while it is saved, gives everything back after a no, and closes only itself', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page);
  await openAway(page);
  const window_ = page.getByRole('dialog', { name: 'Out of office' }), words = window_.getByRole('textbox', { name: 'Your words' }), on = window_.getByRole('button', { name: 'Switch it on' });
  await rests(page, /^PUT .*away$/, words, 'I am away until Monday.', async () => { await on.focus(); await page.keyboard.press('Enter'); });
  // It was on the button.
  await expect(on).toBeFocused();
  await words.focus(); await page.keyboard.press('End'); await page.keyboard.type(' Bye.');
  const one = await hold(page, /^PUT .*away$/);
  await on.click();
  await one.held();
  if (isPhone(page)) { await one.go(); await expect(window_).toHaveCount(0); await expect(toasts(page)).toContainText('answers by itself'); return; }
  const commands = await over(page);
  await one.go();
  await expect(window_).toHaveCount(0);
  await expect(toasts(page)).toContainText('answers by itself');
  await stays(page, commands);
});

test('a rule rests while it is saved, and closes only itself', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page);
  await fromThread(page, 'lena');
  await tried(page);
  const always = button(page, 'Always do this'), says = page.locator('.rule-says');
  let one = await hold(page, /^POST .*rules$/);
  await always.focus(); await page.keyboard.press('Enter');
  await one.held();
  const before = await says.innerText();
  await says.locator('.rule-word').first().click({ force: true, timeout: 1000 }).catch(() => {});
  await expect(page.locator('.menu')).toHaveCount(0);
  await one.go('This is closed for a moment.');
  await expect(ruleWindow(page).getByRole('alert')).toHaveText('This is closed for a moment.');
  await expect(says).toHaveText(before);
  await expect(always).toBeFocused();
  one = await hold(page, /^POST .*rules$/);
  await always.click();
  await one.held();
  const commands = isPhone(page) ? null : await over(page);
  await one.go();
  await expect(page.getByRole('dialog', { name: ALWAYS })).toHaveCount(0);
  await expect(toasts(page)).toContainText('from now on');
  if (commands) await stays(page, commands);
});

test('a new label and another name for one rest while they are saved', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page);
  await page.getByRole('button', { name: /^(Places|All places, mailboxes and labels)$/ }).click();
  await button(page, 'Change labels and folders').click();
  const mine = page.getByRole('dialog', { name: 'Labels and folders' }).getByRole('region', { name: 'Ines', exact: true }), made = mine.getByLabel('New label'), name = page.getByLabel('New name for Print');
  await rests(page, /^POST .*labels$/, made, 'Travel');
  await inField(page, made, 'Travel');
  await mine.getByRole('button', { name: 'Rename Print' }).click();
  await rests(page, /^PATCH .*labels\/print$/, name, 'Printers');
  await inField(page, name, 'Printers');
  // Its answer comes when another question about the same label stands there.
  const one = await hold(page, /^PATCH .*labels\/print$/);
  await page.keyboard.press('Enter');
  await one.held();
  await page.keyboard.press('Escape');
  await mine.getByRole('button', { name: 'Delete Print' }).click();
  await one.go();
  await expect(mine.getByRole('alert')).toContainText('Delete the label Printers!?');
  await expect(button(page, 'Keep it')).toBeVisible();
});

test('a label that is made in the menu of a rule leaves the next name alone that is typed there meanwhile', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page);
  await fromThread(page, 'lena');
  await tried(page);
  const name = page.getByRole('textbox', { name: 'New label' }), menu = async () => { await button(page, 'Do more with it').click(); await page.getByRole('menuitem', { name: 'Give it a label' }).click(); };
  await menu();
  await name.fill('Travel');
  const one = await hold(page, /^POST .*labels$/);
  await page.keyboard.press('Enter');
  await one.held();
  await page.keyboard.press('Escape');
  await expect(name).toHaveCount(0);
  await menu();
  await name.fill('Printers');
  await one.go();
  await expect(page.getByRole('dialog', { name: 'Label or folder' }).getByRole('button', { name: 'Travel' })).toBeVisible();
  await expect(name).toHaveValue('Printers');
  await page.keyboard.press('Escape');
  await expect(name).toHaveCount(0);
  await menu();
  await expect(name).toHaveValue('Printers');
});

test('a label that is made for a mail takes nothing from what was opened since', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page);
  await openRow(page, 'proof');
  if (isPhone(page)) { await button(page, 'More').last().click(); await page.getByRole('menuitem', { name: 'Label' }).click(); } else await page.keyboard.press('l');
  await page.getByRole('menuitem', { name: 'New label' }).click();
  const window_ = page.getByRole('dialog', { name: 'New label' }), task = page.getByRole('dialog', { name: 'New task' });
  await window_.getByLabel('Name').fill('Travel');
  const one = await hold(page, /^POST .*labels$/);
  await page.keyboard.press('Enter');
  await one.held();
  await page.keyboard.press('Escape');
  await expect(window_).toHaveCount(0);
  await newTask(page);
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await one.go();
  await expect(toasts(page)).toContainText('Label Travel added.');
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
});

test('a folder that is made for a mail takes nothing from what was opened since, and leaves the thread open', async ({ page }) => {
  standInOnly(page, 'an answer that is held back, and a mailbox with folders');
  test.skip(isPhone(page), 'The settings cover the list there.');
  await open(page);
  await page.evaluate(() => { const it = window.standIn as unknown as { boxes: { id: string; folders?: boolean }[]; box: (id: string) => object; tell: (event: object) => void }; for (const one of it.boxes) { one.folders = true; it.tell({ is: 'mailbox', mailbox: it.box(one.id) }); } });
  await openRow(page, 'proof');
  await page.keyboard.press('l');
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  const window_ = page.getByRole('dialog', { name: 'New folder' }), task = page.getByRole('dialog', { name: 'New task' });
  await window_.getByLabel('Name').fill('Travel');
  const one = await hold(page, /^POST .*labels$/);
  await page.keyboard.press('Enter');
  await one.held();
  await page.keyboard.press('Escape');
  await expect(window_).toHaveCount(0);
  await newTask(page);
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await one.go();
  await expect(toasts(page)).toContainText('Moved to Travel.');
  await expect(page.getByRole('dialog', { name: 'Throw it away?' })).toHaveCount(0);
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
});

test('an event rests while Deft is asked for the permission, and whoever closes it meanwhile stays here', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page, 'asks');
  await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'New event' }), title = window_.locator('#event-title'), allow = window_.getByRole('button', { name: 'Allow in Deft' }), begin = async () => { await button(page, 'More').last().click(); await page.getByRole('menuitem', { name: 'Make an event' }).click(); };
  await begin();
  await rests(page, /^POST .*auth\/start$/, title, 'Look at the proof', () => allow.click(), toasts(page).getByText('This is closed for a moment.'));
  const one = await hold(page, /^POST .*auth\/start$/);
  await allow.click();
  await one.held();
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Throw it away' }).click();
  await expect(window_).toHaveCount(0);
  await page.evaluate(() => { Object.assign(window, { stayed: true }); });
  await one.go();
  await page.clock.runFor(3000);
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
});

test('"Save as reply" rests while it is saved, and closes only itself', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page);
  await reply(page);
  await page.keyboard.type('We are open from nine to five.');
  await openReplies(page); await page.getByRole('menuitem', { name: 'Save as reply' }).click();
  const window_ = page.getByRole('dialog', { name: 'Save as reply' }), name = window_.getByRole('textbox', { name: 'Name', exact: true, includeHidden: true });
  await rests(page, /^POST .*replies$/, name, 'Hours');
  await inField(page, name, 'Hours');
  const one = await hold(page, /^POST .*replies$/);
  await page.keyboard.press('Enter');
  await one.held();
  const commands = isPhone(page) ? null : await over(page);
  await one.go();
  await expect(window_).toHaveCount(0);
  await expect(toasts(page)).toContainText('Saved as “Hours!”.');
  if (commands) await stays(page, commands);
});

test('the address of a mailbox rests while it is asked for, and an answer that comes late takes nothing from the next one', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page);
  await openSettings(page);
  const box = page.locator('.set-box').first();
  await box.getByRole('button').first().click();
  await button(page, 'Add an address').click();
  const email = box.getByLabel('Email address');
  await rests(page, /^POST .*send-as$/, email, 'studio@saltmarsh.example');
  await inField(page, email, 'studio@saltmarsh.example');
  await email.fill('studio@saltmarsh.example');
  const one = await hold(page, /^POST .*send-as$/);
  await page.keyboard.press('Enter');
  await one.held();
  // They have thought better of it, and type another one.
  await box.getByRole('button', { name: 'Cancel' }).click(); await button(page, 'Throw it away').click();
  await button(page, 'Add an address').click();
  await email.fill('print@saltmarsh.example');
  await one.go();
  await expect(button(page, 'Remove studio@saltmarsh.example')).toBeVisible();
  await expect(email).toHaveValue('print@saltmarsh.example');
  await expect(email).toBeFocused();
});

test('a new agent rests while its key is made, and gives everything back after a no', async ({ page }) => {
  standInOnly(page, 'an answer that is held back');
  await open(page);
  await openSettings(page);
  await button(page, 'Add an agent').click();
  const form = page.getByRole('dialog', { name: 'Add an agent' }), name = form.getByLabel('Name', { exact: true });
  await form.getByRole('checkbox', { name: /^Ines/ }).check();
  await rests(page, /^POST .*agents$/, name, 'Claude Code');
  await inField(page, name, 'Claude Code');
  await expect(form.getByRole('checkbox', { name: /^Ines/ })).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'The key of Claude Code!' })).toBeVisible();
});
