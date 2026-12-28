/** What somebody expects who comes from another mail program and opens this one for the first time. */
import { expect, type Page } from '@playwright/test';
import { command, editor, goTo, openSettings } from './hand.ts';
import { current, drafts, isPhone, lines, open, openRow, put, row, settled, standInOnly, test, turn } from './page.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const wider = async (page: Page) => { await page.setViewportSize({ width: 1440, height: 900 }); await button(page, 'Wide menu').click(); };

test('the menu has the same places with names and without, and all of the row with one\'s own name opens what is behind it', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const places = () => page.locator('.sidebar .places .nav-row').evaluateAll((all) => all.map((one) => (one.getAttribute('aria-label') ?? one.textContent!).replace(/[,\d].*/, '').trim())), narrow = await places();
  await wider(page);
  expect((await places()).slice(0, 10)).toEqual(narrow.slice(0, 10));
  await expect.poll(async () => (await places())[10]).toBe('More');
  await page.locator('.sidebar').getByText('Ines Marlow').click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
});
test('on a phone nobody is offered the keys of a keyboard', async ({ page }) => {
  await open(page);
  if (isPhone(page)) await button(page, 'Places').click();
  await button(page, /more options/).click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Keyboard shortcuts' })).toHaveCount(isPhone(page) ? 0 : 1);
});
test('a large screen begins with a menu that has names, and what somebody has chosen stays', async ({ page }) => {
  test.skip(isPhone(page));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await expect(page.locator('.sidebar').getByText('Clients')).toBeVisible();
  // There is room for the details beside it all the same.
  await page.locator('.row [data-main]').first().click();
  await expect(page.locator('aside.rail')).toBeVisible();
  await button(page, 'Narrow menu').click();
  await expect(button(page, 'Wide menu')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Wide menu')).toBeVisible();
  // On a smaller one the mail needs the room.
  await page.evaluate(() => { localStorage.removeItem('deft-email:look'); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(button(page, 'Wide menu')).toBeVisible();
});
test('what is written is as wide as what is read, however large the screen is', async ({ page }) => {
  test.skip(isPhone(page));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await openRow(page, 'proof');
  const wide = async (what: string) => { const { x, width } = (await page.locator(what).boundingBox())!; return [x, x + width]; }, [from = 0, to = 0] = await wide('.messages');
  await page.keyboard.press('r');
  const [left = 0, right = 0] = await wide('.composer');
  expect([from - left, right - to]).toEqual([8, 8]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await expect(page.locator('.composer.fresh .subject')).toBeVisible();
  expect((await wide('.composer.fresh .split'))[1]).toBeLessThan(to + 30);
});
test('a sender that is no person is called by the whole name', async ({ page }) => {
  await open(page);
  await openRow(page, 'gutter');
  await expect(button(page, 'Always from The Gutter')).toBeVisible();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.locator('.rich')).toHaveAttribute('data-placeholder', 'Write to The Gutter');
});
test('a new message: from the people Tab goes to the subject and then to the text, and Cc and Bcc have their keys', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await page.keyboard.press('c');
  await expect(page.getByLabel('To', { exact: true })).toBeFocused();
  await page.keyboard.type('ada@post.example');
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  await page.keyboard.type('Paper for the spring');
  await expect(page.getByLabel('Subject')).toHaveValue('Paper for the spring');
  await page.keyboard.press('Tab');
  await expect(editor(page)).toBeFocused();
  await expect(page.getByLabel('Cc', { exact: true })).toHaveCount(0);
  for (const [key, line] of [['Control+Shift+C', 'Cc'], ['Control+Shift+B', 'Bcc']] as const) { await page.keyboard.press(key); await expect(page.getByLabel(line, { exact: true })).toBeFocused(); }
  // In a reply too, where one line says to whom it goes.
  await page.keyboard.press('Escape');
  await openRow(page, 'proof');
  await page.keyboard.press('r');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('Control+Shift+C');
  await expect(page.getByLabel('Cc', { exact: true })).toBeFocused();
});
test('a word such as from: that is only begun finds nothing yet, and nobody is told so', async ({ page }) => {
  await open(page);
  if (isPhone(page)) await button(page, 'Search').click(); else await page.keyboard.press('/');
  await page.keyboard.type('from:');
  await expect(page.locator('.search-help')).toBeVisible();
  await page.waitForTimeout(150);
  await expect(page.getByText('Nothing found')).toHaveCount(0);
  await page.keyboard.type('hanne');
  await expect(page.locator('.search-line')).toContainText('5 threads found');
  // A word that ends like that is a word.
  await page.getByRole('searchbox').fill('Paper:');
  await expect(page.locator('.search-help')).toHaveCount(0);
  await expect(page.locator('.search-line, .empty').first()).toBeVisible();
});
test('Ctrl K knows the words of other programs, leads to what stands in the settings, and to the search when nothing fits', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const first = page.locator('.palette-row').first();
  for (const [typed, name] of [['trash', 'Bin'], ['compose', 'New message'], ['vacation', 'Out of office'], ['filter', 'Always do this with such mail'], ['rules', 'Rules'], ['signature', 'Signature'], ['notifications', 'Preferences']] as const) { await command(page, typed); await expect(first, typed).toContainText(name); await page.keyboard.press('Escape'); }
  await command(page, 'templates');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Saved replies' })).toBeInViewport();
  // The keyboard goes along, and a screen reader says where one is.
  for (const [typed, name] of [['signature', 'Mailboxes'], ['preferences', 'Preferences'], ['this device', 'This device']] as const) { await command(page, typed); await page.keyboard.press('Enter'); await expect(page.getByRole('heading', { name, exact: true })).toBeFocused(); }
  await page.keyboard.press('Escape');
  await command(page, 'coffee beans');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('searchbox')).toHaveValue('coffee beans');
  await expect(page.getByRole('searchbox')).toBeFocused();
});
test('the key Delete deletes, and can be taken back', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await openRow(page, 'proof');
  await page.keyboard.press('Delete');
  await expect(page.locator('.toasts')).toContainText('Thread moved to the bin.');
  await page.keyboard.press('z');
  await expect(row(page, 'proof')).toBeVisible();
  // Where somebody writes it is a key of the text.
  await page.keyboard.press('r');
  await page.keyboard.type('Yes'); await page.keyboard.press('Home'); await page.keyboard.press('Delete');
  await expect(editor(page)).toHaveText('es');
  await expect(row(page, 'proof')).toBeVisible();
});
test('with Shift the mouse chooses from the open thread on', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const rows = page.locator('.row [data-main]'), chosen = page.locator('.row[data-chosen="true"]');
  await rows.nth(1).click();
  await rows.nth(4).click({ modifiers: ['Shift'] });
  await expect(chosen).toHaveCount(4);
  // What was chosen before and let go is no beginning any more.
  await page.keyboard.press('Escape');
  await rows.nth(6).click();
  await rows.nth(5).click({ modifiers: ['Shift'] });
  await expect(chosen).toHaveCount(2);
});
test('the right button opens the menu of the row under it, and of all that are chosen', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const menu = page.getByRole('menu', { name: 'More' }), main = (id: string) => row(page, id).locator('[data-main]');
  await openRow(page, 'proof');
  // It says what it will do to all of them, whichever comes first.
  await main('po').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(row(page, 'po')).toHaveAttribute('data-asked', 'true');
  // Not the open one, but the one that was pressed. And what comes next opens in the same place.
  const at = (await menu.boundingBox())!;
  await menu.getByRole('menuitem', { name: 'Move to' }).click();
  const next = (await page.getByRole('menu', { name: 'Move to' }).boundingBox())!;
  expect(next.x).toBe(at.x);
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(row(page, 'po')).toHaveCount(0);
  await expect(row(page, 'proof')).toBeVisible();
  await main('lead').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Reply', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New website for a law firm' })).toBeVisible();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await main('proof').click({ modifiers: ['Control'] }); await main('home').click({ modifiers: ['Control'] });
  await main('home').click({ button: 'right' });
  // One of the two has a star already, and gets none taken away.
  await expect(menu.getByRole('menuitem', { name: /^Star/ })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(page.locator('.toasts')).toContainText('2 threads archived.');
});
test('R pressed before the text of the mail is here begins the reply as soon as it is', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page, 'slow=400');
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('j'); await page.keyboard.press('r');
  // Until then no key is one for the thread: what is typed is what one answers.
  await page.keyboard.type('Yess'); await page.keyboard.press('Backspace'); await page.keyboard.type(', e');
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toHaveText('Yes, e');
  await page.keyboard.type('arly.');
  await expect(editor(page)).toHaveText('Yes, early.');
  // As if the text had been there first: whom it goes to stands in one line.
  await expect(page.locator('.composer .who-line')).toBeVisible();
  await expect(page.locator('.toast')).toHaveCount(0);
});
test('what is typed before the editor itself is here stands in it', async ({ page }) => {
  test.skip(isPhone(page));
  let come!: () => void;
  const late = new Promise<void>((go) => { come = go; });
  await page.route('**/Thread-*.js', async (route) => { await late; await route.continue(); });
  await open(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('j'); await page.keyboard.press('r');
  await page.keyboard.type('Yess'); await page.keyboard.press('Backspace'); await page.keyboard.press('Enter'); await page.keyboard.type('Ines e');
  await expect(page.locator('.row[data-current="true"]')).toContainText('Draft');
  come();
  await expect(editor(page)).toBeFocused();
  await expect(editor(page).locator('div')).toHaveText(['Yes', 'Ines e']);
  await page.keyboard.type('nd');
  await expect(editor(page).locator('div')).toHaveText(['Yes', 'Ines end']);
  await expect(page.locator('.composer .who-line')).toBeVisible();
});
test('a reply that waits for the text does not open over what the person has gone on to', async ({ page }) => {
  await open(page, 'slow=900');
  const main = page.locator('.row[data-row] [data-main]').first(), rest = () => page.waitForTimeout(2200);
  await expect(main).toBeVisible();
  if (isPhone(page)) {
    await main.click();
    await page.locator('.bottom').getByRole('button', { name: 'Reply', exact: true }).click();
    await page.goBack();
    await rest();
    await expect(page.locator('.composer')).toHaveCount(0);
    await expect(main).toBeVisible();
    return;
  }
  await page.keyboard.press('j'); await page.keyboard.press('r');
  await page.locator('.list-top .btn.primary').click();
  await expect(page.getByLabel('To', { exact: true })).toBeFocused();
  await page.keyboard.type('ada@post.example');
  await rest();
  await expect(page.locator('.composer.fresh')).toBeVisible();
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('ada@post.example');
  await page.keyboard.press('Escape');
  // Escape takes it back.
  await page.keyboard.press('j'); await page.keyboard.press('r'); await page.keyboard.press('Escape');
  await rest();
  await expect(page.locator('.composer')).toHaveCount(0);
});
test('what is typed for a new message before the editor is here stands in To', async ({ page }) => {
  test.skip(isPhone(page));
  let come!: () => void;
  const late = new Promise<void>((go) => { come = go; });
  await page.route('**/Thread-*.js', async (route) => { await late; await route.continue(); });
  await open(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('c'); await page.keyboard.type('adaa'); await page.keyboard.press('Backspace');
  come();
  const to = page.getByLabel('To', { exact: true });
  await expect(to).toBeFocused();
  await expect(to).toHaveValue('ada');
  await page.keyboard.type('@post.example,');
  await expect(page.locator('.to-chip')).toHaveText([/ada@post\.example/]);
});
test('what is typed after an address was pressed in another program stands in the text, before the editor is here too', async ({ page }) => {
  test.skip(isPhone(page));
  let come!: () => void;
  const late = new Promise<void>((go) => { come = go; });
  await page.route('**/Thread-*.js', async (route) => { await late; await route.continue(); });
  await open(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  const before = (await drafts(page)).length;
  await page.evaluate(() => { location.hash = '#mailto=mailto:bo@post.example?subject=Vans%26body=Dear%20Bo,'; });
  await expect.poll(async () => (await drafts(page)).length, { timeout: 5000 }).toBe(before + 1);
  await page.keyboard.type('two are free');
  come();
  await expect(editor(page)).toContainText('two are free');
  await expect(page.locator('.to-chip')).toHaveText([/bo@post\.example/]);
  await expect(page.getByText('so this is a message of its own')).toHaveCount(0);
});
test('an address that is typed ahead ends with Tab or Enter as in the line itself, and is there after a reload', async ({ page, quiet }) => {
  test.skip(isPhone(page));
  let come!: () => void, away = new Promise<void>((go) => { come = go; });
  await page.route('**/Thread-*.js', async (route) => { await away; await route.continue().catch(() => {}); });
  await open(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('c'); await page.keyboard.type('ada@post.example'); await page.keyboard.press('Tab'); await page.keyboard.type('bo@post.example'); await page.keyboard.press('Enter'); await page.keyboard.type('cy@po');
  const to = page.getByLabel('To', { exact: true }), chips = page.locator('.to-chip');
  come();
  await expect(to).toBeFocused();
  await expect(to).toHaveValue('cy@po');
  await expect(chips).toHaveText([/ada@post\.example/, /bo@post\.example/]);
  await page.keyboard.type('st.example,');
  await expect(chips).toHaveCount(3);
  // The same, and the page goes before the editor has come.
  away = new Promise<void>((go) => { come = go; });
  await page.reload();
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('c'); await page.keyboard.type('dora@post.example'); await page.keyboard.press('Tab');
  const late = come;
  away = Promise.resolve();
  await page.reload();
  late();
  await goTo(page, 'Drafts');
  await page.locator('.row', { hasText: 'dora' }).locator('[data-main]').click();
  await expect(chips).toHaveText([/dora@post\.example/]);
  quiet.length = 0;
});
test('an address typed ahead is taken back with Backspace, may stand there twice, and has a name before it, as in the line itself', async ({ page }) => {
  test.skip(isPhone(page));
  let come!: () => void;
  const away = new Promise<void>((go) => { come = go; });
  await page.route('**/Thread-*.js', async (route) => { await away; await route.continue(); });
  await open(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('c');
  // Finished and taken back, finished with a space behind it, with a name, and begun a second time.
  await page.keyboard.type('ada@post.example'); await page.keyboard.press('Tab'); await page.keyboard.press('Backspace');
  await page.keyboard.type('bo@post.example '); await page.keyboard.press('Tab');
  await page.keyboard.type('Cy Moss <cy@post.example>'); await page.keyboard.press('Enter');
  await page.keyboard.type('dora@post.co'); await page.keyboard.press('Tab');
  await page.keyboard.type('dora@post.co');
  come();
  const to = page.getByLabel('To', { exact: true }), chips = page.locator('.to-chip');
  await expect(to).toBeFocused();
  await expect(to).toHaveValue('dora@post.co');
  await expect(chips).toHaveText([/bo@post\.example/, /Cy Moss/, /dora@post\.co/]);
  await expect(page.locator('.to-chip[data-bad]')).toHaveCount(0);
  await page.keyboard.type('m,');
  await expect(chips).toHaveText([/bo@post\.example/, /Cy Moss/, /dora@post\.co/, /dora@post\.com/]);
});
test('Backspace takes out nobody that another window has put in while the editor is still away', async ({ page, quiet }) => {
  standInOnly(page, 'another window writes in the same draft');
  test.skip(isPhone(page));
  let come!: () => void, away = new Promise<void>((go) => { come = go; });
  await page.route('**/Thread-*.js', async (route) => { await away; await route.continue().catch(() => {}); });
  await open(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('c'); await page.keyboard.type('ada@post.example'); await page.keyboard.press('Tab');
  await expect.poll(() => page.evaluate(() => window.standIn.draftList().some((one) => one.to.some((x) => x.email === 'ada@post.example')))).toBe(true);
  await page.evaluate(() => { const it = window.standIn as unknown as { drafts: Map<string, { to: { name: string; email: string }[]; revision: number; savedAt: number }>; now: () => number; tell: (event: object) => void }, one = [...it.drafts.values()].find((one) => one.to.some((x) => x.email === 'ada@post.example'))!; one.to = [...one.to, { name: '', email: 'bo@post.example' }]; one.revision++; one.savedAt = it.now(); it.tell({ is: 'draft', draft: { ...one } }); });
  const last = () => page.evaluate(() => window.standIn.draftList().flatMap((one) => (one.to.some((x) => /@post\.example$/.test(x.email)) ? [one.to.map((x) => x.email)] : [])));
  await expect.poll(last).toEqual([['ada@post.example', 'bo@post.example']]);
  await page.waitForTimeout(300);
  await page.keyboard.press('Backspace');
  await expect.poll(last).toEqual([['bo@post.example']]);
  come();
  await expect(page.locator('.to-chip')).toHaveText([/bo@post\.example/]);
  quiet.length = 0;
});
test('an address that was typed ahead twice stands there once, also when the page was loaded anew in between', async ({ page, quiet }) => {
  test.skip(isPhone(page));
  let come!: () => void, away = new Promise<void>((go) => { come = go; });
  await page.route('**/Thread-*.js', async (route) => { await away; await route.continue().catch(() => {}); });
  await open(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('c'); await page.keyboard.type('bo@post.example'); await page.keyboard.press('Tab');
  await page.keyboard.type('cy@post.example'); await page.keyboard.press('Tab'); await page.keyboard.type('cy@post.example'); await page.keyboard.press('Tab');
  await expect.poll(async () => (await lines(page)).some((one) => /^(PUT|POST) \/api\/drafts/.test(one.line) && /cy@post.*cy@post/.test(JSON.stringify(one.body)))).toBe(true);
  const late = come;
  away = Promise.resolve();
  await page.reload();
  late();
  await goTo(page, 'Drafts');
  await page.locator('.row', { hasText: 'cy@' }).first().locator('[data-main]').click();
  await expect(page.locator('.to-chip')).toHaveText([/bo@post\.example/, /cy@post\.example/]);
  quiet.length = 0;
});
test('what is typed before the editor and the store are here is there after a reload, and Tab goes on to other buttons', async ({ page, quiet }) => {
  test.skip(isPhone(page));
  let away = true;
  await page.route(/\/(Thread|written)-[^/]*\.js/, async (route) => { if (away) await new Promise((go) => setTimeout(go, 60_000)); await route.continue().catch(() => {}); });
  await open(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.keyboard.press('j'); await page.keyboard.press('r'); await page.keyboard.type('Yes, we can');
  await expect(page.locator('.row[data-current="true"]')).toContainText('Draft');
  const box = page.locator('.row[data-current="true"]').getByRole('checkbox'), thread = (await current(page))!;
  await page.keyboard.press('Tab'); await box.focus(); await page.keyboard.press('Space');
  await expect(box).toBeChecked();
  away = false;
  await page.reload();
  await row(page, thread).locator('[data-main]').click();
  await button(page, 'Go on with your reply').click();
  await expect(editor(page)).toHaveText('Yes, we can');
  quiet.length = 0;
});
test('whoever writes an address while the text of the mail comes goes on with it', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await put(page, { slow: 2500 });
  await turn(page, 'mailFrom', 'more', 'lena', 'One more thing');
  await row(page, 'more').locator('[data-main]').click(); await page.keyboard.press('r'); await page.keyboard.type('Yes');
  await expect(editor(page)).toHaveText('Yes');
  const to = page.getByLabel('To', { exact: true });
  await to.click(); await page.keyboard.type('ada@po');
  await expect(page.locator('.to-chip')).toHaveText([/lena/i], { timeout: 10_000 });
  await expect(to).toBeFocused();
  await page.keyboard.type('st.example,');
  await expect(page.locator('.to-chip')).toHaveText([/lena/i, /ada@post\.example/]);
});
test('the first letter of a reply is a draft, also while the mail is not here, and whom it goes to comes with the text of the mail', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const slow = (ms: number) => put(page, { slow: ms }), toasts = page.locator('.toasts'), composer = page.locator('.composer');
  await slow(1500);
  await page.keyboard.press('j'); await page.keyboard.press('r'); await page.keyboard.type('Yes');
  await expect(editor(page)).toHaveText('Yes');
  await expect(composer.locator('.who-line')).toBeVisible();
  await page.keyboard.press('Escape');
  // It takes long: whoever is in the middle of a sentence goes on with it. No letter is a key for the thread.
  await slow(7000);
  await turn(page, 'mailFrom', 'more', 'lena', 'One more thing');
  await row(page, 'more').locator('[data-main]').click(); await page.keyboard.press('r');
  await page.getByRole('button', { name: 'Reply', exact: true }).click(); await page.keyboard.type('Soon, else');
  await expect(editor(page)).toHaveText('Soon, else', { timeout: 1500 }); await expect(editor(page)).toBeFocused();
  await expect(composer).toContainText('The mail you answer is not here yet.');
  await page.keyboard.type(' never');
  await page.keyboard.press('Control+Enter');
  await expect(composer).toContainText('Send this when it is.');
  await expect(composer.locator('.who-line')).toContainText(/lena/i, { timeout: 10_000 });
  await expect(editor(page)).toHaveText('Soon, else never');
  await expect(composer).not.toContainText('is not here yet');
  await slow(0);
  await page.keyboard.press('Control+Enter');
  // What was being saved while the server was slow comes to its end first.
  await expect(toasts).toContainText('Sending in', { timeout: 10_000 });
  await expect(toasts).not.toContainText('archived');
});
test('settings that are not saved stay open, and nothing is begun over them that nobody sees', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const toasts = page.locator('.toasts'), write = page.locator('.list-top .btn.primary'), before = (await drafts(page)).length;
  await write.click();
  await page.getByLabel('Subject').fill('Keys');
  await button(page, 'Delete this draft').click();
  await openSettings(page);
  const box = page.locator('.set-box').first(), name = box.getByLabel(/^Name in the menu/);
  await box.getByRole('button').first().click();
  await name.fill('Ines, at work');
  // Brought back it stands in Drafts, and is not opened.
  await toasts.getByRole('button', { name: 'Undo' }).click();
  await expect(toasts).toContainText('Save what you changed here first.');
  await write.click(); await write.click();
  await expect(name).toHaveValue('Ines, at work');
  await settled(page);
  await expect.poll(async () => (await drafts(page)).length, { timeout: 5000 }).toBe(before + 1);
});
test('a reply whose text does not come because the line goes is a draft, and nothing of it is only in this page', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const toasts = page.locator('.toasts'), composer = page.locator('.composer');
  // Whether the browser would ask before the page goes.
  const asks = () => page.evaluate(() => { const leave = new Event('beforeunload', { cancelable: true }); dispatchEvent(leave); return leave.defaultPrevented; });
  await put(page, { slow: 1500 });
  await turn(page, 'mailFrom', 'more', 'lena', 'One more thing');
  await row(page, 'more').locator('[data-main]').click(); await page.keyboard.press('r');
  expect(await asks()).toBe(false);
  await page.keyboard.type('Yes');
  await expect(editor(page)).toHaveText('Yes');
  // This browser has it, so there is nothing to ask.
  await expect.poll(asks).toBe(false);
  await turn(page, 'offline', true);
  await page.keyboard.type(', we can');
  await row(page, 'ravi').locator('[data-main]').click();
  await expect(composer).toHaveCount(0);
  await expect(row(page, 'more')).toContainText('Draft');
  await put(page, { slow: 0 });
  await turn(page, 'offline', false);
  await row(page, 'more').locator('[data-main]').click();
  await button(page, 'Go on with your reply').click();
  await expect(editor(page)).toHaveText('Yes, we can');
  await expect(composer.locator('.who-line')).toContainText(/lena/i);
  await expect(toasts).not.toContainText('archived');
});
test('a mail is not forwarded without its text, and the reply that waits there does not open in place of that', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  standInOnly(page, 'a draft of a thread that was never here');
  await turn(page, 'draftBy', 'arch4', 'Defty', 'This is what I would say.');
  await goTo(page, 'Drafts');
  await expect(page.locator('.row', { hasText: 'This is what I would say.' })).toBeVisible();
  await put(page, { slow: 7000 });
  await page.evaluate(() => { location.hash = '#/t/arch4'; });
  await expect(page.locator('.thread-wait')).toBeVisible();
  await page.keyboard.press('f');
  await expect(page.locator('.toasts')).toContainText('The text of this thread is not here yet.', { timeout: 6000 });
  await button(page, 'Open your draft').click();
  await expect(editor(page)).toContainText('This is what I would say.', { timeout: 10_000 });
});
test('beside a reply that is there already the words of a forward are a message of their own', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const composer = page.locator('.composer'), main = row(page, 'more').locator('[data-main]');
  await put(page, { slow: 7000 });
  await turn(page, 'mailFrom', 'more', 'lena', 'One more thing');
  await main.click(); await page.keyboard.press('r'); await page.keyboard.type('Yes');
  await expect(editor(page)).toHaveText('Yes');
  await page.keyboard.press('Escape');
  await expect(composer).toHaveCount(0);
  await page.keyboard.press('f'); await page.keyboard.type('Please see');
  await expect(page.locator('.composer.fresh')).toBeVisible();
  await expect(editor(page)).toHaveText('Please see'); await expect(editor(page)).toBeFocused();
  await expect(page.locator('.toasts')).toContainText('so this is a message of its own');
  await page.keyboard.press('Escape');
  await expect(page.locator('.toasts')).toContainText('Saved in Drafts.');
  await main.click(); await page.keyboard.press('r');
  await expect(editor(page)).toHaveText('Yes');
});
test('while a reply waits for the text, Tab and Enter press the button that has the keyboard', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await put(page, { slow: 7000 });
  await turn(page, 'mailFrom', 'more', 'lena', 'One more thing');
  await row(page, 'more').locator('[data-main]').click(); await page.keyboard.press('r');
  const forward = page.locator('.thread').getByRole('button', { name: 'Forward', exact: true });
  await forward.focus(); await page.keyboard.press('Enter'); await page.keyboard.type('Please see');
  await expect(page.getByRole('region', { name: 'Forward' })).toBeVisible();
  await expect(editor(page)).toHaveText('Please see');
  await page.keyboard.press('Escape');
  // A blank is no letter, and leaves no draft behind.
  await turn(page, 'mailFrom', 'less', 'lena', 'And one less');
  await row(page, 'less').locator('[data-main]').click(); await page.keyboard.press('r'); await page.keyboard.press('Space');
  await expect(page.locator('.reader').getByRole('heading', { name: 'And one less' })).toBeVisible();
  await page.locator('.reader').getByRole('button', { name: 'Archive', exact: true }).first().focus(); await page.keyboard.press('Enter');
  await expect(page.locator('.toasts')).toContainText('archived');
  await expect(row(page, 'less')).toHaveCount(0);
});
test('a reply that waits for the text goes on when the thread is joined with another one', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await put(page, { slow: 1500 });
  await turn(page, 'mailFrom', 'more', 'lena', 'One more thing');
  await row(page, 'more').locator('[data-main]').click(); await page.keyboard.press('r');
  await turn(page, 'join', 'typerec', 'more');
  await expect(editor(page)).toBeFocused({ timeout: 8000 });
  await page.keyboard.type('Yes');
  await expect(editor(page)).toHaveText('Yes');
});
test('a reply that waits for the text takes no keyboard out of another field', async ({ page }) => {
  test.skip(isPhone(page));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await openRow(page, 'lead');
  await put(page, { slow: 1500 });
  await turn(page, 'mailFrom', 'more', 'lena', 'One more thing');
  await row(page, 'more').locator('[data-main]').click();
  await page.keyboard.press('r');
  const note = page.locator('#team-note');
  await note.focus();
  await page.waitForTimeout(2500);
  await expect(page.locator('.composer')).toHaveCount(0);
  await expect(note).toBeFocused();
});
test('the menu of a mail does what it says, also when the mail counts as read meanwhile', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const main = row(page, 'more').locator('[data-main]');
  await turn(page, 'mailFrom', 'more', 'lena', 'One more thing');
  await expect(main).toContainText('Unread');
  await main.click(); await main.click({ button: 'right' });
  const mark = page.getByRole('menuitem', { name: /^Mark read/ });
  await expect(mark).toBeVisible();
  await expect(main).not.toContainText('Unread');
  await mark.click();
  await settled(page);
  await expect(main).not.toContainText('Unread');
});
test('a word that is no command does not close a setting that is not saved', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await openSettings(page);
  const box = page.locator('.set-box').first(), name = box.getByLabel(/^Name in the menu/);
  await box.getByRole('button').first().click();
  await name.fill('Ines, at work');
  await command(page, 'zeppelin'); await page.keyboard.press('Enter');
  await expect(page.locator('.palette-row')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(name).toHaveValue('Ines, at work');
});
test('whoever may only read is told so when something is chosen, and is offered no settings that are not there', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  for (const id of await page.evaluate(() => (window.standIn as unknown as { boxes: { id: string }[] }).boxes.map((one) => one.id))) await turn(page, 'may', id, 'read');
  await row(page, 'ravi').locator('[data-main]').click({ modifiers: ['Control'] });
  await expect(page.locator('.chosen-bar')).toContainText('You can only read this mail.');
  // On a phone there is a button that ends it. Beside the mouse there is the box over the rows for that.
  await expect(page.locator('.chosen-bar').getByRole('button')).toHaveCount(isPhone(page) ? 1 : 0);
  await row(page, 'lead').locator('[data-main]').click({ modifiers: ['Control'] });
  await expect(page.getByText('2 threads chosen')).toBeVisible();
  await expect(page.locator('main .hints')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await command(page, 'filters');
  await expect(page.locator('.palette-row')).toHaveText('Search all mail for “filters”');
});
test('an answer without a word that is sent all the same goes out', async ({ page }) => {
  await open(page);
  await openRow(page, 'lead');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(editor(page)).toBeFocused();
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await send.click();
  await page.getByRole('button', { name: 'Send anyway' }).click();
  await expect(page.locator('.toasts')).toContainText('Sending');
  await expect(page.locator('.toasts')).not.toContainText('Not sent');
});
test('answered by keys alone: after each Send the keyboard is on the thread in the list, and j goes to the one below', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  const order = await page.locator('.row [data-main]').evaluateAll((all) => all.slice(0, 4).map((one) => one.closest<HTMLElement>('.row')!.dataset.row)), current = page.locator('.row[data-current="true"]');
  for (const id of order) {
    await page.keyboard.press('j');
    await expect(current).toHaveAttribute('data-row', id!);
    await page.keyboard.press('r');
    await expect(editor(page)).toBeFocused();
    await page.keyboard.type('Yes, please.');
    await page.keyboard.press('Control+Enter');
    await expect(editor(page)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.closest<HTMLElement>('.row')?.dataset.row)).toBe(id);
    await expect(current).toBeInViewport();
  }
});
test('a reply that is opened while another thread is read stands under its own thread from the beginning', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  for (const id of ['home', 'ravi']) {
    await openRow(page, id);
    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    await editor(page).fill(`About ${id}`);
    await page.keyboard.press('Escape');
    await expect(editor(page)).toHaveCount(0);
  }
  await goTo(page, 'Drafts');
  const draft = (words: string) => page.locator('.row', { hasText: words }).locator('[data-main]'), thread = page.locator('article.thread');
  await draft('About home').click();
  await expect(editor(page)).toContainText('About home');
  const first = await thread.getAttribute('aria-label');
  // Everything the editor stands under, also for a moment only.
  await page.evaluate(() => {
    const seen: (string | null)[] = (window as unknown as { under: (string | null)[] }).under = [];
    let last = document.querySelector('.composer');
    new MutationObserver(() => { const one = document.querySelector('.composer'); if (one && one !== last) { last = one; seen.push(one.closest('article')?.getAttribute('aria-label') ?? null); } }).observe(document.body, { childList: true, subtree: true });
  });
  await draft('About ravi').click();
  await expect(editor(page)).toContainText('About ravi');
  await expect(thread).not.toHaveAttribute('aria-label', first!);
  await settled(page);
  expect(await page.evaluate(() => (window as unknown as { under: (string | null)[] }).under)).toEqual([await thread.getAttribute('aria-label')]);
});
test('an answer is held against its own thread, also while a slow machine still draws the one before', async ({ page, browserName }) => {
  test.skip(isPhone(page) || browserName !== 'chromium');
  await open(page);
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 6 });
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('j'); await page.keyboard.press('r');
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press('y'); await page.keyboard.press('Control+Enter');
    await expect(editor(page)).toHaveCount(0);
  }
});
test('answered without a line: the list says that the reply waits to go out, and not that it is a draft', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await editor(page).fill('On the train, more tonight.');
  await turn(page, 'offline', true);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(button(page, 'Stop and edit')).toBeVisible();
  await expect(button(page, /^(Go on|Reply)$/)).toHaveCount(0);
  if (isPhone(page)) await button(page, 'Back to the list').click();
  await expect(row(page, 'ravi')).toContainText('Waits to go out');
  await expect(row(page, 'ravi')).not.toContainText('Draft');
  await turn(page, 'offline', false);
  await expect(row(page, 'ravi')).toContainText('Goes out in a moment');
  await expect(row(page, 'ravi')).not.toContainText('Waits');
});
test('while nothing goes out it is said what is away: Email itself, or the line of this device', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await editor(page).fill('More tonight.');
  await turn(page, 'offline', true);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.waits-line')).toContainText('It goes when Email answers again.');
  // A device without a line says so at every look, not only once.
  await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); dispatchEvent(new Event('offline')); });
  await expect(page.locator('.waits-line')).toContainText('It goes when you are back online.');
});
test('a group without any mail takes no room, and that nothing needs the person is said', async ({ page }) => {
  await open(page);
  const heads = () => page.locator('.group').allInnerTexts().then((all) => all.map((one) => one.split('\n')[0]!.replace(/\d+/, '').trim())), empty = (group: string) => page.evaluate((group) => { const world = window.standIn as unknown as { threads: Map<string, { group: string }>; changed: (all: unknown[]) => void }, all = [...world.threads.values()].filter((one) => one.group === group); for (const one of all) one.group = 'rest'; world.changed(all); }, group);
  expect(await heads()).toEqual(['Needs you', 'Waiting on others', 'Everything else']);
  await empty('waiting');
  await expect.poll(heads).toEqual(['Needs you', 'Everything else']);
  await empty('needs');
  await expect.poll(heads).toEqual(['Needs you', 'Everything else']);
  await expect(page.getByText('Nothing needs you right now.')).toBeVisible();
});
test('the line goes and comes: whoever has scrolled down keeps every thread under the thumb', async ({ page }) => {
  await open(page);
  const rows = page.locator('.rows');
  await rows.evaluate((el) => { el.scrollTop = 330; });
  await settled(page);
  const at = () => page.evaluate(() => [...document.querySelectorAll('.row[data-row]')].map((one) => ({ id: one.getAttribute('data-row')!, y: Math.round(one.getBoundingClientRect().top) })).filter((one) => one.y > 330 && one.y < 520)), before = await at();
  expect(before.length).toBeGreaterThan(1);
  await turn(page, 'offline', true);
  await expect(page.locator('.notice')).toBeVisible();
  await settled(page);
  expect(await at()).toEqual(before);
  await turn(page, 'offline', false);
  await expect(page.locator('.notice')).toHaveCount(0);
  await settled(page);
  expect(await at()).toEqual(before);
});
test('a mailbox that has no name but its address says it once in the settings', async ({ page }) => {
  await open(page, 'state=first-run');
  await page.getByLabel('Email address').fill('ines@gmail.example'); await page.keyboard.press('Enter');
  await button(page, 'Use an app password instead').click();
  await page.getByLabel('The password you made').fill('abcd efgh ijkl mnop'); await page.keyboard.press('Enter');
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await openSettings(page);
  await expect(page.locator('.set-box-head').getByText('ines@gmail.example')).toHaveCount(1);
});

test('a notice that stands there when the page opens pushes nothing down', async ({ page }) => {
  await open(page, 'state=expired', false);
  await expect(page.locator('.notice')).toBeVisible();
  // The place of the first row, from the frame in which it is there.
  await page.addInitScript(() => { const tops: number[] = []; Object.assign(window, { tops }); const look = () => { const row = document.querySelector('.row[data-row]'); if (row) tops.push(Math.round(row.getBoundingClientRect().top)); requestAnimationFrame(look); }; requestAnimationFrame(look); });
  await page.reload();
  await expect(page.locator('.notice')).toBeVisible();
  await page.waitForTimeout(500);
  expect([...new Set(await page.evaluate(() => (window as unknown as { tops: number[] }).tops))]).toHaveLength(1);
});

test('the note that is asked for before it is here has the keyboard when it comes, unless somebody types elsewhere by then', async ({ page }) => {
  test.skip(isPhone(page), 'a keyboard');
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const elsewhere of [false, true]) {
    let come = () => {};
    const late = new Promise<void>((done) => { come = done; });
    await page.route('**/Rail-*.js', async (route) => { await late; await route.continue(); });
    await open(page);
    await openRow(page, 'proof');
    await page.keyboard.press('Shift+n');
    await expect(page.locator('#team-note')).toHaveCount(0);
    if (elsewhere) await page.locator('#mail-search').click();
    // Longer than a moment.
    await page.waitForTimeout(400);
    come();
    await expect(page.locator('#team-note')).toBeVisible();
    await expect(page.locator(elsewhere ? '#mail-search' : '#team-note')).toBeFocused();
    await page.unroute('**/Rail-*.js');
  }
});
test('Escape out of a private note, and folding all messages, leave the keyboard in the thread', async ({ page }) => {
  test.skip(isPhone(page), 'a keyboard');
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await openRow(page, 'proof');
  await expect(page.locator('.message').nth(1)).toBeVisible();
  const at = () => page.evaluate(() => document.activeElement?.closest('[data-message]')?.getAttribute('data-message') ?? (document.activeElement?.matches('[data-thread-scroll]') ? 'the thread' : document.activeElement?.tagName));
  await page.keyboard.press('Shift+n');
  // What stands beside the mail is loaded after it.
  await expect(page.locator('#team-note')).toBeFocused();
  await page.keyboard.type('Ask her again on Friday');
  await page.keyboard.press('Escape');
  expect(await at()).toBe('the thread');
  await expect(page.locator('#team-note')).toHaveValue('Ask her again on Friday');
  await page.keyboard.press('p');
  const here = await at();
  expect(here).toMatch(/^\d+$/);
  await page.keyboard.press(';');
  expect(await at()).toBe(here);
  await page.keyboard.press(':');
  expect(await at()).toBe(here);
});

test('when mail was last looked for is never cut off, however wide the window is', async ({ page }) => {
  test.skip(isPhone(page), 'a phone has the whole width');
  await open(page);
  const cut: number[] = [];
  for (let width = 760; width <= 1640; width += 20) {
    await page.setViewportSize({ width, height: 800 });
    if (await page.locator('.list-note [role="status"]').evaluate((el) => el.scrollWidth > el.clientWidth)) cut.push(width);
  }
  expect(cut).toEqual([]);
});
