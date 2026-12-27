/** What a key does is decided by what is on the screen: the mail one sees, or nothing. */
import { expect, type Page } from '@playwright/test';
import { asked, command, composer, editor, openSettings, reply, toasts } from './hand.ts';
import { current, isReal, open, openRow, row, settled, shown, standInOnly, test, turn } from './page.ts';

test.use({ viewport: { width: 1440, height: 900 } });
test.skip(({ isMobile }) => isMobile, 'Keys are for a computer.');

const press = async (page: Page, ...keys: string[]) => { for (const key of keys) await page.keyboard.press(key); };
const title = (page: Page) => page.getByRole('heading', { level: 1 });
/** Everything that was done to threads, but for reading them. */
const done = async (page: Page) => (await asked(page, /\/actions/)).filter((one) => one.body?.do !== 'read').map((one) => (one.line.endsWith('/undo') ? 'undo' : `${String(one.body!.do)} ${(one.body!.threads as { id: string }[]).map((x) => x.id).join()}`));
/** The keyboard is nowhere, as after a button that has gone. */
const nowhere = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement).blur());
/** All the keys that do something to a thread, or go somewhere. */
const LETTERS = ['e', '#', 'j', 'k', 's', '!', ']', '[', 'l', 'v', 'b', 't', 'x', 'r', 'g', 'a', 'z', 'Shift+I', 'Shift+U', 'Control+a', 'ArrowDown', 'ArrowUp'];
/** A key as a keyboard sends it that has this sign behind AltGr. */
const altGr = (page: Page, key: string, how: 'linux' | 'windows') => page.evaluate(([one, on]) => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: one!, bubbles: true, cancelable: true, ...(on === 'linux' ? { modifierAltGraph: true } : { ctrlKey: true, altKey: true }) })); }, [key, how]);

test('in the settings, in a window, in Defty and while one writes no key reaches the mail behind them', async ({ page }) => {
  await open(page, 'defty');
  await openRow(page, 'ravi');
  const quiet = async (what: string) => {
    const { overlays, before } = { overlays: await page.locator('.dialog, .menu').count(), before: await title(page).allTextContents() };
    await nowhere(page);
    await press(page, ...LETTERS);
    expect(await done(page), what).toEqual([]);
    expect(await title(page).allTextContents(), what).toEqual(before);
    expect(await page.locator('.dialog, .menu').count(), what).toBe(overlays);
    expect(await current(page), what).toBe('ravi');
  };
  await openSettings(page);
  await quiet('settings');
  await press(page, 'Escape');
  await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0);
  // A menu of a button, and a window.
  await page.getByRole('button', { name: /more options/ }).click();
  await quiet('menu');
  await press(page, 'Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
  await press(page, 't');
  await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible();
  await quiet('window');
  await press(page, 'Escape');
  await expect(page.locator('.dialog')).toHaveCount(0);
  await press(page, 'd');
  await expect(page.getByRole('region', { name: 'Defty' })).toBeVisible();
  await quiet('Defty');
  await press(page, 'Escape');
  await expect(page.getByRole('region', { name: 'Defty' })).toHaveCount(0);
  await press(page, 'r');
  await expect(editor(page)).toBeFocused();
  await quiet('editor');
  await expect(composer(page)).toBeVisible();
  // Escape puts it away, also when the keyboard is somewhere else. Then the keys are there again.
  await press(page, 'Escape');
  await expect(composer(page)).toHaveCount(0);
  await press(page, 's');
  await expect.poll(() => done(page)).toEqual(['star ravi']);
});

test('a chip that goes takes the keyboard with it, and what is typed after it opens no other place', async ({ page }) => {
  await open(page);
  await reply(page, 'home');
  await composer(page).locator('.who-line').click();
  await composer(page).getByRole('button', { name: /^Remove/ }).first().click();
  await nowhere(page);
  await page.keyboard.type('again');
  await expect(composer(page)).toBeVisible();
  await expect(title(page)).toHaveText('Inbox');
  expect(await current(page)).toBe('home');
});

test('help and the commands open over everything, and what was there is there again after them', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  await press(page, 't');
  const card = page.getByRole('dialog', { name: 'New task' });
  await card.getByRole('textbox', { name: 'Title' }).fill('Ask Ravi for the drawings');
  await card.getByRole('button', { name: 'Close' }).focus();
  await press(page, '?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await press(page, 'Escape');
  await expect(card.getByRole('textbox', { name: 'Title' })).toHaveValue('Ask Ravi for the drawings');
  await press(page, 'Control+k');
  await expect(page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused();
  await press(page, 'Escape');
  await expect(card.getByRole('textbox', { name: 'Title' })).toHaveValue('Ask Ravi for the drawings');
  // The title was typed, so this one asks.
  for (const key of ['Escape', 'Tab', 'Enter']) await press(page, key);
  await expect(card).toHaveCount(0);
  // In the settings and while a mailbox is connected too, and Escape leaves both, one after the other.
  await openSettings(page);
  await page.getByRole('button', { name: 'Connect a mailbox' }).click();
  await expect(page.getByLabel('Email address')).toBeFocused();
  await nowhere(page);
  await press(page, '?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await press(page, 'Escape');
  await expect(page.getByLabel('Email address')).toBeVisible();
  await press(page, 'Escape');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await press(page, 'Escape');
  await expect(page.locator('.thread')).toBeVisible();
});

test('a button, a choice and a link keep their own keys', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  // Enter on a button of the thread presses it, and opens nothing else.
  await page.locator('.thread-bar').getByRole('button', { name: 'Star', exact: true }).focus();
  await press(page, 'Enter');
  await expect.poll(() => done(page)).toEqual(['star ravi']);
  await press(page, 'Space');
  await expect.poll(() => done(page)).toEqual(['star ravi', 'star ravi']);
  // The heading of a group too.
  const head = page.getByRole('button', { name: /^Everything else/ });
  await head.focus();
  await press(page, 'Enter');
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await press(page, 'Enter');
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  await openSettings(page);
  await page.getByRole('radio', { name: 'Light' }).focus();
  await press(page, 'ArrowRight');
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
  expect(await current(page)).toBe('ravi');
});

test('a row in Drafts, in Scheduled and in a list opens with Enter', async ({ page }) => {
  await open(page);
  await press(page, 'g', 'd');
  await page.locator('.row[data-row] [data-main]').first().focus();
  await press(page, 'Enter');
  await expect(composer(page)).toBeVisible();
  await expect(page.getByLabel('Subject')).toHaveValue('Labels for spring');
  await press(page, 'Escape');
  await expect(composer(page)).toHaveCount(0);
  // In the made-up mail of the real server nothing waits to be sent.
  if (!isReal(page)) {
    await command(page, 'scheduled');
    await press(page, 'Enter');
    await expect(title(page)).toHaveText('Scheduled');
    await page.locator('.row[data-row] [data-main]').first().focus();
    await press(page, 'Enter');
    await expect(page.locator('.thread, .composer')).toContainText('Not sent. The attachment is 47 MB.');
  }
  await press(page, 'g', 'i');
  // The one that has the keyboard, whichever was open before.
  await openRow(page, 'ravi');
  await row(page, 'po').locator('[data-main]').focus();
  await press(page, 'Enter');
  await expect.poll(() => current(page)).toBe('po');
  await expect(page.getByRole('region', { name: 'Messages' })).toBeFocused();
});

test('Ctrl+A marks the mail one reads, and all of the list from the list', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  const words = () => page.evaluate(() => [...document.querySelectorAll<HTMLIFrameElement>('.mail-frame')].map((one) => one.contentDocument!.getSelection()!.toString()).join(''));
  await page.getByRole('region', { name: 'Messages' }).focus();
  await press(page, 'Control+a');
  await expect.poll(words).toContain('The proof came in from Pressworks');
  await expect(page.locator('.chosen-bar')).toHaveCount(0);
  // In the text itself the browser does it.
  await openRow(page, 'lead');
  await page.locator('.mail-frame').last().contentFrame().locator('body').click();
  await press(page, 'Control+a');
  await expect.poll(words).not.toBe('');
  await expect(page.locator('.chosen-bar')).toHaveCount(0);
  await row(page, 'po').locator('[data-main]').focus();
  await press(page, 'Control+a');
  await expect(page.locator('.chosen-bar')).toContainText(String((await page.locator('.chosen-bar strong').textContent())!));
  expect(Number(await page.locator('.chosen-bar strong').textContent())).toBeGreaterThan(20);
});

test('a link in a mail opens with Enter, and the other keys of the frame are those of the page', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a mail made by hand');
  await turn(page, 'plant', 'link', '<p>Look <a href="https://pages.example/">here</a>, then answer.</p>');
  await openRow(page, 'link');
  await page.context().route('https://pages.example/**', (route) => route.fulfill({ contentType: 'text/html', body: 'Here.' }));
  const link = page.locator('.mail-frame').contentFrame().getByRole('link', { name: 'here' });
  await link.focus();
  const [there] = await Promise.all([page.context().waitForEvent('page'), press(page, 'Enter')]);
  await there.close();
  // While an answer is open they do nothing from there either.
  await press(page, 'r');
  await expect(editor(page)).toBeFocused();
  await link.focus();
  await press(page, 'e', '#');
  await settled(page);
  expect(await done(page)).toEqual([]);
  await press(page, 'Escape');
  await expect(composer(page)).toHaveCount(0);
  await link.focus();
  await press(page, 'e');
  await expect.poll(() => done(page)).toEqual(['move link']);
});

test('signs behind AltGr work, and a pair of keys that means nothing does nothing', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await altGr(page, ']', 'linux');
  await expect(toasts(page)).toContainText('Thread archived.');
  await openRow(page, 'lead');
  await altGr(page, '[', 'windows');
  await expect(row(page, 'lead')).toHaveCount(0);
  await openRow(page, 'ravi');
  await altGr(page, '#', 'windows');
  await expect(toasts(page)).toContainText('Thread moved to the bin.');
  await settled(page);
  const before = await done(page);
  expect(before.map((one) => one.split(' ')[0])).toEqual(['move', 'move', 'move']);
  // "g e" is no place, and archives nothing.
  await press(page, 'g', 'e');
  // A begun pair is over when one is somewhere else by then.
  await press(page, 'g'); await openRow(page, 'home'); await press(page, 'i');
  await settled(page);
  expect(await done(page)).toEqual(before);
  await expect(title(page)).toHaveText('Inbox');
  await expect(page.locator('.rail')).toHaveCount(0);
  await press(page, 'g', 's');
  await expect(title(page)).toHaveText('Starred');
});

test('Archive says what it will do: where nothing lies in the inbox it brings back to it', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await press(page, 'e');
  await expect(row(page, 'proof')).toHaveCount(0);
  await press(page, 'x');
  await expect(page.locator('.chosen-bar').getByRole('button', { name: 'Archive' })).toBeVisible();
  await press(page, 'Escape', 'g', 'a');
  await expect(row(page, 'proof')).toBeVisible();
  await row(page, 'proof').getByRole('checkbox').check();
  await expect(page.locator('.chosen-bar').getByRole('button', { name: 'Archive' })).toHaveCount(0);
  await expect(page.locator('.chosen-bar').getByRole('button', { name: 'Back to the inbox' })).toBeVisible();
  await command(page, 'inbox');
  await expect(page.getByRole('option', { name: /Back to the inbox/ })).toBeVisible();
  await press(page, 'Escape');
  await page.locator('.chosen-bar').getByRole('button', { name: 'Back to the inbox' }).click();
  await expect(toasts(page)).toContainText('Thread back in the inbox.');
  // One that is in the inbox is enough: then it is archived.
  await row(page, 'proof').getByRole('checkbox').check();
  await expect(page.locator('.chosen-bar').getByRole('button', { name: 'Archive' })).toBeVisible();
});

test('when the open thread has left the list, one goes on from its place', async ({ page }) => {
  await open(page);
  const ids = await shown(page);
  await openRow(page, ids[2]!);
  // Somebody archives it elsewhere. It stays open.
  standInOnly(page, 'done in another place');
  await page.evaluate((id) => { const held = (window.standIn as unknown as { threads: Map<string, { version: number; messages: { place: string }[] }> }).threads.get(id)!; held.version++; for (const one of held.messages) if (one.place === 'inbox') one.place = 'archive'; (window.standIn as unknown as { changed: (all: unknown[]) => void }).changed([held]); }, ids[2]!);
  await expect(row(page, ids[2]!)).toHaveCount(0);
  await expect(page.locator('.thread')).toBeVisible();
  await press(page, 'j');
  await expect.poll(() => current(page)).toBe(ids[3]);
});

test('all unread hits can be chosen when one of them is not on this device any more', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a thread that is taken away');
  await press(page, '/');
  await page.keyboard.type('the');
  await expect(page.locator('.search-line')).toContainText('found');
  const [first] = await shown(page);
  await page.evaluate((id) => { window.standIn.tell({ is: 'threads', rows: [], gone: [id], arrived: [] }); }, first!);
  await page.keyboard.press('ArrowDown');
  await press(page, '*', 'u');
  await expect(page.locator('.chosen-bar')).toBeVisible();
});

test('what was chosen goes when a search begins, with another list, and with the thread itself', async ({ page }) => {
  await open(page);
  const bar = page.locator('.chosen-bar'), choose = async () => { await row(page, 'proof').getByRole('checkbox').check(); await expect(bar).toContainText('1'); };
  await choose();
  await press(page, '/');
  await expect(bar).toHaveCount(0);
  // Under the help for the search there is no list, whatever key comes. It stays while the keyboard is in it.
  await press(page, 'Tab', 'Tab');
  await expect(page.locator('.search-help button:focus')).toHaveCount(1);
  await settled(page);
  await press(page, 'Control+a', 'e', '#');
  await settled(page);
  expect(await done(page)).toEqual([]);
  await page.getByRole('button', { name: 'New message', exact: true }).focus();
  await expect(row(page, 'proof')).toBeVisible();
  await choose();
  await press(page, '3');
  await expect(bar).toHaveCount(0);
  await press(page, '1');
  await choose();
  standInOnly(page, 'a thread that is taken away');
  await page.evaluate(() => { window.standIn.tell({ is: 'threads', rows: [], gone: ['proof'], arrived: [] }); });
  await expect(bar).toHaveCount(0);
  await press(page, 'e');
  await settled(page);
  expect(await done(page)).toEqual([]);
});

test('a star and a label can be taken back by the message and by z', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  const star = row(page, 'ravi').getByRole('img', { name: 'Starred' }), links = page.locator('.thread .links');
  // What the pointer rests on shows its buttons in place of its marks.
  await page.mouse.move(1000, 600);
  await press(page, 's');
  await expect(star).toBeVisible();
  await expect(toasts(page)).toContainText('Thread starred.');
  // What is taken back before it has left goes nowhere at all.
  await expect.poll(() => done(page)).toEqual(['star ravi']);
  await press(page, 'z');
  await expect(star).toHaveCount(0);
  await press(page, 'l');
  await page.getByRole('menuitemcheckbox', { name: 'Print' }).click();
  await expect(links).toContainText('Print');
  await expect(toasts(page)).toContainText('Label Print added.');
  await expect.poll(() => done(page)).toEqual(['star ravi', 'undo', 'label ravi']);
  // The menu stays, for the next label.
  await expect(page.getByRole('menuitemcheckbox', { name: 'Clients' })).toBeVisible();
  await press(page, 'Escape');
  await toasts(page).getByRole('button', { name: 'Undo' }).last().click();
  await expect(links).not.toContainText('Print');
  await expect.poll(() => done(page)).toEqual(['star ravi', 'undo', 'label ravi', 'undo']);
});
