/** Two tabs of one browser, a tab that dies, an answer that gets lost: what was written stays, and a mail goes once, as it was seen. On the real server, which has the last word on what truly happened. */
import { expect, type Page } from '@playwright/test';
import { newTask } from './deft-states.ts';
import { asked, composer, editor, file, fresh, goTo, later, reply, saved, send, stop, toasts } from './hand.ts';
import { agree, isPhone, open, openRow, row, settled, tab, test, turn } from './page.ts';
import type { RealSite } from './real.ts';

test.skip(({ real }) => !real, 'The stand-in lives in one tab.');
const FELIX = 'felix@northgatecycles.example';
const plans = async (site: RealSite) => ((await site.drafts()) as unknown as { subject: string; html: string; id: string; files: { name: string }[] }[]).filter((one) => one.subject === 'Plan');
const words = async (site: RealSite) => (await plans(site)).map((one) => one.html.replace(/<[^>]+>/g, '')).sort();
/** A new message in this tab. */
async function write(page: Page, text: string) {
  await fresh(page);
  await page.keyboard.type(`${FELIX}, `);
  await page.getByLabel('Subject').fill('Plan');
  await editor(page).click();
  await page.keyboard.type(text);
}
const inDrafts = (page: Page) => page.locator('.row', { hasText: 'Plan' });
const waitsLine = (page: Page) => page.locator('.waits-line');
/** A second of the page at a time: what is said goes again after eight. */
const says = (page: Page, words: string) => expect.poll(async () => { await page.clock.runFor(1000); return toasts(page).textContent(); }, { intervals: [100], timeout: 10_000 }).toContain(words);
/** What lies in the store of the browser. */
const kept = (page: Page) => page.evaluate(async () => {
  const [{ name }] = (await indexedDB.databases()) as { name: string }[] as [{ name: string }], db = await new Promise<IDBDatabase>((go) => { const ask = indexedDB.open(name); ask.onsuccess = () => go(ask.result); });
  const all = <T>(store: string) => new Promise<T[]>((go) => { const ask = db.transaction(store).objectStore(store).getAll(); ask.onsuccess = () => go(ask.result as T[]); });
  const [writing, waiting] = await Promise.all([all<{ id: string; body: { subject?: string } }>('writing'), all<{ what: { is: string } }>('waiting')]);
  db.close();
  return { writing: writing.filter((one) => one.body.subject === 'Plan').map((one) => one.id), waiting: waiting.map((one) => one.what.is) };
});

test('a draft that another tab began is one draft, there and after a reload, and thrown away it is gone once', async ({ page, behind }) => {
  await open(page);
  const two = await tab(page);
  await write(page, 'From the first tab.');
  await saved(page);
  await goTo(two, 'Drafts');
  await expect(inDrafts(two)).toHaveCount(1);
  expect((await kept(two)).writing).toEqual([(await plans(behind!))[0]!.id]);
  await two.reload(); await page.reload();
  await goTo(two, 'Drafts');
  await expect(inDrafts(two)).toHaveCount(1);
  await inDrafts(two).locator('[data-main]').click();
  await expect(editor(two)).toHaveText('From the first tab.');
  await expect(stop(two)).toHaveCount(0);
  // What is typed here is no second version of it either.
  await editor(two).click(); await two.keyboard.press('ControlOrMeta+End'); await two.keyboard.type(' And from the second.');
  await saved(two);
  expect(await words(behind!)).toEqual(['From the first tab. And from the second.']);
  await two.getByRole('button', { name: 'Delete this draft' }).click();
  await later(two);
  await expect.poll(() => plans(behind!)).toEqual([]);
  await expect.poll(async () => (await kept(page)).writing).toEqual([]);
});

test('whom another tab adds stays when the first one types on before its editor is here', async ({ page, behind }) => {
  test.skip(isPhone(page));
  let come!: () => void;
  const away = new Promise<void>((go) => { come = go; });
  await page.route('**/Thread-*.js', async (route) => { await away; await route.continue().catch(() => {}); });
  await open(page);
  const two = await tab(page), names = page.locator('.row-names', { hasText: 'ada@post.example' });
  const people = async () => ((await behind!.drafts()) as unknown as { to: { email: string }[] }[]).map((one) => one.to.map((x) => x.email)).find((all) => all.includes('ada@post.example'));
  await goTo(page, 'Drafts');
  await page.keyboard.press('c');
  await page.keyboard.type('ada@post.example'); await page.keyboard.press('Tab'); await page.keyboard.type('cy@post.co');
  await expect.poll(people, { timeout: 5000 }).toEqual(['ada@post.example', 'cy@post.co']);
  await goTo(two, 'Drafts');
  await two.locator('.row', { hasText: 'ada@post.example' }).locator('[data-main]').click();
  await two.getByRole('combobox', { name: 'To' }).click();
  await two.keyboard.type('bo@post.example,');
  await expect(names).toContainText('bo@post.example');
  // One key, more letters, and Enter with nothing before it.
  await page.keyboard.type('m'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expect(names).toHaveText('To ada@post.example, bo@post.example, cy@post.com');
  await expect.poll(people, { timeout: 5000 }).toEqual(['ada@post.example', 'bo@post.example', 'cy@post.com']);
  come();
  await expect(page.locator('.to-chip')).toHaveText([/ada@post\.example/, /bo@post\.example/, /cy@post\.com/]);
});
test('different words in two tabs without a line: two versions, never three, a question until somebody chooses, and the other one stays until then', async ({ page, behind }) => {
  await open(page);
  await write(page, 'Both know this.');
  await saved(page);
  const two = await tab(page);
  await goTo(two, 'Drafts');
  await inDrafts(two).locator('[data-main]').click();
  await expect(editor(two)).toHaveText('Both know this.');
  await turn(page, 'offline', true);
  await editor(page).click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type(' First.');
  await expect(page.locator('.saved').first()).toHaveText('Saved on this device');
  await editor(two).click(); await two.keyboard.press('ControlOrMeta+End'); await two.keyboard.type(' Second.');
  await expect(stop(two)).toContainText('This draft was also changed somewhere else.');
  await expect.poll(async () => (await kept(page)).writing.length).toBe(2);
  await turn(page, 'offline', false);
  await page.clock.runFor(20_000);
  await expect.poll(() => words(behind!)).toEqual(['Both know this. First.', 'Both know this. Second.']);
  // Nobody has chosen: neither tab sends it, also not after a reload.
  await send(two);
  await page.reload();
  await goTo(page, 'Drafts');
  await inDrafts(page).filter({ hasText: 'Second.' }).locator('[data-main]').click();
  await expect(page.getByRole('heading', { name: 'Two versions of this draft' })).toBeVisible();
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  await expect(page.locator('.version-text')).toHaveCount(2);
  await page.locator('.versions li', { hasText: 'First.' }).getByRole('button', { name: 'Keep this one' }).click();
  await expect(editor(page)).toHaveText('Both know this. First.');
  await later(page);
  await expect.poll(() => words(behind!)).toEqual(['Both know this. First.']);
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
  await later(page, 30_000);
  await expect.poll(() => behind!.went.length).toBe(1);
});

test('the answer to the first save is lost, and the draft is changed on the phone: both are kept', async ({ page, behind }) => {
  await open(page);
  const old = new Set((await behind!.drafts()).map((one) => one.id)), begun = async () => (await behind!.drafts()).filter((one) => !old.has(one.id));
  // However much of it was written by the time of the first save: that one is asked again until there is an answer.
  behind!.lost = /^POST \/api\/drafts$/;
  await write(page, 'Mine.');
  await expect.poll(begun).toHaveLength(1);
  await turn(page, 'changeDraft', (await begun())[0]!.id, '<div>From my phone.</div>');
  await page.keyboard.type(' More of mine.');
  behind!.lost = null;
  await page.clock.runFor(20_000);
  await expect.poll(async () => (await begun()).map((one) => one.html.replace(/<[^>]+>/g, '')).sort()).toEqual(['From my phone.', 'Mine. More of mine.']);
  await expect(editor(page)).toHaveText('Mine. More of mine.');
  await expect(stop(page)).toContainText('This draft was also changed somewhere else.');
});

test('a mail whose answer is lost, in a tab that is then closed: the next one says that nobody knows yet, asks with the same words, and it went once', async ({ page, behind }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('The booklet is right.');
  await saved(page);
  behind!.lost = /\/send$/; behind!.cut = true;
  await send(page);
  await expect.poll(() => behind!.lostNow).toBe(1);
  await expect(waitsLine(page)).toContainText('Nobody knows yet whether your reply has gone out.');
  if (!isPhone(page)) {
    await expect(row(page, 'lead')).toContainText('May have gone out');
    // So does the list of what waits.
    await page.locator('.sidebar').getByRole('button', { name: /^Scheduled/ }).click();
    await expect(page.locator('.row')).toContainText('May have gone out');
  }
  const two = await tab(page, false);
  await page.close();
  await two.goto(behind!.rig.config.url);
  await openRow(two, 'lead');
  await expect(waitsLine(two)).toContainText('Nobody knows yet whether your reply has gone out.');
  await expect(waitsLine(two).getByRole('button', { name: 'Stop and edit' })).toHaveCount(0);
  behind!.lost = null;
  await turn(two, 'offline', false);
  await two.clock.runFor(20_000);
  await expect(waitsLine(two)).toHaveCount(0);
  await expect.poll(async () => (await kept(two)).waiting).toEqual([]);
  const [first, ...more] = await asked(two, /\/send$/);
  expect(more.map((one) => one.body)).toEqual([first!.body]);
  behind!.later(30_000);
  await expect.poll(() => behind!.went.length).toBe(1);
});

test('Send pressed without a line, and the draft is changed in another tab: nothing goes, and the person is asked', async ({ page, behind }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('Yes to all of it.');
  await saved(page);
  await turn(page, 'offline', true);
  await send(page);
  await expect(waitsLine(page)).toContainText(/It goes (when you are back online|when Email answers again)\./);
  // On the phone somebody writes something else into it.
  const [draft] = (await behind!.drafts()).filter((one) => one.html.includes('Yes to all'));
  await turn(page, 'changeDraft', draft!.id, '<div>No, not at all.</div>');
  await turn(page, 'offline', false);
  await says(page, 'Not sent. This draft was changed after you pressed Send.');
  expect(await asked(page, /\/send$/)).toHaveLength(0);
});

/** The phone of the same person sends the draft with these words, as the server has it. */
async function fromPhone(site: RealSite, words: string) {
  const one = (await site.drafts() as { id: string; html: string; revision?: number }[]).find((draft) => draft.html.includes(words))!;
  await site.send(one.id);
}
const GONE = 'This has gone out already, from another place. Look in Sent before you send it.';
test('a draft is changed and sent without a line, and the phone has sent it meanwhile: the page says so first, and the mail goes a second time only when the person says it', async ({ page, behind }) => {
  await open(page);
  await write(page, 'We meet at ten.');
  await saved(page);
  await turn(page, 'offline', true);
  await editor(page).click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type(' Bring the plan.');
  await expect(page.locator('.saved').first()).toHaveText('Saved on this device');
  await send(page);
  await expect(toasts(page)).toContainText(/(You are offline\. This goes out when you are back online|Email does not answer\. This goes out when Email answers again)\./);
  await fromPhone(behind!, 'We meet at ten.');
  behind!.later(11_000);
  await expect.poll(() => behind!.went.length).toBe(1);
  await turn(page, 'offline', false);
  await says(page, `Not sent. ${GONE}`);
  await expect(editor(page)).toHaveText('We meet at ten. Bring the plan.');
  await expect(stop(page)).toContainText(GONE);
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  await later(page, 30_000);
  expect(behind!.went.length).toBe(1);
  // The person has read it, and wants it to go all the same.
  await send(page);
  await expect(stop(page).getByRole('button', { name: 'Look in Sent' })).toBeVisible();
  await stop(page).getByRole('button', { name: 'Send anyway' }).click();
  await expect(toasts(page)).toContainText('Sending in');
  await later(page, 30_000);
  await expect.poll(() => behind!.went.length).toBe(2);
});

test('the answer to the very first save is lost and the phone sends the draft: Send stops here too', async ({ page, behind }) => {
  await open(page);
  const old = new Set((await behind!.drafts()).map((one) => one.id)), begun = async () => (await behind!.drafts()).filter((one) => !old.has(one.id));
  behind!.lost = /^POST \/api\/drafts$/;
  // An answer: its people are there from the first save on, however early that comes.
  await reply(page);
  await page.keyboard.type('We meet at ten.');
  await expect.poll(begun).toHaveLength(1);
  await turn(page, 'offline', true);
  behind!.lost = null;
  await editor(page).click(); await page.keyboard.press('ControlOrMeta+End'); await page.keyboard.type(' Bring the plan.');
  await send(page);
  await behind!.send((await begun())[0]!.id);
  behind!.later(11_000);
  await expect.poll(() => behind!.went.length).toBe(1);
  await turn(page, 'offline', false);
  await says(page, `Not sent. ${GONE}`);
  await expect(editor(page)).toHaveText('We meet at ten. Bring the plan.');
  await later(page, 30_000);
  expect(behind!.went.length).toBe(1);
});

test('Send pressed without a line can be taken back in the other tab, also after a reload, and then nothing goes', async ({ page, behind }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('Not like this.');
  await saved(page);
  const two = await tab(page);
  await turn(page, 'offline', true);
  await send(page);
  await expect(waitsLine(page)).toBeVisible();
  await two.reload();
  await openRow(two, 'lead');
  await waitsLine(two).getByRole('button', { name: 'Stop and edit' }).click();
  await expect(editor(two)).toHaveText('Not like this.');
  await turn(page, 'offline', false);
  await page.clock.runFor(20_000);
  await settled(page);
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  expect((await behind!.drafts()).filter((one) => one.html.includes('Not like this.'))).toHaveLength(1);
});

test('an archive whose answer is lost is undone at the server, also after a reload', async ({ page, behind }) => {
  await open(page);
  const one = row(page, 'ravi');
  behind!.lost = /^POST \/api\/actions$/;
  await one.locator('[data-main]').click();
  await page.keyboard.press('e');
  await expect(one).toHaveCount(0);
  await expect.poll(() => behind!.lostNow).toBeGreaterThan(0);
  await turn(page, 'offline', true); behind!.lost = null;
  await page.keyboard.press('z');
  await expect.poll(async () => (await kept(page)).waiting).toContain('undo');
  await page.reload();
  await expect(one).toBeVisible();
  await turn(page, 'offline', false);
  await page.clock.runFor(20_000);
  await expect.poll(async () => (await asked(page, /undo$/)).length).toBeGreaterThan(0);
  await expect.poll(async () => (await kept(page)).waiting).toEqual([]);
  await page.reload();
  await expect(one).toBeVisible();
});

test('a file whose answer is lost is in the mail once', async ({ page, behind }) => {
  await open(page);
  await write(page, 'With the plan.');
  await saved(page);
  behind!.lost = /\/files$/;
  await page.getByLabel('Files to attach').setInputFiles([file('plan.pdf')]);
  await expect.poll(() => behind!.lostNow).toBeGreaterThan(0);
  behind!.lost = null;
  await page.reload();
  await page.clock.runFor(20_000);
  await expect.poll(async () => (await plans(behind!))[0]!.files.map((one) => one.name)).toEqual(['plan.pdf']);
});

test('somebody else signs in in another tab: this one shows nothing any more, and that session stays', async ({ page, behind }) => {
  await open(page);
  await openRow(page, 'lead');
  const two = await tab(page), tomas = await behind!.rig.signIn('s_tomas');
  await two.evaluate(([session, until]) => localStorage.setItem('deft-email:session', JSON.stringify({ session, until, who: null, name: '' })), [tomas.session, behind!.rig.now() + 86_400_000 * 30] as const);
  await two.reload();
  await expect(two.locator('.rail, .side, .list').first()).toBeVisible();
  await expect(page.getByText('Somebody else')).toBeVisible();
  expect(await page.content()).not.toContain('law firm');
  await page.clock.runFor(20_000);
  expect(await two.evaluate(() => (JSON.parse(localStorage.getItem('deft-email:session')!) as { session: string }).session)).toBe(tomas.session);
});

test('signing out counts what every tab has left, and a draft on the phone is no reason to ask', async ({ page, behind }) => {
  await open(page);
  await write(page, 'Only here.');
  await saved(page);
  const two = await tab(page), ask = async () => { await two.getByRole('button', { name: /more options/ }).click(); await two.getByRole('menuitem', { name: 'Sign out' }).click(); };
  // A page that has just opened gets its menus and windows a moment later, and without a line it can not.
  await ask(); await two.getByRole('button', { name: 'Stay signed in' }).click();
  await turn(page, 'offline', true);
  await editor(page).click(); await page.keyboard.type('And more. ');
  await expect(page.locator('.saved').first()).toHaveText('Saved on this device');
  await ask();
  await expect(two.getByRole('dialog').getByRole('alert')).toContainText('1 draft');
});

test('a look for new mail ends with its session: when another tab has signed in again nothing turns here, and one can look once more', async ({ page, behind }) => {
  await open(page);
  const turns = page.locator('.list-note .spin'), look = page.getByRole('button', { name: 'Check for new mail' });
  // The answer never comes.
  await page.route('**/check', () => {});
  await look.click();
  await expect(turns).toHaveCount(1);
  const two = await tab(page), again = await behind!.rig.signIn('s_ines');
  await two.evaluate(([session, until]) => localStorage.setItem('deft-email:session', JSON.stringify({ session, until, who: null, name: '' })), [again.session, behind!.rig.now() + 86_400_000 * 30] as const);
  await expect(turns).toHaveCount(0);
  await two.reload();
  for (const one of [page, two]) await expect(one.locator('.row[data-row]').first()).toBeVisible();
  await expect(look).toBeVisible();
  await expect(turns).toHaveCount(0);
  await page.unroute('**/check');
  const before = behind!.heard.filter((one) => one.line.endsWith('/check')).length;
  await look.click();
  await expect.poll(() => behind!.heard.filter((one) => one.line.endsWith('/check')).length).toBeGreaterThan(before);
});

test('both tabs are locked when the session ends, and signing in again in one opens the other too', async ({ page }) => {
  await open(page);
  const two = await tab(page);
  await turn(page, 'signOutAll', 'ended');
  for (const one of [page, two]) await expect(one.getByRole('heading', { name: 'Welcome back, Ines' })).toBeVisible();
  await two.getByRole('button', { name: 'Sign in with Deft' }).click();
  await agree(two);
  for (const one of [two, page]) await expect(one.locator('.row[data-row]').first()).toBeVisible();
});

test('each tab has its own form back after the sign-in ran out, and each task is in Deft once', async ({ page, behind }) => {
  await open(page);
  const two = await tab(page), typed = [[page, 'proof', 'Ask for a cooler grey'], [two, 'ravi', 'Send her the drawings']] as const;
  for (const [one, id, words] of typed) { await openRow(one, id); await newTask(one); await one.locator('#task-title').fill(words); }
  await turn(page, 'signOutAll', 'ended');
  for (const one of [page, two]) await expect(one.getByRole('heading', { name: 'Welcome back, Ines' })).toBeVisible();
  await two.getByRole('button', { name: 'Sign in with Deft' }).click();
  await agree(two);
  for (const [one, , words] of typed) await expect(one.locator('#task-title')).toHaveValue(words);
  const given = () => behind!.heard.filter((one) => /POST .*\/task$/.test(one.line)).map((one) => one.body?.title).sort();
  expect(given()).toEqual([]);
  for (const [one] of typed) { await one.getByRole('button', { name: /^Create task/ }).click(); await expect(one.locator('a.chip')).toHaveCount(1); }
  expect(given()).toEqual(['Ask for a cooler grey', 'Send her the drawings']);
});
