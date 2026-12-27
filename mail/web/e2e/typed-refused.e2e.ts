/** What Deft refuses stays above its mail with everything that was typed, and goes out again only with a press. */
import { expect, type Page } from '@playwright/test';
import { newTask } from './deft-states.ts';
import { asked, toasts } from './hand.ts';
import { isPhone, open, openRow, put, settled, standInOnly, test, turn } from './page.ts';

const line = (page: Page) => page.locator('.unsure'), again = (page: Page) => line(page).getByRole('button', { name: 'Open it again' });
const refuse = (page: Page, of: 'makeTask' | 'makePage' | 'makeEvent', text = 'This project is closed.') => put(page, { refuseNext: { text, fix: 'Ask Tomás for another one.', of } });
const more = async (page: Page, name: string) => { await page.getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name }).click(); };
const card = (page: Page, name: string) => page.getByRole('dialog', { name });
const things = (page: Page) => page.evaluate(() => (window.standIn as unknown as { links: { title: string }[] }).links.map((one) => one.title));
/** This device has no line, also when the page is loaded anew. Then nothing goes out, and nobody can wonder whether it did. */
const noLine = async (page: Page, on: boolean) => {
  const says = () => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !window.standIn?.offline });
  if (on) { await page.addInitScript(says); await page.evaluate(says); }
  await turn(page, 'offline', on);
  await page.evaluate((on) => dispatchEvent(new Event(on ? 'offline' : 'online')), on);
};
/** The messages at the foot are gone, and with them their buttons. */
const quiet = async (page: Page) => { await page.clock.fastForward(9000); await expect(page.locator('.toast')).toHaveCount(0); };

test('a task that Deft refuses stays above its mail and says why, also after a reload, and opens again with everything that was typed', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  await newTask(page);
  const task = card(page, 'New task');
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await task.getByLabel('Person').selectOption('hanne');
  await task.getByLabel('Due').fill('2026-12-21');
  await task.getByLabel('Quote the mail').check();
  await task.getByRole('textbox', { name: 'Text of the task' }).fill('Only this line.');
  await refuse(page, 'makeTask');
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(line(page)).toContainText('“Ask for a cooler grey” was not saved in Deft. This project is closed. Ask Tomás for another one.');
  await expect(line(page)).toBeInViewport();
  await quiet(page);
  await settled(page);
  await page.reload();
  await openRow(page, 'proof');
  await expect(line(page)).toContainText('This project is closed.');
  // Nothing goes by itself: the server of this page has heard of none.
  await page.clock.runFor(20_000);
  expect(await asked(page, /task$/)).toHaveLength(0);
  await again(page).click();
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await expect(task.getByLabel('Person')).toHaveValue('hanne');
  await expect(task.getByLabel('Due')).toHaveValue('2026-12-21');
  await expect(task.getByRole('textbox', { name: 'Text of the task' })).toHaveValue('Only this line.');
  // Refused once more with other words: one line, and it has the newer ones.
  await task.locator('#task-title').fill('Ask for a warmer grey');
  await refuse(page, 'makeTask', 'This project is closed too.');
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(line(page)).toContainText('“Ask for a warmer grey” was not saved in Deft. This project is closed too.');
  await expect(line(page)).toHaveCount(1);
  await again(page).click();
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  await expect(line(page)).toHaveCount(0);
  expect((await things(page)).filter((title) => title.startsWith('Ask for a'))).toEqual(['Ask for a warmer grey']);
  await settled(page);
  await page.reload();
  await openRow(page, 'proof');
  await expect(page.locator('a.chip')).toHaveCount(1);
  await expect(line(page)).toHaveCount(0);
});

test('a page and an event that were refused stand there too, and each can be put away for good', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  if (isPhone(page)) await more(page, 'Save to Knowledge'); else await page.keyboard.press('Shift+S');
  const save = card(page, 'Save to Knowledge'), event = card(page, 'New event');
  await save.locator('#save-title').fill('Paper for reports');
  await save.getByLabel('What to keep').fill('Uncoated, 120 g.');
  await refuse(page, 'makePage');
  await save.getByRole('button', { name: /^Save/ }).click();
  await expect(line(page)).toHaveCount(1);
  await more(page, 'Make an event');
  await event.locator('#event-title').fill('Look at the proof');
  await event.getByLabel('Place').fill('Studio 2');
  await refuse(page, 'makeEvent', 'Your calendar is closed.');
  await event.getByRole('button', { name: /^Save/ }).click();
  await expect(line(page)).toHaveCount(2);
  await quiet(page);
  await settled(page);
  await page.reload();
  await openRow(page, 'proof');
  const page_ = line(page).filter({ hasText: 'Paper for reports' }), event_ = line(page).filter({ hasText: 'Look at the proof' });
  await page_.getByRole('button', { name: 'Open it again' }).click();
  await expect(save.getByLabel('What to keep')).toHaveValue('Uncoated, 120 g.');
  await page.keyboard.press('Escape');
  await expect(page_).toBeVisible();
  await event_.getByRole('button', { name: 'Open it again' }).click();
  await expect(event.getByLabel('Place')).toHaveValue('Studio 2');
  await page.keyboard.press('Escape');
  await page_.getByRole('button', { name: 'Leave it' }).click();
  await expect(line(page)).toHaveCount(1);
  await event_.getByRole('button', { name: 'Leave it' }).click();
  await expect(line(page)).toHaveCount(0);
  await settled(page);
  await page.reload();
  await openRow(page, 'proof');
  await expect(page.locator('.message').first()).toBeVisible();
  await expect(line(page)).toHaveCount(0);
});

test('a task that was given without a line, and refused after the page was loaded anew, stands above its mail with what was typed', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  await newTask(page);
  await noLine(page, true);
  const task = card(page, 'New task');
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(page.locator('.links')).toContainText('Saving in Deft');
  await page.waitForTimeout(300);
  await page.reload();
  await refuse(page, 'makeTask');
  await noLine(page, false);
  await expect.poll(async () => { await page.clock.runFor(500); return toasts(page).innerText(); }).toContain('“Ask for a cooler grey” was not saved in Deft. This project is closed.');
  await openRow(page, 'proof');
  await expect(line(page)).toContainText('“Ask for a cooler grey” was not saved in Deft.');
  await again(page).click();
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  await expect(line(page)).toHaveCount(0);
  const keys = (await asked(page, /task$/)).map((one) => (one.body as { key: string }).key);
  expect(keys.length).toBe(2);
  expect(new Set(keys).size).toBe(1);
});

test('when the one that was made anew is refused, the line about the first one says why', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  await put(page, { loseDeft: 'too much since' });
  await newTask(page);
  const task = card(page, 'New task');
  await task.getByRole('button', { name: /^Create task/ }).click();
  const anew = line(page).getByRole('button', { name: 'It is missing, make it anew' });
  await anew.click();
  await refuse(page, 'makeTask');
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(line(page)).toContainText('The new one was not saved: This project is closed. Ask Tomás for another one. Email can not ask Deft for the first one any more. Look there.');
  await expect(line(page)).toHaveCount(1);
  await settled(page);
  await page.reload();
  await openRow(page, 'proof');
  await expect(line(page)).toHaveCount(1);
  await anew.click();
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  await expect(line(page)).toHaveCount(0);
});

test('the one that was made anew is refused after the page was loaded anew: the line still says that nobody knows of the first one', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  await put(page, { loseDeft: 'too much since' });
  await newTask(page);
  const task = card(page, 'New task');
  await task.getByRole('button', { name: /^Create task/ }).click();
  await line(page).getByRole('button', { name: 'It is missing, make it anew' }).click();
  const first = await task.locator('#task-title').inputValue();
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await noLine(page, true);
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(page.locator('.links')).toContainText('Saving in Deft');
  await page.waitForTimeout(300);
  await page.reload();
  await refuse(page, 'makeTask');
  await noLine(page, false);
  await expect.poll(async () => { await page.clock.runFor(500); return toasts(page).innerText(); }).toContain('The new “Ask for a cooler grey” was not saved in Deft. This project is closed.');
  await openRow(page, 'proof');
  // The first one is what one looks for in Deft.
  await expect(line(page)).toContainText(`Nobody knows whether “${first}” was saved in Deft. The new one was not saved: This project is closed.`);
  await line(page).getByRole('button', { name: 'It is missing, make it anew' }).click();
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  // Refused once more: it is still one line, and still about the first one.
  await refuse(page, 'makeTask');
  await task.getByRole('button', { name: /^Create task/ }).click();
  await expect(line(page)).toContainText(`Nobody knows whether “${first}” was saved in Deft.`);
  await expect(line(page)).toHaveCount(1);
});

test('a permission that Deft wants after an answer was lost leaves it open what was done, and both can be seen to', async ({ page }) => {
  standInOnly(page, 'an answer that is lost, and a permission that is taken back');
  await open(page, 'asks');
  await page.evaluate(() => { const one = window.standIn as unknown as { options: { asks: boolean }; fetch: typeof fetch }, real = one.fetch; one.options.asks = false; let first = true; one.fetch = async (url, init) => { if (first && /\/event$/.test(String(url))) { first = false; one.options.asks = true; await real(url, init); return Response.json({ error: { code: 'broken', text: 'No.', fix: null } }, { status: 502 }); } return real(url, init); }; });
  await openRow(page, 'proof');
  await more(page, 'Make an event');
  const event = card(page, 'New event');
  await event.locator('#event-title').fill('Look at the proof');
  await event.getByRole('button', { name: /^(Save|Allow in Deft)/ }).click();
  await expect.poll(async () => { await page.clock.runFor(500); return toasts(page).innerText(); }).toContain('Deft must first allow Email to make events.');
  await expect(line(page)).toContainText('Nobody knows whether “Look at the proof” was saved in Deft.');
  await expect(toasts(page)).not.toContainText('was not saved in Deft');
  // Back from there it stands above its mail still, and the same press goes on. No card opens in which a change would be lost.
  await toasts(page).getByRole('button', { name: 'Allow in Deft' }).click();
  await expect(line(page)).toContainText('Nobody knows whether “Look at the proof” was saved in Deft.');
  await expect(event).toHaveCount(0);
  await line(page).getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  await expect(line(page)).toHaveCount(0);
});

test('a card that goes to Deft for a permission after the press sees to its own line when it is saved', async ({ page }) => {
  standInOnly(page, 'a permission that is taken back');
  await open(page, 'asks');
  const asks = (on: boolean) => page.evaluate((on) => { (window.standIn as unknown as { options: { asks: boolean } }).options.asks = on; }, on);
  await asks(false);
  await openRow(page, 'proof');
  await more(page, 'Make an event');
  const event = card(page, 'New event'), save = event.getByRole('button', { name: /^Save/ });
  await event.locator('#event-title').fill('Look at the proof');
  await expect(save).toBeVisible();
  await asks(true);
  await save.click();
  await expect(line(page)).toContainText('“Look at the proof” was not saved in Deft.');
  await settled(page);
  await toasts(page).getByRole('button', { name: 'Allow in Deft' }).click();
  await expect(event.locator('#event-title')).toHaveValue('Look at the proof');
  await expect(line(page)).toHaveCount(1);
  await save.click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  await expect(line(page)).toHaveCount(0);
});

test('"Open it again" in a message asks before it takes the place of a card with something typed in it', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  await more(page, 'Make an event');
  const event = card(page, 'New event'), task = card(page, 'New task'), question = page.getByRole('dialog', { name: 'Throw it away?' }), foot = toasts(page).getByRole('button', { name: 'Open it again' });
  await event.locator('#event-title').fill('Look at the proof');
  await put(page, { slow: 400 });
  await refuse(page, 'makeEvent', 'Your calendar is closed.');
  await event.getByRole('button', { name: /^Save/ }).click();
  await newTask(page);
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await foot.click();
  // Pressed twice it is one question.
  await foot.click({ force: true, timeout: 1000 }).catch(() => {});
  await expect(question).toHaveCount(1);
  await question.getByRole('button', { name: 'Keep it' }).click();
  await expect(question).toHaveCount(0);
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await page.keyboard.press('Escape');
  await question.getByRole('button', { name: 'Throw it away' }).click();
  await line(page).getByRole('button', { name: 'Open it again' }).click();
  await expect(event.locator('#event-title')).toHaveValue('Look at the proof');
});

test('"Open it again" in an old message opens nothing once that has gone to Deft', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  await newTask(page);
  const task = card(page, 'New task'), save = task.getByRole('button', { name: /^Create task/ }), old = toasts(page).getByRole('button', { name: 'Open it again' }).first();
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await refuse(page, 'makeTask');
  await save.click();
  await expect(old).toBeVisible();
  await again(page).click();
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await save.click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  await old.click();
  await expect(toasts(page)).toContainText('That went to Deft already.');
  await expect(task).toHaveCount(0);
});

test('the same card is saved in another window with other words: the refused one still stands above the mail, and opens from there and from the old message', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  const task = card(page, 'New task'), save = task.getByRole('button', { name: /^Create task/ }), title = task.locator('#task-title'), old = toasts(page).getByRole('button', { name: 'Open it again' }).first();
  await newTask(page);
  await title.fill('Ask for a cooler grey');
  await refuse(page, 'makeTask');
  await save.click();
  await expect(line(page)).toContainText('This project is closed.');
  const [first] = await asked(page, /task$/);
  // The other window.
  await page.evaluate(async (body) => { await window.standIn.fetch('/api/threads/proof/task', { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' }, body }); }, JSON.stringify({ ...first!.body as object, title: 'Ask for a grey' }));
  await expect(line(page)).toContainText('One from another window is there already. What you typed here can be missing in it.');
  await expect(page.locator('a.chip')).toHaveCount(1);
  await again(page).click();
  await expect(title).toHaveValue('Ask for a cooler grey');
  await page.keyboard.press('Escape');
  await expect(task).toHaveCount(0);
  await old.click();
  await expect(title).toHaveValue('Ask for a cooler grey');
  await save.click();
  await expect(page.locator('a.chip')).toHaveCount(2);
  await expect(line(page)).toHaveCount(0);
});

test('"Open it again" in an old message opens nothing either while that waits for the line', async ({ page }) => {
  standInOnly(page, 'Deft refuses with words of our own');
  await open(page);
  await openRow(page, 'proof');
  await newTask(page);
  const task = card(page, 'New task'), save = task.getByRole('button', { name: /^Create task/ }), old = toasts(page).getByRole('button', { name: 'Open it again' }).first();
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await refuse(page, 'makeTask');
  await save.click();
  await expect(old).toBeVisible();
  await again(page).click();
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await noLine(page, true);
  await save.click();
  await old.click();
  await expect(toasts(page)).toContainText('That is on its way to Deft already.');
  await expect(task).toHaveCount(0);
  await noLine(page, false);
  await expect(page.locator('a.chip')).toHaveCount(1);
});

test('"Open it again" in an old message opens nothing once nobody knows whether that is in Deft', async ({ page }) => {
  standInOnly(page, 'an answer of Deft that is lost');
  await open(page);
  await openRow(page, 'proof');
  await newTask(page);
  const task = card(page, 'New task'), save = task.getByRole('button', { name: /^Create task/ }), old = toasts(page).getByRole('button', { name: 'Open it again' }).first();
  await task.locator('#task-title').fill('Ask for a cooler grey');
  await refuse(page, 'makeTask');
  await save.click();
  await expect(old).toBeVisible();
  await again(page).click();
  await expect(task.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await put(page, { loseDeft: 'not made' });
  await save.click();
  await expect(line(page)).toContainText('Nobody knows whether');
  await old.click();
  await expect(toasts(page)).toContainText('Nobody knows whether that is in Deft already.');
  await expect(task).toHaveCount(0);
  await line(page).getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  await expect(line(page)).toHaveCount(0);
});
