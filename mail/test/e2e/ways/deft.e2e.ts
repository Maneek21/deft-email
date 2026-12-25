/** From a mail into Deft, with colleagues, and what happens when Deft is away, ends the sign-in, or lets somebody in no longer. */
import type { Page } from '@playwright/test';
import { BEA, expect, MAYA, outgoing, test, until, type Way } from './hands.ts';

const PAPER = 'Paper samples for the spring book', LUNCH = 'Lunch on Thursday';
const card = (way: Way, name: string) => way.page.getByRole('dialog', { name });
const save = (way: Way, name: string, button: string | RegExp) => (way.hand === 'keys' ? way.page.keyboard.press('Enter') : way.press(card(way, name).getByRole('button', { name: button })));
/** Agrees on the page of Deft, and comes back to where one was. */
const allow = async (way: Way, name = 'Maya') => { const button = way.page.getByRole('button', { name: new RegExp(`Allow as ${name}`) }); await expect(button).toBeVisible(); await way.press(button); await way.page.waitForURL((url) => url.origin === new URL(way.url).origin); };
const details = async (way: Way) => { if (way.touch) await way.press(way.button('Show details')); };

test('out of one mail come a task, a page, an event, a file and a note, each of them once', async ({ way }) => {
  const { page, one } = way, { deft } = one;
  way.maya.box.deliver({ raw: Buffer.from(['Message-ID: <file-1@made-up.example>', `From: ${BEA.name} <${BEA.email}>`, `To: ${MAYA}`, 'Subject: The plan as a file', `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'Could you look at the plan by Friday?', '--b', 'Content-Type: application/zip; name="Plan.zip"', 'Content-Disposition: attachment; filename="Plan.zip"', 'Content-Transfer-Encoding: base64', '', Buffer.from('a made-up file').toString('base64'), '--b--', ''].join('\r\n')) });
  await way.open('The plan as a file');
  if (way.hand === 'keys') await page.keyboard.press('t'); else await way.press(way.touch ? page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }) : way.button('Make a task', page.locator('.thread-bar')));
  await expect(page.locator('#task-title')).toBeFocused();
  await way.fill(page.locator('#task-title'), 'Look at the plan');
  await save(way, 'New task', /^Create task/);
  await expect(way.toasts).toContainText('The task is in Deft.');
  await expect(page.locator('.links a.chip')).toHaveText('Look at the plan');

  if (way.hand === 'keys') await page.keyboard.press('Shift+S'); else if (way.touch) await way.more('Save to Knowledge'); else await way.press(way.button('Save to Knowledge', page.locator('.thread-bar')));
  await way.fill(page.locator('#save-title'), 'The plan');
  await save(way, 'Save to Knowledge', /^Save/);
  await expect(way.toasts).toContainText(/in Knowledge|is saved|The page is/i);

  // The first event and the first file ask for one more permission, and what was typed is there again afterwards.
  await way.more('Make an event');
  await way.fill(page.locator('#event-title'), 'Talk about the plan');
  await way.press(card(way, 'New event').getByRole('button', { name: 'Allow in Deft' }));
  await allow(way);
  await expect(page.locator('#event-title')).toHaveValue('Talk about the plan');
  await way.press(card(way, 'New event').getByRole('button', { name: /^Save/ }));
  await expect(way.toasts).toContainText('The event is in your calendar.');
  await way.press(page.locator('.files').getByRole('button', { name: /Plan\.zip/ }));
  await way.press(page.locator('#keep-file'));
  await way.press(page.locator('.files-ask').getByRole('button', { name: 'Allow in Deft' }));
  await allow(way);
  await expect(card(way, 'Plan.zip')).toBeVisible();
  if (!deft.files.length) await way.press(page.locator('#keep-file'));
  await until(() => deft.files.length, 'the file did not come to Deft');
  await page.keyboard.press('Escape');

  await details(way);
  await way.fill(page.getByRole('textbox', { name: 'Private note' }), 'She pays late.');
  await page.keyboard.press('Enter');
  await expect(page.locator('.note-text')).toHaveText('She pays late.');
  await expect(page.getByRole('region', { name: 'Private notes' })).not.toContainText('Saving');
  expect([deft.tasks.map((it) => it.title), deft.pages.map((it) => it.title), deft.events.map((it) => it.title), deft.files.map((it) => it.name), one.store.db.prepare('SELECT text FROM notes').pluck().all()]).toEqual([['Look at the plan'], ['The plan'], ['Talk about the plan'], ['Plan.zip'], ['She pays late.']]);
  // All of it is still there after a reload.
  await way.load();
  await way.open('The plan as a file');
  await expect(page.locator('.links a.chip')).toHaveCount(4);
});

/** Hanne, in a browser of her own, with the same hand. */
async function hanne(way: Way): Promise<Way> {
  const context = await way.page.context().browser()!.newContext({ viewport: way.page.viewportSize(), hasTouch: way.touch, isMobile: way.touch, timezoneId: 'Europe/Berlin', locale: 'en-US', reducedMotion: 'reduce' }), her = await way.one.signIn('u_hanne');
  await way.watch.on(context);
  await context.addInitScript((kept) => { if (window === top && location.protocol === 'http:') localStorage.setItem('deft-email:session', JSON.stringify(kept)); }, { session: her.session, until: Date.now() + 90 * 86_400_000, who: null, name: '' });
  const page: Page = await context.newPage(), other = way.in(page);
  await page.goto(way.url);
  return other;
}
test('a mailbox is shared with a colleague: they read and answer in it, see each other write, and it is gone when it is taken back', async ({ way }) => {
  test.setTimeout(60_000);
  const { one } = way;
  one.connect('u_hanne', 'hanne@studio.example').box.deliver({ subject: 'A mail for Hanne', text: 'Only for her.' });
  one.share(way.maya.id, 'u_hanne', 'reply');
  const her = await hanne(way);
  // What her page asks about a thread in the moment in which the mailbox is taken from her finds nothing any more.
  way.watch.quietly(/^(GET|POST) \/api\/threads\/.* 404$/);
  await way.load();
  await way.open(PAPER);
  await her.open(PAPER);
  await expect(her.words('The grey one comes out a little warm.')).toBeVisible();
  await her.write('reply');
  await her.say('I look after this one.');
  await expect(way.page.getByText('Hanne is writing a reply')).toBeVisible();
  // One of the messages about it is lost. The next one says it again.
  way.watch.quietly(/writing/);
  let lost = 0;
  await her.page.route('**/writing', async (route) => { if (lost++) return route.continue(); await route.abort('connectionreset'); });
  await until(() => lost > 1, 'it was not said again', 14_000);
  await way.page.waitForTimeout(500);
  await expect(way.page.getByText('Hanne is writing a reply')).toBeVisible();
  await her.saved();
  await her.send();
  await way.gone(1);
  await expect(way.page.locator('.message')).toHaveCount(2);
  await expect(way.page.getByText('Hanne is writing a reply')).toHaveCount(0);
  expect(way.wire()).toMatch(new RegExp(`^From: .*${MAYA}`, 'm'));
  // Taken back: her page loses it at once, with what was open.
  one.store.db.prepare('DELETE FROM access WHERE mailbox = ?').run(way.maya.id);
  one.store.changeMailbox(way.maya.id, { shared: false });
  one.deps.events.say({ is: 'mailbox-gone', id: way.maya.id }, { person: one.person('u_hanne') });
  await expect(her.row(PAPER)).toHaveCount(0);
  await expect(her.page.getByText(PAPER)).toHaveCount(0);
  await expect(her.toasts).toContainText(/You do not see .* any more/);
  await expect(way.row(PAPER).or(way.page.locator('.thread')).first()).toBeVisible();
  await her.page.context().close();
});

test('Defty is not offered as long as Deft cannot run it here', async ({ way }) => {
  await way.open(PAPER);
  await expect(way.page.getByText('Ask Defty')).toHaveCount(0);
  if (way.hand === 'keys') { await way.page.keyboard.press('d'); await way.page.waitForTimeout(100); }
  await expect(way.page.getByRole('region', { name: 'Defty' })).toHaveCount(0);
  await way.menu('More');
  await expect(way.page.getByRole('menuitem', { name: /Defty/ })).toHaveCount(0);
  await way.page.keyboard.press('Escape');
});

test('Deft is away: mail can be read and written, what needs Deft says so, and a mail goes when Deft is back', async ({ way }) => {
  const { one, page } = way;
  await way.open(PAPER);
  await expect(way.words('The grey one comes out a little warm.')).toBeVisible();
  await one.deft.unreachable();
  one.clock.ahead += 6 * 60_000;
  await way.open(LUNCH);
  await expect(way.words('Would noon suit you?')).toBeVisible();
  await way.write('reply');
  await way.say('Noon is good.');
  // Nobody can say now whether this person is still in Deft: the words stay in the browser until then.
  await expect(way.toasts).toContainText('Deft can not be reached right now.');
  await expect(way.composer.locator('.saved')).toHaveText('Saved on this device');
  await way.send();
  await expect(page.locator('.thread')).toContainText('It goes when Deft can be reached again.');
  way.later(31_000);
  await page.waitForTimeout(600);
  expect(way.went).toEqual([]);
  if (way.hand === 'keys') await page.keyboard.press('t'); else await way.press(way.touch ? page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }) : way.button('Make a task', page.locator('.thread-bar')));
  await way.fill(page.locator('#task-title'), 'Book a table');
  await save(way, 'New task', /^Create task/);
  await expect(page.locator('.links')).toContainText('Saving in Deft');
  await one.deft.reachable();
  way.later(120_000);
  await until(() => outgoing(way, `Re: ${LUNCH}`)?.state === 'held', 'the mail was not taken when Deft was back', 20_000);
  way.later(31_000);
  await until(() => way.went.length === 1, 'the mail did not go when Deft was back', 20_000);
  await until(() => one.deft.tasks.length === 1, 'the task did not come to Deft', 20_000);
  await expect(page.locator('.links a.chip')).toHaveText('Book a table', { timeout: 15_000 });
});

test('the sign-in at Deft ends in the middle of a sentence: the mail is locked, and after signing in every word is there', async ({ way }) => {
  const { one, page } = way;
  way.watch.quietly(/ 401$/);
  await way.open(PAPER);
  await way.write('reply');
  await way.say('Number 14, and then');
  await way.saved();
  await page.keyboard.type(' the grey one.');
  await expect(way.editor).toHaveText('Number 14, and then the grey one.');
  one.deft.disconnect('u_maya');
  one.clock.ahead += 6 * 60_000;
  await expect(page.getByRole('heading', { name: 'Welcome back, Maya' })).toBeVisible({ timeout: 15_000 });
  expect(await page.content()).not.toContain('a little warm');
  await way.press(way.button('Sign in with Deft'));
  await allow(way);
  await expect(way.row(PAPER)).toBeVisible();
  await way.open(PAPER);
  await way.press(way.touch ? way.button('Go on') : way.button('Go on with your reply'));
  await expect(way.editor).toHaveText('Number 14, and then the grey one.');
  await way.saved();
  await way.send();
  await way.gone(1);
});

test.describe('somebody is taken out of Deft', () => {
  test.use({ begin: { ends: false } });
  test('everything of the mail goes from the page and from the device at once, and nothing is sent any more', async ({ way }) => {
    const { one, page } = way;
    way.watch.quietly(/ (401|403)$/);
    await way.open(PAPER);
    await way.write('reply');
    await way.say('One last word.');
    await way.saved();
    await way.send();
    await until(() => outgoing(way, `Re: ${PAPER}`)?.state === 'held');
    one.deft.remove('u_maya');
    way.later(6 * 60_000);
    await expect(page.locator('.row')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.content()).not.toMatch(/Paper samples|a little warm/);
    await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
    await page.waitForTimeout(500);
    expect(way.went).toEqual([]);
  });
});
