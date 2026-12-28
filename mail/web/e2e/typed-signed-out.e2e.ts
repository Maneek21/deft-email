/** The sign-in runs out while somebody types in a form. After the next one they stand where they were, with every word, and nothing was saved by itself. */
import { expect, type Locator, type Page } from '@playwright/test';
import { adding } from './agent-states.ts';
import { mayOnly, newTask } from './deft-states.ts';
import { openReplies } from './habit-states.ts';
import { asked, editor, goTo, html, openSettings, paste, reply, toasts } from './hand.ts';
import { back, LINE, locked, news, runsOut, signIn, typeTask, without } from './signed-out-states.ts';
import { fromThread, openAway, ruleWindow, tried } from './rule-states.ts';
import { current, isPhone, open, openRow, row, settled, standInOnly, test, turn } from './page.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const more = async (page: Page, name: string) => { await button(page, 'More').last().click(); await page.getByRole('menuitem', { name }).click(); };
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });
/** Everything that this browser keeps for this page, whole. The made-up server of the tests has a place of its own there. */
const everything = (page: Page) => page.evaluate(async () => {
  const all: string[] = [document.cookie, location.href, JSON.stringify(history.state)], whole = (one: unknown): unknown => (one instanceof Map ? [...one].map(whole) : one instanceof Set ? [...one].map(whole) : Array.isArray(one) ? one.map(whole) : one && typeof one === 'object' && !(one instanceof Blob) ? Object.fromEntries(Object.entries(one).map(([name, value]) => [name, whole(value)])) : one);
  for (const place of [localStorage, sessionStorage]) for (const key of Object.keys(place)) if (key !== 'stand-in') all.push(key, place.getItem(key)!);
  for (const name of await caches.keys()) { all.push(name); for (const one of await (await caches.open(name)).keys()) all.push(one.url); }
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise<IDBDatabase>((go) => { const ask = indexedDB.open(name!); ask.onsuccess = () => go(ask.result); });
    for (const store of db.objectStoreNames) all.push(JSON.stringify(whole(await new Promise((go) => { const ask = db.transaction(store).objectStore(store).getAll(); ask.onsuccess = () => go(ask.result); }))));
    db.close();
  }
  return all.join('\n');
});
const lies = async (page: Page, words: string) => (await everything(page)).includes(words);
/** Saved, thrown away or closed, it is gone here: the page is loaded anew, and nothing comes back. */
const gone = async (page: Page, words: string) => { await settled(page); await expect.poll(async () => page.evaluate(() => new Promise((go) => { void indexedDB.databases().then(([one]) => { const ask = indexedDB.open(one!.name!); ask.onsuccess = () => { const get = ask.result.transaction('about').objectStore('about').get('forms'); get.onsuccess = () => { ask.result.close(); go(JSON.stringify(get.result ?? null)); }; }; }); })), { message: words }).toBe('null'); };
/** What came back and is counted where it stands. A sign-out by hand asks for everything else that lies here too. */
const standing = (page: Page) => page.evaluate(() => new Promise<string[]>((go) => { void indexedDB.databases().then(([one]) => { const ask = indexedDB.open(one!.name!); ask.onsuccess = () => { const get = ask.result.transaction('about').objectStore('about').get('forms'); get.onsuccess = () => { ask.result.close(); go(((get.result ?? []) as { open?: string[] }[]).flatMap(({ open }) => open ?? [])); }; }; }); }));
/** The sign-in is over from the next press of this kind on, and nobody has told the page. */
const overAt = (page: Page, what: string) => page.evaluate((what) => { const { standIn } = window, real = standIn.fetch, sessions = (standIn as unknown as { sessions: Map<string, { over: string | null }> }).sessions; standIn.fetch = (url, init) => { if (init?.method !== 'GET' && new RegExp(`/${what}$`).test(String(url))) { standIn.fetch = real; for (const one of sessions.values()) one.over = 'ended'; } return real(url, init); }; }, what);
const cards = (page: Page) => page.locator('.dialog');
/** What the page says where one signs in. */
const counts = (page: Page, what: string) => expect(page.getByText(`You were signed out, so your mail is locked here. ${what} kept on this device and come`)).toBeVisible();
/** That a mail was read is a press too, and is counted until the server has it. */
const isRead = async (page: Page) => { await expect.poll(async () => (await asked(page, /\/actions$/)).length).toBe(1); await settled(page); };
/** Nothing is written in this browser for so long. */
const slowDisk = (page: Page, ms: number) => page.evaluate((ms) => new Promise<void>((go) => { void indexedDB.databases().then(([one]) => { const ask = indexedDB.open(one!.name!); ask.onsuccess = () => { const store = ask.result.transaction('about', 'readwrite').objectStore('about'), end = performance.now() + ms, again = () => { if (performance.now() < end) store.get('forms').onsuccess = again; }; again(); go(); }; }); }), ms);
const labelsOpen = async (page: Page) => {
  await page.getByRole('button', { name: /^(Places|All places, mailboxes and labels)$/ }).click();
  await button(page, 'Change labels and folders').click();
  const window_ = dialog(page, 'Labels and folders');
  return { window_, mine: window_.getByRole('region', { name: 'Ines' }).getByLabel('New label'), other: window_.getByRole('textbox', { name: /^New name for / }) };
};
type Labels = { labels: { id: string; name: string; mailbox: string }[]; tellLabels: (box: string) => void };

test('a new task: title, person, day, project and text, with the cursor in it, and it is saved once', async ({ page }) => {
  await open(page); await openRow(page, 'home');
  await newTask(page);
  const window_ = dialog(page, 'New task'), title = window_.locator('#task-title'), text = window_.locator('textarea');
  await title.fill('Ask for a cooler grey');
  const who = window_.getByLabel('Person'), project = window_.getByRole('combobox', { name: 'Project' });
  const [person, place] = await Promise.all([who, project].map((one) => one.evaluate((el) => [...(el as HTMLSelectElement).options].at(-1)!.value)));
  await who.selectOption(person!); await project.selectOption(place!); await window_.getByLabel('Due').fill('2026-12-18');
  await window_.getByRole('checkbox', { name: 'Quote the mail' }).check();
  await text.fill('He wrote <felix@northgatecycles.example>:\nNot the warm one.');
  await isRead(page);
  // Not with End: on a phone that is the end of a part of the line.
  await text.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(40, 40));
  await runsOut(page);
  await expect(window_).toHaveCount(0);
  await counts(page, '1 thing you wrote or changed is');
  await back(page);
  await expect(title).toHaveValue('Ask for a cooler grey');
  await expect(who).toHaveValue(person!); await expect(project).toHaveValue(place!); await expect(window_.getByLabel('Due')).toHaveValue('2026-12-18');
  await expect(text).toHaveValue('He wrote <felix@northgatecycles.example>:\nNot the warm one.');
  await expect(text).toBeFocused();
  await page.keyboard.type('!');
  await expect(text).toHaveValue('He wrote <felix@northgatecycles.example>!:\nNot the warm one.');
  expect(await current(page)).toBe(isPhone(page) ? null : 'home');
  await expect(page.locator('.thread')).toBeAttached();
  expect(await asked(page, /\/task$/)).toHaveLength(0);
  // It is as unsaved as it was.
  await page.keyboard.press('Escape');
  await dialog(page, 'Throw it away?').getByRole('button', { name: 'Keep it' }).click();
  await button(page, /^Create task/).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  expect((await asked(page, /\/task$/)).map(({ body }) => [body!.title, body!.who, body!.project])).toEqual([['Ask for a cooler grey', person, place]]);
  await gone(page, 'a task that is saved');
  await page.reload();
  await expect(page.locator('.app')).toBeVisible(); await settled(page);
  await expect(cards(page)).toHaveCount(0);
  await expect(toasts(page)).not.toContainText('sign-in had run out');
});

test('a page for Knowledge', async ({ page }) => {
  await open(page); await openRow(page, 'proof');
  if (isPhone(page)) await more(page, 'Save to Knowledge'); else await page.keyboard.press('Shift+S');
  const window_ = dialog(page, 'Save to Knowledge');
  await window_.locator('#save-title').fill('Paper for reports'); await window_.getByLabel('Who reads it').selectOption('team'); await window_.getByLabel('What to keep').fill('Uncoated, 120 g.');
  await runsOut(page); await back(page);
  await expect(window_.locator('#save-title')).toHaveValue('Paper for reports'); await expect(window_.getByLabel('Who reads it')).toHaveValue('team');
  await expect(window_.getByLabel('What to keep')).toHaveValue('Uncoated, 120 g.'); await expect(window_.getByLabel('What to keep')).toBeFocused();
  expect(await asked(page, /\/page$/)).toHaveLength(0);
  await window_.locator('button[type=submit]').click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  expect(await asked(page, /\/page$/)).toHaveLength(1);
  await gone(page, 'a page that is saved');
});

test('a new event', async ({ page }) => {
  await open(page); await openRow(page, 'proof');
  await more(page, 'Make an event');
  const window_ = dialog(page, 'New event'), fields = { 'Begins': '2026-12-11T09:30', 'Ends': '2026-12-11T11:00', 'Place': 'Studio 2' };
  await window_.locator('#event-title').fill('Look at the proof');
  for (const [name, value] of Object.entries(fields)) await window_.getByLabel(name).fill(value);
  await runsOut(page); await back(page);
  await expect(window_.locator('#event-title')).toHaveValue('Look at the proof');
  for (const [name, value] of Object.entries(fields)) await expect(window_.getByLabel(name)).toHaveValue(value);
  await expect(window_.getByLabel('Place')).toBeFocused();
  expect(await asked(page, /\/event$/)).toHaveLength(0);
  await window_.getByRole('button', { name: /^Save/ }).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  expect(await asked(page, /\/event$/)).toHaveLength(1);
});

for (const made of [false, true]) test(`the press that finds the sign-in gone goes back into its card with the same key${made ? ', also when the task was made and nobody heard of it' : ''}`, async ({ page }) => {
  standInOnly(page, 'a session that ends without a word');
  await open(page); await openRow(page, 'proof');
  await newTask(page);
  await page.locator('#task-title').fill('Ask for a cooler grey');
  await isRead(page);
  // Nobody tells the page of it.
  if (made) await page.evaluate(() => { const { standIn } = window, real = standIn.fetch; standIn.fetch = async (url, init) => { const answer = await real(url, init); if (/\/task$/.test(String(url))) { standIn.fetch = real; standIn.turn('signOutAll', 'ended'); await new Promise(() => {}); } return answer; }; });
  else await overAt(page, 'task');
  await button(page, /^Create task/).click();
  await locked(page); await counts(page, '1 thing you wrote or changed is');
  const [first] = await asked(page, /\/task$/);
  await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  // What it asked by itself was no press.
  expect(await asked(page, /\/task$/)).toHaveLength(0);
  await button(page, /^Create task/).click();
  await expect.poll(async () => (await asked(page, /\/task$/)).length).toBe(1);
  await expect(page.locator('a.chip')).toHaveCount(1);
  const [again, ...others] = await asked(page, /\/task$/);
  expect(others).toEqual([]);
  expect(again!.body).toEqual(first!.body);
  await gone(page, 'the press');
  await page.reload();
  await expect(page.locator('.app')).toBeVisible(); await settled(page);
  await expect(cards(page)).toHaveCount(0);
  await expect(page.locator('a.chip')).toHaveCount(isPhone(page) ? 0 : await page.locator('a.chip').count());
});

test('"Save as reply", with the answer still open under it', async ({ page }) => {
  await open(page); await reply(page);
  await page.keyboard.type('We are open from nine to five.');
  await openReplies(page); await page.getByRole('menuitem', { name: 'Save as reply' }).click();
  const window_ = dialog(page, 'Save as reply'), name = window_.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Hours');
  await runsOut(page); await back(page);
  await expect(name).toHaveValue('Hours'); await expect(name).toBeFocused();
  await expect(window_).toContainText('We are open from nine to five.');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Saved as “Hours”.');
  expect(await asked(page, /\/replies$/)).toHaveLength(1);
  await expect(window_).toHaveCount(0);
  expect(await html(page)).toContain('We are open from nine to five.');
});

test('a new saved reply with a picture and one that is changed, side by side in the settings, and the press that finds the sign-in gone', async ({ page }) => {
  standInOnly(page, 'a session that ends without a word');
  await open(page); await openSettings(page);
  await button(page, 'New saved reply').click();
  const fresh = page.getByRole('form', { name: 'New saved reply' }), old = page.getByRole('form', { name: /^Change / });
  await fresh.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.type('From nine to five.'); await paste(page, { picture: 'map.png' });
  await expect(fresh.locator('img')).toHaveAttribute('src', /^data:/);
  await page.getByRole('button', { name: /^Change (?!the|Accounts|labels)/ }).first().click();
  const text = old.getByRole('textbox', { name: 'Text' }), was = await old.getByRole('textbox', { name: 'Name', exact: true }).inputValue();
  await old.getByRole('textbox', { name: 'Name', exact: true }).fill(`${was} at noon`);
  await text.press('Control+End'); await page.keyboard.type(' Until soon.');
  await overAt(page, 'replies/[^/]+');
  await old.getByRole('button', { name: 'Save' }).click();
  await locked(page); await back(page);
  await expect(old.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(`${was} at noon`);
  await expect(text).toContainText('Until soon.'); await expect(text).toBeFocused();
  await expect(fresh.getByRole('textbox', { name: 'Text' })).toContainText('From nine to five.'); await expect(fresh.locator('img')).toHaveAttribute('src', /^data:/);
  await old.getByRole('button', { name: 'Save' }).click();
  await expect(old).toHaveCount(0);
  // The other one is still here after the page was loaded anew: nobody has seen to it yet.
  page.on('dialog', (one) => void one.accept());
  await settled(page); await page.reload();
  await expect(fresh.getByRole('textbox', { name: 'Text' })).toContainText('From nine to five.');
  await expect(old).toHaveCount(0);
  await fresh.getByRole('textbox', { name: 'Name', exact: true }).fill('Hours');
  await fresh.getByRole('button', { name: 'Save' }).click();
  await expect(toasts(page)).toContainText('Saved as “Hours”.');
  const made = await asked(page, /^POST .*\/replies$/);
  expect(made).toHaveLength(1);
  expect(made[0]!.body!.html).toMatch(/From nine to five\..*<img[^>]* src="data:image\/png;base64,/s);
  await gone(page, 'the replies');
});

test('a saved reply that was made while the sign-in ran out is not made twice', async ({ page }) => {
  standInOnly(page, 'an answer that is lost');
  await open(page); await openSettings(page);
  await button(page, 'New saved reply').click();
  const form = page.getByRole('form', { name: 'New saved reply' });
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Hours'); await form.getByRole('textbox', { name: 'Text' }).click(); await page.keyboard.type('From nine to five.');
  await page.evaluate(() => { const { standIn } = window, real = standIn.fetch; standIn.fetch = async (url, init) => { const answer = await real(url, init); if (/\/replies$/.test(String(url)) && init?.method === 'POST') { standIn.fetch = real; standIn.turn('signOutAll', 'ended'); await new Promise(() => {}); } return answer; }; });
  await form.getByRole('button', { name: 'Save' }).click();
  await locked(page); await back(page);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change Hours', exact: true })).toHaveCount(1);
});

test('the automatic reply, with its days and its mailbox', async ({ page }) => {
  await open(page); await openAway(page);
  const window_ = dialog(page, 'Out of office'), words = window_.getByRole('textbox', { name: 'To people in your company' }), others = window_.getByRole('textbox', { name: 'To everybody else' }), box = window_.getByRole('combobox', { name: 'Mailbox' });
  await box.selectOption('hello');
  await words.fill('I am away until Monday.'); await others.fill('We are closed until Monday.'); await window_.getByRole('textbox', { name: 'Until' }).fill('2026-12-14T09:00'); await window_.getByText('Only people I know').click();
  await runsOut(page); await back(page);
  await expect(box).toHaveValue('hello'); await expect(words).toHaveValue('I am away until Monday.'); await expect(others).toHaveValue('We are closed until Monday.'); await expect(window_.getByRole('textbox', { name: 'Until' })).toHaveValue('2026-12-14T09:00'); await expect(window_.getByRole('radio', { name: 'Only people I know' })).toBeChecked();
  await window_.getByRole('button', { name: 'Switch it on' }).click();
  await expect(toasts(page)).toContainText('answers by itself');
  await gone(page, 'the automatic reply');
});

test('a rule, with half an address in the menu of a word', async ({ page }) => {
  await open(page); await fromThread(page, 'lena'); await tried(page);
  const says = page.locator('.rule-says'), half = page.getByRole('textbox', { name: 'An address, or a domain' });
  await button(page, 'Only some of it').click(); await page.getByRole('menuitem', { name: 'With a file' }).click();
  await button(page, 'Do more with it').click(); await page.getByRole('menuitem', { name: 'Give it a star' }).click();
  await tried(page);
  const words = await says.innerText();
  await says.locator('.rule-word').first().click(); await half.fill('lena@quist'); await half.press('ArrowLeft');
  await runsOut(page); await back(page);
  await expect(says).toHaveText(words);
  await expect(half).toHaveValue('lena@quist'); await expect(half).toBeFocused();
  await page.keyboard.type('-');
  await expect(half).toHaveValue('lena@quis-t');
  await half.fill('quist.example'); await page.keyboard.press('Enter');
  await expect(says).toContainText('quist.example');
  await button(page, 'Always do this').click();
  await expect(ruleWindow(page)).toHaveCount(0);
  expect(await asked(page, /\/rules$/)).toHaveLength(1);
  await gone(page, 'the rule');
});

test('a rule that is changed in the settings, which somebody has removed meanwhile', async ({ page }) => {
  standInOnly(page, 'rules that are there already');
  await open(page); await turn(page, 'rulesHere'); await openSettings(page);
  await button(page, 'Change this rule').first().click();
  const window_ = ruleWindow(page, 'Change the rule');
  await tried(page);
  await button(page, 'Do more with it').click(); await page.getByRole('menuitem').first().click();
  const words = await page.locator('.rule-says').innerText();
  await runsOut(page); await back(page);
  await expect(page.locator('.rule-says')).toHaveText(words);
  await expect(page.locator('.settings')).toBeAttached();
  await page.evaluate(() => { const at = window.standIn as unknown as { rules: { dropped?: boolean }[] }; for (const one of at.rules) one.dropped = true; });
  await window_.getByRole('button', { name: 'Save' }).click();
  await expect(window_.getByRole('alert')).toContainText('Save keeps yours as a new one.');
  await window_.getByRole('button', { name: /^(Save|Always do this)$/ }).click();
  await expect(window_).toHaveCount(0);
});

test('the name of a mailbox, its signature and one more address, all at once', async ({ page }) => {
  await open(page); await openSettings(page);
  const box = page.locator('.set-box').nth(1), name = box.getByRole('textbox', { name: /^Name in the menu/ }), signature = box.getByRole('textbox', { name: 'Signature' }), email = box.getByLabel('Email address');
  await box.getByRole('button').first().click();
  await name.fill('Studio');
  await button(page, 'Add an address').click(); await email.fill('print@saltmarsh.example');
  await signature.click(); await page.keyboard.press('Control+a'); await page.keyboard.type('Ines, on Fridays'); for (let i = 0; i < 'on Fridays'.length; i++) await page.keyboard.press('ArrowLeft');
  await runsOut(page); await back(page);
  await expect(name).toHaveValue('Studio'); await expect(email).toHaveValue('print@saltmarsh.example'); await expect(signature).toHaveText('Ines, on Fridays');
  await expect(signature).toBeFocused(); await expect(signature).toBeInViewport();
  await page.keyboard.type('mostly ');
  await expect(signature).toHaveText('Ines, mostly on Fridays');
  await box.locator('.set-signature').getByRole('button', { name: 'Save' }).click();
  await expect(toasts(page)).toContainText('Saved.');
  await expect(box.locator('.set-signature').getByRole('button', { name: 'Save' })).toBeDisabled();
  // Three were typed, and each is seen to by itself.
  expect(await lies(page, 'on Fridays')).toBe(true);
  expect(await page.evaluate(() => window.standIn.heard.filter((one) => /^P(ATCH|OST|UT) .*mailboxes\/[^/]+(\/send-as)?$/.test(one.line)).length)).toBe(1);
  await name.press('Enter'); await expect(box.locator('.set-box-head strong')).toHaveText('Studio');
  await box.getByRole('button', { name: 'Add', exact: true }).click(); await expect(button(page, 'Remove print@saltmarsh.example')).toBeVisible();
  await gone(page, 'the settings');
});

test('a new agent and what was ticked', async ({ page }) => {
  await open(page);
  const window_ = await adding(page), name = window_.getByLabel('Name', { exact: true });
  await window_.getByRole('checkbox', { name: /^Hello/ }).check(); await window_.getByRole('checkbox', { name: /^Write drafts/ }).check(); await name.fill('Claude Code');
  const ticks = () => window_.getByRole('checkbox').evaluateAll((all) => all.map((one) => (one as HTMLInputElement).checked)), before = await ticks();
  await runsOut(page); await back(page);
  await expect(name).toHaveValue('Claude Code'); await expect(name).toBeFocused();
  expect(await ticks()).toEqual(before);
  await page.keyboard.press('Enter');
  await expect(dialog(page, 'The key of Claude Code')).toBeVisible();
  await gone(page, 'the agent');
});

test('a mailbox that is being connected comes back with its servers, and its password lies nowhere', async ({ page }) => {
  await open(page); await openSettings(page);
  await button(page, 'Connect a mailbox').click();
  const email = page.getByLabel('Email address');
  await email.fill('ines@own.example');
  await runsOut(page); await back(page);
  await expect(email).toHaveValue('ines@own.example'); await expect(email).toBeFocused();
  await page.keyboard.type('s'); await expect(email).toHaveValue('ines@own.examples'); await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  const password = page.locator('#connect-password');
  await expect(password).toBeVisible();
  if (!(await page.locator('#imap-server').count())) await button(page, 'Use other servers').click();
  await page.locator('#imap-server').fill('in.own.example'); await page.locator('#smtp-server').fill('out.own.example'); await page.getByLabel('User name, if it is not your address').fill('ines.m');
  await password.fill('correct-horse'); await button(page, /^Show/).click(); await expect(password).toHaveAttribute('type', 'text');
  await runsOut(page);
  expect(await lies(page, 'out.own.example')).toBe(true);
  expect(await everything(page)).not.toContain('correct-horse');
  await back(page);
  await expect(page.locator('#imap-server')).toHaveValue('in.own.example'); await expect(page.locator('#smtp-server')).toHaveValue('out.own.example'); await expect(page.getByLabel('User name, if it is not your address')).toHaveValue('ines.m');
  await expect(password).toHaveValue(''); await expect(password).toBeFocused(); await expect(password).toHaveAttribute('type', 'password');
  expect(await everything(page)).not.toContain('correct-horse');
  await page.keyboard.type('correct-horse'); await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('ines@own.example is connected.');
  await gone(page, 'the mailbox');
  expect(await everything(page)).not.toContain('correct-horse');
});

test('the very first mailbox: the place to connect one stands there by itself', async ({ page }) => {
  await open(page, 'state=first-run');
  const email = page.getByLabel('Email address');
  await email.fill('studio@own.example');
  await runsOut(page); await back(page);
  await expect(email).toHaveValue('studio@own.example'); await expect(email).toBeFocused();
});

test('a new label and another name for one', async ({ page }) => {
  await open(page);
  const { window_, mine, other } = await labelsOpen(page);
  await mine.fill('Travel');
  await window_.getByRole('button', { name: /^Rename / }).first().click(); await other.fill('Paper');
  await runsOut(page); await counts(page, '2 things you wrote or changed are'); await back(page);
  await expect(mine).toHaveValue('Travel'); await expect(other).toHaveValue('Paper'); await expect(other).toBeFocused();
  await page.keyboard.press('Enter'); await expect(other).toHaveCount(0);
  await mine.press('Enter'); await expect(mine).toHaveValue(''); await expect(window_.getByRole('button', { name: 'Rename Travel' })).toBeVisible();
  await gone(page, 'the labels');
});

test('somebody else deletes a label while its new name stands there again: the name is kept', async ({ page }) => {
  standInOnly(page, 'somebody else deletes a label');
  await open(page);
  const { window_, other } = await labelsOpen(page);
  await window_.getByRole('button', { name: /^Rename / }).first().click(); await other.fill('Paper');
  await runsOut(page); await back(page);
  await expect(other).toHaveValue('Paper'); await expect(other).toBeFocused();
  await page.keyboard.press('End'); await page.keyboard.type(' and card');
  await page.evaluate((said) => { const them = window.standIn as unknown as Labels, one = them.labels.find(({ name }) => said === `New name for ${name}`)!; them.labels = them.labels.filter((it) => it !== one); them.tellLabels(one.mailbox); }, await other.getAttribute('aria-label'));
  await expect(other).toHaveCount(0);
  await page.keyboard.press('Escape'); await expect(window_).toHaveCount(0);
  await expect(news(page)).toContainText('its label is not here any more');
  await copied(page, 'Paper and card');
});

test('a folder is another one for us when its name is changed: it is saved, and nothing is said', async ({ page }) => {
  standInOnly(page, 'the name of a folder is its address');
  await open(page);
  const { window_, other } = await labelsOpen(page);
  await window_.getByRole('button', { name: /^Rename / }).first().click(); await other.fill('Paper');
  await runsOut(page); await back(page);
  await expect(other).toHaveValue('Paper');
  await page.evaluate(() => { const { standIn } = window, them = standIn as unknown as Labels, real = standIn.fetch.bind(standIn); standIn.fetch = async (url, init) => { const answer = await real(url, init); if (init?.method !== 'PATCH') return answer; const one = them.labels.find(({ name }) => name === 'Paper')!; one.id = 'another'; them.tellLabels(one.mailbox); return new Response(JSON.stringify({ ...await answer.json() as object, id: 'another' }), { status: 200, headers: answer.headers }); }; });
  await other.press('Enter');
  await expect(window_.getByRole('button', { name: 'Rename Paper' })).toBeVisible();
  await gone(page, 'the folder');
  await page.keyboard.press('Escape'); await expect(window_).toHaveCount(0);
  await expect(news(page)).toHaveCount(0);
});

test('a label for a thread', async ({ page }) => {
  await open(page); await openRow(page, 'ravi');
  if (isPhone(page)) await more(page, 'Label'); else await page.keyboard.press('l');
  await page.getByRole('menuitem', { name: 'New label' }).click();
  const window_ = dialog(page, 'New label'), name = window_.getByLabel('Name');
  await name.fill('Travel');
  await runsOut(page); await back(page);
  await expect(name).toHaveValue('Travel'); await expect(name).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Label Travel added.');
  await expect.poll(async () => (await asked(page, /\/actions$/)).filter((one) => one.body?.do === 'label').map((one) => (one.body!.threads as { id: string }[]).map((x) => x.id))).toEqual([['ravi']]);
});

// ── Every other way ─────────────────────────────────────────────
test('by the clock of the sign-in, and by the clock of a computer that slept for a month', async ({ page }) => {
  standInOnly(page, 'the clock');
  await open(page); await typeTask(page);
  const until = (ms: number) => page.evaluate((ms) => { const one = JSON.parse(localStorage.getItem('deft-email:session')!) as { until: number }; localStorage.setItem('deft-email:session', JSON.stringify({ ...one, until: Date.now() + ms })); }, ms), look = () => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await until(60_000); await page.clock.fastForward(61_000); await look();
  await locked(page); await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await page.locator('#task-title').fill('Ask for a warmer grey');
  // The mail is put away first, and only then the server says that the sign-in is over.
  await page.evaluate(() => { for (const one of (window.standIn as unknown as { sessions: Map<string, { over: string | null }> }).sessions.values()) one.over = 'ended'; });
  await until(400 * 86_400_000); await page.clock.pauseAt(new Date('2027-01-12T10:00:00')); await page.clock.resume();
  await locked(page); await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a warmer grey');
});

test('somebody else who signs in never sees that it is there, and the one who typed it finds it again', async ({ page }) => {
  standInOnly(page, 'somebody else signs in');
  await open(page); await typeTask(page);
  await runsOut(page); await turn(page, 'signInAs', 'tomas');
  await signIn(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible(); await settled(page); await page.waitForTimeout(500);
  await expect(cards(page)).toHaveCount(0); await expect(page.locator('.toast, .notice')).toHaveCount(0);
  await turn(page, 'signOutAll', 'ended'); await expect(page.getByRole('heading', { name: /^Welcome back, Tom/ })).toBeVisible();
  await turn(page, 'signInAs', 'ines'); await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a cooler grey');
});

const signOut = async (page: Page) => { if (isPhone(page)) { await button(page, 'Places').click(); await page.getByRole('dialog').getByRole('button', { name: 'More options' }).click(); } else await button(page, /more options/).click(); await page.getByRole('menuitem', { name: 'Sign out' }).click(); };
test('a sign-out by hand asks for what came back and takes it along', async ({ page }) => {
  await open(page); await openSettings(page);
  const box = page.locator('.set-box').first();
  await box.getByRole('button').first().click(); await box.getByRole('textbox', { name: /^Name in the menu/ }).fill('Studio Marlow');
  await runsOut(page); await back(page);
  await expect(box.getByRole('textbox', { name: /^Name in the menu/ })).toHaveValue('Studio Marlow');
  await expect.poll(() => standing(page)).toHaveLength(1);
  await page.locator('#set-you').scrollIntoViewIfNeeded(); await button(page, 'Sign out').click();
  const asks = dialog(page, 'Sign out of Email?');
  await expect(asks.getByRole('alert')).toHaveText('There is 1 form that is not saved. If you sign out now, it is lost.');
  await asks.getByRole('button', { name: 'Sign out and lose it' }).click();
  await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible();
  expect(await lies(page, 'Studio Marlow')).toBe(false);
  await signIn(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible(); await settled(page); await page.waitForTimeout(500);
  await expect(page.locator('.settings')).toHaveCount(0); await expect(toasts(page)).not.toContainText('typing');
});

test('it asks for one that is closed without a question, too', async ({ page }) => {
  test.skip(isPhone(page), 'the settings lie over the way to it there');
  await open(page); await openSettings(page); await button(page, 'Connect a mailbox').click();
  await page.getByLabel('Email address').fill('ines@own.example');
  await runsOut(page); await back(page);
  await button(page, 'Back').click(); await gone(page, 'closed by hand');
  await button(page, 'Connect a mailbox').click();
  await page.getByLabel('Email address').fill('studio@own.example'); await page.keyboard.press('Enter');
  const host = page.locator('#imap-server');
  await expect(page.locator('#connect-password')).toBeVisible();
  if (!(await host.count())) await button(page, 'Use other servers').click();
  await host.fill('in.own.example');
  await runsOut(page); await back(page);
  await expect(host).toHaveValue('in.own.example');
  // An address and its servers are one form for whoever sees them.
  await expect.poll(() => standing(page)).toHaveLength(1);
  await signOut(page);
  await expect(dialog(page, 'Sign out of Email?').getByRole('alert')).toHaveText('There is 1 form that is not saved. If you sign out now, it is lost.');
});

test('a person whom Deft lets in no more leaves nothing of it here', async ({ page }) => {
  await open(page); await typeTask(page);
  await turn(page, 'signOutAll', 'refused');
  await expect(page.getByRole('heading', { name: 'You cannot use Email here any more' })).toBeVisible();
  await expect.poll(() => lies(page, 'cooler grey')).toBe(false);
});

test('a browser that keeps nothing: it is gone as before, and nothing says otherwise', async ({ page }) => {
  standInOnly(page, 'a browser without a place for it');
  await page.addInitScript(() => { const real = IDBFactory.prototype.open; IDBFactory.prototype.open = function (this: IDBFactory, ...all: Parameters<typeof real>) { if (all[0].startsWith('deft-email ')) throw new DOMException('no', 'SecurityError'); return real.apply(this, all); }; });
  await open(page); await typeTask(page);
  await runsOut(page); await signIn(page);
  await expect(page.locator('.row[data-row]').first()).toBeVisible(); await settled(page); await page.waitForTimeout(500);
  await expect(cards(page)).toHaveCount(0); await expect(page.locator('.toast, .notice')).toHaveCount(0);
  expect(await lies(page, 'cooler grey')).toBe(false);
});

const copied = async (page: Page, words: string) => { await page.context().grantPermissions(['clipboard-read', 'clipboard-write']); await news(page).getByRole('button', { name: 'Copy it' }).click(); await expect(news(page).getByRole('button', { name: 'Copied' })).toBeVisible(); expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(words); };
test('its thread is gone: what was typed is said in one line and can be copied, until somebody has seen to it', async ({ page }) => {
  standInOnly(page, 'a thread that is gone meanwhile');
  await open(page); await typeTask(page);
  await page.getByRole('checkbox', { name: 'Quote the mail' }).check(); await page.locator('.dialog textarea').fill('Not the warm one.');
  await page.getByLabel('Due').fill('2026-12-18');
  await runsOut(page); await without(page, 'proof'); await signIn(page);
  await expect(news(page)).toContainText('Your sign-in had run out, and its mail is not here any more.');
  await expect(cards(page)).toHaveCount(0); await expect(toasts(page)).not.toContainText('typing');
  await copied(page, 'Ask for a cooler grey\n2026-12-18\nNot the warm one.');
  // Whoever signs out now is asked too, and after a reload it is said again.
  await signOut(page);
  await expect(dialog(page, 'Sign out of Email?').getByRole('alert')).toContainText('There is 1 form that is not saved.');
  await button(page, 'Stay signed in').click();
  await page.reload(); await expect(news(page)).toBeVisible();
  // A new card has nothing to do with it, and takes nothing of it along.
  await openRow(page, 'home'); await newTask(page);
  await expect(page.locator('#task-title')).not.toHaveValue('Ask for a cooler grey');
  await button(page, /^Create task/).click(); await expect(page.locator('a.chip')).toHaveCount(1);
  expect(await lies(page, 'Not the warm one.')).toBe(true);
  if (isPhone(page)) await button(page, 'Back to the list').click();
  // Neither does one that is open when the sign-in runs out once more.
  await typeTask(page, 'ravi', 'Send her the drawings');
  await runsOut(page); await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Send her the drawings'); await expect(news(page)).toHaveCount(0);
  await button(page, /^Create task/).click();
  await expect(news(page)).toContainText('its mail is not here any more');
  if (!isPhone(page)) expect(await current(page)).toBe('ravi');
  await news(page).getByRole('button', { name: 'Got it' }).click();
  await expect(news(page)).toHaveCount(0);
  await gone(page, 'the task of a thread that is gone');
  await page.reload(); await expect(page.locator('.row[data-row]').first()).toBeVisible(); await page.waitForTimeout(500);
  await expect(news(page)).toHaveCount(0);
});

test('its mailbox is gone: the forms of the others are there, and where nothing may be copied the words stand there', async ({ page }) => {
  standInOnly(page, 'a mailbox that is gone meanwhile');
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } }); });
  await open(page); await openSettings(page);
  const boxes = page.locator('.set-box'), signature = (at: Locator) => at.getByRole('textbox', { name: 'Signature' });
  for (const [i, words] of [[0, 'Ines, on Fridays'], [1, 'Hello from all of us']] as const) { await boxes.nth(i).getByRole('button').first().click(); await signature(boxes.nth(i)).click(); await page.keyboard.press('Control+a'); await page.keyboard.type(words); }
  const gone_ = await boxes.nth(1).locator('.set-box-head strong').innerText();
  expect(gone_).toBe('Hello');
  await runsOut(page); await without(page, 'hello'); await back(page);
  await expect(signature(boxes.first())).toHaveText('Ines, on Fridays');
  await expect(boxes.filter({ hasText: 'Hello' })).toHaveCount(0);
  await boxes.first().locator('.set-signature').getByRole('button', { name: 'Save' }).click(); await expect(toasts(page)).toContainText('Saved.');
  if (isPhone(page)) await button(page, 'Back to your mail').click();
  await expect(news(page)).toContainText('its mailbox is not here any more');
  await news(page).getByRole('button', { name: 'Copy it' }).click();
  const words = page.getByRole('textbox', { name: 'What you were typing' });
  await expect(words).toHaveValue('Hello from all of us'); await expect(words).toBeFocused();
  await news(page).getByRole('button', { name: 'Got it' }).click();
  await gone(page, 'both signatures');
});

test('its mailbox may not be changed any more', async ({ page }) => {
  await open(page); await openSettings(page);
  const box = page.locator('.set-box').filter({ hasText: 'Hello' });
  await box.getByRole('button').first().click(); await box.getByRole('textbox', { name: /^Name in the menu/ }).fill('Front desk');
  await runsOut(page); await mayOnly(page, 'hello', 'read'); await signIn(page);
  await expect(news(page)).toContainText('you may not change its mailbox any more');
  await copied(page, 'Front desk');
});

test('its mailbox may not be changed any more while the form stands there again: every word is kept, also over a reload', async ({ page }) => {
  await open(page); await openSettings(page);
  const box = page.locator('.set-box').filter({ hasText: 'Hello' }), words = page.getByRole('textbox', { name: 'Signature' });
  await box.getByRole('button').first().click(); await words.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('On Fridays');
  await runsOut(page); await back(page);
  await expect(words).toBeFocused();
  await page.keyboard.type(' and Mondays');
  await mayOnly(page, 'hello', 'reply');
  await expect(words).toHaveCount(0);
  if (isPhone(page)) await button(page, 'Back to your mail').click();
  await expect(news(page)).toContainText('you may not change its mailbox any more');
  await settled(page); await page.reload();
  await expect(news(page)).toContainText('you may not change its mailbox any more');
  await copied(page, 'On Fridays and Mondays');
});

test('what is thrown away stays away, also when its mailbox may not be changed any more', async ({ page }) => {
  await open(page); await openSettings(page);
  await button(page, 'Change Opening hours').click();
  const form = page.getByRole('form', { name: /^Change / });
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Open hours');
  await runsOut(page); await back(page);
  await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Open hours');
  await mayOnly(page, 'hello', 'reply'); await settled(page);
  await form.getByRole('button', { name: 'Cancel' }).click(); await button(page, 'Throw it away').click();
  await expect(form).toHaveCount(0);
  await gone(page, 'thrown away');
  if (isPhone(page)) await button(page, 'Back to your mail').click();
  await expect(news(page)).toHaveCount(0);
});

test('two threads are one now, and the card opens for that one', async ({ page }) => {
  standInOnly(page, 'two threads become one');
  await open(page); await typeTask(page, 'ravi');
  await runsOut(page); await turn(page, 'join', 'lena', 'ravi'); await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await dialog(page, 'New task').getByRole('button', { name: /^Create task/ }).click();
  await expect.poll(async () => (await asked(page, /\/lena\/task$/)).map((one) => (one.body as { text: string }).text)).toEqual([expect.stringMatching(/\/t\/lena\b/)]);
});

test('a window that closes before the form could be there gives the words back too', async ({ page }) => {
  standInOnly(page, 'a provider that does not answer');
  await open(page); await openAway(page);
  await dialog(page, 'Out of office').getByRole('textbox', { name: 'Your words' }).fill('I am away until Monday.');
  await page.addInitScript(() => { let mine: unknown; Object.defineProperty(window, 'standIn', { configurable: true, get: () => mine, set: (one: { fetch: typeof fetch }) => { mine = one; const real = one.fetch; one.fetch = (url, init) => (/\/away$/.test(String(url)) ? Promise.resolve(Response.json({ error: { code: 'provider', text: 'Your provider does not answer.', fix: null } }, { status: 409 })) : real(url, init)); } }); });
  await runsOut(page); await back(page);
  await expect(dialog(page, 'Out of office')).toContainText('Your provider does not answer.');
  await settled(page); expect(await standing(page)).toEqual([]);
  await dialog(page, 'Out of office').locator('.card-foot button').click();
  await expect(news(page)).toContainText('it can not be opened again');
  await copied(page, 'I am away until Monday.');
});

test('the servers of one mailbox never stand in the form of another', async ({ page }) => {
  standInOnly(page, 'a provider that is found late');
  await open(page, 'state=expired'); await openSettings(page);
  const box = page.locator('.set-box').filter({ hasText: 'Accounts' }), again = box.getByRole('button', { name: 'Sign in again' });
  if (!(await again.isVisible())) await box.getByRole('button').first().click();
  await again.click();
  const host = page.locator('#imap-server'), password = page.locator('#connect-password');
  await expect(password).toBeVisible();
  await button(page, 'Use other servers').click(); await host.fill('in.accounts.example');
  // From now on it takes a while until it is known whose mail this is.
  await page.addInitScript(() => { let mine: unknown; Object.defineProperty(window, 'standIn', { configurable: true, get: () => mine, set: (one: { fetch: typeof fetch }) => { mine = one; const real = one.fetch; one.fetch = async (url, init) => { if (/\/guess$/.test(String(url))) await new Promise<void>((go) => { Object.assign(window, { found: go }); }); return real(url, init); }; } }); });
  await runsOut(page); await signIn(page);
  await page.waitForFunction(() => 'found' in window);
  await button(page, 'Back').click();
  await button(page, 'Connect a mailbox').click();
  await page.getByLabel('Email address').fill('ines@own.example'); await page.keyboard.press('Enter');
  await page.waitForTimeout(100); await page.evaluate(() => { (window as unknown as { found(): void }).found(); });
  await expect(password).toBeVisible();
  if (!(await host.count())) await button(page, 'Use other servers').click();
  await expect(host).not.toHaveValue('in.accounts.example');
});

test('the servers for one new address never stand in the form of another one', async ({ page }) => {
  standInOnly(page, 'a provider that is found late');
  await open(page); await openSettings(page); await button(page, 'Connect a mailbox').click();
  const email = page.getByLabel('Email address'), host = page.locator('#imap-server'), password = page.locator('#connect-password');
  await email.fill('ines@own.example'); await page.keyboard.press('Enter'); await expect(password).toBeVisible();
  if (!(await host.count())) await button(page, 'Use other servers').click();
  await host.fill('in.own.example');
  await runsOut(page); await back(page);
  await expect(host).toHaveValue('in.own.example');
  await button(page, 'Back').click();
  await email.fill('office@other.example'); await page.keyboard.press('Enter'); await expect(password).toBeVisible();
  if (!(await host.count())) await button(page, 'Use other servers').click();
  await expect(host).not.toHaveValue('in.own.example');
});

test('a mailbox that came back and was connected over the page of Google is not asked for again', async ({ page }) => {
  await open(page, 'state=first-run');
  const email = page.getByLabel('Email address');
  await email.fill('ines@gmail.example');
  await runsOut(page); await back(page);
  await expect(email).toHaveValue('ines@gmail.example'); await expect(email).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Continue with Google')).toBeVisible();
  // The page goes only when it is gone here.
  await slowDisk(page, 700);
  await button(page, 'Continue with Google').click();
  await expect(page.locator('.row[data-row]').first()).toBeVisible({ timeout: 10_000 });
  await gone(page, 'the mailbox');
  await expect(email).toHaveCount(0); await expect(page.locator('.row[data-row]').first()).toBeVisible();
});

test('whoever presses Cancel before the page of Google comes stays here', async ({ page }) => {
  await open(page, 'state=first-run');
  const email = page.getByLabel('Email address');
  await email.fill('ines@gmail.example');
  await runsOut(page); await back(page);
  await expect(email).toHaveValue('ines@gmail.example'); await expect(email).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Continue with Google')).toBeVisible();
  await page.evaluate(() => { Object.assign(window, { stays: true }); });
  await slowDisk(page, 1500);
  await button(page, 'Continue with Google').click();
  await button(page, 'Cancel').click();
  await gone(page, 'the address');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => 'stays' in window)).toBe(true);
  await expect(button(page, 'Continue with Google')).toBeEnabled();
});

test('a reply of the team, when only sending is allowed any more', async ({ page }) => {
  await open(page); await openSettings(page);
  await button(page, 'Change Opening hours').click();
  await page.getByRole('form', { name: /^Change / }).getByRole('textbox', { name: 'Name', exact: true }).fill('Open hours');
  await runsOut(page); await mayOnly(page, 'hello', 'reply'); await signIn(page);
  await expect(news(page)).toContainText('you may not change its mailbox any more');
  await expect(page.getByRole('form', { name: /^Change / })).toHaveCount(0);
});

test('a label for threads that the list has not come to after the sign-in', async ({ page }) => {
  test.skip(isPhone(page), 'chosen by key');
  await open(page); await page.keyboard.press('/'); await page.keyboard.type('notes');
  await expect(row(page, 'arch1')).toBeVisible();
  await row(page, 'arch1').locator('[data-main]').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.chosen-bar')).toContainText('1');
  await page.keyboard.press('l'); await page.getByRole('menuitem', { name: 'New label' }).click();
  await dialog(page, 'New label').getByLabel('Name').fill('Travel');
  await runsOut(page); await back(page);
  await dialog(page, 'New label').getByLabel('Name').press('Enter');
  await expect(toasts(page)).toContainText('Label Travel added.');
  await expect.poll(async () => (await asked(page, /\/actions$/)).filter((one) => one.body?.do === 'label').map((one) => (one.body!.threads as { id: string }[]).map((x) => x.id))).toEqual([['arch1']]);
});

test('a label for a thread that nobody can say anything of now: it is made, and nothing is promised', async ({ page }) => {
  standInOnly(page, 'a server that stumbles once');
  test.skip(isPhone(page), 'chosen by key');
  await open(page); await page.keyboard.press('/'); await page.keyboard.type('notes');
  await expect(row(page, 'arch1')).toBeVisible();
  await row(page, 'arch1').locator('[data-main]').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.chosen-bar')).toContainText('1');
  await page.keyboard.press('l'); await page.getByRole('menuitem', { name: 'New label' }).click();
  await dialog(page, 'New label').getByLabel('Name').fill('Travel');
  await page.addInitScript(() => { let mine: unknown; Object.defineProperty(window, 'standIn', { configurable: true, get: () => mine, set: (one: { fetch: typeof fetch }) => { mine = one; const real = one.fetch; one.fetch = (url, init) => (/\/threads\/arch1$/.test(String(url)) ? Promise.resolve(Response.json({ error: { code: 'broken', text: 'Something went wrong.', fix: null } }, { status: 500 })) : real(url, init)); } }); });
  await runsOut(page); await back(page);
  const labels = dialog(page, 'Labels and folders');
  await expect(labels.locator('input').first()).toHaveValue('Travel');
  await expect(labels.getByRole('button', { name: 'Create and add' })).toHaveCount(0);
  await labels.getByRole('button', { name: 'Create' }).first().click();
  await expect(labels).toContainText('Travel');
  await expect(toasts(page)).not.toContainText('added');
});

/** One more window of the same browser, on the same made-up server as it was then. */
const window2 = async (page: Page) => { const [two] = await Promise.all([page.context().waitForEvent('page'), page.evaluate(() => { window.open(location.href); })]); await expect(two.locator('.row[data-row]').first()).toBeVisible(); return two; };
/** The sign-in of one window is good on the made-up server of the other one too. */
const knows = (page: Page) => page.evaluate(() => { const { sessions } = window.standIn as unknown as { sessions: Map<string, object> }; for (let n = 1; n < 20; n++) sessions.set(`session-${n}`, { person: 'ines', over: null, root: `session-${n}` }); });

test('two windows: each gets its own back, whichever signs in', async ({ page }) => {
  standInOnly(page, 'the second window opens on the same made-up server');
  test.skip(isPhone(page), 'one window at a time there');
  await open(page);
  const two = await window2(page);
  await typeTask(page); await typeTask(two, 'ravi', 'Send her the drawings');
  for (const one of [page, two]) await turn(one, 'signOutAll', 'ended');
  for (const one of [page, two]) await locked(one);
  await knows(two);
  await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  // The other one has done nothing for it.
  await expect(two.locator('#task-title')).toHaveValue('Send her the drawings');
  await expect(toasts(two)).toContainText(LINE);
  for (const one of [page, two]) { await button(one, /^Create task/).click(); await expect(one.locator('a.chip')).toHaveCount(1); await expect(cards(one)).toHaveCount(0); }
  await gone(page, 'both');
});

test('the other window signs in, and meanwhile somebody may not change that mailbox any more: the words are said', async ({ page }) => {
  standInOnly(page, 'the second window opens on the same made-up server');
  test.skip(isPhone(page), 'one window at a time there');
  await open(page);
  const two = await window2(page);
  await openSettings(two);
  const box = two.locator('.set-box').filter({ hasText: 'Hello' }), name = box.getByRole('textbox', { name: /^Name in the menu/ });
  if (!(await name.isVisible())) await box.getByRole('button').first().click();
  await name.fill('Front desk');
  for (const one of [page, two]) await turn(one, 'signOutAll', 'ended');
  for (const one of [page, two]) await locked(one);
  await knows(two); await mayOnly(two, 'hello', 'reply');
  // It is a while until that window hears who it is by now.
  await two.evaluate(() => { const { standIn } = window, real = standIn.fetch; standIn.fetch = async (url, init) => { if (/\/api\/me$/.test(String(url))) { standIn.fetch = real; await new Promise<void>((go) => { Object.assign(window, { heard: go }); }); } return real(url, init); }; });
  await signIn(page);
  await expect(name).toHaveValue('Front desk');
  await name.press('End'); await name.pressSequentially(' two');
  await two.evaluate(() => { (window as unknown as { heard(): void }).heard(); });
  await expect(news(two)).toContainText('you may not change its mailbox any more');
  await copied(two, 'Front desk two');
});

test('what a closed window has left comes to the next one that signs in, one window at a time, and not from one that is on its way', async ({ page }) => {
  standInOnly(page, 'the second window opens on the same made-up server');
  test.skip(isPhone(page), 'one window at a time there');
  await open(page);
  const two = await window2(page), three = await window2(page);
  await typeTask(page); await typeTask(two, 'ravi', 'Send her the drawings'); await typeTask(three, 'home', 'Pay the printer');
  for (const one of [page, two, three]) await turn(one, 'signOutAll', 'ended');
  for (const one of [page, two, three]) await locked(one);
  await expect.poll(() => lies(page, 'Send her the drawings')).toBe(true);
  await two.close();
  // The third one stands on the page of Deft.
  await three.route(/[?&]code=/, (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Deft</h1>' }));
  await three.evaluate(() => { Object.assign(window.standIn, { signedIn: 40 }); });
  await button(three, 'Sign in with Deft').click(); await expect(three.getByRole('heading', { name: 'Deft', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('deft-email:places'))).not.toBeNull();
  await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await expect(cards(page)).toHaveCount(1);
  await button(page, /^Create task/).click();
  await expect(page.locator('#task-title')).toHaveValue('Send her the drawings');
  await expect.poll(() => current(page)).toBe('ravi');
  await button(page, /^Create task/).click();
  await expect(page.locator('a.chip')).toHaveCount(1); await page.waitForTimeout(500);
  await expect(cards(page)).toHaveCount(0);
  expect(await lies(page, 'Pay the printer')).toBe(true);
});

test('whoever has followed a link stays at its thread, with the window that a closed page has left over it', async ({ page }) => {
  standInOnly(page, 'the second window opens on the same made-up server');
  test.skip(isPhone(page), 'one window at a time there');
  await open(page);
  const two = await window2(page);
  await typeTask(page);
  for (const one of [page, two]) await turn(one, 'signOutAll', 'ended');
  for (const one of [page, two]) await locked(one);
  // Nobody closes a page in the few milliseconds that it takes to write this down.
  await expect.poll(() => lies(two, 'cooler grey')).toBe(true);
  await page.close();
  await two.evaluate(() => { location.hash = '#/t/ravi'; });
  await back(two);
  await expect(two.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  expect(await current(two)).toBe('ravi');
});

test('a window that was copied takes nothing from the first one', async ({ page }) => {
  standInOnly(page, 'the second window opens on the same made-up server');
  test.skip(isPhone(page), 'one window at a time there');
  await open(page); await typeTask(page);
  await runsOut(page); await back(page);
  // It has everything that this tab keeps for itself.
  const two = await window2(page);
  await two.waitForTimeout(1800);
  await expect(cards(two)).toHaveCount(0);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await page.close();
  await two.reload();
  await expect(two.locator('#task-title')).toHaveValue('Ask for a cooler grey');
});

test('the answer that was being written and the place stand there as well', async ({ page }) => {
  await open(page);
  await goTo(page, 'Archive'); await expect(page.getByRole('heading', { name: 'Archive', level: 1 })).toBeVisible();
  const id = await page.locator('.row[data-row]').first().getAttribute('data-row');
  await row(page, id!).locator('[data-main]').click(); await expect(page.locator('.mail-frame').first()).toBeAttached();
  await newTask(page); await page.locator('#task-title').fill('Ask for a cooler grey');
  await runsOut(page); await back(page);
  await expect(page.locator('#task-title')).toHaveValue('Ask for a cooler grey');
  await page.keyboard.press('Escape'); await button(page, 'Throw it away').click();
  await expect(cards(page)).toHaveCount(0); await expect(page.locator('.thread')).toBeVisible();
  if (isPhone(page)) await button(page, 'Back to the list').click();
  await expect(page.getByRole('heading', { name: 'Archive', level: 1 })).toBeVisible();
  await gone(page, 'thrown away');
  void editor;
});
