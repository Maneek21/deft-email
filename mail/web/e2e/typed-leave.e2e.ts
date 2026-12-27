/** Whatever was typed in a form goes only after a question, the same one everywhere. Without a word of the person nothing is asked. */
import { expect, type Locator, type Page } from '@playwright/test';
import { newTask } from './deft-states.ts';
import { command, goTo, openSettings, reply, toasts } from './hand.ts';
import { openReplies } from './habit-states.ts';
import { ALWAYS, fromThread, openAway, ruleWindow, tried } from './rule-states.ts';
import { isPhone, open, openRow, put, row, standInOnly, test } from './page.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const question = (page: Page) => page.getByRole('dialog', { name: 'Throw it away?' }), keep = (page: Page) => question(page).getByRole('button', { name: 'Keep it' }), away = (page: Page) => question(page).getByRole('button', { name: 'Throw it away' });
const more = async (page: Page, name: string) => { await button(page, 'More').last().click(); await page.getByRole('menuitem', { name }).click(); };
/** Every way out of a window that this device has. */
const ways = (page: Page, window_: Locator, cancel: string | null = 'Cancel'): [string, () => Promise<unknown>][] => [
  ['Escape', () => page.keyboard.press('Escape')],
  ...(cancel ? [[cancel, () => window_.getByRole('button', { name: cancel, exact: true }).click()] as [string, () => Promise<unknown>]] : []),
  ['the cross', () => window_.getByRole('button', { name: 'Close', exact: true }).click()],
  ['beside it', () => page.mouse.click(5, 5)],
  ...(isPhone(page) ? [['back', () => page.goBack()] as [string, () => Promise<unknown>]] : []),
];
/** Nothing typed: it closes. Something typed: it asks, whichever way, and stays with a no. `field` holds what was typed. */
async function asksFirst(page: Page, begin: () => Promise<unknown>, window_: Locator, field: Locator, words: string, cancel: string | null = 'Cancel') {
  const all = ways(page, window_, cancel);
  for (const [name, go] of all) { await begin(); await expect(window_).toBeVisible(); await go(); await expect(window_, `${name}, untouched`).toHaveCount(0); await expect(question(page)).toHaveCount(0); }
  await begin();
  await field.fill(words);
  for (const [name, go] of all) {
    await go();
    await expect(question(page), name).toBeVisible();
    await expect(keep(page)).toBeFocused();
    // Escape means stay, and so does Enter on what has the keyboard.
    await page.keyboard.press(name === 'Escape' ? 'Enter' : 'Escape');
    await expect(question(page)).toHaveCount(0);
    await expect(field, name).toHaveValue(words);
  }
  // Once more after a no, and then yes, with the keyboard alone.
  await page.keyboard.press('Escape');
  await expect(keep(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(away(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(window_).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
}

test('a new task', async ({ page }) => {
  await open(page); await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'New task' });
  await asksFirst(page, () => newTask(page), window_, window_.locator('#task-title'), 'Ask for a cooler grey');
  await expect(page.locator('.thread')).toBeVisible();
  // Typed and put back to what stood there is nothing typed.
  await newTask(page);
  const title = window_.locator('#task-title'), first = await title.inputValue();
  await title.fill('Something else'); await title.fill(first);
  await page.keyboard.press('Escape');
  await expect(window_).toHaveCount(0);
  // One that was given closes without a word.
  await newTask(page);
  await title.fill('Ask for a cooler grey');
  await page.keyboard.press('Enter');
  await expect(window_).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
  await expect(toasts(page)).toContainText('The task is in Deft.');
});
/** Whether the browser would ask now, before the page is loaded anew or closed. */
const browserAsks = (page: Page) => page.evaluate(() => { const gone = new Event('beforeunload', { cancelable: true }); dispatchEvent(gone); return gone.defaultPrevented; });
test('the browser asks before the page goes with something typed in a form, and only then', async ({ page }) => {
  const asks = () => browserAsks(page);
  await open(page); await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'New task' });
  await newTask(page);
  await expect(window_).toBeVisible();
  expect(await asks()).toBe(false);
  await window_.locator('#task-title').fill('Ask for a cooler grey');
  await expect.poll(asks).toBe(true);
  await page.keyboard.press('Escape');
  await away(page).click();
  await expect(window_).toHaveCount(0);
  await expect.poll(asks).toBe(false);
});
test('the browser asks too while something is typed in the settings', async ({ page }) => {
  const asks = () => browserAsks(page);
  await open(page);
  await openSettings(page);
  const box = page.locator('.set-box').first();
  await box.getByRole('button').first().click();
  expect(await asks()).toBe(false);
  await box.getByRole('textbox', { name: 'Name in the menu' }).fill('Studio');
  await expect.poll(asks).toBe(true);
});
test('on the way to a permission the browser asks for whatever does not go along', async ({ page }) => {
  standInOnly(page, 'their provider asks first');
  test.skip(isPhone(page), 'On a phone the settings cover what leads there.');
  await open(page, 'asks');
  const window_ = page.getByRole('dialog', { name: 'Out of office' }), told: string[] = [];
  page.on('dialog', (one) => { told.push(one.type()); void one.dismiss(); });
  await openSettings(page);
  const box = page.locator('.set-box').first(), name = box.getByRole('textbox', { name: 'Name in the menu' });
  await box.getByRole('button').first().click();
  await name.fill('Studio');
  await command(page, 'out of office'); await page.keyboard.press('Enter');
  await window_.getByRole('textbox', { name: 'Your words' }).fill('I am away.');
  await button(page, 'Switch it on').click();
  await button(page, 'Go to Google').click();
  await expect.poll(() => told).toEqual(['beforeunload']);
  await expect(button(page, 'Go to Google')).toHaveAttribute('aria-busy', 'false', { timeout: 6000 });
  // They have stayed, and so has what they typed.
  await expect(window_.getByRole('textbox', { name: 'Your words' })).toHaveValue('I am away.');
  await expect(name).toHaveValue('Studio');
});
test('whoever closes "Out of office" before the way to their provider is known stays here', async ({ page }) => {
  standInOnly(page, 'their provider asks first');
  await open(page, 'asks');
  const window_ = page.getByRole('dialog', { name: 'Out of office' });
  await openAway(page);
  await window_.getByRole('textbox', { name: 'Your words' }).fill('I am away.');
  await button(page, 'Switch it on').click();
  await expect(button(page, 'Go to Google')).toBeVisible();
  await put(page, { slow: 1500 });
  await button(page, 'Go to Google').click();
  await page.keyboard.press('Escape'); await away(page).click();
  await expect(window_).toHaveCount(0);
  let gone = false;
  page.on('framenavigated', () => { gone = true; });
  await page.waitForTimeout(2500);
  expect(gone).toBe(false);
});
test('an event that goes along to Deft takes no more words until the page has gone, however slow the line is', async ({ page }) => {
  await open(page, 'asks'); await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'New event' });
  let go!: () => void;
  const slow = new Promise<void>((done) => { go = done; });
  await page.route(/[?&]code=code-/, async (route) => { await slow; const url = new URL(route.request().url()); url.searchParams.delete('code'); url.searchParams.set('error', 'access_denied'); await route.fulfill({ status: 302, headers: { location: url.href } }); });
  await more(page, 'Make an event');
  await window_.getByLabel('Place').fill('Studio 2');
  // The page that is left says itself how it stands with the form: from outside nobody can look into it while the next one comes.
  await page.evaluate(() => setTimeout(() => sessionStorage.setItem('rests', String(document.querySelector('.dialog [inert]') !== null)), 3000));
  await window_.getByRole('button', { name: 'Allow in Deft' }).click({ noWaitAfter: true });
  await page.waitForTimeout(4000);
  go();
  await expect(window_.getByRole('alert')).toContainText('Deft did not give the permission.');
  expect(await page.evaluate(() => sessionStorage.getItem('rests'))).toBe('true');
  await expect(window_.getByLabel('Place')).toHaveValue('Studio 2');
});
/** The next page never comes: the line is that slow. The page that is left has to say itself how it stands, for nobody can look into it from outside meanwhile. */
const never = async (page: Page) => { await page.route(/[?&]code=code-/, () => new Promise(() => {})); };
test('on that slow way the browser still asks whoever loads the page anew or closes it', async ({ page }) => {
  await open(page, 'asks'); await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'New event' });
  await never(page);
  await more(page, 'Make an event');
  await window_.getByLabel('Place').fill('Studio 2');
  await page.evaluate(() => { const asks = () => { const event = new Event('beforeunload', { cancelable: true }); dispatchEvent(event); return event.defaultPrevented; }; (window as unknown as { asks: () => boolean }).asks = asks; });
  await window_.getByRole('button', { name: 'Allow in Deft' }).click({ noWaitAfter: true });
  await page.waitForTimeout(1500);
  const asked = await new Promise<boolean>((done) => { page.once('dialog', (one) => { done(one.type() === 'beforeunload'); void one.dismiss(); }); void page.close({ runBeforeUnload: true }); setTimeout(() => done(false), 5000); });
  expect(asked).toBe(true);
});
test('whoever closes the form on that slow way stays here, with what they type next', async ({ page }) => {
  await open(page, 'asks'); await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'New event' }), task = page.getByRole('dialog', { name: 'New task' });
  let go!: () => void;
  const slow = new Promise<void>((done) => { go = done; });
  await page.route(/[?&]code=code-/, async (route) => { await slow; await route.fulfill({ status: 200, contentType: 'text/html', body: 'Somewhere else' }).catch(() => {}); });
  await more(page, 'Make an event');
  await window_.getByLabel('Place').fill('Studio 2');
  // Nobody can press anything from outside while the next page comes.
  await page.evaluate(() => setTimeout(() => {
    const press = (name: string) => { [...document.querySelectorAll<HTMLElement>('.dialog button')].filter((one) => one.textContent === name).at(-1)!.click(); };
    press('Cancel'); setTimeout(() => press('Throw it away'), 300);
  }, 1500));
  await window_.getByRole('button', { name: 'Allow in Deft' }).click({ noWaitAfter: true });
  await page.waitForTimeout(2500);
  await expect(window_).toHaveCount(0);
  await newTask(page);
  await task.locator('#task-title').fill('Ask for a cooler grey');
  go();
  await page.waitForTimeout(1500);
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
});
test('a slow way out that began beside a file takes nothing that is typed in a form meanwhile', async ({ page }) => {
  await open(page, 'asks'); await openRow(page, 'proof');
  let go!: () => void;
  const slow = new Promise<void>((done) => { go = done; });
  await page.route(/[?&]code=code-/, async (route) => { await slow; await route.fulfill({ status: 200, contentType: 'text/html', body: 'Somewhere else' }).catch(() => {}); });
  await page.getByRole('button', { name: /report-proof/ }).click();
  await button(page, 'Save to Drive').click();
  await expect(button(page, 'Allow in Deft')).toBeVisible();
  await page.evaluate((task) => {
    const press = (name: string) => { [...document.querySelectorAll('button')].find((one) => [one.textContent, one.getAttribute('aria-label')].includes(name))!.click(); }, wait = (ms: number) => new Promise((done) => { setTimeout(done, ms); });
    void (async () => {
      await wait(1000); (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(500); press(task);
      await wait(500); const field = document.querySelector<HTMLInputElement>('#task-title')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Ask for a cooler grey'); field.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  }, isPhone(page) ? 'Task' : 'Make a task');
  await button(page, 'Allow in Deft').click({ noWaitAfter: true });
  await page.waitForTimeout(3000);
  go();
  await page.waitForTimeout(1500);
  await expect(page.getByRole('dialog', { name: 'New task' }).locator('#task-title')).toHaveValue('Ask for a cooler grey');
});
test('when the page of Google is slow to come, whoever chooses a password after all and types it stays with it', async ({ page }) => {
  await open(page, 'state=first-run');
  await page.getByLabel('Email address').fill('ines@gmail.example');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Continue with Google')).toBeVisible();
  let go!: () => void;
  const slow = new Promise<void>((done) => { go = done; });
  await page.route(/[?&]code=/, async (route) => { await slow; await route.fulfill({ status: 200, contentType: 'text/html', body: 'Somewhere else' }).catch(() => {}); });
  // Nobody can type from outside while the next page comes.
  await page.evaluate(() => {
    const wait = (ms: number) => new Promise((done) => { setTimeout(done, ms); });
    void (async () => {
      await wait(2500); [...document.querySelectorAll('button')].find((one) => one.textContent === 'Use an app password instead')!.click();
      await wait(500); const field = document.querySelector<HTMLInputElement>('#connect-password')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'half of it'); field.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  });
  await button(page, 'Continue with Google').click({ noWaitAfter: true });
  await page.waitForTimeout(4000);
  go();
  await page.waitForTimeout(1500);
  await expect(page.getByLabel('The password you made')).toHaveValue('half of it');
});
test('when the next page is so slow that the form wakes, whoever types on in it stays here with all of it', async ({ page }) => {
  await open(page, 'asks'); await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'New event' }), place = window_.getByLabel('Place');
  let go!: () => void;
  const slow = new Promise<void>((done) => { go = done; });
  await page.route(/[?&]code=code-/, async (route) => { await slow; await route.fulfill({ status: 200, contentType: 'text/html', body: 'Somewhere else' }).catch(() => {}); });
  await more(page, 'Make an event');
  await place.fill('Studio 2');
  // The 20 seconds are one here. And nobody can type from outside while the next page comes.
  await page.evaluate(() => {
    const real = window.setTimeout;
    window.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => real(run, ms === 20_000 ? 1000 : ms, ...rest)) as typeof window.setTimeout;
    real(() => {
      const field = [...document.querySelectorAll<HTMLInputElement>('.dialog input')].find((one) => one.value === 'Studio 2')!;
      sessionStorage.setItem('wakes', String(field.closest('[inert]') === null));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Studio 3'); field.dispatchEvent(new Event('input', { bubbles: true }));
    }, 2500);
  });
  await window_.getByRole('button', { name: 'Allow in Deft' }).click({ noWaitAfter: true });
  await page.waitForTimeout(3500);
  go();
  await page.waitForTimeout(1500);
  await expect(place).toHaveValue('Studio 3');
  expect(await page.evaluate(() => sessionStorage.getItem('wakes'))).toBe('true');
});
test('a page', async ({ page }) => {
  await open(page); await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'Save to Knowledge' });
  await asksFirst(page, () => (isPhone(page) ? more(page, 'Save to Knowledge') : page.keyboard.press('Shift+S')), window_, window_.getByLabel('What to keep'), 'Uncoated, 120 g.');
});
test('an event', async ({ page }) => {
  await open(page); await openRow(page, 'proof');
  const window_ = page.getByRole('dialog', { name: 'New event' });
  await asksFirst(page, () => more(page, 'Make an event'), window_, window_.getByLabel('Place'), 'Studio 2');
});
test('an event that comes back from Deft with what was typed in it still asks', async ({ page }) => {
  await open(page, 'asks'); await openRow(page, 'proof');
  // What was typed goes along to Deft, so the browser has nothing to ask on the way there.
  const window_ = page.getByRole('dialog', { name: 'New event' }), told: string[] = [];
  page.on('dialog', (one) => { told.push(one.type()); void one.accept(); });
  for (const typed of [false, true]) {
    await more(page, 'Make an event');
    if (typed) await window_.getByLabel('Place').fill('Studio 2');
    // Deft says no, and the window is there again.
    await page.route(/[?&]code=code-/, (route) => { const url = new URL(route.request().url()); url.searchParams.delete('code'); url.searchParams.set('error', 'access_denied'); return route.fulfill({ status: 302, headers: { location: url.href } }); });
    await window_.getByRole('button', { name: 'Allow in Deft' }).click();
    await expect(window_.getByRole('alert')).toContainText('Deft did not give the permission.');
    await page.keyboard.press('Escape');
    if (typed) { await expect(question(page)).toBeVisible(); await away(page).click(); }
    await expect(window_).toHaveCount(0);
  }
  expect(told).toEqual([]);
});
test('out of office', async ({ page }) => {
  await open(page);
  const window_ = page.getByRole('dialog', { name: 'Out of office' }), words = window_.getByRole('textbox', { name: 'Your words' });
  await asksFirst(page, async () => { await openAway(page); await expect(words).toBeVisible(); }, window_, words, 'I am away until Monday.');
  // Another mailbox has words of its own.
  await openAway(page);
  await words.fill('I am away until Monday.');
  const box = window_.getByRole('combobox', { name: 'Mailbox' }), was = await box.inputValue();
  await box.selectOption('hello');
  await keep(page).click();
  await expect(box).toHaveValue(was);
  await expect(words).toHaveValue('I am away until Monday.');
  await box.selectOption('hello');
  await away(page).click();
  await expect(box).toHaveValue('hello');
  await page.keyboard.press('Escape');
  await expect(window_).toHaveCount(0);
});
test('a rule', async ({ page }) => {
  await open(page);
  const window_ = ruleWindow(page), begin = async () => { await fromThread(page, 'lena'); await tried(page); }, says = page.locator('.rule-says');
  for (const [name, go] of ways(page, window_)) { await begin(); await go(); await expect(window_, name).toHaveCount(0); if (isPhone(page)) await button(page, 'Back to the list').click(); }
  await begin();
  await button(page, 'Only some of it').click(); await page.getByRole('menuitem', { name: 'With a file' }).click();
  // Half an address in the menu of a word stands there again when it is opened once more.
  const half = page.getByRole('textbox', { name: 'An address, or a domain' }), from = () => says.locator('.rule-word').first().click();
  await from(); await half.fill('lena@quist'); await page.keyboard.press('Escape'); await expect(half).toHaveCount(0);
  await from(); await expect(half).toHaveValue('lena@quist'); await page.keyboard.press('Escape'); await expect(half).toHaveCount(0);
  const words = await says.innerText();
  for (const [name, go] of ways(page, window_)) { await go(); await expect(question(page), name).toBeVisible(); await page.keyboard.press('Escape'); await expect(question(page)).toHaveCount(0); await expect(says).toHaveText(words); }
  await page.keyboard.press('Escape');
  await away(page).click();
  await expect(page.getByRole('dialog', { name: ALWAYS })).toHaveCount(0);
});
test('the browser asks before the page goes with half a word in the menu of a rule', async ({ page }) => {
  await open(page);
  await fromThread(page, 'lena'); await tried(page);
  const asks = () => page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); dispatchEvent(event); return event.defaultPrevented; }), half = page.getByRole('textbox', { name: 'An address, or a domain' });
  await page.locator('.rule-says .rule-word').first().click();
  expect(await asks()).toBe(false);
  await half.pressSequentially('lena@quist');
  await expect.poll(asks).toBe(true);
  await half.fill('');
  await expect.poll(asks).toBe(false);
});
test('"Save as reply"', async ({ page }) => {
  await open(page); await reply(page);
  await page.keyboard.type('We are open from nine to five.');
  const window_ = page.getByRole('dialog', { name: 'Save as reply' });
  await asksFirst(page, async () => { await openReplies(page); await page.getByRole('menuitem', { name: 'Save as reply' }).click(); }, window_, window_.getByRole('textbox', { name: 'Name', exact: true }), 'Hours');
  await expect(page.locator('.composer')).toBeVisible();
});
test('what was typed for Defty stays with its mail, and goes without a question', async ({ page }) => {
  await open(page, 'defty'); await openRow(page, 'proof');
  const panel = page.locator('.defty'), field = panel.getByRole('textbox'), words = 'Say yes, and propose Friday', begin = () => page.locator('.thread-bar').getByRole('button', { name: 'Ask Defty' }).click();
  const ways_: [string, () => Promise<unknown>][] = [['Escape', async () => { await field.focus(); await page.keyboard.press('Escape'); }], ['the cross', () => button(page, 'Close Defty').click()], ...(isPhone(page) ? [['back', () => page.goBack()], ['to the list', () => button(page, 'Back to the list').click()]] as [string, () => Promise<unknown>][] : [['another mail', () => row(page, 'ravi').locator('[data-main]').click()], ['an answer to another mail', async () => { await row(page, 'ravi').locator('[data-main]').click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Reply' }).click(); }], ['another place', () => page.locator('.sidebar').getByRole('button', { name: /^Sent/ }).click()]] as [string, () => Promise<unknown>][])];
  await begin();
  await field.fill(words);
  for (const [name, go] of ways_) {
    await go();
    await expect(panel, name).toHaveCount(0);
    await expect(question(page)).toHaveCount(0);
    await openRow(page, 'proof');
    await begin();
    await expect(field, name).toHaveValue(words);
  }
  // By everything else that leads away from it.
  if (isPhone(page)) {
    await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Archive' }).click();
    await expect(panel).toHaveCount(0);
    await toasts(page).getByRole('button', { name: 'Undo' }).click();
  } else {
    await goTo(page, 'Inbox');
    for (const id of ['ravi', 'lena']) await row(page, id).getByRole('checkbox').click({ force: true });
    await expect(panel).toHaveCount(0);
    await page.keyboard.press('Escape');
    await openRow(page, 'ravi');
    await openRow(page, 'proof');
    if (!await panel.count()) await begin();
    await expect(field, 'chosen rows').toHaveValue(words);
    await command(page, 'saltmarsh proof'); await page.keyboard.press('Escape');
    await button(page, /^New message/).first().click();
    await expect(page.locator('.composer')).toBeVisible();
    await button(page, 'Close, keep as draft').click();
  }
  await expect(question(page)).toHaveCount(0);
  await openRow(page, 'proof');
  if (!await panel.count()) await begin();
  await expect(field).toHaveValue(words);
  // Also when the page is loaded anew, and beside no other mail.
  await page.reload();
  await openRow(page, 'ravi');
  await begin();
  await expect(field).toBeVisible();
  await expect(field).toHaveValue('');
  await openRow(page, 'proof');
  await begin();
  await expect(field).toHaveValue(words);
  // What was asked and answered has done its work.
  await field.fill('When does she need it?');
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(panel.locator('.defty-says')).toBeVisible();
  await expect(field).toHaveValue('When does she need it?');
  await button(page, 'Close Defty').click();
  await expect(panel).toHaveCount(0);
  await begin();
  await expect(field).toHaveValue('');
});
test('an answer to a mail in the list asks once about the settings that lie over the mail', async ({ page }) => {
  test.skip(isPhone(page), 'On a phone the settings cover the list.');
  await open(page);
  await openSettings(page);
  const box = page.locator('.set-box').first(), name = box.getByRole('textbox', { name: 'Name in the menu' }), answer = async () => { await row(page, 'ravi').locator('[data-main]').click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Reply' }).click(); };
  await box.getByRole('button').first().click();
  await name.fill('Studio');
  await answer();
  await keep(page).click();
  await expect(name).toHaveValue('Studio');
  await expect(toasts(page)).not.toContainText('Save what you changed');
  await answer();
  await away(page).click();
  await expect(page.locator('.composer')).toBeVisible();
  await expect(page.locator('.thread')).toHaveAttribute('aria-label', /museum drawings/);
  await expect(question(page)).toHaveCount(0);
});
test('mail that waits to go asks before it takes the place of settings with something typed in them', async ({ page }) => {
  standInOnly(page, 'a mail that waits to be sent');
  test.skip(isPhone(page), 'On a phone the settings cover the list.');
  await open(page);
  await page.locator('.sidebar').getByRole('button', { name: /^Scheduled/ }).click();
  const waits = page.locator('.rows .row [data-main]').first();
  await expect(waits).toBeVisible();
  await openSettings(page);
  const box = page.locator('.set-box').first(), name = box.getByRole('textbox', { name: 'Name in the menu' });
  await box.getByRole('button').first().click();
  await name.fill('Studio');
  await waits.click();
  await keep(page).click();
  await expect(name).toHaveValue('Studio');
});
const leave = (page: Page) => button(page, isPhone(page) ? 'Back to your mail' : 'Close the settings').click();
const settings = (page: Page) => page.getByRole('heading', { name: 'Settings', level: 1 });
for (const what of ['Signature', 'Name in the menu', 'a new saved reply'] as const) test(`the settings, with something typed: ${what}`, async ({ page }) => {
  await open(page);
  await openSettings(page);
  await leave(page);
  await expect(settings(page)).toHaveCount(0);
  await openSettings(page);
  const box = page.locator('.set-box').first(), field = what === 'a new saved reply' ? page.getByRole('form', { name: 'New saved reply' }).getByRole('textbox', { name: 'Text' }) : box.getByRole('textbox', { name: what }), holds = () => expect.poll(() => field.evaluate((one) => (one as HTMLInputElement).value ?? one.textContent)).toContain('Until five');
  if (what === 'a new saved reply') await button(page, 'New saved reply').click(); else await box.getByRole('button').first().click();
  await field.click();
  await page.keyboard.type('Until five');
  for (const [name, go] of [['the button', () => leave(page)], ...(isPhone(page) ? [['back', () => page.goBack()]] : [['Escape', async () => { await page.locator('#set-ways').focus(); await page.keyboard.press('Escape'); }], ['a mail', () => row(page, 'ravi').locator('[data-main]').click()], ['a place', () => page.locator('.sidebar').getByRole('button', { name: /^Sent/ }).click()]]), ['connecting another one', () => button(page, 'Connect a mailbox').click()]] as [string, () => Promise<unknown>][]) {
    await go();
    await expect(question(page), name).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question(page)).toHaveCount(0);
    await expect(settings(page)).toBeVisible();
    await holds();
  }
  if (what !== 'a new saved reply') {
    // Folded and unfolded it is still there.
    await box.getByRole('button').first().click();
    await expect(field).toBeHidden();
    await leave(page);
    await keep(page).click();
    await box.getByRole('button').first().click();
    await holds();
  }
  if (isPhone(page)) await page.goBack(); else await row(page, 'ravi').locator('[data-main]').click();
  await away(page).click();
  await expect(settings(page)).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
  if (!isPhone(page)) await expect(page.locator('.thread')).toHaveAttribute('aria-label', /museum drawings/);
});
test('a form in the settings asks at its own Cancel and Escape, and what was saved goes without a question', async ({ page }) => {
  await open(page);
  await openSettings(page);
  await button(page, 'New saved reply').click();
  const form = page.getByRole('form', { name: 'New saved reply' });
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
  await button(page, 'New saved reply').click();
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Hours');
  await page.keyboard.press('Escape');
  await expect(keep(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused();
  await form.getByRole('button', { name: 'Cancel' }).click();
  await keep(page).click();
  await form.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.type('From nine to five.');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  // An address of a mailbox.
  const box = page.locator('.set-box').first();
  await box.getByRole('button').first().click();
  await button(page, 'Add an address').click();
  await box.getByLabel('Email address').fill('studio@');
  await box.getByRole('button', { name: 'Cancel' }).click();
  await away(page).click();
  await expect(box.getByLabel('Email address')).toHaveCount(0);
  await box.getByRole('textbox', { name: 'Name in the menu' }).fill('Studio');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Saved.');
  await leave(page);
  await expect(settings(page)).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
});
test('a mailbox that somebody else gives another name is nothing that was typed here', async ({ page }) => {
  standInOnly(page, 'somebody else gives it another name');
  await open(page);
  await openSettings(page);
  const box = page.locator('.set-box').first();
  await box.getByRole('button').first().click();
  await expect(box.getByRole('textbox', { name: 'Name in the menu' })).toHaveValue('Ines');
  await page.evaluate(() => { const one = window.standIn as unknown as { boxes: { id: string; name: string }[]; turn: (...all: unknown[]) => void }; one.boxes.find((it) => it.id === 'ines')!.name = 'Studio'; one.turn('may', 'ines', 'manage'); });
  await expect(box.getByRole('textbox', { name: 'Name in the menu' })).toHaveValue('Studio');
  await leave(page);
  await expect(settings(page)).toHaveCount(0);
});
test('while a form is saved the question can still be asked, and it goes with the form when the answer comes', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await openAway(page);
  const window_ = page.getByRole('dialog', { name: 'Out of office' });
  await window_.getByRole('textbox', { name: 'Your words' }).fill('I am away until Monday.');
  await page.evaluate(() => { window.standIn.slow = 1500; });
  await window_.getByRole('button', { name: 'Switch it on' }).click();
  await page.keyboard.press('Escape');
  await expect(question(page)).toBeVisible();
  await expect(toasts(page)).toContainText('answers by itself');
  await expect(window_).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
});
test('the question about the settings goes too when what was typed there is saved meanwhile', async ({ page }) => {
  standInOnly(page, 'an answer that takes its time');
  await open(page);
  await openSettings(page);
  const box = page.locator('.set-box').first();
  await box.getByRole('button').first().click();
  await box.getByRole('textbox', { name: 'Name in the menu' }).fill('Studio');
  await page.evaluate(() => { window.standIn.slow = 1500; });
  await page.keyboard.press('Enter');
  await leave(page);
  await expect(question(page)).toBeVisible();
  await expect(toasts(page)).toContainText('Saved.');
  await expect(question(page)).toHaveCount(0);
  await expect(settings(page)).toBeVisible();
  await leave(page);
  await expect(settings(page)).toHaveCount(0);
});
test('the question goes with its own form, also while something is typed in another one', async ({ page }) => {
  standInOnly(page, 'an answer that takes its time');
  await open(page);
  await openSettings(page);
  const box = page.locator('.set-box').first(), name = box.getByRole('textbox', { name: 'Name in the menu' });
  await box.getByRole('button').first().click();
  await name.fill('Studio');
  await button(page, 'Add an address').click();
  await box.getByLabel('Email address').fill('studio@saltmarsh.example');
  await page.evaluate(() => { window.standIn.slow = 1500; });
  await page.keyboard.press('Enter');
  await box.getByRole('button', { name: 'Cancel' }).click();
  await expect(question(page)).toBeVisible();
  // The commands do not open over it.
  if (!isPhone(page)) { await page.keyboard.press('Control+k'); await expect(page.getByRole('dialog', { name: 'Commands' })).toHaveCount(0); }
  await expect(button(page, 'Remove studio@saltmarsh.example')).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  await expect(name).toHaveValue('Studio');
});
test('a command over a window with something typed in it asks too', async ({ page }) => {
  test.skip(isPhone(page), 'There is no Ctrl K on a phone.');
  await open(page); await openRow(page, 'proof');
  await newTask(page);
  const window_ = page.getByRole('dialog', { name: 'New task' });
  await window_.locator('#task-title').fill('Ask for a cooler grey');
  await command(page, 'sent'); await page.keyboard.press('Enter');
  await expect(question(page)).toBeVisible();
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await expect(window_.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await command(page, 'sent'); await page.keyboard.press('Enter');
  await away(page).click();
  await expect(page.getByRole('heading', { name: 'Sent', level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The settings: whatever leads away from them.
  await openSettings(page);
  const box = page.locator('.set-box').first(), name = box.getByRole('textbox', { name: 'Name in the menu' });
  await box.getByRole('button').first().click();
  await name.fill('Studio');
  for (const words of ['Search mail', 'Connect a mailbox', 'drafts']) {
    await command(page, words); await page.keyboard.press('Enter');
    await expect(question(page), words).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question(page)).toHaveCount(0);
    if (await page.getByRole('combobox', { name: 'Search commands and mail' }).count()) await page.keyboard.press('Escape');
    await expect(name).toHaveValue('Studio');
  }
  // One that leads nowhere asks nothing.
  await command(page, 'dark'); await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveClass('dark');
  await expect(question(page)).toHaveCount(0);
  await expect(name).toHaveValue('Studio');
});
