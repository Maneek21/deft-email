/** Asking Defty: nothing is asked without a press, one press is one question, and what a person has written stays as it is. */
import { expect, type Page } from '@playwright/test';
import { newTask } from './deft-states.ts';
import { ask, asked, NOES, panel, say } from './defty-states.ts';
import { composer, editor, reply, saved, toasts } from './hand.ts';
import { drafts, heard, isPhone, lines, open, openRow, put, row, settled, standInOnly, test, turn } from './page.ts';
import { signIn } from './signed-out-states.ts';

const field = (page: Page) => panel(page).getByLabel('What should Defty do?'), button = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });
/** What went to the server with each question. */
const questions = async (page: Page) => (await heard(page)).filter((one) => one.line.endsWith('/defty')).map((one) => one.body as { key: string; messages: string[]; want: string; answers: string | null; text: string; to: string; begun: boolean });
const of = async (page: Page, thread = 'home') => (await drafts(page)).filter((one) => one.thread === thread).map((one) => one.html);
const openNext = async (page: Page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Next thread' }).click(); else await row(page, 'lead').locator('[data-main]').click(); await expect(page.locator('.thread')).toBeVisible(); };
/** The editor covers a phone. It is put away to get to what is under it. */
const uncover = async (page: Page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Close, keep as draft' }).click(); };

test('nothing is asked before a press, and the press names what is read and where it goes', async ({ page }) => {
  await open(page, 'defty');
  const before = await drafts(page), box = await ask(page);
  await expect(box).toContainText('Defty reads these 12 messages. Their text goes to Anthropic, the AI provider of your workspace.');
  if (!isPhone(page)) await expect(field(page)).toBeFocused();
  await expect(button(page, 'Ask')).toBeDisabled();
  await field(page).fill('What does it cost?');
  // Enter begins a new line. Only a button asks.
  await field(page).press('Enter');
  expect(await asked(page)).toBe(0);
  await button(page, 'Ask').click();
  await expect(box).toContainText('Written by Defty. Check it in the mail.');
  const [one] = await questions(page);
  expect(one).toMatchObject({ want: 'ask', text: 'What does it cost?', to: 'place-1', answers: null, begun: false });
  expect(one!.messages).toHaveLength(12);
  // Closing it asks nothing again: the answer is there, and the field is free for the next question.
  await button(page, 'Close Defty').click();
  await expect(box).toHaveCount(0);
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  await expect(box).toContainText('text goes to');
  await expect(box).toContainText('Thursday at 10');
  await expect(field(page)).toHaveValue('');
  expect([await asked(page), await drafts(page)]).toEqual([1, before]);
});

test('turned on in Deft while the mail is open: whoever comes back finds the button, and may be asked again', async ({ page }) => {
  await open(page);
  await openRow(page, 'home');
  const button = page.getByRole('button', { name: 'Ask Defty' }), places = async () => (await lines(page)).filter((one) => /^GET .*\/deft\/places/.test(one.line)).length, before = await places();
  await expect(button).toHaveCount(0);
  expect(before).toBeGreaterThan(0);
  await page.evaluate(() => { (window.standIn as unknown as { options: { defty: boolean } }).options.defty = true; });
  // To go from mail to mail is no reason to ask Deft each time.
  await openNext(page);
  expect(await places()).toBe(before);
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await expect(button).toBeVisible();
  // From now on only the panel asks.
  const then = await places();
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.clock.runFor(1000);
  expect(await places()).toBe(then);
});

test('turned on in Deft while no mail is open: whoever comes back finds the button at the next one', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { (window.standIn as unknown as { options: { defty: boolean } }).options.defty = true; });
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await openRow(page, 'home');
  await expect(page.getByRole('button', { name: 'Ask Defty' })).toBeVisible();
});

test('turned on in Deft while somebody stays in the list: a minute after the page has asked, the first mail that is opened looks for it', async ({ page }) => {
  // What a mail needs comes late to this page, and only then begins to run.
  let letGo = () => {};
  const late = new Promise<void>((go) => { letGo = go; });
  await page.route(/\/(allow|look|cards|links|Thread|Overlays)-[^/]*\.js/, async (route) => { await late; await route.continue(); });
  await open(page);
  await page.evaluate(() => { (window.standIn as unknown as { options: { defty: boolean } }).options.defty = true; });
  await page.clock.runFor(61_000);
  letGo();
  await openRow(page, 'home');
  await expect(page.getByRole('button', { name: 'Ask Defty' })).toBeVisible();
});

test('turned off and on again while the panel is open: what it said is gone when it is offered again', async ({ page }) => {
  const turn = (on: boolean) => page.evaluate((on) => { (window.standIn as unknown as { options: { defty: boolean } }).options.defty = on; }, on), look = () => page.evaluate(() => dispatchEvent(new Event('focus')));
  await open(page, 'defty');
  await ask(page);
  await turn(false);
  await say(page, { no: { ...NOES.off } });
  await button(page, 'What was agreed?').click();
  await expect(panel(page)).toContainText('Defty can not be asked right now.');
  await expect(panel(page).getByRole('alert')).toContainText(NOES.off.text);
  await turn(true); await look();
  await expect(panel(page)).toContainText('text goes to Anthropic');
  await expect(panel(page).getByRole('alert')).toHaveCount(0);
  // Any other no stays until the next press.
  await say(page, { no: { ...NOES.refused } });
  await button(page, 'What was agreed?').click();
  await expect(panel(page).getByRole('alert')).toContainText(NOES.refused.text);
  await look();
  await page.clock.runFor(1000);
  await expect(panel(page).getByRole('alert')).toContainText(NOES.refused.text);
});

test('what comes under a pointer that rests after a press says nothing by itself', async ({ page }) => {
  test.skip(isPhone(page), 'A finger does not rest.');
  await open(page, 'defty');
  await openRow(page, 'home');
  // A draft of Defty opens where the button of the panel was, with buttons of its own. Here one comes where nothing was.
  const here = (await page.locator('.place-title').first().boundingBox())!, x = Math.round(here.x + 30), y = Math.round(here.y + here.height / 2), tip = page.locator('.tooltip');
  // What shows tips comes when the page is quiet, later on a slow computer. Without it nothing here would say anything.
  await expect(async () => { await page.mouse.move(x, y); await page.getByRole('button', { name: 'Ask Defty' }).hover(); await page.clock.runFor(2000); await expect(tip).toHaveCount(1, { timeout: 500 }); }).toPass();
  await page.mouse.move(x, y);
  await page.clock.runFor(2000);
  await expect(tip).toHaveCount(0);
  await page.mouse.click(x, y);
  await page.evaluate(([x, y]) => { const one = document.createElement('button'); one.dataset.tip = 'Leave it out'; one.setAttribute('style', `position:fixed;z-index:99;left:${x! - 20}px;top:${y! - 20}px;width:40px;height:40px`); document.body.append(one); }, [x, y]);
  await expect.poll(() => page.evaluate(() => document.querySelector('[data-tip="Leave it out"]')!.matches(':hover'))).toBe(true);
  await page.clock.runFor(2000);
  await expect(tip).toHaveCount(0);
  // Whoever points at it reads what it does.
  await page.mouse.move(x, y + 90);
  await page.mouse.move(x, y + 3);
  await page.clock.runFor(2000);
  await expect(tip).toHaveText('Leave it out');
});

test('somebody else turned it on: a minute later the next mail has the button', async ({ page }) => {
  await open(page);
  await openRow(page, 'home');
  await page.evaluate(() => { (window.standIn as unknown as { options: { defty: boolean } }).options.defty = true; });
  await page.clock.runFor(61_000);
  await openNext(page);
  await expect(page.getByRole('button', { name: 'Ask Defty' })).toBeVisible();
});

test('one message is called one, and of more than fifty the newest are read', async ({ page }) => {
  await open(page, 'defty');
  await expect(await ask(page, 'lead')).toContainText('Defty reads this message. Its text goes to Anthropic');
  await button(page, 'Close Defty').click();
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await page.evaluate(() => {
    const here = window.standIn as unknown as { threads: Map<string, { version: number; messages: { id: string; at: number }[] }>; changed(all: unknown[]): void }, held = here.threads.get('home')!, [first] = held.messages;
    held.messages.unshift(...Array.from({ length: 48 }, (_, i) => ({ ...first!, id: `older-${i}`, at: first!.at - (48 - i) * 60_000 })));
    held.version++; here.changed([held]);
  });
  const box = await ask(page);
  await expect(box).toContainText('Defty reads the newest 50 of these 60 messages.');
  await field(page).fill('About the price');
  await button(page, 'What was agreed?').click();
  await expect(box.locator('.defty-asked')).toHaveText('What was agreed? About the price');
  await expect(box).toContainText('Check it in the mail.');
  const { messages } = (await questions(page))[0]!;
  expect([messages.length, messages[0]]).toEqual([50, 'older-10']);
});

test('the end of the mail stays in sight above the panel, also when an answer makes it higher', async ({ page }) => {
  await open(page, 'defty');
  await page.evaluate(() => { window.standIn.turn('plant', 'home', `<p>${'One more line of the mail.<br>'.repeat(80)}The very last line.</p>`); });
  await openRow(page, 'home');
  const mails = page.locator('[data-thread-scroll]'), last = page.locator('.mail-frame').last().contentFrame().getByText('The very last line.'), left = () => mails.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  // Whoever has not come to the end yet is left where they read.
  await expect.poll(left).toBeGreaterThan(300);
  const from = await mails.evaluate((el) => el.scrollTop), press = () => page.getByRole('button', { name: 'Ask Defty' }).click();
  await press();
  await expect(panel(page)).toContainText('text goes to Anthropic');
  await mails.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  expect(await mails.evaluate((el) => el.scrollTop)).toBe(from);
  await button(page, 'Close Defty').click();
  await mails.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await press();
  const inSight = async () => { await expect.poll(left).toBeLessThan(8); const [line, box] = [(await last.boundingBox())!, (await panel(page).boundingBox())!]; expect(line.y + line.height).toBeLessThanOrEqual(box.y); };
  await inSight();
  const { height } = (await panel(page).boundingBox())!;
  await say(page, { says: 'One line.\nTwo lines.\nThree lines.\nFour lines.' });
  await button(page, 'What was agreed?').click();
  await expect(panel(page)).toContainText('Four lines.');
  expect((await panel(page).boundingBox())!.height).toBeGreaterThan(height);
  await inSight();
  // Whoever reads further up is left there, also when the panel was small for a while and there was less to scroll.
  await mails.evaluate((el) => { el.scrollTop -= 60; });
  await expect.poll(left).toBeGreaterThan(50);
  const top = await mails.evaluate((el) => el.scrollTop);
  await say(page, { hold: true, says: Array.from({ length: 9 }, (_, i) => `Line ${i + 1}.`).join('\n') });
  await button(page, 'What was agreed?').click();
  await expect(button(page, 'Stop')).toBeVisible();
  await mails.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await say(page, { hold: false });
  await expect(panel(page)).toContainText('Line 9.');
  expect(await mails.evaluate((el) => el.scrollTop)).toBe(top);
});

/** A mail that is much longer than the screen. */
const LONG = `<p>${'One more line of the mail.<br>'.repeat(80)}The very last line.</p>`;
const drawn = (page: Page) => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
test('the panel is there before the mail: nobody has read to the end of what is not there yet', async ({ page }) => {
  // On the page that somebody comes back to, the mail is on its way until this test lets it go.
  await page.addInitScript(() => {
    let it: { fetch: typeof fetch } | undefined;
    Object.defineProperty(window, 'standIn', { configurable: true, get: () => it, set(one: { fetch: typeof fetch }) {
      const real = one.fetch; it = one;
      if (sessionStorage.getItem('holds')) one.fetch = async (url, init) => { if (/\/threads\/home$|\/deft\/places/.test(String(url).split('?')[0]!)) await new Promise((go) => { addEventListener('let-go', go, { once: true }); }); return real(url, init); };
    } });
  });
  await open(page, 'defty&asks');
  await page.evaluate((html) => { window.standIn.turn('plant', 'home', html); }, LONG);
  await ask(page);
  // Nothing of it is kept on this device either.
  await page.evaluate(async () => { for (const { name } of await indexedDB.databases()) if (name) indexedDB.deleteDatabase(name); sessionStorage.setItem('holds', 'yes'); });
  await button(page, 'Allow in Deft').click();
  await expect(panel(page)).toContainText('Asking Deft whose AI would write.');
  await expect(page.locator('.thread .message')).toHaveCount(0);
  await page.evaluate(() => { dispatchEvent(new Event('let-go')); });
  await expect(field(page)).toBeVisible();
  await expect(page.locator('.mail-frame')).toBeVisible();
  await drawn(page);
  const mails = page.locator('[data-thread-scroll]');
  expect(await mails.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeGreaterThan(300);
  // And when an answer makes it higher.
  await say(page, { says: 'One line.\nTwo lines.\nThree lines.\nFour lines.' });
  await button(page, 'What was agreed?').click();
  await expect(panel(page)).toContainText('Four lines.');
  await drawn(page);
  expect(await mails.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeGreaterThan(300);
});

test('a reply below makes room for the panel: whoever reads a little before the end stays there', async ({ page }) => {
  await open(page, 'defty');
  await page.evaluate((html) => { window.standIn.turn('plant', 'home', html); }, LONG);
  await openRow(page, 'home');
  if (isPhone(page)) return test.skip(true, 'On a phone the editor covers the mail.');
  await reply(page);
  await editor(page).click();
  for (let i = 0; i < 24; i++) await page.keyboard.press('Enter');
  const mails = page.locator('[data-thread-scroll]');
  await mails.evaluate((el) => { el.scrollTop = el.scrollHeight - el.clientHeight - 70; });
  await drawn(page);
  const top = await mails.evaluate((el) => el.scrollTop), { height } = (await composer(page).boundingBox())!;
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  await expect(panel(page)).toContainText('text goes to Anthropic');
  await drawn(page);
  expect((await composer(page).boundingBox())!.height).toBeLessThan(height - 60);
  expect(await mails.evaluate((el) => el.scrollTop)).toBe(top);
});

test('under an answer that says what was not read, all of the buttons stay in sight', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { says: 'She wrote that the paint costs 400, and that she needs it by Friday.', notes: ['Read 12 of 40 messages.', "Some words in Ana's mail may be hidden from you. Defty read them too."] });
  await ask(page);
  await field(page).fill('What does it cost?');
  await button(page, 'Ask').click();
  await expect(panel(page)).toContainText('Read 12 of 40 messages.');
  for (const name of ['Put it into my reply', 'Copy', 'Draft a reply', 'What was agreed?', 'Ask']) await expect(button(page, name)).toBeInViewport({ ratio: 1 });
});

test('a draft stands in the editor and says who wrote it, and nothing is sent', async ({ page }) => {
  await open(page, 'defty');
  await ask(page);
  await field(page).fill('say yes');
  await button(page, 'Draft a reply').click();
  await expect(composer(page)).toContainText('Written by Defty. Read it before you send it.');
  await expect(editor(page)).toHaveText('Yes, that works for us. Shall we say Thursday at 10?');
  await expect(editor(page)).toBeFocused();
  // Whoever gets it stands there with the whole address, as with any draft of an assistant.
  await expect(composer(page)).toContainText('amara@brightwell.example');
  // Nothing more is to be said, so the panel makes room.
  await expect(panel(page)).toHaveCount(0);
  expect((await heard(page)).filter((one) => /send$/.test(one.line))).toEqual([]);
  await page.keyboard.press('End'); await page.keyboard.type(' Best,');
  await expect(composer(page)).toContainText('Written by Defty, changed by you.');
  await saved(page);
  expect(await of(page)).toHaveLength(1);
});

test('what Defty did not read is said above the draft', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { notes: ['Read 12 of 40 messages.', "Only the first part of Ana's mail was read."] });
  await ask(page);
  await button(page, 'Draft a reply').click();
  await expect(panel(page)).toContainText('Your draft is below. Nothing was sent.');
  await expect(panel(page)).toContainText("Read 12 of 40 messages.Only the first part of Ana's mail was read.");
  await expect(editor(page)).toBeVisible();
  // Both are seen at once, the panel above.
  const [above, below] = [(await panel(page).boundingBox())!, (await composer(page).boundingBox())!];
  expect(above.y + above.height).toBeLessThanOrEqual(below.y + 1);
  await button(page, 'Close Defty').click();
  await expect(panel(page)).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
});

test('a reply that is begun and not saved stays as it is, and the text goes in where the cursor stood', async ({ page }) => {
  await open(page, 'defty');
  await put(page, { slow: 400 });
  await reply(page, 'home');
  await page.keyboard.type('Dear Amara, Ines');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  if (isPhone(page)) await uncover(page);
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  // Opening it closes nothing.
  if (!isPhone(page)) await expect(editor(page)).toHaveText('Dear Amara, Ines');
  await button(page, 'Draft a reply').click();
  await expect(panel(page)).toContainText('Yes, that works for us. Shall we say Thursday at 10?');
  await expect(panel(page)).toContainText('You have a reply here already, and it stays as it is.');
  expect((await questions(page))[0]).toMatchObject({ begun: true });
  await button(page, 'Put it into my reply').click();
  await expect(panel(page)).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
  // On a phone the editor was opened anew, and there the cursor stands at the end.
  await expect(editor(page)).toHaveText(isPhone(page) ? 'Dear Amara, InesYes, that works for us. Shall we say Thursday at 10?' : 'Dear Amara, Yes, that works for us. Shall we say Thursday at 10?Ines');
  await expect(composer(page)).not.toContainText('Written by Defty');
  await put(page, { slow: 0 });
  await saved(page);
  expect(await of(page)).toHaveLength(1);
});

test('what was agreed can go into a reply that is begun, and begins one where there is none', async ({ page }) => {
  await open(page, 'defty');
  await reply(page, 'home');
  await page.keyboard.type('Dear Amara, this is what we have: ');
  await saved(page);
  if (isPhone(page)) await uncover(page);
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  await button(page, 'What was agreed?').click();
  // Nothing goes there by itself.
  await expect(panel(page)).toContainText('They agreed on Thursday at 10.');
  if (!isPhone(page)) await expect(editor(page)).toHaveText('Dear Amara, this is what we have:');
  await button(page, 'Put it into my reply').click();
  await expect(panel(page)).toHaveCount(0);
  await expect(editor(page)).toHaveText(/^Dear Amara, this is what we have:\s*They agreed on Thursday at 10\. The price is still open\.$/);
  // What stands there is what is saved, and what would go out. On a phone the editor is opened in the same moment in which the text goes in.
  await expect.poll(() => of(page)).toEqual([expect.stringMatching(/this is what we have:.*They agreed on Thursday at 10\. The price is still open\./)]);
  if (isPhone(page)) { await uncover(page); await page.getByRole('button', { name: 'Back to the list' }).click(); }
  await ask(page, 'lead');
  await field(page).fill('When do they meet?');
  await button(page, 'Ask').click();
  await button(page, 'Put it into my reply').click();
  await expect(editor(page)).toHaveText('They agreed on Thursday at 10. The price is still open.');
  await expect.poll(() => of(page, 'lead')).toEqual([expect.stringContaining('They agreed on Thursday at 10. The price is still open.')]);
});

test('a reply that is begun while Defty writes stays, and the draft of Defty goes', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { hold: true });
  await ask(page);
  await button(page, 'Draft a reply').click();
  await expect(button(page, 'Stop')).toBeVisible();
  // Not a letter is written yet, so the server knows nothing of it.
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(editor(page)).toBeFocused();
  await expect(button(page, 'Stop')).toBeVisible();
  await say(page, { hold: false });
  await expect(panel(page)).toContainText('You have a reply here already');
  await expect(editor(page)).toHaveText('');
  await expect(composer(page)).not.toContainText('Written by Defty');
  await expect.poll(() => of(page)).toEqual([]);
});

test('an answer that comes while the person has a card open closes nothing', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { hold: true });
  await ask(page);
  await button(page, 'Draft a reply').click();
  await expect(button(page, 'Stop')).toBeVisible();
  await newTask(page);
  const title = page.getByRole('dialog').getByRole('textbox').first();
  await title.fill('Call the printer');
  await say(page, { hold: false });
  await expect.poll(() => of(page)).toHaveLength(1);
  await page.waitForTimeout(300);
  await expect(title).toHaveValue('Call the printer');
  await expect(title).toBeFocused();
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Throw it away' }).click();
  await expect(panel(page)).toContainText('Your draft is below. Nothing was sent.');
  await expect(composer(page)).toHaveCount(0);
  await page.getByRole('button', { name: isPhone(page) ? 'Go on' : 'Go on with your reply' }).click();
  await expect(editor(page)).toHaveText('Yes, that works for us. Shall we say Thursday at 10?');
});

test('an answer that comes while the settings are open closes nothing, and the panel says where the draft is', async ({ page }) => {
  await open(page, 'defty');
  // A line in the mail that leads to the settings, on a phone too.
  await turn(page, 'rulesHere');
  await page.evaluate(() => {
    const here = window.standIn as unknown as { threads: Map<string, { version: number; ruled: object }>; changed(all: unknown[]): void }, held = here.threads.get('home')!;
    held.ruled = { rules: ['rule-1', 'rule-2'], did: { place: 'out' }, was: {} }; held.version++; here.changed([held]);
  });
  await ask(page);
  await field(page).fill('say yes');
  await say(page, { hold: true });
  await button(page, 'Draft a reply').click();
  await expect(button(page, 'Stop')).toBeVisible();
  await page.getByRole('button', { name: 'Change the rules' }).click();
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await say(page, { hold: false });
  await expect.poll(() => of(page)).toHaveLength(1);
  await expect(settings).toBeVisible();
  await expect(composer(page)).toHaveCount(0);
  await page.getByRole('button', { name: isPhone(page) ? 'Back to your mail' : 'Close the settings' }).click();
  await expect(panel(page)).toContainText('Your draft is below. Nothing was sent.');
  await expect(field(page)).toHaveValue('say yes');
  await expect(isPhone(page) ? panel(page) : field(page)).toBeFocused();
  await expect(composer(page)).toHaveCount(0);
  expect([await asked(page), await page.evaluate(() => window.standIn.defty.cut)]).toEqual([1, 0]);
  await page.getByRole('button', { name: isPhone(page) ? 'Go on' : 'Go on with your reply' }).click();
  await expect(editor(page)).toHaveText('Yes, that works for us. Shall we say Thursday at 10?');
});

test('an answer that comes while the person writes a note leaves the note its keyboard', async ({ page }) => {
  test.skip(isPhone(page), 'the note is on a page of its own there');
  await open(page, 'defty');
  await say(page, { hold: true });
  await ask(page);
  await button(page, 'Draft a reply').click();
  await expect(button(page, 'Stop')).toBeVisible();
  const note = page.getByRole('textbox', { name: 'Private note' });
  await note.click();
  await page.keyboard.type('He always');
  await say(page, { hold: false });
  await expect(panel(page)).toContainText('Your draft is below. Nothing was sent.');
  await page.keyboard.type(' pays late.');
  await expect(note).toHaveValue('He always pays late.');
  await expect(composer(page)).toHaveCount(0);
});

test('Stop, closing the panel and going to another mail end the question, and nothing comes of it', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { hold: true });
  const cut = () => page.evaluate(() => window.standIn.defty.cut);
  await ask(page);
  await field(page).fill('say yes');
  await button(page, 'Draft a reply').click();
  await button(page, 'Stop').click();
  await expect(button(page, 'Draft a reply')).toBeEnabled();
  await expect(field(page)).toHaveValue('say yes');
  await expect(field(page)).toBeFocused();
  await expect.poll(cut).toBe(1);
  await button(page, 'Draft a reply').click();
  await button(page, 'Close Defty').click();
  await expect.poll(cut).toBe(2);
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  // Nobody has answered it, so it stands there still.
  await expect(field(page)).toHaveValue('say yes');
  await button(page, 'What was agreed?').click();
  await expect.poll(() => asked(page)).toBe(3);
  if (isPhone(page)) await page.getByRole('button', { name: 'Next thread' }).click(); else await row(page, 'lead').locator('[data-main]').click();
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(cut).toBe(3);
  await say(page, { hold: false });
  // Three presses were three questions, and each had a key of its own.
  expect(new Set((await questions(page)).map((one) => one.key)).size).toBe(3);
  expect([await asked(page), await of(page)]).toEqual([3, []]);
});

test('a page that is loaded anew in the middle asks nothing by itself', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { hold: true });
  await ask(page);
  await button(page, 'What was agreed?').click();
  await expect(button(page, 'Stop')).toBeVisible();
  await page.reload();
  await expect(page.locator('.row[data-row], .thread').first()).toBeVisible();
  await page.clock.runFor(10_000);
  expect([await asked(page), await panel(page).count()]).toEqual([0, 0]);
});

for (const [name, no] of Object.entries(NOES)) test(`a no in words: ${name}`, async ({ page }) => {
  await open(page, 'defty');
  await say(page, { no: { ...no } });
  await ask(page);
  await button(page, 'What was agreed?').click();
  const said = panel(page).getByRole('alert');
  await expect(said).toContainText(`${no.text} ${name === 'day' ? 'You can ask again tomorrow, 12:00 AM.' : no.fix}`);
  // Nobody but the person asks again.
  await page.clock.runFor(5000);
  expect(await asked(page)).toBe(1);
  if (name !== 'lost') { await expect(said.getByRole('button')).toHaveCount(0); return; }
  await said.getByRole('button', { name: 'Ask again' }).click();
  await expect(panel(page)).toContainText('Check it in the mail.');
  const [first, second] = await questions(page);
  expect([first!.want, first!.key === second!.key]).toEqual([second!.want, false]);
});

test('a line that breaks while Defty writes is a lost answer, and without one nothing can be pressed', async ({ page, quiet }) => {
  await open(page, 'defty');
  await say(page, { hold: true });
  await ask(page);
  await button(page, 'What was agreed?').click();
  await expect(button(page, 'Stop')).toBeVisible();
  await turn(page, 'offline', true);
  await say(page, { hold: false });
  await expect(panel(page).getByRole('alert')).toContainText('The answer was lost, and it may have cost something. Ask again?');
  // The browser has a line, so it is the server that is away. The list says the same.
  if (!isPhone(page)) await expect(page.locator('.notice', { hasText: 'Email does not answer.' })).toBeVisible();
  await expect(panel(page)).toContainText('Email does not answer right now. Defty can be asked when it does.');
  for (const name of ['Draft a reply', 'What was agreed?', 'Ask again']) await expect(button(page, name)).toBeDisabled();
  await turn(page, 'offline', false);
  await page.clock.runFor(20_000);
  await expect(button(page, 'Ask again')).toBeEnabled();
  // The line is back, and still nobody has asked.
  expect(await asked(page)).toBe(1);
  quiet.length = 0;
});

test('a device without a line says so in the panel', async ({ page, quiet }) => {
  await open(page, 'defty');
  await ask(page);
  await page.context().setOffline(true);
  await turn(page, 'offline', true);
  await expect(panel(page)).toContainText('You are offline. Defty needs a connection.');
  await expect(button(page, 'Draft a reply')).toBeDisabled();
  quiet.length = 0;
});

test('another provider than the one that stood there: the new name is shown, and only a press asks again', async ({ page }) => {
  await open(page, 'defty');
  await ask(page);
  await say(page, { place: { provider: 'OpenAI', to: 'place-2' } });
  await button(page, 'What was agreed?').click();
  await expect(panel(page).getByRole('alert')).toContainText('Your workspace has changed its AI provider, so nothing was sent to it.');
  await expect(panel(page)).toContainText('Their text goes to OpenAI, the AI provider of your workspace.');
  expect(await asked(page)).toBe(1);
  await button(page, 'Ask again').click();
  await expect(panel(page)).toContainText('Check it in the mail.');
  expect((await questions(page)).map((one) => one.to)).toEqual(['place-1', 'place-2']);
});

test('a reply that is begun while Defty writes stays, and so does a draft of Defty that somebody has gone on with on another device', async ({ page }) => {
  await open(page, 'defty');
  // The draft is told before the answer to the question is here, and is changed elsewhere in between.
  await page.evaluate(() => {
    const here = window.standIn as unknown as { drafts: Map<string, { id: string; writtenBy: string | null }>; fetch: typeof fetch }, real = here.fetch;
    here.fetch = async (url, init) => {
      const answer = await real(url, init);
      if (/\/defty$/.test(String(url))) { const one = [...here.drafts.values()].find((it) => it.writtenBy === 'Defty')!; window.standIn.turn('changeDraft', one.id, '<div>Thursday at 11, please.</div>'); await new Promise((go) => setTimeout(go, 100)); }
      return answer;
    };
  });
  await say(page, { hold: true });
  await ask(page);
  await button(page, 'Draft a reply').click();
  await expect(button(page, 'Stop')).toBeVisible();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(editor(page)).toBeFocused();
  await say(page, { hold: false });
  await expect(panel(page)).toContainText('You have a reply here already');
  await page.clock.runFor(5000);
  // Beside their own, which is saved by now.
  expect(await of(page)).toContain('<div>Thursday at 11, please.</div>');
});

test('the permission comes first: Deft is asked for it before anything can be typed, and the panel is there again after it', async ({ page }) => {
  await open(page, 'defty&asks');
  await ask(page);
  await expect(panel(page)).toContainText('To ask Defty, Email needs one more permission from Deft.');
  await expect(field(page)).toHaveCount(0);
  await expect(button(page, 'Draft a reply')).toHaveCount(0);
  await button(page, 'Allow in Deft').click();
  // The made-up Deft sends back at once.
  await expect(page.getByRole('heading', { name: 'Homepage, round 3' })).toBeVisible();
  await expect(field(page)).toBeVisible();
  if (!isPhone(page)) await expect(field(page)).toBeFocused();
  await expect(panel(page)).not.toContainText('one more permission');
  // Nothing was asked by coming back.
  expect(await questions(page)).toEqual([]);
  await button(page, 'Draft a reply').click();
  await expect(composer(page)).toContainText('Written by Defty.');
});

test('taken back in Deft while the panel stands open: it is asked for once more, and what was typed is there again', async ({ page }) => {
  await open(page, 'defty');
  await ask(page);
  await field(page).fill('say yes');
  await page.evaluate(() => { (window.standIn as unknown as { options: { asks: boolean } }).options.asks = true; });
  await button(page, 'Draft a reply').click();
  await expect(button(page, 'Allow in Deft')).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await expect(panel(page)).toBeFocused();
  // The page goes to Deft and comes back. That alone asks Defty nothing.
  await button(page, 'Allow in Deft').click();
  await expect(field(page)).toHaveValue('say yes');
  await expect(button(page, 'Allow in Deft')).toHaveCount(0);
  expect(await of(page)).toEqual([]);
  await button(page, 'Draft a reply').click();
  await expect(composer(page)).toContainText('Written by Defty.');
});

test('as long as nobody knows that the permission is there, nothing can be typed', async ({ page }) => {
  // On the page that somebody comes back to, what Deft offers is on its way until this test lets it go.
  await page.addInitScript(() => {
    let it: { fetch: typeof fetch } | undefined;
    Object.defineProperty(window, 'standIn', { configurable: true, get: () => it, set(one: { fetch: typeof fetch }) {
      const real = one.fetch; it = one;
      if (sessionStorage.getItem('holds')) one.fetch = async (url, init) => { if (/\/deft\/places/.test(String(url))) await new Promise((go) => { addEventListener('let-go', go, { once: true }); }); return real(url, init); };
    } });
  });
  await open(page, 'defty&asks');
  await ask(page);
  // Switched off in Deft before it was given, and on again.
  const turnTo = (on: boolean) => page.evaluate((on) => { (window.standIn as unknown as { options: { defty: boolean } }).options.defty = on; dispatchEvent(new Event('focus')); }, on);
  await turnTo(false);
  await expect(panel(page)).toContainText('Defty can not be asked right now.');
  await expect(field(page)).toHaveCount(0);
  await turnTo(true);
  await page.evaluate(() => { sessionStorage.setItem('holds', 'yes'); });
  await button(page, 'Allow in Deft').click();
  await expect(panel(page)).toContainText('Asking Deft whose AI would write.');
  await expect(field(page)).toHaveCount(0);
  await page.evaluate(() => { dispatchEvent(new Event('let-go')); });
  await expect(field(page)).toBeVisible();
  if (!isPhone(page)) await expect(field(page)).toBeFocused();
});

test('newer mail of our own below the one that is answered is named', async ({ page }) => {
  await open(page, 'defty');
  await page.evaluate(() => {
    const here = window.standIn as unknown as { threads: Map<string, { version: number; messages: { id: string; at: number; mine: boolean; from: object }[] }>; changed(all: unknown[]): void }, held = here.threads.get('home')!, last = held.messages.at(-1)!;
    held.messages.push({ ...last, id: 'ours', at: last.at + 60_000, mine: true, from: { name: 'Ines Marlow', email: 'ines@saltmarsh.example' } });
    held.version++; here.changed([held]);
  });
  await ask(page);
  await expect(panel(page)).toContainText("A reply answers Amara's mail of yesterday, 4:42 PM. Newer mail stands below that one.");
  await button(page, 'Draft a reply').click();
  await expect(panel(page)).toContainText("It answers Amara's mail of yesterday, 4:42 PM. Newer mail stands below that one.");
  // Once is enough.
  await expect(panel(page)).not.toContainText('A reply answers');
  expect((await questions(page))[0]!.answers).not.toBe('ours');
});

test('the mail that is answered is read also when fifty of our own came after it', async ({ page }) => {
  await open(page, 'defty');
  const last = await page.evaluate(() => {
    const here = window.standIn as unknown as { threads: Map<string, { version: number; messages: { id: string; at: number; mine: boolean }[] }>; changed(all: unknown[]): void }, held = here.threads.get('home')!, last = held.messages.at(-1)!;
    held.messages.push(...Array.from({ length: 52 }, (_, i) => ({ ...last, id: `ours-${i}`, at: last.at + (i + 1) * 1000, mine: true })));
    held.version++; here.changed([held]);
    return last.id;
  });
  await ask(page);
  await button(page, 'Draft a reply').click();
  await expect(composer(page)).toBeVisible();
  const { messages, answers } = (await questions(page))[0]!;
  expect([messages.length, messages[0], answers, messages.at(-1)]).toEqual([50, last, last, 'ours-51']);
  // A question that is no reply answers nothing, and the newest fifty are the newest fifty.
  await uncover(page);
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  await button(page, 'What was agreed?').click();
  await expect(panel(page)).toContainText('Check it in the mail.');
  const { messages: newest } = (await questions(page))[1]!;
  expect([newest.length, newest.includes(last), newest.at(-1)]).toEqual([50, false, 'ours-51']);
});

test('mail that Defty did not read: the text comes without a draft, and begins one only when it is pressed', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { newer: 'Ana' });
  await ask(page);
  await button(page, 'Draft a reply').click();
  await expect(panel(page)).toContainText("Defty did not read Ana's latest mail. Look at it before you use this.");
  await expect(composer(page)).toHaveCount(0);
  expect(await of(page)).toEqual([]);
  await button(page, 'Put it into my reply').click();
  await expect(editor(page)).toHaveText('Yes, that works for us. Shall we say Thursday at 10?');
  await expect(composer(page)).not.toContainText('Written by Defty');
});

test('an answer is there again after the panel was closed, also by mistake, and is asked for once', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { says: 'Three samples, by Friday.' });
  const answer = panel(page).getByText('Three samples, by Friday.'), again = () => page.getByRole('button', { name: 'Ask Defty' }).click();
  await ask(page);
  await field(page).fill('Which samples?');
  await button(page, 'Ask').click();
  await expect(answer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await again();
  await expect(answer).toBeVisible();
  await expect(panel(page).locator('.defty-asked')).toHaveText('Which samples?');
  // It belongs to this mail, and not to the next one.
  await openNext(page);
  await again();
  await expect(field(page)).toBeVisible();
  await expect(panel(page).locator('.defty-says')).toHaveCount(0);
  if (isPhone(page)) await page.getByRole('button', { name: 'Previous thread' }).click(); else await row(page, 'home').locator('[data-main]').click();
  await expect(page.locator('.thread')).toBeVisible();
  await again();
  await expect(answer).toBeVisible();
  expect(await asked(page)).toBe(1);
  // Another message has come: what was said before may not be true any more.
  await page.keyboard.press('Escape');
  await turn(page, 'arriveOn', 'home', 'Make it five samples.');
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('Make it five samples.')).toBeVisible();
  await again();
  await expect(field(page)).toBeVisible();
  await expect(panel(page).locator('.defty-says')).toHaveCount(0);
});

test('an answer that stood there before the newest message had come goes when it comes', async ({ page }) => {
  standInOnly(page, 'a message that is slow to come');
  await open(page, 'defty'); await say(page, { says: 'Three samples, by Friday.' });
  const answer = panel(page).getByText('Three samples, by Friday.');
  await ask(page); await button(page, 'What was agreed?').click();
  await expect(answer).toBeVisible();
  await page.keyboard.press('Escape');
  // Reading it is a press too, and what is fetched after that must be over.
  await expect.poll(async () => (await lines(page)).some((one) => /\/actions$/.test(one.line))).toBe(true); await settled(page);
  // However often it is asked for.
  await page.evaluate(() => { const { standIn } = window, real = standIn.fetch; let come!: () => void; const comes = new Promise<void>((go) => { come = go; }); standIn.fetch = async (url, init) => { if (/\/threads\/home$/.test(String(url))) { Object.assign(window, { come }); await comes; } return real(url, init); }; });
  await turn(page, 'arriveOn', 'home', 'Make it five samples.');
  await page.waitForFunction(() => 'come' in window);
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  await expect(answer).toBeVisible();
  await page.evaluate(() => { (window as unknown as { come(): void }).come(); });
  await expect(answer).toHaveCount(0);
  await expect(field(page)).toBeVisible();
});

test('an answer goes with the sign-in, and when it was put into a reply', async ({ page }) => {
  await open(page, 'defty');
  await say(page, { newer: 'Ana', says: 'Friday is fine.' });
  await ask(page);
  await button(page, 'What was agreed?').click();
  await expect(panel(page).getByText('Friday is fine.')).toBeVisible();
  await button(page, 'Put it into my reply').click();
  await expect(editor(page)).toContainText('Friday is fine.');
  await uncover(page);
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  await expect(field(page)).toBeVisible();
  await expect(panel(page).locator('.defty-says')).toHaveCount(0);
  await button(page, 'What was agreed?').click();
  await expect(panel(page).getByText('Friday is fine.')).toBeVisible();
  await turn(page, 'signOutAll', 'ended');
  await expect(page.getByRole('button', { name: /Sign in with Deft/ })).toBeVisible();
  await signIn(page);
  await openRow(page, 'home');
  await page.getByRole('button', { name: 'Ask Defty' }).click();
  await expect(field(page)).toBeVisible();
  await expect(panel(page).locator('.defty-says')).toHaveCount(0);
});

test('the text can be copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, 'defty');
  await say(page, { newer: 'Ana', says: 'One line.\n\nAnother.' });
  await ask(page);
  await button(page, 'Draft a reply').click();
  await button(page, 'Copy').click();
  await expect(button(page, 'Copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('One line.\n\nAnother.');
  await expect(toasts(page)).toBeEmpty();
});

test('who may only read a mailbox asks what was agreed, and is offered no reply', async ({ page }) => {
  await open(page, 'defty');
  await turn(page, 'may', 'ines', 'read');
  await ask(page);
  await expect(button(page, 'What was agreed?')).toBeEnabled();
  await expect(button(page, 'Draft a reply')).toHaveCount(0);
  await button(page, 'What was agreed?').click();
  await expect(panel(page)).toContainText('Check it in the mail.');
  await expect(button(page, 'Put it into my reply')).toHaveCount(0);
  await expect(button(page, 'Copy')).toBeVisible();
});

test('D opens it, Escape closes it, and Tab and Enter ask', async ({ page }) => {
  test.skip(isPhone(page), 'Keys are for a computer.');
  await open(page, 'defty');
  await openRow(page, 'home');
  await page.keyboard.press('d');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('What is open?');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  await expect(button(page, 'Ask')).toBeFocused();
  await say(page, { hold: true });
  await page.keyboard.press('Enter');
  await expect(button(page, 'Stop')).toBeFocused();
  await say(page, { hold: false });
  await expect(panel(page)).toContainText('Check it in the mail.');
  await expect(panel(page).locator('.defty-text')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press('r');
  await expect(editor(page)).toBeFocused();
  // With a reply open it opens over the commands, and Escape in it leaves the reply alone.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Ask Defty');
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
});
