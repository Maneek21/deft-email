/** Who may do what in a mailbox, on the stand-in: by keyboard alone, and by thumb. */
import { expect, type Page } from '@playwright/test';
import { inSettings, list, mayOnly, people } from './deft-states.ts';
import { asked, toasts } from './hand.ts';
import { isPhone, open, openRow, row, test, turn } from './page.ts';

const names = (page: Page) => list(page).getByRole('list', { name: 'People' }).locator('strong').allTextContents();
const lastSaved = async (page: Page) => ((await asked(page, /access$/)).at(-1)?.body as { people: { id: string; may: string }[] } | undefined)?.people.map((one) => `${one.id} ${one.may}`);
const finder = (page: Page) => page.getByLabel('Add somebody of your workspace');
type Held = { id: string; mailbox: string };
type Shelf = { standIn: { threads: Map<string, Held>; tell(event: unknown): void }; away?: Held[] };
/** Somebody takes this mailbox away. From then on the stand-in hands out none of its mail, also when a list is asked for once more. */
const takeAway = (page: Page, id: string) => page.evaluate((id) => {
  const here = window as unknown as Shelf, { threads } = here.standIn;
  here.away = [...threads.values()].filter((one) => one.mailbox === id);
  for (const one of here.away) threads.delete(one.id);
  here.standIn.tell({ is: 'mailbox-gone', id });
}, id);
/** Nobody but the person has ever read this mailbox, so nobody else has left a note in it. */
const neverShared = (page: Page) => page.evaluate(() => { const one = window.standIn as unknown as { notes: unknown[] }; one.notes = []; });
const putBack = (page: Page) => page.evaluate(() => { const here = window as unknown as Shelf; for (const one of here.away ?? []) here.standIn.threads.set(one.id, one); });

test('the first person is added by keyboard alone, and it says before what they will see', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await neverShared(page);
  await page.keyboard.press('g'); await page.keyboard.press('i');
  await inSettings(page, 'Ines');
  await page.getByRole('button', { name: 'Share it', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(list(page)).toContainText('Whoever you add sees all mail in this mailbox, old and new. They never see the notes you wrote before.');
  const tabTo = async (label: string) => { for (let i = 0; i < 12; i++) { if (await page.evaluate((name) => { const el = document.activeElement as HTMLInputElement; return (el.getAttribute('aria-label') ?? el.labels?.[0]?.textContent ?? el.textContent) === name; }, label)) return; await page.keyboard.press('Tab'); } throw new Error(`No way to ${label} by keyboard`); };
  await tabTo('Add somebody of your workspace');
  await page.keyboard.type('priya');
  await expect(list(page).getByRole('list', { name: 'People with this name' }).getByRole('button')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Share it with Priya Nair' })).toBeFocused();
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Shift+Tab');
  await expect(page.getByLabel('What Priya Nair may do')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await tabTo('Share it with Priya Nair');
  await page.keyboard.press('Enter');
  await expect(list(page).getByRole('status').filter({ hasText: 'Priya Nair sees this mailbox now.' })).toBeVisible();
  expect(await lastSaved(page)).toEqual(['ines manage', 'priya sort']);
  // It is not the first one any more.
  await expect(list(page)).not.toContainText('Whoever you add');
  await expect(finder(page)).toBeFocused();
  await tabTo('What Priya Nair may do');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  await expect.poll(() => lastSaved(page)).toEqual(['ines manage', 'priya manage']);
  // While it is being saved nobody can be taken out.
  await expect(page.getByRole('button', { name: 'Take Priya Nair out' })).toBeEnabled();
  await tabTo('Take Priya Nair out');
  await page.keyboard.press('Enter');
  await expect.poll(() => lastSaved(page)).toEqual(['ines manage']);
  await expect(list(page)).toContainText('Whoever you add');
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share it', exact: true })).toBeFocused();
  await expect(page.getByText('Only you see this mailbox.')).toBeVisible();
});

test('when the mailbox was shared before, it says which notes a new colleague sees', async ({ page }) => {
  await open(page);
  await people(page, 'Ines');
  await expect(list(page)).toContainText('This mailbox was shared before. They also see the 2 notes that others could read then, but never those that only you see.');
  await expect(list(page)).not.toContainText('They never see the notes');
});

test('while Deft is away nobody says that there is no such person, and when it is back they are found by themselves', async ({ page }) => {
  await open(page);
  await people(page, 'Hello');
  await page.evaluate(() => { window.standIn.deftAway = true; });
  await finder(page).fill('zebra');
  await expect(list(page)).toContainText('Deft cannot be reached right now, so nobody knows whether there is somebody with this name.');
  await expect(list(page)).not.toContainText('Nobody with this name');
  await page.evaluate(() => { window.standIn.deftAway = false; });
  await expect(list(page)).toContainText('Nobody with this name can be added. Only people of your workspace in Deft can.');
});

test('somebody is added, changed, taken out and put back with what they had', async ({ page }) => {
  await open(page);
  await people(page, 'Accounts');
  expect(await names(page)).toEqual(['Ines Marlow (you)', 'Tomás Rey']);
  await finder(page).fill('jon');
  await list(page).getByRole('button', { name: /^Jonas Weld/ }).click();
  await page.getByLabel('What Jonas Weld may do').selectOption({ label: 'Read, sort and send' });
  await page.getByRole('button', { name: 'Add Jonas Weld' }).click();
  await expect.poll(() => names(page)).toEqual(['Ines Marlow (you)', 'Tomás Rey', 'Jonas Weld']);
  await page.getByRole('button', { name: 'Take Jonas Weld out' }).click();
  await expect.poll(() => names(page)).toEqual(['Ines Marlow (you)', 'Tomás Rey']);
  await toasts(page).getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(() => names(page)).toEqual(['Ines Marlow (you)', 'Tomás Rey', 'Jonas Weld']);
  expect(await lastSaved(page)).toEqual(['ines manage', 'tomas manage', 'jonas reply']);
});

test('when somebody else has changed the list meanwhile, nothing is saved, and the list is shown as it is now', async ({ page }) => {
  await open(page);
  await people(page, 'Hello');
  // Another person takes Jonas out, and this page has not heard of it yet.
  await page.evaluate(() => { const one = window.standIn as unknown as { tell: (event: unknown) => void }, { tell } = one; one.tell = () => {}; window.standIn.turn('shareWith', 'hello', 'jonas'); one.tell = tell; });
  await page.getByLabel('What Priya Nair may do').selectOption('read');
  await expect(list(page).getByRole('alert')).toContainText('Somebody else has changed this list meanwhile, so nothing was saved.');
  await expect.poll(() => names(page)).not.toContain('Jonas Weld');
  await expect(page.getByLabel('What Priya Nair may do')).toHaveValue('reply');
});

test('whoever may only read sees who is there, and changes nothing', async ({ page }) => {
  await open(page);
  await mayOnly(page, 'hello', 'read');
  await inSettings(page, 'Hello');
  await expect(page.getByText('You may read the mail in it.')).toBeVisible();
  await expect(page.locator('.set-box-body').getByText('Name in the menu')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Disconnect this mailbox' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Who sees it' }).click();
  await expect(list(page).getByRole('list', { name: 'People' })).toBeVisible();
  await expect(list(page).getByRole('combobox')).toHaveCount(0);
  await expect(finder(page)).toHaveCount(0);
});

test('who may only sort a mailbox is offered no answer from it, and may still sort', async ({ page }) => {
  await open(page);
  await openRow(page, 'lead');
  await mayOnly(page, 'hello', 'sort');
  await expect(page.locator('main, nav').getByRole('button', { name: 'Archive', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  if (!isPhone(page)) await page.keyboard.press('r');
  await expect(page.locator('.composer')).toHaveCount(0);
});

test('a note that waits says who will read it, and keeps to it when the mailbox is shared before the line is back', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click();
  const notes = page.getByRole('region', { name: 'Private notes' }), write = async (text: string) => { await notes.getByRole('textbox').fill(text); await page.keyboard.press('Enter'); };
  // The line is there for everything else, so that the page hears that the mailbox is shared.
  await page.evaluate(() => { const { standIn } = window, real = standIn.fetch.bind(standIn), late = new Promise<void>((go) => { Object.assign(window, { go }); }); standIn.fetch = (async (...args: Parameters<typeof real>) => { if (/notes$/.test(String(args[0])) && args[1]?.method === 'POST') await late; return real(...args); }) as typeof real; });
  await write('He always pays late.');
  await expect(notes.locator('.note')).toContainText('Saving, for you alone');
  await turn(page, 'shareWith', 'ines', 'jonas', 'read');
  await expect(notes).toContainText('Team only');
  await write('He called.');
  await expect(notes.locator('.note', { hasText: 'He called.' })).toContainText('Saving, for the team');
  await expect(notes.locator('.note', { hasText: 'pays late' })).toContainText('Saving, for you alone');
  await expect(notes.locator('.note', { hasText: 'pays late' }).getByRole('img', { name: 'Only you see it' })).toBeVisible();
  await page.evaluate(() => (window as unknown as { go: () => void }).go());
  await expect(notes).not.toContainText('Saving');
  await expect(notes.getByRole('img', { name: 'Only you see it' })).toHaveCount(1);
  expect((await asked(page, /notes$/)).filter((one) => one.body).map((one) => (one.body as { shared: boolean }).shared)).toEqual([false, true]);
});

test('a mailbox that somebody takes away goes at once, also with its open thread', async ({ page }) => {
  await open(page);
  const id = await page.evaluate(() => (window.standIn as unknown as { threads: Map<string, { mailbox: string }> }).threads.get('lead')!.mailbox);
  expect(id).toBe('hello');
  await openRow(page, 'lead');
  await takeAway(page, 'hello');
  await expect(toasts(page)).toContainText('You do not see Hello any more.');
  await expect(page.locator('.thread-title, .subject').filter({ hasText: 'New website for a law firm' })).toHaveCount(0);
  await expect(row(page, 'lead')).toHaveCount(0);
  await expect(page.getByText('New website for a law firm')).toHaveCount(0);
});

test('a mailbox of one’s own that was disconnected in another page goes here too, in other words', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window.standIn as unknown as { tell: (event: unknown) => void }).tell({ is: 'mailbox-gone', id: 'ines' }));
  await expect(toasts(page)).toContainText('Ines is disconnected.');
  await expect(toasts(page)).not.toContainText('taken you out');
});

test('the way back of the phone closes the list of people first, and the settings after it', async ({ page }) => {
  test.skip(!isPhone(page));
  await open(page);
  await people(page, 'Accounts');
  await page.goBack();
  await expect(list(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0);
});

test('a colleague who shares a mailbox makes it appear here at once', async ({ page }) => {
  await open(page);
  await takeAway(page, 'hello');
  await expect(row(page, 'lead')).toHaveCount(0);
  await putBack(page);
  await turn(page, 'shareWith', 'hello', 'jonas', 'read');
  await expect(row(page, 'lead')).toBeVisible();
});
