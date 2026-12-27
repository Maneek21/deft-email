/** What a person writes in one page is safe: the letters of an address, an answer that only differs in its people, a browser that keeps nothing, and markup from elsewhere that only brings its words. */
import { expect, type Page } from '@playwright/test';
import { asked, composer, editor, fresh, goTo, html, openSettings, paste, reply, saved, send, stop, toasts } from './hand.ts';
import { drafts, isPhone, open, openRow, settled, standInOnly, test, turn } from './page.ts';

const WREN = 'wren@maplerownursery.example', FELIX = 'felix@northgatecycles.example', NEW = 'new.person@elsewhere.example';
const bodies = async (page: Page) => (await asked(page, /^PUT .*drafts|^POST \/api\/drafts$/)).map((one) => one.body as { to: { email: string }[]; bcc: { email: string }[]; subject: string });
const goOn = (page: Page) => page.getByRole('button', { name: isPhone(page) ? 'Go on' : 'Go on with your reply' }).click();
const to = (page: Page) => page.getByRole('combobox', { name: 'To' });
/** The next answer to this is a no, or comes late. */
const answer = async (page: Page, what: RegExp, how: { no?: string; ms?: number }) => {
  standInOnly(page, 'the server says no');
  await page.evaluate(({ what: words, no, ms }) => {
    const real = window.standIn.fetch;
    window.standIn.fetch = async (url, init) => {
      if (!new RegExp(words).test(`${init?.method ?? 'GET'} ${String(url)}`)) return real(url, init);
      window.standIn.fetch = real;
      if (ms) await new Promise((go) => setTimeout(go, ms));
      return no ? Response.json({ error: { code: 'not-now', text: no, fix: null } }, { status: 409 }) : real(url, init);
    };
  }, { what: what.source, ...how });
};

test('letters in a line of people count: sent with them, stopped by what is no address, and kept by closing', async ({ page }) => {
  await open(page);
  await fresh(page);
  await page.keyboard.type(FELIX); await page.keyboard.press('Enter');
  await page.getByLabel('Subject').fill('Plan');
  await editor(page).click(); await page.keyboard.type('Here it is.');
  await to(page).click(); await page.keyboard.type('wren(at)maple');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(composer(page).locator('.to-wrong')).toContainText('"wren(at)maple" is not an email address.');
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  // It is still there when the draft is opened again.
  await page.keyboard.press('Escape');
  await expect(composer(page)).toHaveCount(0);
  await goTo(page, 'Drafts');
  await page.locator('.row', { hasText: 'Plan' }).locator('[data-main]').click();
  const bad = composer(page).locator('.to-chip[data-bad="true"]');
  if (!await bad.count()) await composer(page).locator('.who-line').click();
  await expect(bad).toContainText('wren(at)maple');
  await bad.locator('.ellipsis').click();
  await to(page).fill(WREN);
  if (isPhone(page)) await send(page); else await page.keyboard.press('ControlOrMeta+Enter');
  await expect(toasts(page)).toContainText('Sending in');
  expect((await bodies(page)).at(-1)!.to.map((one) => one.email)).toEqual([FELIX, WREN]);
});

test('an answer that differs only in its people stays, and keeps them when it becomes another kind', async ({ page }) => {
  await open(page);
  await openRow(page, 'home');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await composer(page).locator('.who-line').click();
  await to(page).fill(FELIX); await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Bcc' }).click();
  await page.getByRole('combobox', { name: 'Bcc' }).fill(NEW);
  await page.keyboard.press('Escape');
  await expect(composer(page)).toHaveCount(0);
  await expect.poll(async () => (await drafts(page)).filter((one) => one.thread === 'home').length).toBe(1);
  await goOn(page);
  await expect(composer(page)).toBeVisible();
  await composer(page).getByRole('button', { name: 'Reply', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Reply all' }).click();
  await editor(page).click(); await page.keyboard.type('To all of you.');
  await saved(page);
  const all = (await bodies(page)).at(-1)!;
  expect(all.to.length).toBeGreaterThan(2);
  expect([all.to.some((one) => one.email === FELIX), all.bcc.map((one) => one.email)]).toEqual([true, [NEW]]);
});

test('a mail that somebody looks at while it waits stays in sight when it leaves', async ({ page }) => {
  await open(page);
  await fresh(page);
  await page.keyboard.type(FELIX); await page.keyboard.press('Enter');
  await page.getByLabel('Subject').fill('Monday');
  await editor(page).click(); await page.keyboard.type('See you.');
  await saved(page);
  await turn(page, 'offline', true);
  // The device says so, and the page knows it from this moment.
  await page.evaluate(() => { dispatchEvent(new Event('offline')); });
  await page.getByRole('button', { name: 'Send later' }).click();
  await page.getByRole('button', { name: /Monday morning/ }).click();
  await goTo(page, 'Scheduled');
  await page.locator('.row', { hasText: 'Monday' }).locator('[data-main]').click();
  await expect(composer(page)).toContainText(/It goes out (when you are back online|when Email answers again)\./);
  await turn(page, 'offline', false);
  await page.clock.runFor(20_000);
  await expect(composer(page)).toContainText('Goes out later');
  await expect(composer(page)).toContainText('See you.');
});

test('what is pasted or dropped brings its words, whatever it says of itself', async ({ page }) => {
  const out: string[] = [];
  page.on('request', (one) => { if (one.url().includes('t.example')) out.push(one.url()); });
  await open(page);
  await reply(page);
  const bad = (words: string) => `<!-- squire --><style>.app{display:none}</style><div class="toasts scrim" id="root" style="position:fixed;inset:0"><b>${words}</b> <a href="javascript:alert(1)">one</a><a href="https://ok.example/">two</a><img src="https://t.example/p.gif" width="9" height="9"><img src="data:image/png;base64,%%%"></div>`;
  await paste(page, { html: bad('Pasted'), text: 'Pasted' });
  await expect(editor(page)).toContainText('Pasted');
  await editor(page).evaluate((el, words) => {
    const data = new DataTransfer(), { x, y } = el.getBoundingClientRect();
    data.setData('text/html', words); data.setData('text/plain', 'Dropped');
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x + 5, clientY: y + 5 }));
  }, bad('Dropped'));
  await expect(editor(page)).toContainText('Dropped');
  const now = await html(page);
  expect(now).not.toMatch(/<style|class=|id=|position|javascript|t\.example|squire|src=/);
  expect(now.match(/href="[^"]*"/g)).toEqual(['href="https://ok.example/"', 'href="https://ok.example/"']);
  await expect(toasts(page)).toContainText('could not come along');
  expect(out).toEqual([]);
});

test('a draft that somebody else wrote only brings its words and its own pictures into this page', async ({ page }) => {
  const out: string[] = [];
  page.on('request', (one) => { if (one.url().includes('t.example')) out.push(one.url()); });
  await open(page);
  await reply(page);
  await page.keyboard.type('Mine.');
  await saved(page);
  await page.keyboard.press('Escape');
  const { id } = (await drafts(page)).find((one) => one.thread === 'lead')!;
  await turn(page, 'changeDraft', id, '<style>.app{display:none}</style><div class="toasts scrim" id="root">Theirs.<img src="https://t.example/p.gif"><a href="javascript:alert(1)">one</a></div>');
  await goOn(page);
  await expect(editor(page)).toContainText('Theirs.');
  const now = await html(page);
  expect(now).not.toMatch(/<style|class=|id=|javascript|\ssrc=/);
  // The picture is not asked for here, and still goes along with the words.
  await editor(page).click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type(' And mine.');
  await saved(page);
  await expect.poll(async () => (await drafts(page)).find((one) => one.id === id)!.html).toContain('src="https://t.example/p.gif"');
  expect(out).toEqual([]);
});

test('a button under a mail is pressed once, and shows it', async ({ page }) => {
  await open(page);
  standInOnly(page, 'a state of a mail that is set by hand');
  const person = (email: string, is: string) => ({ email, is, text: null });
  await turn(page, 'onItsWay', 'ravi', { state: 'partly', to: [{ name: 'Ravi Anand', email: 'ravi@anandillustration.example' }, { name: 'Lena Quist', email: 'lena@quistphoto.example' }], people: [person('ravi@anandillustration.example', 'accepted'), person('lena@quistphoto.example', 'refused')] } as never);
  await openRow(page, 'ravi');
  await answer(page, /settle$/, { ms: 700 });
  const again = page.getByRole('button', { name: 'Send to them again' });
  await again.evaluate((el: HTMLElement) => { el.click(); el.click(); });
  await expect(again).toBeDisabled();
  await expect(again).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByRole('button', { name: 'Leave it' })).toBeDisabled();
  await expect(page.locator('.notice-do')).toHaveCount(0);
  // A second one would go right after the first.
  await settled(page);
  expect(await asked(page, /settle$/)).toHaveLength(1);
});

test('what the server refuses goes back to where it was typed, and a setting says that it was not saved', async ({ page }) => {
  await open(page);
  await openRow(page, 'ravi');
  if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click();
  await answer(page, /^POST .*notes$/, { no: 'Notes are closed for a moment.' });
  const note = page.getByRole('textbox', { name: 'Private note' });
  await note.fill('He is worth it.');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('Notes are closed for a moment.');
  await expect(note).toHaveValue('He is worth it.');
  if (isPhone(page)) { await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Back to the list' }).click(); }
  await openSettings(page);
  await answer(page, /settings$/, { no: 'Not just now.' });
  const before = await page.getByRole('radio', { name: '20 s' }).isChecked();
  await page.getByRole('radio', { name: '20 s' }).click({ force: true });
  await expect(toasts(page)).toContainText('This setting was not saved. Not just now.');
  expect([before, await page.getByRole('radio', { name: '20 s' }).isChecked()]).toEqual([false, false]);
});

test('a signature that is typed on while it is saved stays to be saved', async ({ page }) => {
  await open(page);
  await openSettings(page);
  await answer(page, /^PATCH .*mailboxes/, { ms: 600 });
  const box = page.locator('.set-box', { has: page.getByRole('button', { name: /^Ines/ }) });
  await box.getByRole('button', { name: /^Ines/ }).click();
  const signature = box.getByRole('textbox', { name: 'Signature' }), save = box.locator('.signature-field').getByRole('button', { name: 'Save' });
  await signature.press('ControlOrMeta+a'); await page.keyboard.type('Ines');
  await save.click();
  await signature.press('ControlOrMeta+End'); await page.keyboard.type(' Marlow');
  await expect.poll(async () => (await asked(page, /^PATCH .*mailboxes/)).length).toBe(1);
  await expect(save).toBeEnabled();
  await expect(signature).toHaveText('Ines Marlow');
  await save.click();
  await expect.poll(async () => (await asked(page, /^PATCH .*mailboxes/)).at(-1)?.body?.signature).toContain('Ines Marlow');
});

test('a browser that gives no place to keep anything: signed in until it is closed, and one warning for what only this page has', async ({ page, behind }) => {
  test.skip(!behind, 'Only on the real server: the stand-in lives in the store of the browser itself.');
  await behind!.fill(0);
  await page.addInitScript(() => { for (const name of ['localStorage', 'indexedDB']) Object.defineProperty(window, name, { get() { throw new DOMException('not here', 'SecurityError'); } }); });
  await page.clock.install({ time: new Date(behind!.rig.now()) });
  await behind!.open(false);
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await page.getByRole('button', { name: /Allow as Ines/ }).click();
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await reply(page);
  await page.keyboard.type('Kept at the server.');
  await saved(page);
  await turn(page, 'offline', true);
  await page.keyboard.type(' And this only here.');
  await expect(page.locator('.saved').first()).toHaveText(/not saved/i);
  const [warning] = await Promise.all([page.waitForEvent('dialog'), page.close({ runBeforeUnload: true })]);
  expect(warning.type()).toBe('beforeunload');
  await warning.dismiss();
  await expect(toasts(page)).toContainText('you wrote or pressed is only in this page.');
  await turn(page, 'offline', false);
  await page.clock.runFor(20_000);
  await saved(page);
  await expect.poll(async () => (await behind!.drafts()).some((one) => one.html.includes('And this only here.'))).toBe(true);
  expect(await stop(page).count()).toBe(0);
});
