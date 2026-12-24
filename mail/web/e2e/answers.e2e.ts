/** Mail that goes with one press: the answer to an invitation, leaving a list. And blocking. The page says first who it goes to. */
import { expect, type Page } from '@playwright/test';
import { heard, isPhone, open, openRow, test, turn } from './page.ts';

const toasts = (page: Page) => page.locator('.toasts'), asked = async (page: Page, what: RegExp) => (await heard(page)).filter((one) => what.test(one.line));
const invite = (page: Page) => page.getByRole('region', { name: 'Invitation' }), dialog = (page: Page) => page.getByRole('dialog');
const undo = (page: Page) => toasts(page).getByRole('button', { name: 'Undo' }).last();

test('an answer to an invitation names who it goes to, goes as a mail, and can be taken back', async ({ page }) => {
  await open(page);
  await openRow(page, 'walk');
  await expect(invite(page)).toContainText('Your answer goes by mail to s.lindgren@tidewatermuseum.example.');
  const yes = invite(page).getByRole('button', { name: 'Yes' });
  await expect(yes).toHaveAttribute('aria-pressed', 'false');
  await yes.click();
  await expect(yes).toHaveAttribute('aria-pressed', 'true');
  await expect(toasts(page)).toContainText('You said yes. Sofia gets your answer by mail.');
  await undo(page).click();
  await expect(yes).toHaveAttribute('aria-pressed', 'false');
  await expect(toasts(page)).toContainText('Not sent.');
  // Another answer within the time: only the last one goes.
  await yes.click();
  await expect(undo(page)).toBeVisible();
  await invite(page).getByRole('button', { name: 'Maybe' }).click();
  await expect(toasts(page)).toContainText('You said maybe.');
  await expect(toasts(page).getByText('You said yes.')).toHaveCount(0);
  await expect(invite(page).getByRole('button', { name: 'Maybe' })).toHaveAttribute('aria-pressed', 'true');
  await expect(yes).toHaveAttribute('aria-pressed', 'false');
  expect((await asked(page, /\/invite$/)).map((one) => one.body!.answer)).toEqual(['yes', 'yes', 'maybe']);
  await page.clock.runFor(12_000);
  await expect(toasts(page)).toContainText('Sent.');
  await expect(invite(page)).toContainText('Another answer goes by mail to s.lindgren@tidewatermuseum.example.');
});

test('an answer without a line waits, says so, and can be stopped', async ({ page }) => {
  await open(page);
  await openRow(page, 'walk');
  await expect(invite(page)).toBeVisible();
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await turn(page, 'offline', true);
  await expect(page.getByText('You are offline.').or(page.getByText('Email does not answer.')).first()).toBeVisible();
  await openRow(page, 'walk');
  await invite(page).getByRole('button', { name: 'No' }).click();
  await expect(invite(page)).toContainText('Your answer goes to s.lindgren@tidewatermuseum.example when you are back online.');
  await invite(page).getByRole('button', { name: 'Stop' }).click();
  await expect(invite(page)).toContainText('Your answer goes by mail to');
  await expect(invite(page).getByRole('button', { name: 'No' })).toHaveAttribute('aria-pressed', 'false');
  await invite(page).getByRole('button', { name: 'Yes' }).click();
  await expect(invite(page)).toContainText('when you are back online');
  await turn(page, 'offline', false);
  await page.clock.runFor(35_000);
  await expect(invite(page)).toContainText('Another answer goes by mail');
  const all = (await asked(page, /\/invite$/)).filter((one) => one.body);
  // One answer, and every try of it carried the same key.
  expect(new Set(all.map((one) => `${String(one.body!.key)} ${String(one.body!.answer)}`)).size).toBe(1);
  expect(all[0]!.body!.answer).toBe('yes');
});

test('leaving a list by mail shows the address first, and can be taken back', async ({ page }) => {
  await open(page);
  await openRow(page, 'numbers');
  await page.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(dialog(page)).toContainText('A mail goes from you to stop@plainnumbers.example. It says that you want to leave.');
  await expect(dialog(page).getByRole('button', { name: 'Unsubscribe' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('A mail goes to stop@plainnumbers.example.');
  await undo(page).click();
  await expect(toasts(page)).toContainText('Not sent.');
  expect((await asked(page, /\/unsubscribe$/))[0]!.body!.to).toBe('stop@plainnumbers.example');
  await expect(page.getByRole('button', { name: 'Unsubscribe' })).toBeEnabled();
});

test('a list that wants its own page: nothing is opened before the person says so', async ({ page }) => {
  await open(page);
  await openRow(page, 'northlight');
  await page.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(dialog(page)).toContainText('https://northlightfestival.example/stop');
  const link = dialog(page).getByRole('link', { name: 'Open the page' });
  await expect(link).toHaveAttribute('href', 'https://northlightfestival.example/stop');
  await expect(link).toHaveAttribute('rel', /noreferrer/);
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  expect(await asked(page, /\/unsubscribe$/)).toEqual([]);
});

test('blocking names the address, can be undone, and later taken back in the settings', async ({ page }) => {
  await open(page);
  await openRow(page, 'numbers');
  const blockIt = async () => { await page.getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name: /^Block/ }).click(); };
  await blockIt();
  await expect(toasts(page)).toContainText('(letters@plainnumbers.example) goes to the bin.');
  await undo(page).click();
  await expect.poll(async () => (await asked(page, /\/blocked$/)).map((one) => one.body)).toEqual([{ email: 'letters@plainnumbers.example', on: true }, { email: 'letters@plainnumbers.example', on: false }]);
  await blockIt();
  await expect.poll(async () => (await asked(page, /\/blocked$/)).length).toBe(3);
  if (isPhone(page)) { await page.getByRole('button', { name: 'Back to the list' }).click(); await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  const box = page.locator('.set-box', { has: page.getByRole('button', { name: /ines@saltmarsh/ }) });
  await box.getByRole('button', { name: /ines@saltmarsh/ }).click();
  const list = box.getByRole('group', { name: 'Blocked addresses' });
  await list.getByRole('button', { name: 'Show them' }).click();
  await expect(list).toContainText('letters@plainnumbers.example');
  await list.getByRole('button', { name: 'Let letters@plainnumbers.example in again' }).click();
  await expect(list).toContainText('Nobody is blocked.');
});
