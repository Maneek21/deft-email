/** Rules and the automatic reply: what the hands do, with the mouse, the keys and a finger. The whole way through the server is walked in test/e2e/ways/rules.e2e.ts. */
import { expect, type Page } from '@playwright/test';
import { command, goTo, openSettings, toasts } from './hand.ts';
import { ALWAYS, archive, fromThread, inRules, openAway, ruleWindow, thrice, tried, word } from './rule-states.ts';
import { current, heard, isPhone, later, open, openRow, row, settled, standInOnly, test, turn } from './page.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }), item = (page: Page, name: string | RegExp) => page.locator('.menu').getByRole('menuitem', { name }).or(page.locator('.menu').getByRole('button', { name })).or(page.locator('.menu').getByRole('menuitemcheckbox', { name }));
const says = (page: Page, text: string) => expect(page.locator('.rule-says')).toHaveText(text), always = (page: Page) => button(page, 'Always do this').click();
const asked = async (page: Page, line: RegExp) => (await heard(page)).filter((one) => line.test(one.line));
/** Presses a thing the way this device does. */
const press = async (page: Page, what: ReturnType<typeof button>) => { if (isPhone(page)) await what.tap(); else await what.click(); };
const inbox = async (page: Page) => { if (isPhone(page) && !await page.locator('.list').count()) await button(page, 'Back to the list').click(); };

test('the label that was just given stands in the window, and the next mail goes there by itself, says so, and can be put back', async ({ page }) => {
  await open(page); await openRow(page, 'lena');
  if (isPhone(page)) { await button(page, 'More').last().tap(); await item(page, 'Label').tap(); } else await page.keyboard.press('l');
  await press(page, item(page, 'Clients'));
  await press(page, item(page, ALWAYS));
  await says(page, 'Mail from Lena Quist goes to the label Clients.');
  await press(page, button(page, 'Do more with it')); await press(page, item(page, 'Take it out of the inbox'));
  await says(page, 'Mail from Lena Quist goes to the label Clients and leaves the inbox.');
  await expect(page.locator('.rule-fits')).toContainText('1 mail of the last three months fits');
  await expect(page.locator('.rule-fits li')).toHaveCount(1);
  await always(page);
  await expect(ruleWindow(page)).toHaveCount(0);
  await expect(toasts(page)).toContainText('New mail like this is filed from now on.');
  // What lies there stays: nobody asked for it.
  await inbox(page);
  await turn(page, 'mailFrom', 'filed', 'lena', 'The pictures are ready');
  await openRow(page, 'filed');
  await expect(page.locator('.ruled')).toContainText('A rule took this out of the inbox and gave it the label Clients.');
  await inbox(page);
  await expect(row(page, 'filed')).toHaveCount(0);
  await openRow(page, 'filed');
  await press(page, button(page, 'Put it back'));
  await expect(toasts(page)).toContainText('Back in the inbox. No rule takes it away again.');
  await expect(page.locator('.ruled')).toHaveCount(0);
  await expect(page.locator('.links')).not.toContainText('Clients');
  // The keyboard stays with the mail, and one step back is one step.
  if (!isPhone(page)) { await expect(page.locator('[data-thread-scroll]')).toBeFocused(); await page.keyboard.press('z'); } else await button(page, /^Undo/).last().tap();
  await expect(page.locator('.ruled')).toContainText('A rule took this out of the inbox');
  await expect(page.locator('.links')).toContainText('Clients');
});

test('after a mail was archived the commands speak of that one, and not of the next that has opened', async ({ page }) => {
  test.skip(isPhone(page), 'There is no Ctrl K on a phone.');
  await open(page); await openRow(page, 'lena');
  await page.keyboard.press('e');
  await expect(page.locator('.toast')).toContainText('Thread archived.');
  expect(await current(page)).not.toBe('lena');
  await command(page, 'always do'); await page.keyboard.press('Enter');
  await says(page, 'Mail from Lena Quist leaves the inbox.');
  // The button that does it has the keyboard: Enter is all that is left.
  await tried(page);
  await expect(button(page, 'Always do this')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('from now on');
  expect((await asked(page, /POST \/api\/mailboxes\/ines\/rules$/)).map((one) => one.body)).toMatchObject([{ when: { from: { email: 'lena@quistphoto.example' } }, then: { place: 'out' } }]);
});

test('each word is changed where it stands, with keys alone, and Escape closes one thing at a time', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page); await openRow(page, 'board');
  await page.keyboard.press('.'); await item(page, ALWAYS).focus(); await page.keyboard.press('Enter');
  await expect(ruleWindow(page)).toBeVisible();
  // It has a label already, so this is what such mail gets. The first word is one step back from the first button.
  await says(page, 'Mail from Ruth Adeyemi goes to the label Clients.');
  await word(page, 'Whose mail').focus(); await page.keyboard.press('Enter');
  const menu = page.getByRole('dialog', { name: 'Whose mail' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0); await expect(ruleWindow(page)).toBeVisible(); await expect(word(page, 'Whose mail')).toBeFocused();
  await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await says(page, 'Mail from everybody at kestrelhousing.example goes to the label Clients.');
  await expect(word(page, 'Whose mail')).toBeFocused();
  // Something typed that is neither an address nor a domain is said there.
  await page.keyboard.press('Enter'); await page.getByRole('textbox', { name: 'An address, or a domain' }).fill('ruth'); await page.keyboard.press('Enter');
  await expect(menu).toContainText('Write it like ana@studio.example, or studio.example.');
  await page.getByRole('textbox', { name: 'An address, or a domain' }).fill('Ruth.Adeyemi@kestrelhousing.example'); await page.keyboard.press('Enter');
  await says(page, 'Mail from ruth.adeyemi@kestrelhousing.example goes to the label Clients.');
  await button(page, 'Only some of it').press('Enter'); await item(page, 'With words in the subject').press('Enter');
  await page.getByRole('textbox', { name: 'Words in the subject' }).fill('from the  board'); await page.keyboard.press('Enter');
  await says(page, 'Mail from ruth.adeyemi@kestrelhousing.example with “from the board” in the subject goes to the label Clients.');
  await expect(page.locator('.rule-fits')).toContainText('1 mail of the last three months fits');
  // One part can go when another is left to go by. What had the keyboard is gone, and the keyboard is still in the window.
  await word(page, 'Whose mail').press('Enter'); await item(page, 'Anybody').press('Enter');
  await says(page, 'Mail with “from the board” in the subject goes to the label Clients.');
  expect(await page.evaluate(() => document.querySelector('.dialog')!.contains(document.activeElement))).toBe(true);
  // It was changed, so this asks: once more Escape stays, and Tab and Enter throw it away.
  for (const key of ['Escape', 'Escape', 'Escape']) await page.keyboard.press(key);
  await expect(button(page, 'Keep it')).toBeFocused();
  for (const key of ['Tab', 'Enter']) await page.keyboard.press(key);
  await expect(ruleWindow(page)).toHaveCount(0);
  expect(await asked(page, /\/rules$/)).toEqual([]);
});

test('the same is done with what lies in the inbox, as one action with one Undo that takes the rule back too', async ({ page }) => {
  await open(page);
  await fromThread(page, 'crumb');
  await says(page, 'Mail from Colette Duval leaves the inbox.');
  const also = page.getByRole('checkbox', { name: /that lie in the inbox now/ });
  await expect(also).not.toBeChecked();
  const n = Number(/the (\d+)/.exec(await page.locator('.rule-form .check').innerText())![1]);
  expect(n).toBeGreaterThan(2);
  await press(page, also as never);
  await always(page);
  await expect(toasts(page)).toContainText(`${n} mails filed, and new mail like this from now on.`);
  await settled(page);
  await inbox(page);
  if (isPhone(page)) { await button(page, 'Places').tap(); await page.getByRole('dialog').getByRole('button', { name: 'More', exact: true }).tap(); await page.getByRole('dialog').getByRole('button', { name: /^Archive/ }).tap(); } else await goTo(page, 'Archive');
  await expect(row(page, 'signed')).toBeVisible();
  await expect(row(page, 'crumb')).toBeVisible();
  if (isPhone(page)) await button(page, /^Undo/).first().tap(); else await page.keyboard.press('z');
  await expect(row(page, 'signed')).toHaveCount(0);
  await expect(row(page, 'crumb')).toHaveCount(0);
  await inRules(page);
  await expect(page.locator('.rules-none')).toBeVisible();
});

test('whoever wanted it for what lies here meant those mails: with other words the tick is gone, and there is none before the new answer', async ({ page }) => {
  standInOnly(page, 'an answer that takes its time');
  await open(page); await fromThread(page, 'crumb'); await tried(page);
  const also = page.getByRole('checkbox', { name: /in the inbox now/ });
  await also.check();
  await page.evaluate(() => { window.standIn.slow = 1500; });
  await word(page, 'Whose mail').click(); await item(page, 'Everybody at lumenandrye.example').click();
  await expect(also).not.toBeChecked(); await expect(also).toBeDisabled();
  await expect(also).toBeEnabled(); await expect(also).not.toBeChecked();
});

test('an undo without a line can be pressed again, and then the rule and the mail are as before', async ({ page }) => {
  await open(page); await fromThread(page, 'lena'); await tried(page);
  await page.getByRole('checkbox', { name: /in the inbox now/ }).check(); await always(page);
  await expect(toasts(page)).toContainText('filed, and new mail like this from now on.');
  await settled(page); await inbox(page);
  await expect(row(page, 'lena')).toHaveCount(0);
  await turn(page, 'offline', true);
  const undo = page.locator('.toast').last().getByRole('button', { name: /^Undo/ });
  await press(page, undo);
  await expect(page.locator('.toast').last()).toContainText('Try it again.');
  // Neither of the two is half taken back.
  await expect(row(page, 'lena')).toHaveCount(0);
  await turn(page, 'offline', false);
  await press(page, undo);
  await expect(row(page, 'lena')).toBeVisible();
  await inRules(page);
  await expect(page.locator('.rules-none')).toBeVisible();
});

test('with one address of my own the choice says so, and a rule whose label goes while one looks at it says that', async ({ page }) => {
  standInOnly(page, 'a label that somebody else removes');
  await open(page); await fromThread(page, 'lena');
  await button(page, 'Only some of it').click(); await item(page, 'To my address').click();
  await word(page, 'To which address').click(); await expect(item(page, 'Any address')).toBeVisible();
  await page.keyboard.press('Escape'); await button(page, 'Cancel').click(); await button(page, 'Throw it away').click(); await inbox(page);
  await turn(page, 'rulesHere'); await inRules(page);
  await expect(page.locator('.kept-rule').first()).not.toContainText('is not there any more');
  await page.evaluate(() => { const here = window.standIn as unknown as { labels: { name: string; mailbox: string }[]; tellLabels(mailbox: string): void }, one = here.labels.find((label) => label.name === 'Clients')!; here.labels = here.labels.filter((label) => label !== one); here.tellLabels(one.mailbox); });
  await expect(page.locator('.kept-rule').first()).toContainText('Clients is not there any more, so this rule does nothing.');
});

test('in the settings the rules are sorted, switched off, changed and removed, and each of it is taken back', async ({ page }) => {
  await open(page);
  for (const [id, name] of [['lena', 'Lena Quist'], ['crumb', 'Colette Duval']] as const) { await fromThread(page, id); await says(page, `Mail from ${name} leaves the inbox.`); await always(page); await expect(ruleWindow(page)).toHaveCount(0); await inbox(page); }
  await inRules(page);
  const rules = page.locator('.kept-rule > p:first-child'), LENA = 'Mail from Lena Quist leaves the inbox.', COLETTE = 'Mail from Colette Duval leaves the inbox.', back = async () => press(page, button(page, /^Undo/).last());
  // The newest stands on top.
  await expect(rules).toHaveText([COLETTE, LENA]);
  await button(page, 'Move this rule down').first().click();
  await expect(rules).toHaveText([LENA, COLETTE]);
  await expect(button(page, 'Move this rule up').last()).toBeFocused();
  await back();
  await expect(rules).toHaveText([COLETTE, LENA]);
  await button(page, 'Switch off').first().click();
  await expect(page.locator('.kept-rule').first()).toContainText('Off. Nothing filed this month');
  await back();
  await expect(page.locator('.kept-rule').first()).not.toContainText('Off.');
  await button(page, 'Change this rule').last().click();
  await expect(ruleWindow(page, 'Change the rule')).toBeVisible();
  await word(page, 'Where it stands').click(); await item(page, 'Stands under Everything else').click();
  await button(page, 'Save').last().click();
  await expect(rules).toHaveText([COLETTE, 'Mail from Lena Quist stands under Everything else.']);
  await expect(button(page, 'Change this rule').last()).toBeFocused();
  await back();
  await expect(rules).toHaveText([COLETTE, LENA]);
  await button(page, 'Remove this rule').first().click();
  await expect(rules).toHaveText([LENA]);
  await expect(page.locator('#set-rules')).toBeFocused();
  await back();
  await expect(rules).toHaveText([COLETTE, LENA]);
});

test('a rule that somebody has changed meanwhile is not written over without a word', async ({ page }) => {
  standInOnly(page, 'a rule that is changed by somebody else');
  await open(page); await turn(page, 'rulesHere'); await inRules(page);
  await button(page, 'Change this rule').first().click();
  await expect(ruleWindow(page, 'Change the rule')).toBeVisible();
  await page.evaluate(() => { const [one] = (window.standIn as unknown as { rules: { version: number; then: object }[] }).rules; one!.version += 5; one!.then = { place: 'out' }; });
  await button(page, 'Do more with it').click(); await item(page, 'Give it a star').click();
  await button(page, 'Save').last().click();
  await expect(ruleWindow(page, 'Change the rule')).toContainText('Somebody has changed this rule meanwhile. Save again to put yours in its place.');
  await button(page, 'Save').last().click();
  await expect(page.locator('.kept-rule').first()).toContainText('goes to the label Clients, leaves the inbox and gets a star.');
});

test('after the third time it is offered once, and a no counts for good', async ({ page }) => {
  await open(page); await thrice(page);
  const question = page.locator('.toast', { hasText: 'Always do this with mail from Cloudbarn?' });
  await expect(question).toContainText('Thread archived.');
  await press(page, question.getByRole('button', { name: 'No' }));
  await expect(question).toHaveCount(0);
  await turn(page, 'mailFrom', 'more-3', 'cloudbarn', 'One more invoice', undefined, { group: 'needs' }); await archive(page, 'more-3');
  await settled(page);
  await expect(page.locator('.toast').last()).toContainText('Thread archived.');
  await expect(question).toHaveCount(0);
});
test('a question that comes late stays where its message stood, so that Undo is still for what was done last', async ({ page }) => {
  standInOnly(page, 'an answer that takes its time');
  await open(page); await thrice(page, 2);
  await turn(page, 'mailFrom', 'more-2', 'cloudbarn', 'Your invoice, 2', undefined, { group: 'needs' }); await openRow(page, 'more-2');
  await page.evaluate(() => { window.standIn.slow = 900; });
  if (isPhone(page)) await button(page, 'Archive').click(); else await page.keyboard.press('e');
  await expect(row(page, 'more-2')).toHaveCount(0);
  await openRow(page, 'lena'); await button(page, 'Star').first().click();
  await expect(page.locator('.toast').last()).toContainText('Thread starred.');
  await expect(page.locator('.toast').first()).toContainText('Always do this with mail from Cloudbarn?');
  await expect(page.locator('.toast').last()).toContainText('Thread starred.');
});
test('a yes opens the window with what was done, and its Undo is still that of the mail', async ({ page }) => {
  await open(page); await thrice(page);
  const question = page.locator('.toast', { hasText: 'Always do this with mail from Cloudbarn?' });
  await expect(question.getByRole('button', { name: /^Undo/ })).toBeVisible();
  await press(page, question.getByRole('button', { name: 'Always' }));
  await says(page, 'Mail from Cloudbarn leaves the inbox.');
  await always(page); await expect(ruleWindow(page)).toHaveCount(0);
  await turn(page, 'mailFrom', 'more-4', 'cloudbarn', 'The next invoice');
  await openRow(page, 'more-4');
  await expect(page.locator('.ruled')).toContainText('A rule took this out of the inbox.');
});

test('whoever only reads a mailbox sees its rules and can not touch them', async ({ page }) => {
  await open(page); await fromThread(page, 'lena'); await always(page); await expect(ruleWindow(page)).toHaveCount(0); await inbox(page);
  await turn(page, 'mailFrom', 'filed', 'lena', 'The pictures are ready'); await turn(page, 'may', 'ines', 'read');
  await openRow(page, 'filed');
  await expect(page.locator('.ruled')).toContainText('A rule took this out of the inbox.');
  await expect(page.locator('.ruled button')).toHaveCount(0);
  await button(page, 'More').last().click();
  await expect(item(page, 'Print')).toBeVisible(); await expect(item(page, ALWAYS)).toHaveCount(0);
  await page.keyboard.press('Escape'); await inbox(page); await inRules(page);
  const mine = page.getByRole('group', { name: 'Rules of Ines' });
  await expect(mine).toContainText('Mail from Lena Quist leaves the inbox.');
  await expect(mine).toContainText('Whoever manages this mailbox changes them.');
  await expect(mine.getByRole('button')).toHaveCount(0);
});

test('out of office is set in one window, says so over the list, and one press ends it', async ({ page }) => {
  await open(page); await openAway(page);
  const window_ = page.getByRole('dialog', { name: 'Out of office' });
  await page.getByRole('combobox', { name: 'Mailbox' }).selectOption({ label: 'Ines' });
  await button(page, 'Switch it on').click();
  await expect(window_).toContainText('Write some words first.');
  await expect(page.getByRole('textbox', { name: 'Your words' })).toBeFocused();
  await page.keyboard.type('Back on Tuesday.');
  await page.getByLabel('Until').fill('2026-12-01T09:00');
  await button(page, 'Switch it on').click();
  await expect(window_).toContainText('It would end before it begins.');
  await page.getByLabel('Until').fill('2026-12-15T09:00');
  await page.getByText('Only people I know').click();
  await button(page, 'Switch it on').click();
  await expect(window_).toHaveCount(0);
  await expect(toasts(page)).toContainText('Ines answers by itself until Tue, Dec 15, 9:00 AM.');
  const line = page.locator('.away-line');
  await expect(line).toContainText('Ines answers by itself until Tue, Dec 15, 9:00 AM.');
  await press(page, line.getByRole('button'));
  await expect(line).toHaveCount(0);
  await press(page, button(page, /^Undo/).last());
  await expect(line).toBeVisible();
  // The words are what the provider has.
  await openAway(page); await page.getByRole('combobox', { name: 'Mailbox' }).selectOption({ label: 'Ines' });
  await expect(page.getByRole('textbox', { name: 'Your words' })).toHaveValue('Back on Tuesday.');
  await expect(page.getByRole('radio', { name: 'Only people I know' })).toBeChecked();
  await page.keyboard.press('Escape');
});
test('words that are only for people outside the company stay like that, and the others are not asked for', async ({ page }) => {
  await open(page); standInOnly(page, 'a mailbox of a company at Microsoft');
  const window_ = page.getByRole('dialog', { name: 'Out of office' }), hello = async () => { await openAway(page); await page.getByRole('combobox', { name: 'Mailbox' }).selectOption({ label: 'Hello' }); };
  await turn(page, 'answers', 'hello', { text: '', outside: 'Back soon.' });
  await hello(); await page.getByRole('textbox', { name: 'To everybody else' }).fill('We are back on Monday.'); await button(page, 'Save').click();
  await expect(window_).toHaveCount(0);
  await expect(toasts(page)).toContainText('The automatic reply is changed.');
  await hello();
  const ours = page.getByRole('textbox', { name: 'To people in your company' });
  await expect(ours).toHaveValue('');
  await expect(page.getByRole('textbox', { name: 'To everybody else' })).toHaveValue('We are back on Monday.');
  await ours.fill('Ask Tomás until Monday.'); await button(page, 'Save').click();
  await expect(window_).toHaveCount(0);
  // Whoever has words for both and takes one away is asked for it.
  await hello(); await expect(ours).toHaveValue('Ask Tomás until Monday.'); await ours.fill(''); await button(page, 'Save').click();
  await expect(window_).toContainText('Write some words first.');
});
test('when its last day is over the line goes by itself, also when it was set somewhere else', async ({ page }) => {
  await open(page);
  await turn(page, 'answers', 'ines', { until: Date.parse('2026-12-08T11:00:00+01:00') });
  const line = page.locator('.away-line');
  await expect(line).toContainText('until today, 11:00 AM');
  await later(page, 40 * 60_000);
  await expect(line).toHaveCount(0);
});
test('the provider is asked for its permission only then, and what was written is there again after it', async ({ page }) => {
  await open(page, 'asks'); await openAway(page);
  await page.getByRole('textbox', { name: 'Your words' }).fill('I am away.\n\nInes');
  await button(page, 'Switch it on').click();
  await expect(page.getByRole('dialog', { name: 'Out of office' })).toContainText('Google has to allow this first.');
  await button(page, 'Go to Google').click();
  await expect(button(page, 'Switch it on')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Your words' })).toHaveValue('I am away.\n\nInes');
  // Before the way there and back the page asked for exactly this.
  expect(await page.evaluate(() => (JSON.parse(sessionStorage.getItem('stand-in')!) as { url?: string; body?: string }[]).flatMap((one) => (one.url?.endsWith('/reconnect') ? [(JSON.parse(one.body!) as { alsoFor?: string }).alsoFor] : [])))).toEqual(['away']);
  await button(page, 'Switch it on').click();
  await expect(page.locator('.away-line')).toBeVisible();
});
test('without a line the window says so and keeps the sentence', async ({ page }) => {
  await open(page); await fromThread(page, 'lena'); await tried(page);
  await turn(page, 'offline', true);
  await always(page);
  await expect(ruleWindow(page)).toContainText('Email could not be reached.');
  await turn(page, 'offline', false);
  await always(page);
  await expect(ruleWindow(page)).toHaveCount(0);
});
