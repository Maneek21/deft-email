/** Labels and folders: a new one, another name, and away with one, from the menu and from where a label is chosen. */
import { expect, type Page } from '@playwright/test';
import { asked, toasts } from './hand.ts';
import { isReal, open, openRow, row, small, standInOnly, test } from './page.ts';

const places = async (page: Page) => { await page.getByRole('button', { name: /^(Places|All places, mailboxes and labels)$/ }).click(); await expect(page.getByRole('dialog', { name: 'Mail' })).toBeVisible(); };
const window_ = (page: Page, name = 'Labels and folders') => page.getByRole('dialog', { name });
const inPlaces = (page: Page, name: string) => page.getByRole('navigation', { name: 'Mail' }).getByRole('button', { name: new RegExp(`^${name}\\b`) });
const of = (page: Page, box: string) => window_(page).getByRole('region', { name: box, exact: true });

test('a label gets another name, and a new one stands in the menu', async ({ page, isMobile }) => {
  await open(page);
  await places(page);
  await page.getByRole('button', { name: 'Change labels and folders' }).click();
  await of(page, 'Ines').getByLabel('New label').fill('Travel');
  await page.keyboard.press('Enter');
  await expect(of(page, 'Ines').getByRole('button', { name: 'Rename Travel' })).toBeVisible();
  await expect(of(page, 'Ines').getByLabel('New label')).toHaveValue('');
  await of(page, 'Ines').getByRole('button', { name: 'Rename Print' }).click();
  await expect(page.getByLabel('New name for Print')).toBeFocused();
  if (isMobile) expect(await small(page)).toEqual([]);
  // Escape puts only this back, and the keyboard is where it was.
  await page.keyboard.type('Nothing');
  await page.keyboard.press('Escape');
  await expect(of(page, 'Ines').getByRole('button', { name: 'Rename Print' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('New name for Print')).toHaveValue('Print');
  await page.keyboard.type('Printers');
  await page.keyboard.press('Enter');
  await expect(of(page, 'Ines').getByRole('button', { name: 'Rename Printers' })).toBeVisible();
  await window_(page).getByRole('button', { name: 'Close' }).click();
  await places(page);
  await expect(inPlaces(page, 'Travel')).toBeVisible();
  await expect(inPlaces(page, 'Printers')).toBeVisible();
  await expect(inPlaces(page, 'Print')).toHaveCount(0);
  expect((await asked(page, /\/labels/)).map((one) => [one.line.split(' ')[0], one.body])).toEqual([['POST', { name: 'Travel', color: null }], ['PATCH', { name: 'Printers' }]]);
});

test('before a delete the page says what happens to the mail', async ({ page }) => {
  await open(page);
  await places(page);
  await inPlaces(page, 'Print').click();
  await expect(page.getByRole('heading', { name: 'Print', level: 1 })).toBeVisible();
  await places(page);
  await page.getByRole('button', { name: 'Change labels and folders' }).click();
  await of(page, 'Ines').getByRole('button', { name: 'Delete Print' }).click();
  await expect(window_(page).getByRole('alert')).toContainText('Delete the label Print? The mail in it stays where it is, and only loses this label.');
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await asked(page, /DELETE/)).toEqual([]);
  await of(page, 'Accounts').getByRole('button', { name: 'Delete Tax' }).click();
  await expect(window_(page).getByRole('alert')).toContainText('Only an empty folder is deleted.');
  // In a folder with mail in it: it stays, and the page says how much there is. In the made-up mail of the real server nothing lies in one.
  if (!isReal(page)) {
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(window_(page).getByRole('alert')).toContainText('There are 1 threads in Tax. Move them first.');
  }
  await page.getByRole('button', { name: 'Keep it' }).click();
  await of(page, 'Ines').getByRole('button', { name: 'Delete Print' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toasts(page)).toContainText('The label Print is deleted.');
  // The list of it is gone with it.
  await window_(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  await expect(row(page, 'proof')).toBeVisible();
});

test('a new label is made where one is chosen, for the threads that are chosen', async ({ page, isMobile }) => {
  await open(page);
  if (isMobile) { await openRow(page, 'ravi'); await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: /Label/ }).click(); } else {
    await row(page, 'ravi').hover();
    await row(page, 'ravi').getByRole('checkbox').click();
    await row(page, 'proof').hover();
    await row(page, 'proof').getByRole('checkbox').click();
    await page.keyboard.press('l');
  }
  await page.getByRole('menuitem', { name: 'New label' }).click();
  await expect(window_(page, 'New label').getByLabel('Name')).toBeFocused();
  // What it is for is still to be seen as chosen.
  if (!isMobile) await expect(page.locator('.row[data-chosen="true"]')).toHaveCount(2);
  await page.keyboard.type('Travel');
  await page.keyboard.press('Enter');
  await expect(window_(page, 'New label')).toHaveCount(0);
  await expect(toasts(page)).toContainText('Label Travel added.');
  const put = async () => (await asked(page, /\/actions$/)).filter((one) => one.body?.do === 'label').map((one) => (one.body!.threads as { id: string }[]).map((x) => x.id).sort());
  await expect.poll(put).toEqual([isMobile ? ['ravi'] : ['proof', 'ravi']]);
});

test('a name that is not possible is said beside it, and what was typed stays', async ({ page }) => {
  await open(page);
  await places(page);
  await page.getByRole('button', { name: 'Change labels and folders' }).click();
  standInOnly(page, 'The stand-in is told to say no.');
  await page.evaluate(() => { const { standIn } = window as never as { standIn: { fetch: typeof fetch } }, real = standIn.fetch; standIn.fetch = async (to, how) => (/\/labels$/.test(String(to)) && how?.method === 'POST' ? new Response(JSON.stringify({ error: { code: 'taken', text: 'There is a label with this name already.', fix: 'Choose another name.' } }), { status: 409, headers: { 'content-type': 'application/json' } }) : real(to, how)); });
  await of(page, 'Ines').getByLabel('New label').fill('Clients');
  await page.keyboard.press('Enter');
  await expect(of(page, 'Ines').getByRole('alert')).toHaveText('There is a label with this name already. Choose another name.');
  await expect(of(page, 'Ines').getByLabel('New label')).toHaveValue('Clients');
});
