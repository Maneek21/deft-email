/** What goes to Deft, on the stand-in: what is said when nobody knows, and how a project beyond the list is found. */
import { expect, type Page } from '@playwright/test';
import { lose, lostTask, newTask, notKnown } from './deft-states.ts';
import { asked, toasts } from './hand.ts';
import { isPhone, open, openRow, test } from './page.ts';

const tasks = (page: Page) => page.evaluate(() => (window.standIn as unknown as { links: { kind: string }[] }).links.filter((one) => one.kind === 'task').length);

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
  await expect(page.locator('#file-to')).toContainText('People you share that drive with see it too. The first time, a page “Files from mail” is made there.');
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
  await page.evaluate(() => { window.standIn.moreProjects = true; });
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

test('when Deft is away the card says so, and not that there is no project', async ({ page }) => {
  await open(page, 'away');
  await openRow(page, 'proof');
  await newTask(page);
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Deft can not be reached right now.');
  await expect(page.getByRole('dialog')).not.toContainText('no project');
});
