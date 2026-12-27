/** Waiting for an answer, saved replies, and whose name others see: what the hands feel. The whole way through the server is walked in test/e2e/ways/habits.e2e.ts. */
import { expect, type Page } from '@playwright/test';
import { command, composer, editor, fresh, goTo, html, openSettings, paste, reply, saved, send, toasts } from './hand.ts';
import { openReplies, pickRemind } from './habit-states.ts';
import { drafts, isPhone, lines, open, openRow, row, test, turn } from './page.ts';

const REMIND = 'Remind me if nobody answers';
const list = (page: Page) => page.getByRole('listbox', { name: 'Saved replies' }), option = (page: Page) => page.getByRole('option');
/** The drafts as the made-up server has them. */
const there = (page: Page) => page.evaluate(() => window.standIn.draftList());
const standIn = (page: Page, what: 'mayRead' | 'noName') => page.evaluate((is) => { const one = window.standIn as unknown as { turn: (...all: unknown[]) => void; boxes: { id: string; name: string; email: string }[] }; if (is === 'mayRead') for (const box of one.boxes) one.turn('may', box.id, 'read'); else { const box = one.boxes.find((x) => x.id === 'hello')!; box.name = box.email; one.turn('may', 'hello', 'manage'); } }, what);

test('a slash offers the replies only at the beginning of an empty line, and the arrows, Tab and Escape do what they do elsewhere', async ({ page }) => {
  await open(page); await reply(page);
  await page.keyboard.type('Dear Mr. Stone, 5 km/h is slow /');
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.press('Enter'); await page.keyboard.type('/');
  await expect(option(page)).toHaveCount(3);
  await expect(option(page).first()).toHaveAttribute('aria-selected', 'true');
  // The one that is marked is named to whoever hears the page.
  const marked = async () => page.evaluate(() => document.getElementById(document.querySelector('[data-editor]')!.getAttribute('aria-activedescendant') ?? '')?.textContent ?? null);
  await page.keyboard.press('ArrowDown');
  expect(await marked()).toContain('A time to meet');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  expect(await marked()).toContain('Opening hours');
  // Letters narrow it, and with none left the keys are the text's again.
  await page.keyboard.type('time');
  await expect(option(page)).toHaveCount(1);
  await page.keyboard.type('x');
  await expect(list(page)).toHaveCount(0);
  expect(await marked()).toBeNull();
  await page.keyboard.press('Backspace');
  await expect(option(page)).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(editor(page)).toContainText('Shall we talk it over?');
  await expect(editor(page)).not.toContainText('/time');
  await expect(editor(page).locator('ul li')).toHaveCount(2);
  await expect(editor(page).locator('a')).toHaveAttribute('href', 'https://saltmarsh.example/calendar');
  // It is one step back.
  if (!isPhone(page)) { await page.keyboard.press('Control+z'); await expect(editor(page)).toContainText('/time'); await expect(editor(page)).not.toContainText('Shall we'); }
});
test('a slash that was put away stays away, and Escape after it closes the editor', async ({ page }) => {
  await open(page); await reply(page);
  await page.keyboard.type('/th');
  await expect(option(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.type('an');
  await expect(list(page)).toHaveCount(0);
  await expect(editor(page)).toHaveText('/than');
  // It is only there while one writes in the text.
  await page.keyboard.press('Control+a'); await page.keyboard.type('/th');
  await expect(option(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Bold', exact: true }).focus();
  await expect(list(page)).toHaveCount(0);
  await editor(page).focus();
  await expect(option(page)).toHaveCount(1);
  // The cursor is where it was, and nothing is marked.
  await page.keyboard.press('Escape'); await page.keyboard.type('x');
  await expect(editor(page)).toHaveText('/thx');
  await page.keyboard.press('Escape');
  await expect(composer(page)).toHaveCount(0);
});
test('it is called with the first name of the one written to, or without any', async ({ page }) => {
  await open(page); await fresh(page);
  await page.keyboard.type('somebody@else.example,');
  await editor(page).click(); await page.keyboard.type('/thank'); await page.keyboard.press('Enter');
  await expect(editor(page)).toContainText('Hi,');
  await expect(editor(page)).not.toContainText('{');
  await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
  await page.getByRole('button', { name: 'Remove somebody@else.example' }).click();
  await page.keyboard.type('felix@northgatecycles.example,');
  // Who is known is called by name, also when their address was only typed.
  await editor(page).click(); await openReplies(page); await page.getByRole('menuitem', { name: 'Thank you' }).click();
  await expect(editor(page)).toContainText('Hi Felix,');
  await saved(page);
  expect((await there(page)).find((one) => one.mode === 'new' && one.to[0]?.email === 'felix@northgatecycles.example')!.to).toHaveLength(1);
});
test('its picture goes along: out of the mail into the reply, and out of the reply into another mail as a file of that', async ({ page }) => {
  await open(page); await reply(page);
  await page.keyboard.type('Our sign: ');
  await paste(page, { picture: 'sign.png' });
  await expect(editor(page).locator('img')).toHaveCount(1);
  await expect.poll(async () => (await html(page)).includes('data-file="up-') || (await html(page)).includes('data-file="file-')).toBe(true);
  await saved(page);
  await openReplies(page); await page.getByRole('menuitem', { name: 'Save as reply' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('The sign'); await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Saved as “The sign”.');
  await page.getByRole('button', { name: 'Delete this draft' }).click();
  await openRow(page, 'ravi'); await page.getByRole('button', { name: 'Reply', exact: true }).click(); await expect(editor(page)).toBeFocused();
  await page.keyboard.type('/the sign'); await page.keyboard.press('Enter');
  await expect(editor(page).locator('img')).toHaveJSProperty('naturalWidth', 10);
  await expect.poll(async () => (await drafts(page)).find((one) => one.thread === 'ravi')?.html).toMatch(/Our sign: <img[^>]*src="mail-file:file-/);
  // In the settings it is seen too, and stays when the words around it change.
  await page.keyboard.press('Escape');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await openSettings(page);
  await page.getByRole('button', { name: 'Change The sign' }).click();
  await expect(page.locator('.kept-form img')).toHaveJSProperty('naturalWidth', 10);
  await page.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.press('Control+Home'); await page.keyboard.type('Look. ');
  await page.locator('.kept-form').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.kept-reply', { hasText: 'The sign' })).toContainText('Look. Our sign:');
  await page.getByRole('button', { name: 'Change The sign' }).click();
  await expect(page.locator('.kept-form img')).toHaveJSProperty('naturalWidth', 10);
});
test('one that is too big is not kept, and it says why', async ({ page }) => {
  await open(page); await reply(page);
  await page.evaluate(() => { const box = document.querySelector('[data-editor]')!; box.innerHTML = `<div>${'word '.repeat(110_000)}</div>`; });
  await openReplies(page); await page.getByRole('menuitem', { name: 'Save as reply' }).click();
  await expect(page.getByRole('dialog', { name: 'Save as reply' }).getByRole('alert')).toContainText('too long for a saved reply');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Long');
  await expect(page.getByRole('dialog', { name: 'Save as reply' }).getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
});
test('a refusal says why, and what was typed stays', async ({ page }) => {
  await open(page); await openSettings(page);
  await page.getByRole('button', { name: 'Change Thank you' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Thanks');
  await page.evaluate(() => { window.standIn.refuseNext = { text: 'The server is busy.', fix: 'Try again in a moment.' }; });
  await page.locator('.kept-form').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.kept-form').getByRole('alert')).toHaveText('The server is busy. Try again in a moment.');
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Thanks');
  await page.locator('.kept-form').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.kept-reply').first()).toContainText('Thanks');
  await expect(page.getByRole('button', { name: 'Change Thanks' })).toBeFocused();
  // Escape puts a form away and nothing else.
  await page.keyboard.press('Enter');
  await expect(page.locator('.kept-form')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.kept-form')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  // What was typed is not gone with one key.
  await page.keyboard.press('Enter'); await page.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.type('More. ');
  await page.keyboard.press('Escape');
  const asks = page.getByRole('dialog', { name: 'Throw it away?' });
  await expect(asks.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Text' })).toContainText('More.');
  await expect(page.getByRole('textbox', { name: 'Text' })).toBeFocused();
  await page.keyboard.press('Escape');
  await asks.getByRole('button', { name: 'Throw it away' }).click();
  await expect(page.locator('.kept-form')).toHaveCount(0);
});
test('changing one more reply takes nothing from the one that is changed already', async ({ page }) => {
  await open(page); await openSettings(page);
  await page.getByRole('button', { name: 'Change Thank you' }).click();
  const form = (name: string) => page.getByRole('form', { name }), text = (name: string) => form(name).getByRole('textbox', { name: 'Text' });
  await text('Change Thank you').click(); await page.keyboard.type('First. ');
  await page.getByRole('button', { name: 'Change A time to meet' }).click();
  await page.getByRole('button', { name: 'New saved reply' }).click();
  await expect(page.locator('.kept-form')).toHaveCount(3);
  await expect(text('Change Thank you')).toContainText('First.');
  await form('Change A time to meet').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Change A time to meet' })).toBeFocused();
  await form('Change Thank you').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.kept-reply').first()).toContainText('First.');
  await expect(page.locator('.kept-form')).toHaveCount(1);
});
test('what a colleague has changed meanwhile is not written over without a word, and an undo leaves it', async ({ page }) => {
  const theirs = (html: string) => page.evaluate((words) => { const one = window.standIn as unknown as { replies: { id: string; html: string; version: number }[]; tell: (event: object) => void }, reply = one.replies.find((x) => x.id === 'reply-hours')!; Object.assign(reply, { html: words, version: reply.version + 1 }); one.tell({ is: 'replies' }); }, html);
  await open(page); await openSettings(page);
  const form = page.getByRole('form', { name: 'Change Opening hours' }), line = page.locator('.kept-reply', { hasText: 'Opening hours' });
  await page.getByRole('button', { name: 'Change Opening hours' }).click();
  await form.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.type('Mine. ');
  await theirs('<div>Theirs.</div>');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText('Somebody has changed this reply meanwhile. Save again to put yours in its place, or cancel to see theirs.');
  await expect(form.getByRole('textbox', { name: 'Text' })).toContainText('Mine.');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(line).toContainText('Mine.');
  await theirs('<div>Theirs once more.</div>');
  await expect(line).toContainText('Theirs once more.');
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toasts(page).filter({ hasText: 'Somebody has changed this reply meanwhile.' })).toBeVisible();
  await expect(line).toContainText('Theirs once more.');
});
const colleague = (page: Page, what: 'deletes' | 'moves', id: string) => page.evaluate(([what, id]) => { const one = window.standIn as unknown as { replies: { id: string }[]; tell: (event: object) => void }, reply = one.replies.find((x) => x.id === id)!, rest = one.replies.filter((x) => x !== reply); one.replies = what === 'moves' ? [reply, ...rest] : rest; one.tell({ is: 'replies' }); }, [what, id]);
test('what is typed in a reply that somebody deletes meanwhile stays where it is, and is kept as a new one', async ({ page }) => {
  await open(page); await openSettings(page);
  const form = page.getByRole('form', { name: 'Change Thank you' }), text = form.getByRole('textbox', { name: 'Text' });
  await page.getByRole('button', { name: 'Change Thank you' }).click();
  await text.click(); await page.keyboard.type('Mine. ');
  await colleague(page, 'deletes', 'reply-thanks');
  await expect(form.getByRole('alert')).toHaveText('Somebody has deleted this reply meanwhile. Save keeps yours as a new one.');
  await expect(text).toContainText('Mine.');
  await expect(text).toBeFocused();
  // For the others it is not there any more.
  await expect(page.getByRole('button', { name: 'Move A time to meet up' })).toBeDisabled();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(toasts(page).filter({ hasText: 'Saved as “Thank you”.' })).toBeVisible();
  await expect(page.locator('.kept-reply', { hasText: 'Thank you' })).toContainText('Mine.');
  await expect(page.locator('.kept-reply')).toHaveCount(3);
  // One that is put away without saving goes.
  const id = await page.locator('[data-reply]', { hasText: 'Thank you' }).getAttribute('data-reply');
  await page.getByRole('button', { name: 'Change Thank you' }).click();
  await colleague(page, 'deletes', id!);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.kept-reply')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: 'Saved replies' })).toBeFocused();
});
test('after a restore an open reply is there as before, and is no deleted one', async ({ page }) => {
  await open(page); await openSettings(page);
  const form = page.getByRole('form', { name: 'Change Thank you' });
  await page.getByRole('button', { name: 'Change Thank you' }).click();
  await form.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.type('Mine. ');
  // The backup still has the one that is deleted now, so its line says when everything was read again. On a phone the settings lie over the notice.
  await page.locator('.kept-reply [data-do="delete"]').last().click();
  await expect(page.locator('.kept-reply')).toHaveCount(1);
  const before = (await lines(page)).length;
  await turn(page, 'restore');
  await expect(page.locator('.kept-reply')).toHaveCount(2, { timeout: 15_000 });
  // The page can hear of it a moment before it knows of the restored server: it asks who that is, and then for all of it.
  await expect.poll(async () => { const asked = (await lines(page)).slice(before).map((one) => one.line), who = asked.indexOf('GET /api/me'); return who >= 0 && asked.lastIndexOf('GET /api/replies') > who; }, { timeout: 15_000 }).toBe(true);
  await expect(form.getByRole('textbox', { name: 'Text' })).toContainText('Mine.');
  await expect(form.getByRole('alert')).toHaveCount(0);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.kept-reply', { hasText: 'Thank you' })).toContainText('Mine.');
  await expect(page.locator('.kept-reply')).toHaveCount(3);
});
test('a link is put into a reply without saving the reply', async ({ page }) => {
  await open(page); await openSettings(page);
  const form = page.getByRole('form', { name: 'Change Thank you' });
  await page.getByRole('button', { name: 'Change Thank you' }).click();
  await form.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.press('Control+a');
  await form.getByRole('button', { name: /^Link/ }).click();
  await page.keyboard.type('saltmarsh.example/thanks'); await page.keyboard.press('Enter');
  await expect(form.getByRole('textbox', { name: 'Text' }).locator('a').first()).toHaveAttribute('href', 'https://saltmarsh.example/thanks');
  await expect(toasts(page)).not.toContainText('Saved');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'Change Thank you' }).click();
  await expect(form.getByRole('textbox', { name: 'Text' }).locator('a').first()).toHaveAttribute('href', 'https://saltmarsh.example/thanks');
});
test('while a reply is being saved nothing more is typed into it, and after a refusal one goes on where one was', async ({ page }) => {
  await open(page); await openSettings(page);
  const form = page.getByRole('form', { name: 'Change Thank you' }), name = form.getByRole('textbox', { name: 'Name', exact: true, includeHidden: true });
  await page.getByRole('button', { name: 'Change Thank you' }).click();
  await name.fill('Thanks');
  await page.evaluate(() => { Object.assign(window.standIn, { slow: 700, refuseNext: { text: 'The server is busy.', fix: null } }); });
  // Neither a letter nor Escape nor Cancel does anything meanwhile, wherever the cursor goes.
  await name.press('Enter'); await page.keyboard.type(' a lot'); await page.keyboard.press('Tab');
  await expect(form.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter'); await page.keyboard.press('Escape'); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Escape');
  await expect(form.getByRole('alert')).toHaveText('The server is busy.');
  await expect(name).toHaveValue('Thanks');
  await name.focus(); await page.keyboard.press('End'); await page.keyboard.type('!');
  await expect(name).toHaveValue('Thanks!');
});
test('a step back does not turn around the order that a colleague has made since', async ({ page }) => {
  await open(page); await openSettings(page);
  const names = () => page.locator('.kept-reply strong').allTextContents();
  await page.getByRole('button', { name: 'Move Thank you down' }).click();
  await expect.poll(names).toEqual(['A time to meet', 'Thank you', 'Opening hours']);
  await colleague(page, 'moves', 'reply-thanks');
  await expect.poll(names).toEqual(['Thank you', 'A time to meet', 'Opening hours']);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toasts(page).filter({ hasText: 'Somebody has changed the order since.' })).toBeVisible();
  expect(await names()).toEqual(['Thank you', 'A time to meet', 'Opening hours']);
});
test('without a line the replies are here, and what can not be saved says so', async ({ page }) => {
  await open(page); await reply(page);
  await page.keyboard.type('/op'); await expect(option(page)).toHaveCount(1);
  await turn(page, 'offline', true);
  await page.keyboard.press('Enter');
  await expect(editor(page)).toContainText('9 to 5');
  await openReplies(page); await page.getByRole('menuitem', { name: 'Save as reply' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Hours'); await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Save as reply' }).getByRole('alert')).toContainText('could not be reached');
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Hours');
});
test('whoever may only read sees no saved replies, and can still wait for an answer', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { (window.standIn as unknown as { replies: unknown[] }).replies.splice(0); });
  await standIn(page, 'mayRead');
  await openSettings(page);
  await expect(page.getByRole('heading', { name: 'Preferences' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Saved replies' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to your mail' }).click({ timeout: 1000 }).catch(() => {});
  await openRow(page, 'quote');
  if (isPhone(page)) { await page.getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name: REMIND }).click(); } else await page.keyboard.press('w');
  await page.getByRole('dialog', { name: REMIND }).getByRole('button', { name: /Next week/ }).click();
  await expect(page.locator('.wait-chip')).toContainText('Reminds you');
  await expect.poll(() => page.evaluate(() => (window.standIn as unknown as { threads: Map<string, { waits: object | null }> }).threads.get('quote')!.waits)).toBeTruthy();
  // They can not archive what has come back, so they end it here.
  await turn(page, 'waitHere', 'quote', 4, 0);
  await expect(page.locator('.wait-chip')).toContainText('Nobody has answered since');
  await page.locator('.wait-chip').click();
  await page.getByRole('dialog', { name: REMIND }).getByRole('button', { name: 'Do not remind me' }).click();
  await expect(page.locator('.wait-chip')).toHaveCount(0);
});

test('the wish stands over Send, is changed there, and goes with one press', async ({ page }) => {
  await open(page); await reply(page); await page.keyboard.type('Would Thursday suit you?');
  await pickRemind(page);
  const line = page.locator('.remind-line');
  await expect(line).toContainText('Reminds you three days after it goes, if nobody answers.');
  await expect(page.getByRole('button', { name: REMIND })).toHaveAttribute('aria-pressed', 'true');
  await line.getByRole('button', { name: /Change$/ }).click();
  await page.getByRole('dialog', { name: REMIND }).locator('#pick-time').fill('2031-05-06T10:30');
  await page.getByRole('dialog', { name: REMIND }).getByRole('button', { name: 'Remind me', exact: true }).click();
  await expect(line).toContainText('Reminds you Tue, May 6, 2031, 10:30 AM, if nobody answers.'.replace('Tue, ', ''));
  await saved(page);
  await line.getByRole('button', { name: 'Do not remind me' }).click();
  await expect(line).toHaveCount(0);
  await expect(page.getByRole('button', { name: REMIND })).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await there(page)).find((one) => one.thread === 'lead')).toMatchObject({ remind: null });
});
test('on a thread the same choice stands in Ctrl K, and only where the last word is mine', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page); await openRow(page, 'ravi');
  const offered = option(page).filter({ hasText: REMIND });
  await command(page, 'nobody answers');
  await expect(offered).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Neither does the key do anything there.
  await page.keyboard.press('w');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openRow(page, 'quote');
  await command(page, 'nobody answers');
  await expect(offered).toHaveCount(1);
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: REMIND }).getByRole('button', { name: /Tomorrow morning/ }).click();
  await expect(page.locator('.wait-chip')).toContainText('Reminds you tomorrow, 8:00 AM');
  await page.keyboard.press('g'); await page.keyboard.press('w');
  await expect(row(page, 'quote')).toBeVisible();
});
test('a day that lies before the mail goes is asked for once more, and the mail waits for that', async ({ page }) => {
  await open(page); await reply(page); await page.keyboard.type('Would Thursday suit you?');
  const choose = async (day: string) => { await page.getByRole('dialog', { name: REMIND }).locator('#pick-time').fill(day); await page.getByRole('dialog', { name: REMIND }).getByRole('button', { name: 'Remind me', exact: true }).click(); };
  await page.getByRole('button', { name: REMIND }).click(); await choose('2026-12-10T09:00');
  await saved(page);
  await page.getByRole('button', { name: 'Send later' }).click();
  await page.locator('#pick-time').fill('2026-12-14T09:00');
  await page.getByRole('dialog', { name: 'Send later' }).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.composer .stop')).toContainText('The day of your reminder comes before this mail goes.');
  await page.getByRole('button', { name: 'Choose another day' }).click();
  await choose('2026-12-16T09:00');
  await expect(page.locator('.composer .stop')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send later' }).click();
  await page.locator('#pick-time').fill('2026-12-14T09:00');
  await page.getByRole('dialog', { name: 'Send later' }).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.message').last()).toContainText('Goes out');
});
test('what was kept for everybody can still be changed when nobody else uses the mailbox any more', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { const one = window.standIn as unknown as { turn: (...all: unknown[]) => void; boxes: { id: string; shared: boolean }[] }; one.boxes.find((x) => x.id === 'hello')!.shared = false; one.turn('may', 'hello', 'manage'); });
  await openSettings(page);
  await expect(page.locator('.kept-reply', { hasText: 'Opening hours' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete Opening hours' }).click();
  await expect(page.locator('.kept-reply', { hasText: 'Opening hours' })).toHaveCount(0);
});
test('a thread comes back on top of the inbox by itself, and nothing is said when it was answered', async ({ page }) => {
  await open(page);
  await turn(page, 'waitHere', 'quote', 4, 0);
  await expect(page.locator('.row').first()).toContainText('Price for 4,000 annual reports');
  await expect(page.locator('.row').first()).toContainText('Nobody has answered since');
  await turn(page, 'arriveOn', 'quote', 'It is 400 euros.');
  await expect(row(page, 'quote')).not.toContainText('Nobody has answered');
  await expect(row(page, 'quote')).toContainText('Petra Voss, me');
});
test('in the list of what one waits for the bell stands where snooze stands elsewhere, and swiping goes there too', async ({ page }) => {
  await open(page);
  await turn(page, 'waitHere', 'quote', 1, 70);
  await goTo(page, 'Waiting');
  await expect(row(page, 'quote')).toContainText('Reminds you');
  if (isPhone(page)) {
    const box = (await row(page, 'quote').boundingBox())!, y = box.y + box.height / 2, touch = await page.context().newCDPSession(page), at = (type: string, x?: number) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] } as never);
    await at('touchStart', 330); for (const x of [300, 240, 160, 90]) await at('touchMove', x); await at('touchEnd');
  } else { await row(page, 'quote').hover(); await row(page, 'quote').getByRole('button', { name: REMIND }).click(); }
  await page.getByRole('dialog', { name: REMIND }).getByRole('button', { name: 'Do not remind me' }).click();
  await expect(page.getByText('You are not waiting for an answer')).toBeVisible();
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'quote')).toBeVisible();
});

test('the name others see stands under From in a shared mailbox, and is not spoken of in one\'s own', async ({ page }) => {
  await open(page); await fresh(page);
  await expect(page.getByLabel('From')).toHaveValue(/^ines /);
  await expect(page.locator('.from-name')).toHaveCount(0);
  await page.getByLabel('From').selectOption({ label: 'hello@saltmarsh.example' });
  await expect(page.locator('.from-name')).toHaveText('Others see Ines Marlow');
  await page.getByRole('button', { name: 'Close, keep as draft' }).click();
  await openSettings(page);
  await page.locator('.set-box-head', { hasText: 'hello@' }).click();
  const names = page.getByRole('group', { name: 'Name that others see' });
  await names.getByText('Hello', { exact: true }).click();
  await expect(names).toContainText('they see “Hello”');
  // Once somebody has chosen, the name beside the address is no choice any more.
  await expect(names.getByRole('radio')).toHaveCount(2);
  await page.locator('.set-box-head', { hasText: 'ines@' }).click();
  await expect(page.getByRole('group', { name: 'Name that others see' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to your mail' }).click({ timeout: 1000 }).catch(() => {});
  await reply(page);
  await expect(page.locator('.who-line')).toContainText('from hello@ as Hello');
  await page.keyboard.type('Yes.'); await saved(page); await send(page);
  await expect(page.locator('.message').last()).toContainText('Sent by you');
  await expect(page.locator('.message').last().locator('.message-from')).toHaveText('Hello');
});
test('a mailbox without a name offers only the one who sends, and says how to change that', async ({ page }) => {
  await open(page); await standIn(page, 'noName'); await openSettings(page);
  await page.locator('.set-box-head', { hasText: 'hello@' }).click();
  const names = page.getByRole('group', { name: 'Name that others see' });
  await expect(names).toContainText('Give the mailbox a name, and it can stand there too.');
  await expect(names.getByRole('radio')).toHaveCount(2);
});
