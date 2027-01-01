/** What goes to Deft, on the stand-in: what is said when nobody knows, and how a project beyond the list is found. */
import { expect, type Page } from '@playwright/test';
import { lose, lostTask, newTask, notKnown } from './deft-states.ts';
import { asked, toasts } from './hand.ts';
import { isPhone, isReal, open, openRow, put, settled, test } from './page.ts';

const tasks = async (page: Page) => (isReal(page) ? 0 : page.evaluate(() => (window.standIn as unknown as { links: { kind: string }[] }).links.filter((one) => one.kind === 'task').length));

test('nobody knows whether the task was made: the page says so, and the same again does not make a second one', async ({ page }) => {
  await open(page);
  const before = await tasks(page);
  await lostTask(page);
  await expect(notKnown(page)).toContainText(/Nobody knows whether “.+” was saved in Deft\./);
  // Said once, beside the mail.
  await expect(toasts(page)).not.toContainText('Nobody knows');
  await notKnown(page).getByRole('button', { name: 'Try again' }).focus();
  await page.keyboard.press('Enter');
  await expect(notKnown(page)).toHaveCount(0);
  await expect(toasts(page)).toContainText('Saved in Deft.');
  expect(await tasks(page)).toBe(before + 1);
  const sent = (await asked(page, /task$/)).map((one) => one.body);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

test('Ctrl and Enter send a card, but not while a word is still being put together, as in Japanese', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await newTask(page);
  const card = page.getByRole('dialog', { name: 'New task' }), text = card.getByRole('textbox', { name: 'Text of the task' });
  await card.getByLabel('Quote the mail').check();
  await text.fill('校正刷り');
  // Safari says it with the old number of the key only.
  for (const still of [{ isComposing: true }, { keyCode: 229 }]) await text.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, ...still, bubbles: true, cancelable: true });
  await settled(page);
  await expect(card).toBeVisible();
  expect(await asked(page, /task$/)).toEqual([]);
  await text.press('Control+Enter');
  await expect(card).toHaveCount(0);
  await expect(toasts(page)).toContainText('The task is in Deft.');
  expect(await asked(page, /task$/)).toHaveLength(1);
});

test('what nobody knows comes into view, also where the thread stands at its newest mail', async ({ page }) => {
  test.skip(!isPhone(page));
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  await lostTask(page);
  await expect(notKnown(page)).toBeInViewport({ ratio: 0.9 });
  await expect(notKnown(page).getByRole('button', { name: 'Try again' })).toBeInViewport();
});

test('when the server has told of the task all the same, it is there, and nothing is asked', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await lose(page, 'made');
  await newTask(page);
  await page.getByRole('button', { name: /^Create task/ }).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  await expect(toasts(page)).toContainText('The task is in Deft.');
  await expect(notKnown(page)).toHaveCount(0);
});

test('what nobody knows stays above the mail after a reload, until the person has looked', async ({ page }) => {
  await open(page);
  await lostTask(page, 'not made');
  await page.waitForTimeout(300);
  await page.reload();
  await openRow(page, 'proof');
  await expect(notKnown(page)).toBeVisible();
  await notKnown(page).getByRole('button', { name: 'Leave it' }).click();
  await expect(notKnown(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  await page.reload();
  await openRow(page, 'proof');
  await expect(page.locator('.message').first()).toBeVisible();
  await expect(notKnown(page)).toHaveCount(0);
});

test('a file whose answer was lost says so in its own window, and goes again only with a new press', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await page.getByRole('button', { name: /report-proof/ }).click();
  await expect(page.locator('#file-to')).toContainText('People who share that drive see it too. A page “Files from mail” is made for it.');
  await lose(page, 'not made');
  await page.getByRole('button', { name: 'Save to Drive' }).click();
  await expect(page.locator('#file-to')).toContainText('Nobody knows whether report-proof-v4.pdf is in your drive already.');
  expect(await asked(page, /file$/)).toHaveLength(1);
  await page.locator('#keep-file').click();
  await expect(page.getByRole('button', { name: 'In Drive' })).toBeDisabled();
  const [first, second] = (await asked(page, /file$/)).map((one) => one.body as { key: string; sure?: boolean });
  expect([first!.key === second!.key, first!.sure, second!.sure]).toEqual([false, undefined, true]);
});

test('a project that Deft does not list is found by its name, with the keyboard alone', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await put(page, { moreProjects: true });
  await openRow(page, 'proof');
  await newTask(page);
  await page.getByLabel('Find another project').focus();
  await page.keyboard.type('harb');
  await expect(page.getByText('Enter takes Harbour office.')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Project' })).toHaveValue('harbour');
  await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible();
  await page.locator('#task-title').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('a.chip')).toHaveCount(1);
  expect((await asked(page, /task$/)).map((one) => (one.body as { project: string }).project)).toEqual(['harbour']);
});

test('while Deft is away nobody says that there is no such project, and when it is back it is found by itself', async ({ page }) => {
  await open(page);
  await put(page, { moreProjects: true });
  await openRow(page, 'proof');
  await newTask(page);
  const said = page.locator('.find-project [role="status"]');
  await put(page, { deftAway: true });
  await page.getByLabel('Find another project').fill('harb');
  await expect(said).toHaveText('Deft cannot be reached right now, so nobody knows whether there is a project with this name. The search goes on by itself.');
  await put(page, { deftAway: false });
  await expect(said).toHaveText('One project fits. Enter takes Harbour office.');
});

test('when so much was made since that Deft can not be looked through, the person looks, and the card opens again with all that was typed', async ({ page }) => {
  await open(page);
  await put(page, { moreProjects: true });
  await openRow(page, 'proof');
  await newTask(page);
  const card = page.getByRole('dialog', { name: 'New task' });
  await card.locator('#task-title').fill('Ask for a cooler grey');
  await card.getByLabel('Due').fill('2026-12-21');
  await card.getByLabel('Quote the mail').check();
  await card.getByRole('textbox', { name: 'Text of the task' }).fill('Only this line.');
  await card.getByLabel('Find another project').fill('harb');
  await expect(card.getByText('One project fits')).toBeVisible();
  await card.getByLabel('Find another project').press('Enter');
  await lose(page, 'not made');
  await card.getByRole('button', { name: /^Create task/ }).click();
  await expect(notKnown(page)).toBeVisible();
  await lose(page, 'too much since');
  await notKnown(page).getByRole('button', { name: 'Try again' }).click();
  await expect(notKnown(page)).toContainText('So much was made in Deft since that nobody can say whether this is there. Look there. If it is missing, make it anew.');
  await expect(notKnown(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  // It stays so over a reload, and as long as nothing is saved.
  await page.waitForTimeout(300);
  await page.reload();
  await openRow(page, 'proof');
  const anew = notKnown(page).getByRole('button', { name: 'It is missing, make it anew' });
  await anew.click();
  await card.getByRole('button', { name: 'Cancel' }).click();
  await anew.click();
  await expect(card.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await expect(card.getByLabel('Due')).toHaveValue('2026-12-21');
  await expect(card.getByRole('textbox', { name: 'Text of the task' })).toHaveValue('Only this line.');
  await expect(card.getByRole('combobox', { name: 'Project' })).toHaveValue('harbour');
  await card.getByRole('button', { name: /^Create task/ }).click();
  await expect(toasts(page)).toContainText('The task is in Deft.');
  await expect(notKnown(page)).toHaveCount(0);
  await expect(page.locator('a.chip')).toHaveCount(1);
  // The same wish with another key, and the way back carries the mark of that one.
  const sent = (await asked(page, /task$/)).map((one) => one.body as { key: string; text: string; title: string; project: string; due: number }), last = sent.at(-1)!;
  expect(last).toMatchObject({ title: 'Ask for a cooler grey', project: 'harbour', due: Date.UTC(2026, 11, 21, 12) });
  expect([last.text.startsWith('Only this line.'), last.text.includes(`press=${last.key.replace(/-/g, '').slice(0, 12)}`)]).toEqual([true, true]);
});

test('a page that was meant for the team says so also before Deft has said who can read there', async ({ page }) => {
  // After the reload the places take their time.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('late')) return;
    Object.defineProperty(window, 'standIn', { configurable: true, set(one: { fetch(...all: unknown[]): Promise<unknown> }) { const real = one.fetch.bind(one); one.fetch = async (...all) => (/places/.test(String(all[0])) ? new Promise(() => {}) : real(...all)); Object.defineProperty(window, 'standIn', { value: one, writable: true }); } });
  });
  await open(page);
  await openRow(page, 'proof');
  if (isPhone(page)) { await page.getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name: 'Save to Knowledge' }).click(); } else await page.keyboard.press('Shift+S');
  const card = page.getByRole('dialog', { name: 'Save to Knowledge' }), reads = card.getByLabel('Who reads it'), team = 'Everyone in Saltmarsh Studio, but no guests';
  await card.locator('#save-title').fill('Paper for reports');
  await reads.selectOption('team');
  await lose(page, 'too much since');
  await card.getByRole('button', { name: /^Save/ }).click();
  await expect(notKnown(page)).toBeVisible();
  await page.waitForTimeout(300);
  await page.evaluate(() => { sessionStorage.setItem('late', 'yes'); });
  await page.reload();
  await openRow(page, 'proof');
  await notKnown(page).getByRole('button', { name: 'It is missing, make it anew' }).click();
  await expect(reads).toHaveValue('team');
  await expect(card.locator('.source')).toContainText(`Who sees it: ${team}.`);
  await card.getByRole('button', { name: /^Save/ }).click();
  await expect(page.locator('a.chip', { hasText: 'Paper for reports' })).toBeVisible();
  expect((await asked(page, /page$/)).map((one) => (one.body as { audience: string }).audience)).toEqual(['team']);
});

test('when Deft refuses what is made anew, the question about the first one comes back with what was typed', async ({ page }) => {
  await open(page);
  await lostTask(page, 'too much since');
  const anew = notKnown(page).getByRole('button', { name: 'It is missing, make it anew' }), title = page.getByRole('dialog', { name: 'New task' }).locator('#task-title');
  await anew.click();
  await title.fill('Ask for a cooler grey');
  // That the mail was read goes to the server a moment after it was opened, and must not be what is refused.
  await expect.poll(async () => (await asked(page, /\/actions$/)).some((one) => (one.body as { do?: string }).do === 'read')).toBe(true);
  await settled(page);
  await put(page, { refuseNext: { text: 'This project is closed.', fix: null } });
  await title.press('Enter');
  await expect(toasts(page)).toContainText('This project is closed.');
  await expect(notKnown(page)).toHaveCount(1);
  await anew.click();
  await expect(title).toHaveValue('Ask for a cooler grey');
});

for (const what of ['event', 'file'] as const) test(`after Deft did not give a permission, the card for ${what === 'event' ? 'an event' : 'a file'} says so from the first moment, before the places are here`, async ({ page }) => {
  // Deft says no, and after that its places take their time.
  await page.route(/[?&]code=code-/, (route) => { const url = new URL(route.request().url()); url.searchParams.delete('code'); url.searchParams.set('error', 'access_denied'); return route.fulfill({ status: 302, headers: { location: url.href } }); });
  await page.addInitScript(() => {
    if (!location.search.includes('error=')) return;
    const late = new Promise<void>((go) => { Object.assign(window, { places: go }); });
    Object.defineProperty(window, 'standIn', { configurable: true, set(one: { fetch(...all: unknown[]): Promise<unknown> }) { const real = one.fetch.bind(one); one.fetch = async (...all) => { if (/places/.test(String(all[0]))) await late; return real(...all); }; Object.defineProperty(window, 'standIn', { value: one, writable: true }); } });
  });
  await open(page, 'asks');
  await openRow(page, 'proof');
  const card = page.getByRole('dialog', { name: what === 'event' ? 'New event' : /report-proof/ }), allow = card.getByRole('button', { name: 'Allow in Deft' });
  if (what === 'event') { await page.getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name: 'Make an event' }).click(); } else { await page.getByRole('button', { name: /report-proof/ }).click(); await card.getByRole('button', { name: 'Save to Drive' }).click(); }
  await allow.click();
  await page.waitForURL((url) => !url.search.includes('state='));
  await expect(card.getByRole('alert')).toContainText('Deft did not give the permission. Nothing was saved.');
  await expect(allow).toBeVisible();
  await expect(card.getByRole('button', { name: /^Save(?! to Drive)/ })).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { places: () => void }).places());
  await expect(allow).toBeVisible();
});

test('when Deft is away the card says so, and not that there is no project', async ({ page }) => {
  await open(page, 'away');
  await openRow(page, 'proof');
  await newTask(page);
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Deft cannot be reached right now.');
  await expect(page.getByRole('dialog')).not.toContainText('no project');
});
