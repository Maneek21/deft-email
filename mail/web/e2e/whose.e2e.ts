/** Whose is this thread: giving, taking, seeing and finding, by keyboard and by thumb. Two people at two pages stand in test/e2e/whose.e2e.ts. */
import { expect, type Page } from '@playwright/test';
import { asked, command, editor, goTo, later, openSettings, reply, send, toasts } from './hand.ts';
import { isPhone, isReal, open, openRow, row, settled, shown, standInOnly, test, turn } from './page.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const chip = (page: Page) => page.locator('.thread .has-chip'), has = (page: Page, id: string) => row(page, id).locator('.row-has'), options = (page: Page) => page.getByRole('option');
const inbox = async (page: Page) => { if (isPhone(page) && !await page.locator('.list').count()) await button(page, 'Back to the list').click(); };
/** The number beside a place, as it is said. */
const place = (page: Page, name: string) => page.getByRole('navigation', { name: isPhone(page) ? 'Places' : 'Main places' }).getByRole('button', { name: new RegExp(`^${name}`) });
/** What the head of the open thread says, whether the face is here or only its letter. */
const says = (page: Page, whose: string, how: { timeout?: number } = {}) => expect(chip(page)).toHaveAccessibleName(`${whose}, change`, how);
/** The window opens the way this device does it, for the open thread. */
const giveTo = async (page: Page, name: string | RegExp) => { if (isPhone(page)) await chip(page).tap(); else await page.keyboard.press('h'); await options(page).filter({ hasText: name }).click(); };
const given = async (page: Page) => (await asked(page, /POST \/api\/actions$/)).map((one) => one.body as { do: string; person: string | null; threads: { id: string }[] }).filter((one) => one.do === 'own').map((one) => `${one.threads.map(({ id }) => id).join(' ')} ${one.person}`);

test('one press gives a thread to a colleague: the head and the row say who has it, and one step takes it back', async ({ page }) => {
  await open(page); await openRow(page, 'lead');
  await says(page, 'Nobody has it');
  if (isPhone(page)) await chip(page).tap(); else await page.keyboard.press('h');
  // Oneself first, then by name, and nobody at the end. Nobody has it now, and it says so.
  await expect(options(page)).toHaveText(['Me', 'Bea Sutton', 'Hanne Vik', 'Jonas Weld', 'Oscar Lind', 'Priya Nair', 'Tomás Rey', /^Nobody/]);
  await options(page).filter({ hasText: 'Hanne' }).click();
  await expect(toasts(page)).toContainText('Hanne has it now.');
  await says(page, 'Hanne has it');
  await inbox(page);
  await expect(has(page, 'lead')).toHaveAccessibleName('Hanne has it');
  await expect(has(page, 'lead')).toHaveAttribute('data-tip', 'Hanne has it');
  await button(page, /^Undo/).click();
  await expect(has(page, 'lead')).toHaveCount(0);
  await settled(page);
  expect(await given(page)).toEqual(['lead hanne']);
  // Whoever was given something last stands right after oneself.
  await openRow(page, 'lead');
  await giveTo(page, 'Tomás');
  await says(page, 'Tomás has it');
  await settled(page);
  if (isPhone(page)) await chip(page).tap(); else await page.keyboard.press('h');
  await expect(options(page).first()).toHaveText('Me');
  await expect(options(page).nth(1)).toHaveText(/^Tomás Rey/);
  await expect(options(page).nth(1)).toContainText('Has it');
  await options(page).last().click();
  await expect(toasts(page)).toContainText('Nobody has it now.');
  await says(page, 'Nobody has it');
});

test('typing narrows the list, and the keys alone are enough', async ({ page }) => {
  test.skip(isPhone(page), 'There are no keys on a phone.');
  await open(page); await openRow(page, 'lead');
  await page.keyboard.press('h');
  await expect(page.getByRole('combobox', { name: 'A name' })).toBeFocused();
  await page.keyboard.type('vik');
  await expect(options(page)).toHaveText(['Hanne Vik']);
  await page.keyboard.press('Enter');
  await says(page, 'Hanne has it');
  await page.keyboard.press('Shift+H');
  await says(page, 'You have it');
  await expect(toasts(page)).toContainText('You have it now.');
  // What is so already is said, and asks nobody.
  await page.keyboard.press('Shift+H');
  await expect(toasts(page)).toContainText('You have it already.');
  await page.keyboard.press('h'); await page.keyboard.type('nob'); await expect(options(page)).toHaveText(['Nobody']); await page.keyboard.press('Enter');
  await says(page, 'Nobody has it');
  await page.keyboard.press('h'); await page.keyboard.type('zebra');
  await expect(options(page)).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Give to' })).toContainText('Nobody of that name may answer in this mailbox.');
  await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Give to' })).toHaveCount(0);
  await settled(page);
  expect(await given(page)).toEqual(['lead hanne', 'lead ines', 'lead null']);
  // The commands call it what others call it too.
  await command(page, 'assign');
  await expect(options(page).filter({ hasText: 'Give to' })).toBeVisible(); await expect(options(page).filter({ hasText: 'Take it' })).toBeVisible();
  await options(page).filter({ hasText: 'Take it' }).click();
  await says(page, 'You have it');
});

test('several at once, by the bar over them, are one step', async ({ page }) => {
  await open(page);
  await goTo(page, 'Nobody has it');
  if (isPhone(page)) {
    // A long press chooses the first.
    const { x, y } = (await row(page, 'fennel').boundingBox())!, press = (type: string) => row(page, 'fennel').locator('.row-slide').dispatchEvent(type, { clientX: x + 60, clientY: y + 20, pointerId: 1, isPrimary: true, pointerType: 'touch', bubbles: true });
    await expect(async () => { await press('pointerdown'); await page.clock.runFor(700); await press('pointerup'); await expect(page.locator('.chosen-bar')).toBeVisible({ timeout: 300 }); }).toPass();
    await row(page, 'noor').locator('[data-main]').tap();
  } else for (const id of ['fennel', 'noor']) await row(page, id).locator('[data-main]').click({ modifiers: ['ControlOrMeta'] });
  await button(page, 'Give to').click();
  await options(page).filter({ hasText: 'Hanne' }).click();
  await expect(toasts(page)).toContainText('Hanne has 2 threads now.');
  // Nobody can add one note to several.
  await expect(button(page, 'Add a note')).toHaveCount(0);
  await expect(row(page, 'fennel')).toHaveCount(0); await expect(row(page, 'noor')).toHaveCount(0);
  await button(page, /^Undo/).click();
  await expect(row(page, 'fennel')).toBeVisible(); await expect(row(page, 'noor')).toBeVisible();
  await settled(page);
  const [one] = await given(page);
  expect([one!.split(' ').at(-1), one!.split(' ').slice(0, 2).sort()]).toEqual(['hanne', ['fennel', 'noor']]);
});

test('those from two mailboxes can be given to who may answer in both, and what is one’s own is left out', async ({ page }) => {
  test.skip(isPhone(page), 'The same window on both.');
  await open(page);
  for (const id of ['lead', 'po', 'proof']) await row(page, id).locator('[data-main]').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('h');
  await expect(options(page)).toHaveText(['Me', 'Tomás Rey', /^Nobody/]);
  await options(page).filter({ hasText: 'Tomás' }).click();
  await expect(toasts(page)).toContainText('Tomás has 2 threads now.');
  await expect(has(page, 'lead')).toHaveAccessibleName('Tomás has it'); await expect(has(page, 'po')).toHaveAccessibleName('Tomás has it');
  await expect(has(page, 'proof')).toHaveCount(0);
});

test('in a mailbox of one person there is none of it', async ({ page }) => {
  await open(page); await openRow(page, 'proof');
  await expect(page.locator('.thread-head')).toBeVisible();
  await expect(chip(page)).toHaveCount(0);
  if (!isPhone(page)) { await page.keyboard.press('h'); await page.keyboard.press('Shift+H'); }
  await button(page, 'More').last().click();
  await expect(page.getByRole('menuitem', { name: 'Label' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Give to' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(await given(page)).toEqual([]);
  // And who shares no mailbox at all hears nothing of it anywhere.
  standInOnly(page, 'nobody is taken out of six lists by hand');
  await turn(page, 'shareWith', 'accounts', 'tomas', null);
  for (const one of ['tomas', 'priya', 'jonas', 'hanne', 'oscar', 'bea']) await turn(page, 'shareWith', 'hello', one, null);
  if (isPhone(page)) { await inbox(page); await button(page, 'Places').click(); } else { await page.keyboard.press('?'); await expect(page.getByRole('region', { name: 'All shortcuts' })).toContainText('Move to'); await expect(page.getByRole('region', { name: 'All shortcuts' })).not.toContainText(/Give to|Take it|Given to me|Nobody has it/); await page.keyboard.press('Escape'); }
  await expect(place(page, 'Starred')).toBeVisible();
  await expect(place(page, 'Given to me')).toHaveCount(0); await expect(place(page, 'Nobody has it')).toHaveCount(0);
});

test('what a colleague does shows at once, and the later one counts', async ({ page }) => {
  await open(page); await openRow(page, 'lead');
  await turn(page, 'gives', 'tomas', ['lead'], 'tomas');
  await says(page, 'Tomás has it');
  await giveTo(page, 'Hanne');
  await says(page, 'Hanne has it');
  await settled(page);
  await turn(page, 'gives', 'tomas', ['lead'], 'bea');
  await says(page, 'Bea has it');
  // A step back brings back what was there before the press.
  await inbox(page);
  await expect(has(page, 'lead')).toHaveAccessibleName('Bea has it');
});

test('there is a place for what one has and one for what nobody has, each with its number', async ({ page }) => {
  await open(page);
  await turn(page, 'gives', 'tomas', ['lead', 'po'], 'ines');
  const look = async () => { if (isPhone(page)) await button(page, 'Places').click(); }, shut = async () => { if (isPhone(page)) await page.keyboard.press('Escape'); };
  await look();
  await expect(place(page, 'Given to me')).toHaveAccessibleName(/^Given to me,? ?2$/);
  await expect(place(page, 'Nobody has it')).toHaveAccessibleName(/\d$/);
  const free = Number(/\d+$/.exec(await place(page, 'Nobody has it').evaluate((one) => one.getAttribute('aria-label') ?? one.textContent!))![0]);
  await shut();
  if (isPhone(page)) await goTo(page, 'Given to me'); else { await page.keyboard.press('g'); await page.keyboard.press('m'); }
  await expect(page.getByRole('heading', { name: 'Given to me' })).toBeVisible();
  await expect.poll(() => shown(page)).toEqual(['po', 'lead']);
  await openRow(page, 'lead');
  // It is done with, and still theirs: it stands below the others, and the number counts it no more.
  if (isPhone(page)) await button(page, 'Archive').tap(); else await page.keyboard.press('e');
  await expect(page.getByText('Not in the inbox')).toBeVisible();
  await expect.poll(() => shown(page)).toEqual(['po', 'lead']);
  await look();
  await expect(place(page, 'Given to me')).toHaveAccessibleName(/^Given to me,? ?1$/);
  await shut();
  if (isPhone(page)) await goTo(page, 'Nobody has it'); else { await page.keyboard.press('g'); await page.keyboard.press('n'); }
  await expect(row(page, 'fennel')).toBeVisible();
  expect(await shown(page)).not.toContain('proof');
  await openRow(page, 'fennel');
  await giveTo(page, 'Me');
  // It has left the place, and stays open for the one who takes it.
  await says(page, 'You have it'); await expect(page.locator('.thread-head')).toContainText('Thank you, and a small thing');
  await inbox(page);
  await expect(row(page, 'fennel')).toHaveCount(0);
  await look();
  await expect(place(page, 'Nobody has it')).toHaveAccessibleName(new RegExp(`^Nobody has it,? ?${free - 1}$`));
});

test('a mailbox that is chosen there opens its own inbox', async ({ page }) => {
  test.skip(isPhone(page), 'The same function on both.');
  await open(page);
  await page.keyboard.press('g'); await page.keyboard.press('n');
  await expect(page.getByRole('heading', { name: 'Nobody has it' })).toBeVisible();
  await page.keyboard.press('2');
  await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
  await expect(row(page, 'proof')).toBeVisible();
});

test('it is found by "with:", and the names are offered while one types', async ({ page }) => {
  await open(page);
  await turn(page, 'gives', 'tomas', ['lead'], 'hanne'); await turn(page, 'gives', 'tomas', ['po'], 'ines');
  if (isPhone(page)) await button(page, 'Search').tap(); else await page.keyboard.press('/');
  const field = page.getByRole('searchbox', { name: 'Search mail' }), offered = page.getByRole('group', { name: 'People' });
  await expect(page.locator('.search-help')).toContainText('with:me');
  await field.fill('with:');
  await expect(offered.getByRole('button').first()).toHaveText('You have it');
  await field.fill('with:ha');
  await offered.getByRole('button', { name: 'Hanne has it' }).click();
  await expect(field).toHaveValue('with:Hanne ');
  await expect.poll(() => shown(page)).toEqual(['lead']);
  // What is typed whole is not offered once more.
  await expect(offered).toHaveCount(0);
  await field.fill('with:me'); await expect.poll(() => shown(page)).toEqual(['po']);
  await field.fill('with:nobody in:inbox');
  await expect(row(page, 'fennel')).toBeVisible(); await expect(row(page, 'proof')).toHaveCount(0); await expect(row(page, 'lead')).toHaveCount(0);
  // Without the word before it: who wrote it, and who has it.
  await field.fill('hann');
  await expect(offered.getByRole('button')).toHaveText(['From Hanne Vik', 'Hanne has it']);
  await offered.getByRole('button', { name: 'Hanne has it' }).click();
  await expect.poll(() => shown(page)).toEqual(['lead']);
});

test('whoever answers has it, from the moment the mail has gone and not before', async ({ page }) => {
  await open(page); await reply(page, 'lead');
  await editor(page).pressSequentially('Thursday suits us.');
  await send(page);
  await expect(toasts(page)).toContainText('Sending');
  await settled(page);
  // It can still be taken back, and then nothing has changed.
  await button(page, /^Undo/).last().click();
  await expect(editor(page)).toContainText('Thursday suits us.');
  await says(page, 'Nobody has it');
  await send(page);
  await settled(page);
  await says(page, 'Nobody has it');
  await later(page);
  await says(page, 'You have it', { timeout: 10_000 });
});

test('what somebody has stays theirs when another one answers, and a new mail is nobody’s answer', async ({ page }) => {
  await open(page);
  await turn(page, 'gives', 'tomas', ['lead'], 'tomas');
  await reply(page, 'lead');
  await editor(page).pressSequentially('Thursday suits us.');
  await send(page); await settled(page);
  const waits = page.locator('.message').getByText('Goes out in a moment');
  await expect(waits).toBeVisible();
  await later(page);
  await expect(waits).toHaveCount(0, { timeout: 10_000 });
  await says(page, 'Tomás has it');
});

test('who is given something hears of it once, however many it are', async ({ page }) => {
  await open(page);
  await turn(page, 'gives', 'tomas', ['lead'], 'ines');
  await expect(page.locator('.toast')).toHaveText(/^Tomás gave you: New website for a law firm/);
  await turn(page, 'gives', 'tomas', ['po', 'fennel'], 'ines');
  await expect(page.locator('.toast')).toHaveCount(1);
  await expect(page.locator('.toast')).toHaveText(/^Tomás gave you 3 threads\./);
  await page.locator('.toast').getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('heading', { name: 'Given to me' })).toBeVisible();
  // What is given to others, or taken by them, is told to nobody.
  await expect(page.locator('.toast')).toHaveCount(0);
  await turn(page, 'gives', 'tomas', ['noor'], 'hanne'); await turn(page, 'gives', 'tomas', ['idris'], 'tomas');
  await expect.poll(() => shown(page)).toEqual(['po', 'lead', 'fennel']);
  await expect(page.locator('.toast')).toHaveCount(0);
  await turn(page, 'gives', 'tomas', ['college'], 'ines');
  await page.locator('.toast').getByRole('button', { name: 'Open' }).click();
  await says(page, 'You have it');
  await expect(page.locator('.thread-head')).toContainText('Can two students visit?');
});

test('a browser that may show notices says it there too, and new mail in a thread that a colleague has is not told', async ({ page }) => {
  standInOnly(page, 'the notices of the browser are the same with both');
  test.skip(isPhone(page), 'A phone has no such notices without the server.');
  await page.addInitScript(() => { const told: string[] = []; Object.assign(window, { told, Notification: class { static permission = 'granted'; static requestPermission = async () => 'granted'; onclick = null; constructor(title: string, { silent = false } = {}) { told.push(`${title}${silent ? ' (quiet)' : ''}`); } close() {} } }); document.hasFocus = () => false; });
  await open(page);
  const told = () => page.evaluate(() => (window as unknown as { told: string[] }).told);
  await turn(page, 'gives', 'tomas', ['lead'], 'ines');
  await expect.poll(told).toEqual(['Tomás gave you: New website for a law firm (quiet)']);
  await turn(page, 'gives', 'tomas', ['po'], 'tomas');
  await turn(page, 'arriveOn', 'po', 'And one more thing.'); await turn(page, 'arriveOn', 'lead', 'And one more thing.');
  await expect.poll(told).toEqual(['Tomás gave you: New website for a law firm (quiet)', 'Henrik Stone']);
});

test('the note for a colleague begins with the name, and the name is told with it', async ({ page }) => {
  await open(page); await openRow(page, 'lead');
  await giveTo(page, 'Hanne');
  await button(page, 'Add a note').click();
  const note = page.getByRole('textbox', { name: 'Private note for the team' });
  await expect(note).toBeFocused();
  await expect(note).toHaveValue('@Hanne ');
  await page.waitForTimeout(150);
  await page.keyboard.type('they want one price.');
  await expect(note).toHaveValue('@Hanne they want one price.');
  await page.keyboard.press('Enter');
  await expect(page.locator('.note-text').last()).toHaveText('@Hanne they want one price.');
  await settled(page);
  // Any name with an @ is told, by the first name or by all of it, and an address is none.
  await note.fill('@Tomás Rey and @bea: ask jonas@oscar.example, not @Hanneke'); await page.keyboard.press('Enter');
  await expect(page.locator('.note-text').last()).toContainText('not @Hanneke');
  await settled(page);
  expect((await asked(page, /\/notes$/)).map((one) => one.body)).toMatchObject([{ text: '@Hanne they want one price.', mentions: ['hanne'] }, { mentions: ['bea', 'tomas'] }]);
});

test('whoever is taken out of a mailbox has nothing there any more', async ({ page }) => {
  standInOnly(page, 'the server lets go in server/team/whose.test.ts, and here somebody writes into its store');
  await open(page);
  await turn(page, 'gives', 'tomas', ['lead', 'noor'], 'hanne');
  await expect(has(page, 'lead')).toHaveAccessibleName('Hanne has it');
  await turn(page, 'shareWith', 'hello', 'hanne', null);
  await expect(has(page, 'lead')).toHaveCount(0);
  await goTo(page, 'Nobody has it');
  await expect(row(page, 'lead')).toBeVisible(); await expect(row(page, 'noor')).toBeVisible();
  await openRow(page, 'lead');
  if (isPhone(page)) await chip(page).tap(); else await page.keyboard.press('h');
  await expect(options(page).filter({ hasText: 'Hanne' })).toHaveCount(0);
});

test('whoever may only read a mailbox sees who has a thread, and can not change it. Whoever may sort gives it to others', async ({ page }) => {
  await open(page);
  await turn(page, 'gives', 'tomas', ['lead'], 'hanne');
  await turn(page, 'may', 'hello', 'read');
  await openRow(page, 'lead');
  await says(page, 'Hanne has it'); await expect(chip(page)).toBeDisabled();
  if (!isPhone(page)) { await page.keyboard.press('h'); await expect(page.getByRole('dialog', { name: 'Give to' })).toHaveCount(0); }
  await turn(page, 'may', 'hello', 'sort');
  await expect(chip(page)).toBeEnabled();
  if (!isPhone(page)) await page.keyboard.press('Shift+H');
  if (isPhone(page)) await chip(page).tap(); else await page.keyboard.press('h');
  await expect(options(page).first()).not.toHaveText('Me');
  await options(page).filter({ hasText: 'Bea' }).click();
  await says(page, 'Bea has it');
  await settled(page);
  expect(await given(page)).toEqual(['lead bea']);
});

test('without a line it shows at once and goes out later, and a no puts it back', async ({ page }) => {
  await open(page); await openRow(page, 'lead');
  await turn(page, 'offline', true);
  await giveTo(page, 'Hanne');
  await says(page, 'Hanne has it');
  await turn(page, 'offline', false);
  await settled(page);
  await expect.poll(() => given(page)).toContain('lead hanne');
  await says(page, 'Hanne has it');
  standInOnly(page, 'the server says no when somebody is taken out in the same moment: server/team/whose.test.ts');
  // He was taken out a moment ago, and this page has not heard of it.
  await page.evaluate(() => { (window.standIn as unknown as { access: Map<string, Map<string, string>> }).access.get('hello')!.delete('tomas'); });
  await giveTo(page, 'Tomás');
  await expect(toasts(page)).toContainText('This person can not open this mailbox. Share it with them first.');
  await says(page, 'Hanne has it');
});

test('a task out of such a thread is for the one who has it', async ({ page }) => {
  await open(page);
  await turn(page, 'gives', 'tomas', ['lead'], 'hanne');
  await openRow(page, 'lead');
  await says(page, 'Hanne has it');
  if (isPhone(page)) await button(page, 'Task').tap(); else await page.keyboard.press('t');
  await expect(page.getByLabel('Person').locator('option:checked')).toHaveText('Hanne Vik');
});

test('a rule gives such mail to a colleague from now on, and says so where she may not have it any more', async ({ page }) => {
  await open(page); await openRow(page, 'lead');
  const item = (name: string | RegExp) => page.locator('.menu').getByRole('menuitem', { name }).or(page.locator('.menu').getByRole('button', { name }));
  await button(page, 'More').last().click(); await item(/^Always do this/).click();
  await button(page, 'Do more with it').click(); await item('Give to').click(); await item('Hanne Vik').click();
  await expect(page.locator('.rule-says')).toHaveText('Mail from Henrik Stone leaves the inbox and is given to Hanne Vik.');
  await page.locator('.rule-says').getByRole('button', { name: /^Where it stands/ }).click(); await item(/^Stands where it does/).click();
  await expect(page.locator('.rule-says')).toHaveText('Mail from Henrik Stone is given to Hanne Vik.');
  // What lies in the inbox can have the same at once.
  await page.getByLabel('Do the same with the one that lies in the inbox now').check();
  await button(page, 'Always do this').click();
  await expect(toasts(page)).toContainText('1 mail filed, and new mail like this from now on.');
  await says(page, 'Hanne has it');
  await expect(page.locator('.ruled')).toContainText('A rule gave this to Hanne Vik.');
  await inbox(page);
  await turn(page, 'mailFrom', 'again', 'henrik', 'A second website');
  await openRow(page, 'again');
  await says(page, 'Hanne has it');
  await inbox(page);
  await turn(page, 'shareWith', 'hello', 'hanne', null);
  await openSettings(page);
  await expect(page.locator('.kept-rule')).toContainText('Hanne Vik may not answer in this mailbox any more, so this rule does nothing.');
  await button(page, 'Change this rule').click();
  await expect(page.locator('.rule-form')).toContainText('Hanne Vik may not answer in this mailbox any more. Choose somebody else.');
  await expect(button(page, 'Save')).toBeDisabled();
  await page.locator('.rule-says').getByRole('button', { name: /^Who has it/ }).click(); await item('Bea Sutton').click();
  await button(page, 'Save').click();
  await expect(page.locator('.kept-rule')).toContainText('Mail from Henrik Stone is given to Bea Sutton.');
  await expect(page.locator('.kept-rule')).not.toContainText('may not answer');
});

test('a rule for a mailbox of one person has no such line', async ({ page }) => {
  await open(page); await openRow(page, 'lena');
  const item = (name: string | RegExp) => page.locator('.menu').getByRole('menuitem', { name }).or(page.locator('.menu').getByRole('button', { name }));
  await button(page, 'More').last().click(); await item(/^Always do this/).click();
  await button(page, 'Do more with it').click();
  await expect(item('Give it a star')).toBeVisible();
  await expect(item('Give to')).toHaveCount(0);
});

test('two threads that become one keep the one who was given it last', async ({ page }) => {
  await open(page);
  await turn(page, 'gives', 'tomas', ['po'], 'tomas'); if (isReal(page)) await later(page, 1000); await turn(page, 'gives', 'tomas', ['cloudinv'], 'ines');
  await openRow(page, 'po');
  await says(page, 'Tomás has it');
  await turn(page, 'join', 'po', 'cloudinv');
  await says(page, 'You have it');
  await expect(page.locator('.thread-head')).toContainText('Invoice 2041 has no PO number');
});
