/** From a mail into Deft and back, with nothing made up in between but the mailbox and a small Deft: a task, a page, a file, an event and a private note. */
import { AxeBuilder } from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { markOf } from '../../shared/back.ts';
import { rig, until, type Rig } from '../help/server.ts';
import { signIn } from './journey.ts';
import { expect, isPhone, test as base } from './site.ts';

const bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, SUBJECT = 'Paper samples for the spring book';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n');
const withFile = Buffer.from(['Message-ID: <file-1@made-up.example>', 'From: Oscar Lind <oscar@harbourprint.example>', 'To: maya@studio.example', 'Subject: Proof of the cover', `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '',
  '--b', 'Content-Type: text/plain', '', 'Here is the proof. Shall we talk on Monday at 11:00?', '--b', 'Content-Type: application/zip; name="Cover v4.zip"', 'Content-Disposition: attachment; filename="Cover v4.zip"', 'Content-Transfer-Encoding: base64', '', PDF.toString('base64'), '--b--', ''].join('\r\n'));

type World = { one: Rig; url: string; box: ReturnType<Rig['connect']> };
const test = base.extend<{ world: World }>({
  // axe wants to run in the frames of the mails too, and may not. The browser says so, and that is right.
  quiet: async ({}, use) => { // eslint-disable-line no-empty-pattern
    const wrong: string[] = [];
    await use((page) => {
      page.on('pageerror', (error) => wrong.push(String(error.stack ?? error)));
      page.on('console', (line) => { if (line.type() === 'error' && !/status of 501|Blocked script execution/.test(line.text())) wrong.push(line.text()); });
      return wrong;
    });
    expect(wrong).toEqual([]);
  },
  world: async ({ site }, use, info) => {
    const port = 5600 + info.parallelIndex, url = `http://localhost:${port}`, one = await rig({ page: site, config: { port, url } });
    for (const person of ['u_maya', 'u_hanne']) await one.signIn(person);
    const box = one.connect('u_maya', 'maya@studio.example');
    box.box.deliver({ from: bea, subject: SUBJECT, text: 'Hi Maya,\n\nCould you ask the mill for a cooler <grey>? I need it by Friday.\n\nBea', messageId: 'deft-1@made-up.example', at: Date.now() - 3_600_000 });
    box.box.deliver({ raw: withFile, at: Date.now() - 7_200_000 });
    const hers = one.connect('u_hanne', 'hanne@studio.example');
    hers.box.deliver({ subject: 'A mail for Hanne', text: 'Only for her.' });
    for (const { id } of [box, hers]) await one.live(id);
    await use({ one, url, box });
    await one.stop();
  },
});
const row = (page: Page, subject: string): Locator => page.locator('.row[data-row]', { hasText: subject });
const toasts = (page: Page) => page.getByRole('region', { name: 'What just happened' });
const open = async (page: Page, subject: string) => { await row(page, subject).locator('[data-main]').click(); await expect(page.locator('.mail-frame').first()).toBeAttached(); };
const more = async (page: Page, name: string) => { await page.getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name }).click(); };
const noFindings = async (page: Page) => { await page.waitForTimeout(350); const { violations } = await new AxeBuilder({ page: page as never }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze(); expect(violations.map((one) => `${one.id}: ${one.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]); };
/** The server is stopped next. A page that is still open would rightly complain about that. */
const leave = async (...pages: Page[]) => { for (const page of pages) await page.goto('about:blank'); };
const threadOf = ({ one, box }: World, subject: string) => one.store.mail(box.id).list({ list: 'all', limit: 50 }).find((it) => it.subject === subject)!.id;

test('a task in two keys, with the words of the card, and back to the mail from it', async ({ page, browser, world, quiet }) => {
  const { one, url } = world, back = `${url}/t/${threadOf(world, SUBJECT)}`;
  quiet(page);
  await signIn(page, url, 'Maya');
  await open(page, SUBJECT);
  if (isPhone(page)) await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }).click(); else await page.keyboard.press('t');
  const card = page.getByRole('dialog', { name: 'New task' });
  await expect(card.locator('#task-title')).toBeFocused();
  await expect(card.locator('#task-title')).toHaveValue('Ask the mill for a cooler <grey>');
  await expect(card).toContainText('Who sees it: Everyone in Studio, and guests of the project');
  await expect(card).toContainText('Date from “by Friday”');
  await expect(card.locator('.goes-text')).toHaveText('Only the title, with a way back to this mail.');
  const due = await card.getByLabel('Due').inputValue();
  await noFindings(page);
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('The task is in Deft.');
  // The way back carries the mark of this one press.
  const pressed = () => `${back}?press=${markOf(String(one.deft.calls.findLast((call) => call.what === 'task_create')!.args!.idempotency_key))}`;
  expect(one.deft.tasks).toMatchObject([{ title: 'Ask the mill for a cooler <grey>', assignee_id: 'u_maya', project_id: 'pr_site', due_date: `${due}T00:00:00.000Z`, description: `<p>Mail: <a href="${pressed()}">${pressed()}</a></p>` }]);
  await expect(page.locator('.links a.chip')).toHaveAttribute('href', `${one.deft.url}/tasks?task=${one.deft.tasks[0]!.id}`);

  // Quoting the mail is a choice. What stands in the field is what goes.
  if (isPhone(page)) await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }).click(); else await page.keyboard.press('t');
  await card.getByLabel('Quote the mail').check();
  const text = await card.getByRole('textbox', { name: 'Text of the task' }).inputValue();
  expect(text).toContain('> Could you ask the mill for a cooler <grey>? I need it by Friday.');
  // Who gets it sees it too, and is named.
  await card.getByLabel('Person').selectOption('u_hanne');
  await expect(card).toContainText('Hanne Vik gets it, and sees it too.');
  await card.locator('#task-title').fill('Look at the paper');
  await noFindings(page);
  await card.getByRole('button', { name: 'Create task' }).click();
  await expect(page.locator('.links a.chip')).toHaveCount(2);
  const said = await one.deps.auth.call(one.person('u_maya'), 'task_get', { task_id: one.deft.tasks[1]!.id }) as { task: { description: string } };
  expect(said.task.description.replace(/\s+/g, ' ')).toBe(`${text} Mail: ${pressed()}`.replace(/\s+/g, ' '));
  expect(one.deft.tasks[1]!.assignee_id).toBe('u_hanne');

  // Somebody finishes one and deletes the other in Deft. A minute later the thread is opened again.
  Object.assign(one.deft.tasks[0]!, { status: 'done' });
  one.deft.trash(String(one.deft.tasks[1]!.id));
  one.clock.ahead += 60_000;
  await page.goto(pressed());
  await expect(page.locator('.links .gone-chip')).toContainText('Look at the paper');
  await expect(page.locator('.links a.chip')).toHaveAttribute('title', /^Done\./);
  await expect(page).toHaveURL(`${url}/`);
  if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click();
  await expect(page.locator('.rail-inside')).toContainText('Gone from Deft');
  await noFindings(page);

  // The same link for somebody who may not read this mail, and who has to sign in first.
  const others = await browser.newContext({ viewport: page.viewportSize() }), other = await others.newPage();
  await other.goto(back);
  await other.getByRole('button', { name: 'Sign in with Deft' }).click();
  await other.getByRole('button', { name: /Allow as Hanne/ }).click();
  await expect(other.getByRole('alert')).toContainText('This is not here.');
  await expect(other.locator('body')).not.toContainText(/spring|mill|Bea/);
  await others.close();
  // Whoever may read it lands in the thread, also after a sign-in.
  const again = await browser.newContext({ viewport: page.viewportSize() }), mine = await again.newPage();
  await mine.goto(back);
  await mine.getByRole('button', { name: 'Sign in with Deft' }).click();
  await mine.getByRole('button', { name: /Allow as Maya/ }).click();
  await expect(mine.locator('.thread')).toContainText(SUBJECT);
  await leave(page, mine);
  await again.close();
});

test('in a new Deft without a project the card says where to make one, and has it when the person comes back', async ({ page, context, world, quiet }) => {
  const { one, url } = world, all = one.deft.projects.splice(0);
  quiet(page);
  await signIn(page, url, 'Maya');
  await open(page, SUBJECT);
  if (isPhone(page)) await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }).click(); else await page.keyboard.press('t');
  const card = page.getByRole('dialog', { name: 'New task' }), create = card.getByRole('button', { name: 'Create task' });
  await expect(card.getByRole('alert')).toContainText('A task needs a project, and there is none in Deft yet. Make one there, then come back.');
  await expect(create).toBeDisabled();
  await noFindings(page);
  // It is a link and looks like the button beside it.
  const colours = await page.evaluate("[...document.querySelectorAll('.notice[role=alert] .btn')].map((at) => at.textContent + ' ' + getComputedStyle(at).color)") as string[], [link, button] = colours;
  expect(colours).toHaveLength(2);
  expect(link).toMatch(/^Open Deft rgb/);
  expect(button).toBe(link!.replace('Open Deft', 'Ask again'));
  const there = context.waitForEvent('page');
  await card.getByRole('link', { name: 'Open Deft' }).click();
  const deft = await there;
  expect(deft.url()).toBe(`${one.deft.url}/tasks`);
  one.deft.projects.push(...all);
  await deft.close();
  // Nothing is pressed for it: the page looks when it is in front again.
  await page.evaluate("dispatchEvent(new Event('focus'))");
  await expect(create).toBeEnabled();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await create.click();
  await expect(toasts(page)).toContainText('The task is in Deft.');
  await leave(page);
});

test('a page for oneself, then one for the team, and neither writes over anything', async ({ page, world, quiet }) => {
  const { one, url } = world, call = one.deps.auth.call;
  quiet(page);
  await call(one.person('u_hanne'), 'wiki_upsert', { title: SUBJECT, content: 'What Hanne wrote.', scope: 'org' });
  await signIn(page, url, 'Maya');
  await open(page, SUBJECT);
  const card = page.getByRole('dialog', { name: 'Save to Knowledge' });
  for (const [audience, words, text] of [['me', 'Only you', 'The uncoated one.'], ['team', 'Everyone in Studio, but no guests', 'The grey one.']] as const) {
    if (isPhone(page)) await more(page, 'Save to Knowledge'); else await page.keyboard.press('Shift+S');
    // "Only me" is what stands there first, every time.
    await expect(card.getByLabel('Who reads it')).toHaveValue('me');
    await expect(card).toContainText('Who sees it: Only you');
    await card.getByLabel('Who reads it').selectOption(audience);
    await expect(card).toContainText(`Who sees it: ${words}`);
    // Who wrote it and when stands first.
    await expect(card.getByLabel('What to keep')).toHaveValue(/^Bea Oduya wrote on \w+ \d+, \d{4} at .*:\n\nHi Maya,/);
    await card.getByLabel('What to keep').fill(text);
    await noFindings(page);
    await card.getByRole('button', { name: /^Save/ }).click();
    await expect(page.locator('.links a.chip')).toHaveCount(audience === 'me' ? 1 : 2);
  }
  const back = `Mail: <${url}/t/${threadOf(world, SUBJECT)}?press=…>`;
  expect(one.deft.pages.map((one) => [one.title, one.scope, one.user, one.content.replace(/press=\w{12}>/, 'press=…>'), one.version])).toEqual([[SUBJECT, 'org', 'u_hanne', 'What Hanne wrote.', 1], [SUBJECT, 'user', 'u_maya', `The uncoated one.\n\n${back}`, 1], [SUBJECT, 'org', 'u_maya', `The grey one.\n\n${back}`, 1]]);
  await leave(page);
});

test('a private note stands beside the mail, and nowhere else: not on paper, not in the answer, not for others', async ({ page, browser, world, quiet }) => {
  const { one, url, box } = world, SECRET = 'The walrus price is 0815.';
  quiet(page);
  // What the printer would get: the whole page that is made for it, with what stands in its shadows.
  await page.addInitScript({ content: `
    const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
    const all = (node) => node.innerHTML + [...node.querySelectorAll('*')].map((one) => (one.shadowRoot ? all(one.shadowRoot) : '')).join('');
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { get() { const view = real.get.call(this); if (view && this.className === 'print-frame') view.print = () => { window.printed = all(view.document.documentElement); }; return view; } });` });
  await signIn(page, url, 'Maya');
  await open(page, SUBJECT);
  const phone = isPhone(page), details = async () => { if (phone) await page.getByRole('button', { name: 'Show details' }).click(); }, away = async () => { if (phone) await page.keyboard.press('Escape'); };
  await details();
  await page.getByRole('textbox', { name: 'Private note' }).fill(SECRET);
  await page.keyboard.press('Enter');
  await expect(page.locator('.note-text')).toHaveText(SECRET);
  await expect(page.locator('.notes')).toContainText('Only you');
  await noFindings(page);
  // The page itself on paper.
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.note-text')).toBeHidden();
  await expect(page.locator('.note-chip')).toBeHidden();
  expect(await page.locator('body').innerText()).not.toContain('walrus');
  await page.emulateMedia({ media: 'screen' });
  await away();
  await expect(page.locator('.note-chip')).toHaveText('1 private note');
  await more(page, 'Print');
  await expect.poll(() => page.evaluate('window.printed ?? ""')).toContain('cooler');
  expect(await page.evaluate('window.printed')).not.toMatch(/walrus|private note/i);

  // An answer to the thread.
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('I ask them today.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await until(() => one.store.db.prepare('SELECT 1 FROM outgoing').get(), 'nothing was sent');
  one.clock.ahead += 11_000;
  one.deps.inside.emit('outgoing', box.id);
  await until(() => box.box.went.length === 1, 'the answer did not go');
  const wire = Buffer.from(box.box.went[0]!.wire).toString();
  expect(wire).toContain('I ask them today.');
  expect(wire.replace(/=\r\n/g, '')).not.toMatch(/walrus/i);
  for (const [run] of wire.matchAll(/(?:[A-Za-z0-9+/]{4,76}\r\n)+/g)) expect(Buffer.from(run, 'base64').toString()).not.toMatch(/walrus/i);

  // Somebody else in the same workspace is told nothing of it, though she owns the workspace.
  const heard: string[] = [], others = await browser.newContext({ viewport: page.viewportSize() }), hanne = await others.newPage();
  hanne.on('response', (answer) => { if (answer.url().includes('/api/') && !answer.url().includes('/api/events')) void answer.text().then((text) => heard.push(text)).catch(() => {}); });
  await signIn(hanne, url, 'Hanne');
  await expect(row(hanne, 'A mail for Hanne')).toBeVisible();
  for (const text of heard) expect(text).not.toMatch(/walrus|mill/);
  await leave(page, hanne);
  await others.close();
});

test('a file: Deft is asked for one more permission, and the person comes back to it', async ({ page, world, quiet }) => {
  const { one, url } = world;
  quiet(page);
  await signIn(page, url, 'Maya');
  await open(page, 'Proof of the cover');
  await page.getByRole('button', { name: /Cover v4\.zip/ }).click();
  const files = page.getByRole('dialog', { name: 'Cover v4.zip' }), ask = async () => { await files.getByRole('button', { name: 'Save to Drive' }).click(); await expect(files).toContainText('To save files, Email needs one more permission from Deft'); };
  await ask();
  await noFindings(page);
  await files.getByRole('button', { name: 'Allow in Deft' }).click();
  await expect(page.getByRole('heading', { name: 'Email wants to connect' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('scope')).toContain('write:workspace');
  // Deft's own page says no: nothing was saved, nobody is signed out, and the file is open as before.
  await page.goto(`${url}/signed-in?error=access_denied&state=${new URL(page.url()).searchParams.get('state')}`);
  await expect(files.getByRole('alert')).toContainText('Deft did not give the permission. Nothing was saved.');
  await expect(toasts(page)).not.toContainText('Deft');
  await expect(page).toHaveURL(`${url}/`);
  // And now it says yes.
  await ask();
  await files.getByRole('button', { name: 'Allow in Deft' }).click();
  await page.getByRole('button', { name: /Allow as Maya/ }).click();
  await expect(files).toBeVisible();
  await files.getByRole('button', { name: 'Save to Drive' }).click();
  await expect(files.getByRole('button', { name: 'In Drive' })).toBeDisabled();
  expect(one.deft.files.map((file) => [file.name, file.user, Buffer.from(file.bytes).equals(PDF)])).toEqual([['Cover v4.zip', 'u_maya', true]]);
  await leave(page);
});

test('when Deft has taken the permission back, the file is open again after it is given, also from another thread', async ({ page, world, quiet }) => {
  const { one, url } = world, files = page.getByRole('dialog', { name: 'Cover v4.zip' });
  // The browser says of the refusal that it was one.
  void quiet;
  await signIn(page, url, 'Maya');
  const look = async () => { await open(page, 'Proof of the cover'); await page.getByRole('button', { name: /Cover v4\.zip/ }).click(); };
  await look();
  await files.getByRole('button', { name: 'Save to Drive' }).click();
  await files.getByRole('button', { name: 'Allow in Deft' }).click();
  await page.getByRole('button', { name: /Allow as Maya/ }).click();
  await expect(files.getByRole('button', { name: 'Save to Drive' })).toBeEnabled();
  // The page believes that it may, until it is told otherwise.
  one.deft.endGrant('u_maya', 'write:workspace');
  await files.getByRole('button', { name: 'Save to Drive' }).click();
  await expect(toasts(page)).toContainText('Deft must first allow Email to save files.');
  await page.keyboard.press('Escape');
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await open(page, SUBJECT);
  await toasts(page).getByRole('button', { name: 'Allow in Deft' }).click();
  await page.getByRole('button', { name: /Allow as Maya/ }).click();
  await expect(files).toBeVisible();
  await files.getByRole('button', { name: 'Save to Drive' }).click();
  await expect(files.getByRole('button', { name: 'In Drive' })).toBeDisabled();
  expect(one.deft.files).toHaveLength(1);
  await leave(page);
});

test('a file whose answer was lost: nobody knows, and it goes again only when the person says so', async ({ page, world, quiet }) => {
  const { one, url } = world, files = page.getByRole('dialog', { name: 'Cover v4.zip' });
  void quiet;
  await signIn(page, url, 'Maya');
  await open(page, 'Proof of the cover');
  await page.getByRole('button', { name: /Cover v4\.zip/ }).click();
  await files.getByRole('button', { name: 'Save to Drive' }).click();
  await files.getByRole('button', { name: 'Allow in Deft' }).click();
  await page.getByRole('button', { name: /Allow as Maya/ }).click();
  // Deft has the file, its answer is lost, and it is started anew before it is asked again.
  one.deft.behaviour.loseToolAnswer = 'drive_upload_finalize';
  one.deft.behaviour.meanwhile = (what) => { if (what === 'drive_upload_finalize') { one.deft.behaviour.meanwhile = null; one.deft.forget(); } };
  await files.getByRole('button', { name: 'Save to Drive' }).click();
  await expect(files.locator('#file-to')).toContainText('Nobody knows whether Cover v4.zip is in your drive already.', { timeout: 15_000 });
  expect(one.deft.files).toHaveLength(1);
  // It stays so, also after the page is loaded anew, and nothing goes by itself.
  await page.reload();
  await open(page, 'Proof of the cover');
  const notice = page.locator('.unsure');
  await expect(notice).toContainText('Nobody knows whether “Cover v4.zip” was saved in Deft. Look in your drive. If it is missing, save it once more.');
  await noFindings(page);
  expect(one.deft.files).toHaveLength(1);
  one.deft.files.length = 0;
  await notice.getByRole('button', { name: 'Save it once more' }).click();
  await expect(toasts(page)).toContainText('Saved in Deft.');
  await expect(notice).toHaveCount(0);
  expect(one.deft.files).toHaveLength(1);
  await leave(page);
});

test('an event keeps what was typed while Deft is asked, and stands in the person’s own calendar', async ({ page, world, quiet }) => {
  const { one, url } = world, card = page.getByRole('dialog', { name: 'New event' });
  quiet(page);
  await signIn(page, url, 'Maya');
  await open(page, 'Proof of the cover');
  await more(page, 'Make an event');
  await expect(card.getByLabel('Begins')).toHaveValue(/T11:00$/);
  await card.locator('#event-title').fill('Talk about the cover');
  await card.getByLabel('Place').fill('Studio 2');
  const begins = await card.getByLabel('Begins').inputValue();
  await card.getByRole('button', { name: 'Allow in Deft' }).click();
  await page.getByRole('button', { name: /Allow as Maya/ }).click();
  await expect(card.locator('#event-title')).toHaveValue('Talk about the cover');
  await expect(card.getByLabel('Begins')).toHaveValue(begins);
  await noFindings(page);
  await card.getByRole('button', { name: /^Save/ }).click();
  await expect(toasts(page)).toContainText('The event is in your calendar.');
  expect(one.deft.events).toMatchObject([{ title: 'Talk about the cover', user_id: 'u_maya', body: expect.stringMatching(/^Mail: http.*\?press=[0-9a-f]{12}$/), metadata: { location: 'Studio 2', attendees: [], start: new Date(await page.evaluate((value) => new Date(value).getTime(), begins)).toISOString() } }]);
  await leave(page);
});

test('while Deft is slow or away, mail goes on, and what was typed is not lost', async ({ page, world, quiet }) => {
  const { one, url, box } = world, card = page.getByRole('dialog', { name: 'New task' }), task = async () => { if (isPhone(page)) await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }).click(); else await page.keyboard.press('t'); };
  // The browser says of every 503 that it was one.
  void quiet;
  await signIn(page, url, 'Maya');
  await open(page, SUBJECT);
  one.deft.behaviour.slowMs = 3000;
  await task();
  await card.locator('#task-title').fill('Ask the mill');
  await page.keyboard.press('Enter');
  await expect(page.locator('.links')).toContainText('Saving in Deft');
  if (isPhone(page)) await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Archive' }).click(); else await page.keyboard.press('e');
  await until(() => box.box.mails('archive').length === 1, 'the archive waited for Deft', 2500);
  expect(one.deft.tasks).toEqual([]);
  await expect(toasts(page)).toContainText('The task is in Deft.', { timeout: 10_000 });
  one.deft.behaviour.slowMs = 0;

  // Deft says no: the card can be opened again with everything in it.
  await open(page, 'Proof of the cover');
  await task();
  await card.locator('#task-title').fill('Look at the cover');
  await card.getByLabel('Person').selectOption('u_jonas');
  one.deft.remove('u_jonas');
  await card.getByRole('button', { name: 'Create task' }).click();
  await expect(toasts(page)).toContainText('Deft can not give this person the task.');
  await toasts(page).getByRole('button', { name: 'Open it again' }).click();
  await expect(card.locator('#task-title')).toHaveValue('Look at the cover');
  await card.getByLabel('Person').selectOption('u_maya');
  await card.getByRole('button', { name: 'Create task' }).click();
  await expect.poll(() => one.deft.tasks.map((task) => task.title)).toEqual(['Ask the mill', 'Look at the cover']);
  await leave(page);
});
