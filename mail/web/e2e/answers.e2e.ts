/** Mail that goes with one press: the answer to an invitation, leaving a list. And blocking. The page says first who it goes to. */
import { expect, type Page } from '@playwright/test';
import { asked, later, openSettings, toasts } from './hand.ts';
import { isPhone, open, openRow, test, turn } from './page.ts';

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
  await expect(toasts(page)).toContainText(/You said yes\. The mail to Sofia goes in \d+ s/);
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
  // The page says it at once, and the request follows.
  await expect.poll(async () => (await asked(page, /\/invite$/)).map((one) => one.body!.answer)).toEqual(['yes', 'yes', 'maybe']);
  await later(page, 12_000);
  await expect(toasts(page)).toContainText('Sent.');
  await expect(invite(page)).toContainText('Your answer goes by mail to s.lindgren@tidewatermuseum.example.');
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
  await expect(invite(page)).toContainText(/Your answer goes to s\.lindgren@tidewatermuseum\.example (when you are back online|when Email answers again)\./);
  await invite(page).getByRole('button', { name: 'Stop' }).click();
  await expect(invite(page)).toContainText('Your answer goes by mail to');
  await expect(invite(page).getByRole('button', { name: 'No' })).toHaveAttribute('aria-pressed', 'false');
  await invite(page).getByRole('button', { name: 'Yes' }).click();
  await expect(invite(page)).toContainText(/when you are back online|when Email answers again/);
  await turn(page, 'offline', false);
  await page.clock.runFor(35_000);
  await expect(invite(page)).not.toContainText(/when you are back online|when Email answers again/);
  await expect.poll(async () => (await asked(page, /\/invite$/)).length).toBeGreaterThan(0);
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
  await expect(toasts(page)).toContainText(/You leave this list\. The mail to stop@plainnumbers\.example goes in \d+ s/);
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
  await expect(toasts(page)).toContainText('letters@plainnumbers.example is blocked. New mail from there goes to the bin.');
  await undo(page).click();
  await expect.poll(async () => (await asked(page, /\/blocked$/)).map((one) => one.body)).toEqual([{ email: 'letters@plainnumbers.example', on: true }, { email: 'letters@plainnumbers.example', on: false }]);
  await blockIt();
  await expect.poll(async () => (await asked(page, /\/blocked$/)).length).toBe(3);
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await openSettings(page);
  const box = page.locator('.set-box', { has: page.getByRole('button', { name: /ines@saltmarsh/ }) });
  await box.getByRole('button', { name: /ines@saltmarsh/ }).click();
  const list = box.getByRole('group', { name: 'Blocked addresses' });
  await list.getByRole('button', { name: 'Show them' }).click();
  await expect(list).toContainText('letters@plainnumbers.example');
  await list.getByRole('button', { name: 'Unblock letters@plainnumbers.example' }).click();
  await expect(list).toContainText('Nobody is blocked.');
});
