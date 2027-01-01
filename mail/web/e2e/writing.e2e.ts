/** Writing and sending, with keys on a computer and a thumb on a phone. */
import { expect, type Page } from '@playwright/test';
import { asked, composer, editor, file, fresh, goTo, html, later, paste, reply, saved, send, stop, toasts, twoPlaces } from './hand.ts';
import { drafts, isPhone, open, openRow, put, row, settled, standInOnly, test, turn } from './page.ts';

test('answer, take it back with every word, send it', async ({ page }) => {
  await open(page);
  await reply(page);
  await expect(page.locator('.saved').first()).toHaveText('');
  await page.keyboard.type('Dear Mr. Stone,\n\nWould Thursday suit you?');
  await expect(page.locator('.saved').first()).toHaveText('Saving');
  await saved(page);
  await send(page);
  await expect(composer(page)).toHaveCount(0);
  await expect(toasts(page)).toContainText(/Sending in \d+ s/);
  await expect(page.locator('.message').last()).toContainText('Goes out in a moment');
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(editor(page)).toHaveText('Dear Mr. Stone,Would Thursday suit you?');
  expect(await html(page)).toBe('<div>Dear Mr. Stone,</div><div><br></div><div>Would Thursday suit you?</div>');
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
  await later(page);
  await expect(toasts(page)).toContainText('Sent.');
  await expect(page.locator('.message').last()).not.toContainText('Goes out');
  const [first, second] = await asked(page, /\/send$/);
  expect(first!.body).toMatchObject({ zone: 'Europe/Berlin', seen: expect.any(Number) as unknown });
  expect(second!.body!.key).not.toBe(first!.body!.key);
});

test('answer everyone, take one out, add a list, mark what is no address', async ({ page }) => {
  await open(page);
  await openRow(page, 'home');
  if (isPhone(page)) { await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Reply all' }).click(); } else await page.keyboard.press('a');
  await expect(composer(page).locator('.who-line')).toContainText('Amara Oduya');
  await composer(page).locator('.who-line').click();
  const to = page.getByRole('combobox', { name: 'To' });
  await expect(to).toBeFocused();
  const chips = page.locator('.to-row', { has: to }).locator('.to-chip');
  const before = await chips.count();
  expect(before).toBeGreaterThan(1);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Backspace');
  await expect(chips).toHaveCount(before - 1);
  await to.focus();
  await paste(page, { text: 'Felix Brandt <felix@northgatecycles.example>; "Rao, Gita" <finance@northgatecycles.example>\nwren(at)maplerownursery.example' });
  await expect(chips).toHaveCount(before + 2);
  await expect(chips.nth(before)).toHaveText('Rao, Gita');
  await expect(chips.last()).toHaveAttribute('data-bad', 'true');
  await expect(chips.last()).toContainText('not an email address');
  await editor(page).click();
  await page.keyboard.type('Good.');
  await send(page);
  await expect(stop(page)).toContainText('"wren(at)maplerownursery.example" is not an email address.');
  // A press on the wrong one puts it back into the field, to be put right.
  await chips.last().locator('.ellipsis').click();
  await expect(to).toHaveValue('wren(at)maplerownursery.example');
  await to.fill('wren@maplerownursery.example');
  await page.keyboard.press('Enter');
  await expect(chips.last()).toHaveText('Wren Calloway');
  await page.getByRole('button', { name: 'Bcc' }).click();
  await page.getByRole('combobox', { name: 'Bcc' }).fill('ruth.adeyemi@kestrelhousing.example');
  await page.keyboard.press('Enter');
  await send(page);
  await expect(stop(page)).toContainText('were not in this thread, and get the mail quoted below too.');
  await expect(stop(page).getByRole('button', { name: 'Send anyway' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Sending in');
  const save = (await asked(page, /^PUT .*drafts|^POST \/api\/drafts$/)).at(-1)!.body as { to: { email: string }[]; bcc: { email: string }[] };
  expect(save.to.map((one) => one.email)).toContain('wren@maplerownursery.example');
  expect(save.bcc.map((one) => one.email)).toEqual(['ruth.adeyemi@kestrelhousing.example']);
});

test('a new message: people are offered, another address sends it, and it lies in Sent afterwards', async ({ page }) => {
  await open(page);
  await fresh(page);
  await page.keyboard.type('fel');
  await expect(page.getByRole('option', { name: /Felix Brandt/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.type('ama');
  await page.getByRole('option', { name: /Amara Oduya/ }).click();
  await expect(composer(page).locator('.to-chip')).toHaveText(['Felix Brandt', 'Amara Oduya']);
  await page.getByLabel('From', { exact: true }).selectOption({ label: 'hello@saltmarsh.example' });
  await expect(composer(page).locator('.signature')).toContainText('Saltmarsh Studio');
  await page.getByLabel('Subject').fill('Lunch on Friday');
  await editor(page).click();
  await page.keyboard.type('Shall we?');
  await saved(page);
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
  await expect(composer(page)).toHaveCount(0);
  if (isPhone(page)) await expect(page.locator('.list')).toBeVisible();
  await later(page);
  await expect(toasts(page)).toContainText('Sent.');
  await goTo(page, 'Sent');
  await expect(page.locator('.row', { hasText: 'Lunch on Friday' })).toContainText(/To .*Felix Brandt/);
  const sent = (await drafts(page)).length;
  expect(sent).toBe(1);
});

test('pass a mail on with its files, and turn an answer into another kind', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  if (isPhone(page)) { await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Forward' }).click(); } else await page.keyboard.press('f');
  await expect(page.getByRole('combobox', { name: 'To' })).toBeFocused();
  await expect(page.getByLabel('Subject')).toHaveValue('Fwd: Annual report: printer\'s proof for sign-off');
  await expect(page.getByRole('list', { name: 'Files of this mail' })).toContainText('report-proof-v4.pdf');
  await expect(composer(page).locator('.quoted')).toContainText('Marcus Hale <marcus.hale@kestrelhousing.example>');
  await expect(composer(page).locator('.quoted iframe').contentFrame().getByText('The proof came in from Pressworks')).toBeVisible();
  await page.getByRole('button', { name: 'Remove report-proof-v4.pdf' }).click();
  await expect(page.getByRole('list', { name: 'Files of this mail' })).toHaveCount(0);
  await editor(page).click();
  await page.keyboard.type('Please look.');
  await composer(page).getByRole('button', { name: 'Forward' }).click();
  await page.getByRole('menuitem', { name: 'Reply', exact: true }).click();
  await expect(composer(page).locator('.who-line')).toContainText('Marcus Hale');
  await expect(editor(page)).toHaveText('Please look.');
  // The older mail is folded under an answer, and can be looked at.
  await expect(composer(page).locator('.quoted')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the quoted mail' }).click();
  await expect(composer(page).locator('.quoted')).toContainText('On 8 December 2026 at 09:31 CET, Marcus Hale <marcus.hale@kestrelhousing.example> wrote:');
});

test('a long mail that is passed on stands among the files itself, and leaves with the first of its own', async ({ page }) => {
  await open(page);
  await turn(page, 'long', 'proof');
  await openRow(page, 'proof');
  const pass = async () => { if (isPhone(page)) { await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Forward' }).click(); } else await page.keyboard.press('f'); };
  const files = page.getByRole('list', { name: 'Files of this mail' }), whole = files.getByRole('button', { name: /^Remove .*\.eml$/ });
  await pass();
  await expect(files).toContainText('report-proof-v4.pdf');
  await expect(whole).toBeVisible();
  await expect(composer(page)).toContainText('What does not fit here is in the file “Annual report_ printer\'s proof for sign-off.eml”.');
  await files.getByRole('button', { name: 'Remove report-proof-v4.pdf' }).click();
  await expect(files).toHaveCount(0);
  await expect(composer(page)).toContainText('This is a long mail. What does not fit here is left out.');
  // It is no file of an answer.
  await composer(page).getByRole('button', { name: 'Forward' }).click();
  await page.getByRole('menuitem', { name: 'Reply', exact: true }).click();
  await expect(composer(page).locator('.who-line')).toContainText('Marcus Hale');
  await expect(files).toHaveCount(0);
  await composer(page).getByRole('button', { name: 'Reply', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Forward' }).click();
  await expect(whole).toBeVisible();
  // By itself it can be taken out too, and its files stay.
  await whole.click();
  await expect(whole).toHaveCount(0);
  await expect(files).toContainText('report-proof-v4.pdf');
});

test('a file is taken out of a long mail that is passed on, and Send goes through at the first press', async ({ page }) => {
  await open(page);
  await turn(page, 'long', 'proof');
  await openRow(page, 'proof');
  if (isPhone(page)) { await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Forward' }).click(); } else await page.keyboard.press('f');
  await page.keyboard.type('felix@northgatecycles.example,');
  await editor(page).click();
  await page.keyboard.type('For you.');
  await saved(page);
  // Both in one step, before a save can say anything.
  await page.evaluate(() => { document.querySelector<HTMLElement>('[aria-label="Remove report-proof-v4.pdf"]')!.click(); setTimeout(() => [...document.querySelectorAll<HTMLElement>('.composer button.primary')].find((one) => one.textContent === 'Send')!.click(), 0); });
  await expect(toasts(page)).toContainText('Sending in');
  await expect(toasts(page)).not.toContainText('Not sent');
  expect((await asked(page, /^PUT \/api\/drafts/)).at(-1)!.body!.files).toEqual([]);
});

test('bold, italic, lists, a quote, a link, and plain again', async ({ page }) => {
  await open(page);
  await reply(page);
  const tool = async (name: string) => { const one = page.getByRole('toolbar').getByRole('button', { name, exact: true }); if (await one.isVisible()) await one.click(); else { await page.getByRole('button', { name: 'More tools' }).click(); await page.getByRole('menuitem', { name }).click(); } };
  await tool('Bold'); await page.keyboard.type('Bold'); await tool('Bold'); await page.keyboard.type(' and '); await tool('Italic'); await page.keyboard.type('thin'); await tool('Italic');
  await expect(page.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Enter');
  await tool('List'); await page.keyboard.type('one\ntwo\n\n');
  await tool('Numbered list'); await page.keyboard.type('first\n\n');
  await tool('Quote'); await page.keyboard.type('said\n\n');
  await page.keyboard.type('See ');
  await tool('Link'); await page.getByLabel('Address of the link').fill('deft.example/plan'); await page.keyboard.press('Enter');
  await page.keyboard.type('soon');
  expect(await html(page)).toBe('<div><b>Bold</b> and&nbsp;<i>thin</i></div><ul><li>one</li><li>two</li></ul><ol><li>first</li></ol><blockquote><div>said</div></blockquote><div>See&nbsp;<a href="https://deft.example/plan">deft.example/plan</a>&nbsp;soon</div>');
  await editor(page).press('ControlOrMeta+a');
  await tool('Clear formatting');
  expect(await html(page)).not.toMatch(/<(b|i|ul|ol|li|a|blockquote)\b/);
  await saved(page);
});

test('who types on before the editor is there does nothing to the mail', async ({ page }) => {
  await open(page);
  await openRow(page, 'lead');
  await page.evaluate(() => { for (const key of ['r', 'e', '#', 's']) document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  await expect(editor(page)).toBeFocused();
  await settled(page);
  expect((await asked(page, /POST \/api\/actions$/)).filter((one) => one.body!.do !== 'read')).toEqual([]);
});

test('the keys of the editor', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await reply(page);
  const keys = async (...all: string[]) => { for (const one of all) await page.keyboard.press(one); };
  await keys('Control+b'); await page.keyboard.type('Bold'); await keys('Control+b', 'Enter', 'Control+Shift+Digit7'); await page.keyboard.type('one'); await keys('Enter', 'Tab'); await page.keyboard.type('inside'); await keys('Enter', 'Shift+Tab'); await page.keyboard.type('two');
  expect(await html(page)).toBe('<div><b>Bold</b></div><ol><li>one</li><ol><li>inside</li></ol><li>two</li></ol>');
  await keys('Control+z', 'Control+z', 'Control+z', 'Control+z', 'Control+z', 'Control+z');
  expect(await html(page)).not.toContain('two');
  // Ctrl K makes a link of marked words. Without any it opens the commands, and a link stands first there.
  await keys('Shift+Control+ArrowLeft', 'Control+k');
  await expect(page.getByLabel('Address of the link')).toBeFocused();
  await keys('Escape', 'Control+End', 'Control+k');
  await expect(page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused();
  await expect(page.locator('.palette-row').first()).toHaveText('Add a link');
  await keys('Enter');
  await expect(page.getByLabel('Address of the link')).toBeFocused();
  await keys('Escape');
  await expect(editor(page)).toBeFocused();
  // One stop for all tools, then the rest in order.
  await keys('Control+End');
  await page.getByRole('button', { name: 'Bold', exact: true }).focus();
  await keys('ArrowRight'); await expect(page.getByRole('button', { name: 'Italic', exact: true })).toBeFocused();
  await keys('End'); await expect(page.getByRole('button', { name: 'Saved replies' })).toBeFocused();
  await keys('Tab'); await expect(page.getByRole('button', { name: 'Delete this draft' })).toBeFocused();
  await keys('Tab'); await expect(page.getByRole('button', { name: 'Remind me if nobody answers' })).toBeFocused();
  await keys('Tab'); await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeFocused();
  await keys('Tab'); await expect(page.getByRole('button', { name: 'Send later' })).toBeFocused();
  await editor(page).focus();
  await keys('Control+Shift+Enter');
  await expect(page.getByRole('dialog', { name: 'Send later' })).toBeVisible();
  await keys('Escape');
  await expect(editor(page)).toBeFocused();
  await keys('Escape');
  await expect(composer(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Go on with your reply' })).toBeVisible();
  await keys('r');
  await page.keyboard.type(' again');
  await keys('Control+Enter');
  await expect(toasts(page)).toContainText('Sending in');
});

test('an Enter that still belongs to a word sends nothing, also as Safari says it', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('はい');
  await saved(page);
  await editor(page).dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, keyCode: 229, bubbles: true, cancelable: true });
  await settled(page);
  await expect(editor(page)).toHaveText('はい');
  expect(await asked(page, /send$/)).toEqual([]);
  await editor(page).press('Control+Enter');
  await expect(toasts(page)).toContainText('Sending in');
});

test('pasted from Word: clean words; a picture from the clipboard stands in the text and goes along', async ({ page }) => {
  await open(page);
  await reply(page);
  await paste(page, { html: '<html><head><style>p{color:red}</style></head><body><!--StartFragment--><p class=MsoNormal style="margin:0cm"><b><span style="font-size:14pt;color:#2F5496">Offer</span></b></p><p class=MsoNormal><span style="font-family:Calibri">Nine pages.<o:p></o:p></span></p><img src="https://t.example/a.png" width=300 height=200><!--EndFragment--></body></html>', text: 'Offer\nNine pages.' });
  expect(await html(page)).toMatch(/^<div><b>Offer<\/b><\/div><div>Nine pages\.<\/div>/);
  await expect(toasts(page)).toContainText('1 picture of that page could not come along.');
  await page.keyboard.press('Enter');
  await paste(page, { picture: 'image.png' });
  await expect(editor(page).locator('img')).toHaveCount(1);
  await expect.poll(() => editor(page).locator('img').evaluate((img: HTMLImageElement) => img.src.startsWith('blob:') && img.naturalWidth)).toBe(10);
  await expect(page.locator('.up-going')).toHaveCount(0);
  await saved(page);
  const body = () => drafts(page).then((all) => all.find((one) => one.thread === 'lead')!);
  await expect.poll(async () => (await body()).html).toMatch(/<img[^>]+src="mail-file:[\w-]+"/);
  expect((await body()).html).not.toMatch(/blob:|data-file|up-/);
  // After a reload the picture comes from the server.
  await page.reload();
  await openRow(page, 'lead');
  await page.getByRole('button', { name: isPhone(page) ? 'Go on' : 'Go on with your reply' }).click();
  await expect.poll(() => editor(page).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(10);
  // The same words a moment ago: nothing was written by looking.
  await settled(page);
  await expect(page.locator('.saved').first()).toHaveText(/^Saved/);
});

test('a helper of the browser that marks the field has written nothing, and a picture takes no keys away', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('The plan is attached.');
  await send(page);
  await expect(stop(page)).toBeVisible();
  await saved(page);
  await editor(page).evaluate((el) => { el.setAttribute('data-helper', 'on'); el.firstElementChild!.setAttribute('class', 'checked'); });
  await settled(page);
  await saved(page);
  await expect(stop(page)).toContainText('nothing is');
  await editor(page).click();
  await paste(page, { picture: 'dot.png' });
  await editor(page).locator('img').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Look.');
  await expect(editor(page)).toHaveText(/The plan is attached\.\sLook\./);
  expect(await html(page)).not.toContain('squire');
});

test('files: chosen, dropped, stopped, refused and tried again', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('Here it is.');
  await put(page, { fileMs: 1500 });
  const files = page.getByRole('list', { name: 'Files of this mail' });
  await page.getByLabel('Files to attach').setInputFiles([file('plan.pdf'), file('prices.pdf')]);
  await expect(files.getByRole('progressbar', { name: 'Uploading plan.pdf' })).toBeVisible();
  await expect(files).toContainText(/plan\.pdf\d+%/);
  await files.getByRole('button', { name: 'Stop prices.pdf' }).click();
  await expect(files).not.toContainText('prices.pdf');
  await expect(files.getByRole('button', { name: 'Remove plan.pdf' })).toBeVisible();
  await expect(files).toContainText('4 KB');
  // The server says no: the reason stands there until the person does something.
  await put(page, { fileMs: 40, refuseFile: { text: 'This file can not be sent.', fix: null } });
  await page.evaluate(() => { const data = new DataTransfer(); data.items.add(new File(['x'], 'notes.txt', { type: 'text/plain' })); const at = document.querySelector('.composer')!; at.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true })); });
  await expect(page.getByText('Let go to attach')).toBeVisible();
  await page.evaluate(() => { const data = new DataTransfer(); data.items.add(new File(['x'], 'notes.txt', { type: 'text/plain' })); document.querySelector('.composer')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })); });
  await expect(files.getByRole('alert')).toContainText('This file can not be sent.');
  await send(page);
  await expect(stop(page)).toContainText('notes.txt is not uploaded yet. Try again, or take it out.');
  await put(page, { refuseFile: null });
  await files.getByRole('button', { name: 'Try again' }).click();
  await expect(files.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible();
  // Too big is said before anything is sent.
  await page.getByLabel('Files to attach').setInputFiles([file('film.mov', 26 * 1024 * 1024, 'video/quicktime')], { timeout: 20_000 });
  await expect(files.getByRole('alert')).toContainText('One file can have 25 MB.');
  await files.getByRole('button', { name: 'Remove film.mov' }).click();
  // Sent while one still goes up: the mail waits for it.
  await put(page, { fileMs: 900 });
  await page.getByLabel('Files to attach').setInputFiles([file('late.pdf')]);
  await send(page);
  await expect(page.locator('.waits-line')).toContainText('Its files are still uploading.');
  await expect(toasts(page)).toContainText('Sending in');
  await expect(page.locator('.message').last()).toContainText('late.pdf');
});

test('the signature: seen, left out, and put back', async ({ page }) => {
  await open(page);
  await reply(page);
  await expect(page.getByRole('group', { name: 'Your signature' })).toContainText('Ines Marlow');
  await page.getByRole('button', { name: 'Leave the signature out' }).click();
  await expect(page.getByRole('group', { name: 'Your signature' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await editor(page).click();
  await page.keyboard.type('Yes.');
  await saved(page);
  expect((await asked(page, /drafts/)).at(-1)!.body).toMatchObject({ signature: false });
  await page.getByRole('button', { name: 'Add your signature' }).click();
  await expect(page.getByRole('group', { name: 'Your signature' })).toBeVisible();
});

test('it asks before it sends what looks wrong, one thing after the other', async ({ page }) => {
  await open(page);
  await fresh(page);
  await send(page);
  await expect(stop(page)).toContainText('Add someone to send this to.');
  await page.keyboard.type('felix@northgatecycles.example');
  await page.keyboard.press('Enter');
  await editor(page).click();
  await page.keyboard.type('The plan is attached.');
  await expect(stop(page)).toHaveCount(0);
  await send(page);
  await expect(stop(page)).toContainText('You write that something is attached, but nothing is.');
  await stop(page).getByRole('button', { name: 'Send anyway' }).click();
  await expect(stop(page)).toContainText('There is no subject.');
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  await stop(page).getByRole('button', { name: 'Send anyway' }).click();
  await expect(toasts(page)).toContainText('Sending in');
});

test('left without a word nothing stays; thrown away it can come back', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.getByRole('button', { name: 'Close, keep as draft' }).click();
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await page.keyboard.type('Half a thought');
  await saved(page);
  await page.getByRole('button', { name: 'Delete this draft' }).click();
  await expect(toasts(page)).toContainText('Draft deleted.');
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(editor(page)).toHaveText('Half a thought');
  await page.getByRole('button', { name: 'Delete this draft' }).click();
  await later(page, 9000);
  await expect.poll(async () => (await drafts(page)).some((one) => one.thread === 'lead')).toBe(false);
});

test('a thread needs the person no longer in the moment in which their answer has gone', async ({ page }) => {
  await open(page);
  /** Whether it stands under "Needs you", and how many do. */
  const needs = async () => [await row(page, 'lead').evaluateAll(([one]) => { let at = one?.previousElementSibling; while (at && !at.matches('.group')) at = at.previousElementSibling; return at?.getAttribute('data-at') === 'head-needs'; }), Number(await page.locator('[data-at="head-needs"] .group-count').innerText())];
  const [, count] = await needs();
  expect(await needs()).toEqual([true, count]);
  await reply(page);
  await page.keyboard.type('Thursday suits me.');
  await saved(page);
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  // Until then it can be taken back.
  expect(await needs()).toEqual([true, count]);
  await later(page);
  await expect(toasts(page)).toContainText('Sent.');
  expect(await needs()).toEqual([false, Number(count) - 1]);
});

test('Undo opens what was thrown away, also when the draft it was begun from is back by then', async ({ page }) => {
  await open(page);
  standInOnly(page, 'another device sends the same draft and takes it back');
  /** What the same person does on their phone. */
  const phone = (path: string, body: object) => page.evaluate(async ([path, body]) => (await window.standIn.fetch(path!, { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' }, body: body! })).json() as Promise<{ id: string }>, [path, JSON.stringify(body)]);
  await reply(page);
  await page.keyboard.type('Thursday suits me');
  await saved(page);
  const draft = await page.evaluate(() => { const { id, revision } = window.standIn.draftList().find((one) => one.html.includes('Thursday suits me'))!; return { id, revision }; });
  await turn(page, 'offline', true);
  await page.keyboard.type(', and Friday too');
  // The phone is quicker than this page, that has its line back in the same moment.
  const { id: mail } = await page.evaluate(async ([id, revision]) => { window.standIn.turn('offline', false); return (await window.standIn.fetch(`/api/drafts/${id}/send`, { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' }, body: JSON.stringify({ revision, key: crypto.randomUUID() }) })).json() as Promise<{ id: string }>; }, [draft.id, draft.revision] as const);
  await expect.poll(async () => (await drafts(page)).map((one) => one.html.replace(/<[^>]+>/g, '')), { timeout: 15_000 }).toContain('Thursday suits me, and Friday too');
  await page.getByRole('button', { name: 'Delete this draft' }).click();
  await expect(toasts(page)).toContainText('Draft deleted.');
  await phone(`/api/outgoing/${mail}/take-back`, {});
  await expect(page.getByRole('button', { name: /^Go on/ })).toBeVisible();
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(editor(page)).toHaveText('Thursday suits me, and Friday too');
  // Both are there, each with its words.
  await expect.poll(async () => (await drafts(page)).filter((one) => one.thread === 'lead').map((one) => one.html.replace(/<[^>]+>/g, '')).sort()).toEqual(['Thursday suits me', 'Thursday suits me, and Friday too']);
});

test('send later: a sensible time, the list, another time, and back to writing', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('Good morning.');
  await page.getByRole('button', { name: 'Send later' }).click();
  await expect(page.getByRole('dialog', { name: 'Send later' })).toContainText('Tomorrow morning8:00 AM');
  await page.getByRole('button', { name: /Tomorrow morning/ }).click();
  await expect(toasts(page)).toContainText('Goes out tomorrow, 8:00 AM.');
  await expect(page.locator('.message').last()).toContainText('Goes out tomorrow, 8:00 AM');
  await goTo(page, 'Scheduled');
  const mine = page.locator('.row', { hasText: 'New website for a law firm' });
  await expect(mine).toContainText('Tomorrow, 8:00 AM');
  await mine.locator('[data-main]').click();
  await page.locator('.message').last().getByRole('button', { name: 'Change the time' }).click();
  await page.getByLabel('Another time').fill('2026-12-10T09:30');
  await page.getByRole('dialog').getByRole('button', { name: 'Change' }).click();
  await expect(page.locator('.message').last()).toContainText('Goes out Thu, Dec 10, 9:30 AM');
  expect((await asked(page, /\/(send|hour)$/)).map((one) => one.body!.at)).toEqual([Date.parse('2026-12-09T08:00+01:00'), Date.parse('2026-12-10T09:30+01:00')]);
  await page.locator('.message').last().getByRole('button', { name: 'Stop and edit' }).click();
  await expect(editor(page)).toHaveText('Good morning.');
});

test('an hour that was chosen stays chosen when the send is refused, also after the draft was closed', async ({ page }) => {
  standInOnly(page, 'a send that is refused with words of our own');
  await open(page);
  await reply(page);
  await page.keyboard.type('See you.');
  await put(page, { refuseNext: { text: 'Not sent. The signature of this mailbox was changed.', fix: 'Look at it, then send it.', of: 'send' } });
  await page.getByRole('button', { name: 'Send later' }).click();
  await page.getByRole('button', { name: /Monday morning/ }).click();
  await expect(toasts(page)).toContainText('The signature of this mailbox was changed.');
  const hour = page.locator('.composer .remind-line', { hasText: 'Goes out' });
  await expect(hour).toContainText('Mon, Dec 14, 8:00 AM, once you press Send.');
  await editor(page).press('Escape');
  await expect(composer(page)).toHaveCount(0);
  await page.getByRole('button', { name: /^Go on/ }).click();
  await expect(hour).toContainText('Mon, Dec 14, 8:00 AM, once you press Send.');
  await send(page);
  await expect(toasts(page)).toContainText('Goes out Mon, Dec 14, 8:00 AM.');
});

test('an hour that was chosen stays chosen while something is put right, and can be taken off', async ({ page }) => {
  await open(page);
  await fresh(page);
  await page.getByLabel('Subject').fill('Monday');
  await editor(page).click();
  await page.keyboard.type('See you.');
  await page.getByRole('button', { name: 'Send later' }).click();
  await page.getByRole('button', { name: /Monday morning/ }).click();
  await expect(page.locator('.composer .stop')).toContainText('Add someone to send this to.');
  const hour = page.locator('.composer .remind-line', { hasText: 'Goes out' });
  await expect(hour).toContainText('Mon, Dec 14, 8:00 AM, once you press Send.');
  // The keyboard is in To already.
  await page.keyboard.type('felix@northgatecycles.example');
  await page.keyboard.press('Enter');
  await expect(hour).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(toasts(page)).toContainText('Goes out Mon, Dec 14, 8:00 AM.');
  expect((await asked(page, /\/send$/)).map((one) => one.body!.at)).toEqual([Date.parse('2026-12-14T08:00+01:00')]);
  // Begun again, with the hour taken off: it goes now.
  await fresh(page);
  await editor(page).click();
  await page.keyboard.type('Now.');
  await page.getByRole('button', { name: 'Send later' }).click();
  await page.getByRole('button', { name: /Monday morning/ }).click();
  await page.getByRole('button', { name: 'Do not wait until then' }).click();
  await expect(hour).toHaveCount(0);
});

test('a new message for later has no thread yet, and is found in Scheduled all the same', async ({ page }) => {
  await open(page);
  await fresh(page);
  await page.keyboard.type('felix@northgatecycles.example');
  await page.keyboard.press('Enter');
  await page.getByLabel('Subject').fill('Monday');
  await editor(page).click();
  await page.keyboard.type('See you.');
  await page.getByRole('button', { name: 'Send later' }).click();
  await page.getByRole('button', { name: /Monday morning/ }).click();
  await goTo(page, 'Scheduled');
  await page.locator('.row', { hasText: 'Monday' }).locator('[data-main]').click();
  await expect(composer(page)).toContainText('Goes out later');
  await expect(composer(page)).toContainText('Mon, Dec 14, 8:00 AM');
  await composer(page).getByRole('button', { name: 'Stop and edit' }).click();
  await expect(editor(page)).toHaveText('See you.');
  await expect(page.getByLabel('Subject')).toHaveValue('Monday');
});

test('an answer goes out by Send and by nothing that also puts the thread away', async ({ page }) => {
  test.skip(isPhone(page), 'a keyboard');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page);
  await reply(page);
  await page.keyboard.type('Fine with me.');
  await expect(page.getByRole('button', { name: /archive/i }).and(composer(page).getByRole('button'))).toHaveCount(0);
  await page.keyboard.press('Control+Shift+E');
  await saved(page);
  await settled(page);
  await expect(editor(page)).toHaveText('Fine with me.');
  expect(await asked(page, /\/(send|actions)$/).then((all) => all.filter((one) => (one.body as { do?: string } | null)?.do !== 'read'))).toEqual([]);
});

test('offline: what is pressed waits and says so, can be stopped, and goes once when the line is back', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('From the train.');
  await saved(page);
  await turn(page, 'offline', true);
  await expect(page.locator('.saved').first()).toHaveText(/^Saved/);
  await page.keyboard.type(' Still here.');
  await expect(page.locator('.saved').first()).toHaveText('Saved on this device');
  await send(page);
  await expect(page.locator('.waits-line')).toContainText(/Your reply waits to go out\. It goes (when you are back online|when Email answers again)\./);
  await page.locator('.waits-line').getByRole('button', { name: 'Stop and edit' }).click();
  await expect(editor(page)).toHaveText('From the train. Still here.');
  await send(page);
  await expect(page.locator('.waits-line')).toBeVisible();
  await goTo(page, 'Scheduled');
  await expect(page.locator('.row', { hasText: 'New website for a law firm' })).toContainText('Waits to go out');
  // Also after a reload it is still that one press.
  await page.reload();
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await turn(page, 'offline', false);
  await page.clock.runFor(20_000);
  await expect.poll(async () => (await asked(page, /\/send$/)).length).toBe(1);
  expect((await asked(page, /\/send$/))[0]!.body).toMatchObject({ pressedAt: expect.any(Number) as unknown });
  await openRow(page, 'lead');
  await expect(page.locator('.message').last().locator('iframe').contentFrame().getByText('From the train. Still here.')).toBeVisible();
});

test('the server does not take it: not saved is said, and nothing is lost', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('One.');
  await saved(page);
  // Until it is taken back: a draft is marked with the first letter and saved with the last one, and on a slow machine these are two saves.
  await put(page, { refuseNext: { text: 'This mailbox is read only for you.', fix: null, of: 'saveDraft', stays: true } });
  await page.keyboard.type(' Two.');
  await expect(page.locator('.saved').first()).toHaveText('Not saved');
  await expect(toasts(page)).toContainText('Your draft is not saved. This mailbox is read only for you.');
  await put(page, { refuseNext: null });
  await page.keyboard.type(' Three.');
  await saved(page);
});

test('every state of a mail on its way: its words, and only the buttons that are allowed', async ({ page }) => {
  await open(page);
  const person = (email: string, is: string, text: string | null = null) => ({ email, is, text }), buttons = () => page.locator('.message').last().locator('.delivery button, .notice-do button').allInnerTexts();
  const states: [string, Record<string, unknown>, RegExp, string[]][] = [
    ['queued', { state: 'queued' }, /Waits to go out/, ['Stop and edit']],
    ['sending', { state: 'sending' }, /Sending/, []],
    ['refused', { state: 'refused', text: 'Their mailbox is full.', fix: 'Write to them another way.', people: [person('ravi@anandillustration.example', 'refused')] }, /Not sent\. Their mailbox is full\. Write to them another way\./, ['Edit']],
    ['unsure', { state: 'unsure', people: [person('ravi@anandillustration.example', 'unsure')] }, /Nobody can say whether this was sent\./, ['It was sent', 'Back to a draft']],
    ['restored', { state: 'on-hold', hold: 'restored' }, /this may have gone out already/, ['It was sent', 'Back to a draft']],
    ['late', { state: 'on-hold', hold: 'late', text: 'You pressed Send more than an hour ago.' }, /Not sent yet\. You pressed Send/, ['Send it now', 'Edit']],
    ['newer', { state: 'on-hold', hold: 'newer-mail', text: 'New mail came to this thread after you pressed Send.' }, /Not sent yet\. New mail came/, ['Send it now', 'Edit']],
    ['partly', { state: 'partly', to: [{ name: 'Ravi Anand', email: 'ravi@anandillustration.example' }, { name: 'Lena Quist', email: 'lena@quistphoto.example' }], people: [person('ravi@anandillustration.example', 'accepted'), person('lena@quistphoto.example', 'refused', 'There is no such mailbox.')] }, /lena@quistphoto\.example did not get it\./, ['Send to them again', 'Leave it']],
  ];
  for (const [name, more, words, allowed] of states) {
    await turn(page, 'onItsWay', 'ravi', more);
    if (await page.locator('.thread[aria-label^="Rate"]').count() === 0) await openRow(page, 'ravi');
    await expect(page.locator('.message').last(), name).toContainText(words);
    expect(await buttons(), name).toEqual(allowed);
  }
  const answers = page.getByRole('list', { name: 'Who got it' });
  await expect(answers).toContainText('Lena Quist lena@quistphoto.exampleThere is no such mailbox.Did not get it');
  await expect(answers).toContainText('Ravi Anand ravi@anandillustration.exampleHas it');
  await page.getByRole('button', { name: 'Send to them again' }).click();
  await expect.poll(async () => (await asked(page, /settle$/)).at(-1)?.body?.say).toBe('send-again');
  await expect(page.locator('.message').last().locator('.notice-do')).toHaveCount(0);
});

test('what may have gone already comes back as a draft that asks before it is sent', async ({ page }) => {
  await open(page);
  await turn(page, 'onItsWay', 'ravi', { state: 'unsure' });
  await openRow(page, 'ravi');
  await page.getByRole('button', { name: 'Back to a draft' }).click();
  await expect(stop(page)).toContainText('This may have gone out already. Look in Sent before you send it.');
  await expect(stop(page).getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
  await send(page);
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  await stop(page).getByRole('button', { name: 'Send anyway' }).click();
  await expect(toasts(page)).toContainText('Sending in');
  expect((await asked(page, /\/send$/))[0]!.body).toMatchObject({ sureItDidNotGo: true });
});

test('a mail that did not reach everyone is said, wherever the person is', async ({ page }) => {
  await open(page);
  await turn(page, 'nextSend', { state: 'unsure', copy: 'waiting', people: [{ email: 'henrik@palisadelegal.example', is: 'unsure', text: null }] });
  await reply(page);
  await page.keyboard.type('Hello.');
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
  await goTo(page, 'Drafts');
  await later(page);
  await expect(toasts(page)).toContainText('Nobody can say whether this was sent.');
  await toasts(page).getByRole('button', { name: 'Look' }).click();
  await expect(page.locator('.message').last()).toContainText('Look in Sent, or ask the person.');
});

test('two versions of a draft: both are shown, and the person chooses', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('Mine.');
  await twoPlaces(page);
  await expect(editor(page)).toHaveText('Mine. More of mine.');
  await send(page);
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  await stop(page).getByRole('button', { name: 'Look at both' }).click();
  await expect(composer(page)).toContainText('Two versions of this draft');
  await expect(page.locator('.version-text')).toHaveCount(2);
  await page.locator('.versions li', { hasText: 'From my phone.' }).getByRole('button', { name: 'Keep this one' }).click();
  await expect(editor(page)).toHaveText('From my phone.');
  await expect(stop(page)).toHaveCount(0);
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
});

test('a draft somebody else wrote says so, and only the person sends it', async ({ page }) => {
  await open(page);
  await turn(page, 'draftBy', 'lead', 'Defty', 'Dear Mr. Stone, Thursday at 10 works.', 'He asked for a call this week.');
  await openRow(page, 'lead');
  await page.getByRole('button', { name: 'Read the draft' }).click();
  await expect(composer(page)).toContainText('Written by Defty. Read it before you send it. Defty asks you to send this. “He asked for a call this week.”');
  await editor(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Ines');
  await saved(page);
  await expect(composer(page)).toContainText('Written by Defty, changed by you.');
});

test('with the keyboard of the phone open, Send and the last line stay in sight', async ({ page }) => {
  test.skip(!isPhone(page));
  await open(page);
  await reply(page);
  const inside = async (bottom: number, top = 0) => { for (const name of ['Send', 'Send later', 'Bold', 'Delete this draft']) { const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!; expect(box.y, name).toBeGreaterThanOrEqual(top); expect(box.y + box.height, name).toBeLessThanOrEqual(bottom); } };
  // Android: the page itself gets smaller.
  await page.setViewportSize({ width: 390, height: 480 });
  await inside(480);
  await page.keyboard.type('A line.\n'.repeat(30) + 'The last line.');
  const line = await editor(page).evaluate((el) => el.lastElementChild!.getBoundingClientRect().bottom);
  expect(line).toBeLessThanOrEqual((await page.locator('.composer-foot').boundingBox())!.y + 1);
  // iPhone: the page keeps its size, the keyboard lies over it, and what is seen moves down.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { const view = window.visualViewport!; Object.defineProperty(view, 'height', { configurable: true, get: () => 508 }); Object.defineProperty(view, 'offsetTop', { configurable: true, get: () => 60 }); view.dispatchEvent(new Event('resize')); });
  await inside(60 + 508, 60);
});
