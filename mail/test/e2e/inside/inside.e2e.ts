/** Email inside of Deft, on the whole server and at two names with certificates: signing in out of the frame, what stays when somebody goes to another place in Deft, and more than one person in one browser. */
import { AxeBuilder } from '@axe-core/playwright';
import type { BrowserContext, FrameLocator, Locator, Page } from '@playwright/test';
import { until } from '../../help/server.ts';
import { DEFT, ELSEWHERE, EMAIL, expect, HANNE, HERS, inside, isPhone, MAYA, row, SUBJECT, test, visit, type Town } from './town.ts';

const signIn = (email: FrameLocator) => email.getByRole('link', { name: 'Sign in' }), title = (at: Page | FrameLocator, name: string) => at.getByRole('heading', { name, exact: true });
const ASK = 'Sign in to Email with your Deft account', AGAIN = 'Sign in to Email', APART = 'This browser keeps Email apart inside of Deft';
/** What a press on something opens in a tab of its own. */
const opens = async (context: BrowserContext, press: () => Promise<unknown>): Promise<Page> => (await Promise.all([context.waitForEvent('page'), press()]))[0];
/** With the mouse, or with a finger. */
const press = (page: Page, one: Locator) => (isPhone(page) ? one.tap() : one.click());
const allow = (tab: Page, name: string) => tab.getByRole('button', { name: new RegExp(`Allow as ${name}`) }).click();
/** Signs in out of the frame, as a person does it the first time. */
async function enter(context: BrowserContext, page: Page, name = 'Maya', subject = SUBJECT): Promise<void> {
  const tab = await opens(context, () => press(page, signIn(inside(page))));
  await allow(tab, name);
  await expect(title(tab, 'You are signed in')).toBeVisible();
  await tab.close();
  await expect(row(inside(page), subject)).toBeVisible();
}
const deft = (page: Page, name: string) => page.getByRole('navigation', { name: 'Deft' }).getByRole('button', { name, exact: true }).click();
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: { say: string }[] }).heard);
type Kept = { session: string; who: { person: string; workspace: string }; name: string } | null;
/** The sign-in that Email keeps in this browser. */
const kept = async (at: Page | FrameLocator): Promise<Kept> => JSON.parse(await at.locator('html').evaluate(() => localStorage.getItem('deft-email:session') ?? 'null')) as Kept;
const lives = async ({ one }: Town, session: string) => (await one.page(session).ask('me')).status === 200;
const quietly = async (at: Page) => { const { violations } = await new AxeBuilder({ page: at as never }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze(); return violations.filter((one) => one.nodes.some((node) => node.target.length > 1 || at.url().startsWith(EMAIL))).map((one) => `${one.id}: ${one.nodes.map((node) => node.target.join(' ')).join(', ')}`); };

test('the whole way: sign in in the new tab, answer, begin another mail, go to Tasks and come back, make a task and open it, sign out', async ({ place, quiet, browserName }) => {
  test.setTimeout(60_000);
  const { one, boxes, asked } = place, context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), phone = isPhone(page);
  // The others complain about words that are not for them.
  if (browserName === 'chromium') quiet(page);
  await expect(title(email, ASK)).toBeVisible();
  await expect(email.getByText('Once in 30 days.')).toBeVisible();
  // Before that nobody asks the server for anything but the page.
  expect(asked.filter((it) => it.path.startsWith('/api'))).toEqual([]);
  await expect(signIn(email)).toHaveAttribute('href', `/for#${MAYA}.w_studio.back`);
  const tab = await opens(context, () => press(page, signIn(email)));
  await tab.waitForURL(/\/oauth\/authorize/);
  expect(new URL(tab.url()).origin).toBe(DEFT);
  await allow(tab, 'Maya');
  await expect(title(tab, 'You are signed in')).toBeVisible();
  await expect(tab.getByText('Go back to Deft; this tab can be closed.')).toBeVisible();
  await expect(tab).toHaveURL(`${EMAIL}/for`);
  await expect(row(email, SUBJECT)).toBeVisible();
  await tab.close();

  await row(email, SUBJECT).locator('[data-main]').click();
  await email.getByRole('button', { name: 'Reply', exact: true }).first().click();
  await email.getByRole('textbox', { name: 'Message' }).fill('Thank you, Bea.');
  await email.getByRole('button', { name: /^Send/ }).first().click();
  await until(() => boxes.maya.box.went.length === 1, 'the answer did not leave', 20_000);

  if (phone) await email.getByRole('button', { name: 'Back to the list' }).click();
  await email.getByRole('button', { name: phone ? 'Write' : /^New/ }).first().click();
  await email.getByRole('combobox', { name: 'To' }).fill('bea@lanternbooks.example');
  await email.getByRole('textbox', { name: 'Message' }).fill('Half a thought');
  await deft(page, 'Tasks');
  await expect(title(page, 'tasks')).toBeVisible();
  await expect(page.locator('#around')).toBeHidden();
  await deft(page, 'Email');
  await expect(email.getByRole('textbox', { name: 'Message' })).toHaveText('Half a thought');
  // The frame was never loaded anew.
  expect((await heard(page)).filter((it) => it.say === 'ready')).toHaveLength(1);

  if (phone) await email.getByRole('button', { name: /^Back|Close/ }).first().click(); else await page.keyboard.press('Escape');
  await row(email, SUBJECT).locator('[data-main]').click();
  if (phone) await email.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }).click(); else await email.locator('.thread-bar').getByRole('button', { name: 'Make a task' }).click();
  await email.locator('#task-title').fill('Look at the samples');
  await email.getByRole('dialog', { name: 'New task' }).getByRole('button', { name: /^Create task/ }).click();
  await email.getByRole('button', { name: 'Open task' }).click();
  await expect(page).toHaveURL(`${DEFT}/tasks?task=${one.deft.tasks[0]!.id as string}`);
  await deft(page, 'Email');
  await email.locator('.links a.chip', { hasText: 'Look at the samples' }).click();
  await expect(page).toHaveURL(`${DEFT}/tasks?task=${one.deft.tasks[0]!.id as string}`);
  await deft(page, 'Email');
  // With a key that means a new tab the press is left to the browser, and Deft stays where it is. The tab itself is not waited for: now and then the browser of the tests opens it and never shows the page that has come.
  if (!phone) {
    const chip = email.locator('.links a.chip');
    await expect(chip).toHaveAttribute('href', `${DEFT}/tasks?task=${one.deft.tasks[0]!.id as string}`);
    await chip.evaluate(() => { addEventListener('click', (event) => { (window as unknown as { left: boolean }).left = !event.defaultPrevented; event.preventDefault(); }, { once: true }); });
    await chip.click({ modifiers: ['ControlOrMeta'] });
    expect(await chip.evaluate(() => (window as unknown as { left?: boolean }).left)).toBe(true);
    await expect(page).toHaveURL(`${DEFT}/apps/at/email`);
  }

  const { session } = (await kept(email))!;
  expect(await lives(place, session)).toBe(true);
  await deft(page, 'Sign out');
  await expect(title(page, 'Sign in to Deft')).toBeVisible();
  await until(async () => !(await lives(place, session)), 'the session goes on');
  const own = await context.newPage();
  await visit(own, EMAIL);
  expect(await kept(own)).toBeNull();
  await expect(row(own, SUBJECT)).toHaveCount(0);
  await own.close();
});

test('the page as it arrives: its Deft stands in it, nobody keeps it, and it says by what it differs', async ({ place }) => {
  const context = await place.browser(), page = await context.newPage(), came = page.waitForResponse((answer) => answer.url() === `${EMAIL}/`);
  await visit(page, `${DEFT}/apps/at/email?as=${MAYA}`);
  const answer = await came, headers = await answer.allHeaders();
  expect([headers['cache-control'], headers.vary, headers['content-security-policy']!.split('; ').at(-1)]).toEqual(['no-store', 'Accept-Encoding, Sec-Fetch-Site, Sec-Fetch-Dest', `frame-ancestors ${DEFT}`]);
  await expect(inside(page).locator('meta[name="deft-address"]')).toHaveAttribute('content', DEFT);
  await expect(title(inside(page), ASK)).toBeVisible();
});

/** Notes whatever the pages of Email have ever shown of this. */
async function watch(context: BrowserContext, what: RegExp, email = EMAIL): Promise<string[]> {
  const seen: string[] = [];
  await context.exposeBinding('saw', (_, text: string) => { seen.push(text); });
  await context.addInitScript(([host, source]) => {
    if (location.origin !== host) return;
    const what = new RegExp(source!), look = () => { const text = `${document.title} ${document.body?.innerText ?? ''} ${[...document.querySelectorAll('input, textarea')].map((one) => (one as HTMLInputElement).value).join(' ')}`; if (what.test(text)) (window as unknown as { saw(text: string): void }).saw(text.slice(0, 300)); };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  }, [email, what.source]);
  return seen;
}

test('another person in the same browser, while the first one is still signed in to Email: not in the frame, not in the new tab, not after a no, a reload or an answer that nobody asked for', async ({ place }) => {
  test.setTimeout(60_000);
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page);
  await enter(context, page);
  const maya = (await kept(email))!;
  await page.close();
  // What her page had still sent when it was closed has to have come before the counting begins.
  let before = -1;
  while (before !== place.asked.length) { before = place.asked.length; await new Promise((done) => { setTimeout(done, 500); }); }
  // From here on nothing of hers may come up anywhere.
  const seen = await watch(context, /Maya|Lindqvist|maya@|Paper samples|Bea Oduya/), hers = async (at: Page | FrameLocator) => { expect(await kept(at)).toEqual(maya); expect(await lives(place, maya.session)).toBe(true); };
  const deftPage = await place.deft(context, HANNE), frame = inside(deftPage);
  await expect(title(frame, ASK)).toBeVisible();
  await hers(frame);

  for (const back of ['.back', '']) {
    const tab = back ? await opens(context, () => press(deftPage, signIn(frame))) : await opens(context, () => deftPage.getByRole('link', { name: 'Open in its own window' }).click());
    // Straight on to Deft, which says no.
    await tab.waitForURL(/\/oauth\/authorize/);
    const state = () => new URL(tab.url()).searchParams.get('state')!, no = state();
    await visit(tab, `${EMAIL}/signed-in?error=access_denied&state=${no}`);
    await expect(title(tab, AGAIN)).toBeVisible();
    await expect(tab.getByRole('alert')).toContainText('Deft did not sign you in.');
    await hers(tab);
    await tab.reload();
    await expect(tab.getByRole('alert')).toContainText('Deft did not sign you in.');
    await hers(tab);
    // The answer to the no, once more, and one that nobody asked for.
    for (const to of [`/signed-in?code=made-up&state=${no}`, '/signed-in?code=made-up&state=made-up', '/signed-in']) {
      await visit(tab, EMAIL + to);
      await expect(title(tab, AGAIN)).toBeVisible();
      await expect(tab).toHaveURL(`${EMAIL}/for`);
      await hers(tab);
    }
    // A thread in the address changes nothing about that.
    await visit(tab, `${EMAIL}/t/mb_1.t1`);
    await expect(title(tab, AGAIN)).toBeVisible();
    // Back from Deft by the button of the browser.
    await press(tab, tab.getByRole('button', { name: /Try again|Sign in with Deft/ }));
    await tab.waitForURL(/\/oauth\/authorize/);
    await tab.goBack();
    await expect(title(tab, AGAIN)).toBeVisible();
    await hers(tab);
    // In this browser it is the first one who is signed in to Deft.
    await press(tab, tab.getByRole('button', { name: /Try again|Sign in with Deft/ }));
    await allow(tab, 'Maya');
    await expect(tab.getByRole('alert')).toContainText('You are signed in to Deft as somebody else here. Sign in there as the person who opened Email, then try again.');
    await hers(tab);
    await until(() => place.one.store.db.prepare('SELECT count(*) FROM sessions').pluck().get() === 1, 'the session of the wrong person goes on');
    await tab.close();
  }
  await expect(title(frame, ASK)).toBeVisible();
  expect(place.asked.slice(before).filter((it) => it.session === maya.session)).toEqual([]);
  expect(seen).toEqual([]);

  // Now the second one signs in, and only her own mail comes.
  const tab = await opens(context, () => press(deftPage, signIn(frame)));
  await allow(tab, 'Hanne');
  await expect(title(tab, 'You are signed in')).toBeVisible();
  await expect(row(frame, HERS)).toBeVisible();
  await tab.getByRole('link', { name: 'open Email here' }).click();
  await expect(row(tab, HERS)).toBeVisible();
  expect(seen).toEqual([]);
  // Whoever would have shown it would have been seen.
  await tab.evaluate(() => { document.title = 'Maya'; });
  await expect.poll(() => seen.length).toBeGreaterThan(0);
  // The names are gone from this tab with the sign-in.
  expect(await tab.evaluate(() => sessionStorage.length)).toBe(0);
  await tab.close();
});

test('"Open in its own window" with an empty browser ends in the inbox, and is an ordinary window from then on', async ({ place }) => {
  const context = await place.browser(), page = await place.deft(context, MAYA);
  const tab = await opens(context, () => page.getByRole('link', { name: 'Open in its own window' }).click());
  await allow(tab, 'Maya');
  await expect(row(tab, SUBJECT)).toBeVisible();
  // The frame has it too.
  await expect(row(inside(page), SUBJECT)).toBeVisible();
  await tab.reload();
  await expect(row(tab, SUBJECT)).toBeVisible();
  // The same once more is the inbox at once.
  const two = await opens(context, () => page.getByRole('link', { name: 'Open in its own window' }).click());
  await expect(row(two, SUBJECT)).toBeVisible();
});

test('a new tab that opens in another browser, as out of an app on a phone: the person comes back, and the way out shows', async ({ place }) => {
  test.setTimeout(60_000);
  const app = await place.browser(), phone = await place.browser(), page = await place.deft(app, MAYA), email = inside(page), back = () => email.locator('html').evaluate(() => { dispatchEvent(new Event('focus')); });
  const tab = await opens(app, () => press(page, signIn(email)));
  await tab.close();
  const own = await phone.newPage();
  await visit(own, `${EMAIL}/for#${MAYA}.w_studio.back`);
  await allow(own, 'Maya');
  await expect(title(own, 'You are signed in')).toBeVisible();
  await expect(title(email, ASK)).toBeVisible();
  await back();
  await expect(title(email, APART)).toBeVisible({ timeout: 10_000 });
  await expect(email.getByRole('link', { name: 'Open Email in its own window' })).toHaveAttribute('href', `/for#${MAYA}.w_studio`);
  await press(page, email.getByRole('button', { name: 'Look again' }));
  await expect(title(email, ASK)).toBeVisible();
  // There the page is signed in, and opens the inbox.
  await visit(own, `${EMAIL}/for#${MAYA}.w_studio`);
  await expect(row(own, SUBJECT)).toBeVisible();
});

test('signing out of Deft with words that never came to the server: they are locked here, nobody else sees them, and the same person has them again', async ({ place }) => {
  test.setTimeout(60_000);
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), phone = isPhone(page), WORDS = 'Not with the server yet';
  await enter(context, page);
  const { session } = (await kept(email))!;
  // From here on the server gets no draft.
  await context.route(`${EMAIL}/api/drafts**`, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
  await email.getByRole('button', { name: phone ? 'Write' : /^New/ }).first().click();
  await email.getByRole('textbox', { name: 'Subject' }).fill('Plan');
  await email.getByRole('textbox', { name: 'Message' }).pressSequentially(WORDS);
  await deft(page, 'Sign out');
  await expect(title(page, 'Sign in to Deft')).toBeVisible();
  await until(async () => !(await lives(place, session)), 'the session goes on');
  await context.unroute(`${EMAIL}/api/drafts**`);
  expect(place.one.store.db.prepare('SELECT count(*) FROM drafts').pluck().get()).toBe(0);

  const seen = await watch(context, new RegExp(`Maya|${WORDS}`));
  await page.evaluate((as) => (window as unknown as { signIn(...as: string[]): void }).signIn(as, 'w_studio'), HANNE);
  await expect(title(email, ASK)).toBeVisible();
  await enter(context, page, 'Hanne', HERS);
  expect(seen).toEqual([]);
  await deft(page, 'Sign out');
  await expect(title(page, 'Sign in to Deft')).toBeVisible();

  await page.evaluate((as) => (window as unknown as { signIn(...as: string[]): void }).signIn(as, 'w_studio'), MAYA);
  await enter(context, page);
  await until(() => JSON.stringify(place.one.store.db.prepare('SELECT * FROM drafts').all()).includes(WORDS), 'the words did not come to the server');
});

test('one more permission out of the frame: it is given in a tab of its own, and the card in the frame knows it when the person is back', async ({ place }) => {
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), phone = isPhone(page);
  await enter(context, page);
  await row(email, SUBJECT).locator('[data-main]').click();
  await (phone ? email.getByRole('navigation', { name: 'This thread' }) : email.locator('.thread-bar')).getByRole('button', { name: 'More', exact: true }).click();
  await email.getByRole('menuitem', { name: 'Make an event' }).click();
  await email.locator('#event-title').fill('Look at the samples together');
  const card = email.getByRole('dialog', { name: 'New event' }), tab = await opens(context, () => card.getByRole('button', { name: 'Allow in Deft' }).click());
  await allow(tab, 'Maya');
  // Its own window has the card too, with all that was typed.
  await expect(tab.locator('#event-title')).toHaveValue('Look at the samples together');
  await tab.close();
  await email.locator('html').evaluate(() => { dispatchEvent(new Event('focus')); });
  await card.getByRole('button', { name: /^Save/ }).click();
  await until(() => place.one.deft.events.length === 1, 'the event did not come to Deft');
  await email.getByRole('button', { name: 'Open calendar' }).click();
  await expect(page).toHaveURL(`${DEFT}/calendar?event=${place.one.deft.events[0]!.id as string}`);
});

test('asking Defty out of the frame: the permission is given in a tab of its own, the words stay in the panel, and the draft lies in the frame', async ({ place }) => {
  const { defty } = place.one.deft;
  defty.knows = true;
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), panel = email.getByRole('region', { name: 'Defty' });
  await enter(context, page);
  await press(page, row(email, SUBJECT).locator('[data-main]'));
  await press(page, email.getByRole('button', { name: 'Ask Defty' }));
  await expect(panel).toContainText('Email needs one more permission from Deft.');
  await panel.getByLabel('What should Defty do?').fill('say yes, propose Friday');
  const draft = panel.getByRole('button', { name: 'Draft a reply' }), tab = await opens(context, () => press(page, draft));
  await allow(tab, 'Maya');
  // Its own window has the panel too, with the words in it. Neither of the two asks anything by itself.
  await expect(tab.getByRole('region', { name: 'Defty' }).getByLabel('What should Defty do?')).toHaveValue('say yes, propose Friday');
  await tab.close();
  await email.locator('html').evaluate(() => { dispatchEvent(new Event('focus')); });
  await expect(panel).not.toContainText('Email needs one more permission from Deft.');
  await expect(panel.getByLabel('What should Defty do?')).toHaveValue('say yes, propose Friday');
  expect(defty.questions).toEqual([]);
  await press(page, draft);
  await expect(email.getByRole('textbox', { name: 'Message' })).toContainText('Friday suits me.');
  expect(defty.questions).toHaveLength(1);
});

test('turned on in Deft while Email is out of sight: whoever comes back finds the button, without loading it anew', async ({ place }) => {
  const { defty } = place.one.deft, context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), button = email.getByRole('button', { name: 'Ask Defty' });
  await enter(context, page);
  await press(page, row(email, SUBJECT).locator('[data-main]'));
  await expect(email.locator('.mail-frame').first()).toBeVisible();
  await expect(button).toHaveCount(0);
  await deft(page, 'Tasks');
  defty.knows = true;
  place.one.clock.ahead += 6000;
  // This Deft leaves the keyboard in its menu.
  await deft(page, 'Email');
  await expect(button).toBeVisible();
  expect((await heard(page)).filter((it) => it.say === 'ready')).toHaveLength(1);
});

test('only the page of Deft at the top is heard', async ({ place }) => {
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page);
  await enter(context, page);
  // Another frame of Deft's own, and the page itself with words that are not the ones.
  await page.evaluate(async ([to, other]) => {
    const window_ = document.querySelector('iframe')!.contentWindow!.frames[0]!, frame = document.createElement('iframe');
    document.body.append(frame);
    const script = frame.contentDocument!.createElement('script');
    script.textContent = `parent.document.querySelector('iframe').contentWindow.frames[0].postMessage({ is: 'deft', v: 1, say: 'now', person: '${other}', workspace: 'w_studio', look: 'dark', shown: true }, '${to}'); parent.document.querySelector('iframe').contentWindow.frames[0].postMessage({ is: 'deft', v: 1, say: 'out' }, '${to}');`;
    frame.contentDocument!.body.append(script);
    for (const one of [{ is: 'deft', v: 1, say: 'now', person: other, workspace: 'w_studio' }, { is: 'deft', v: 2, say: 'out' }, { app: 'deft-email', v: 1, is: 'now', person: other, workspace: 'w_studio' }, 'out']) window_.postMessage(one, to!);
  }, [EMAIL, HANNE]);
  // What is said after it in the right words has come, so all of that was heard before.
  await deft(page, 'Dark');
  await expect(email.locator('html')).toHaveClass('dark');
  await expect(row(email, SUBJECT)).toBeVisible();
  expect((await heard(page)).some((it) => it.say === 'gone')).toBe(false);
});

test('it has the colours of Deft, also where the person chose others for its own window', async ({ place }) => {
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page);
  await deft(page, 'Dark');
  await expect(email.locator('html')).toHaveClass('dark');
  await enter(context, page);
  await expect(email.locator('html')).toHaveClass('dark');
  await deft(page, 'Light');
  await expect(email.locator('html')).toHaveClass('light');
  const own = await context.newPage();
  await visit(own, EMAIL);
  await expect(row(own, SUBJECT)).toBeVisible();
  await own.emulateMedia({ colorScheme: 'dark' });
  await expect(own.locator('html')).toHaveClass('dark');
  await expect(email.locator('html')).toHaveClass('light');
});

test('new mail does not take the keyboard out of Deft', async ({ place, quiet, browserName }) => {
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), look = page.getByRole('button', { name: 'Dark' });
  test.skip(isPhone(page), 'a phone has the list or the thread, not both');
  if (browserName === 'chromium') quiet(page);
  // Enough that the list draws other rows when one more comes.
  for (let i = 1; i <= 40; i++) place.boxes.maya.box.deliver({ from: { name: 'Lantern Books', email: 'news@lanternbooks.example' }, subject: `Notes from the shop, number ${i}`, text: 'What came in this week.', at: Date.now() - i * 86_400_000, unread: false });
  await enter(context, page);
  await expect(row(email, 'number 12')).toBeAttached();
  await row(email, SUBJECT).locator('[data-main]').click();
  await expect(row(email, SUBJECT).locator('[data-main]')).toBeFocused();
  await look.focus();
  place.boxes.maya.box.deliver({ from: { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, subject: 'One more thing', text: 'And the envelopes?' });
  await expect(row(email, 'One more thing')).toBeVisible();
  // The list has drawn itself anew, and has done what it does after that.
  await email.locator('html').evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await expect(look).toBeFocused();
});

test('what stands in place of the mail has the ground of the mail, so that nothing flashes when it opens', async ({ place }) => {
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), ground = (what: string) => email.locator(what).evaluate((el) => getComputedStyle(el).backgroundColor);
  const both = async (what: string) => { const light = await ground(what); await deft(page, 'Dark'); await expect(email.locator('html')).toHaveClass('dark'); const dark = await ground(what); await deft(page, 'Light'); await expect(email.locator('html')).toHaveClass('light'); return [light, dark]; };
  await expect(title(email, ASK)).toBeVisible();
  const before = await both('body');
  await enter(context, page);
  expect(before).toEqual(await both('main.panel'));
});

test('a screen reader tells the main parts and the regions of Deft and of Email apart', async ({ place, browserName }) => {
  test.skip(browserName !== 'chromium', 'the rules are the same in every browser');
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), same = async () => (await new AxeBuilder({ page: page as never }).withRules(['landmark-unique']).analyze()).violations.flatMap((one) => one.nodes.map((node) => node.target.join(' ')));
  await expect(title(email, ASK)).toBeVisible();
  expect(await same()).toEqual([]);
  await enter(context, page);
  await row(email, SUBJECT).locator('[data-main]').click();
  await expect(email.getByRole('region', { name: 'Messages' })).toBeVisible();
  expect(await same()).toEqual([]);
});

test('signing out of Email inside of the frame, with the keyboard alone, and in again', async ({ place }) => {
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), phone = isPhone(page);
  await expect(title(email, ASK)).toBeVisible();
  // The link is the first thing the Tab key meets in the frame.
  await email.locator('body').evaluate((body) => { body.tabIndex = -1; body.focus(); });
  await page.keyboard.press('Tab');
  await expect(signIn(email)).toBeFocused();
  const tab = await opens(context, () => page.keyboard.press('Enter'));
  await allow(tab, 'Maya');
  await expect(row(email, SUBJECT)).toBeVisible();
  await tab.close();
  const { session } = (await kept(email))!;
  await email.getByRole('button', { name: phone ? 'Places' : /places and mailboxes/ }).click();
  await email.getByRole('dialog').getByRole('button', { name: 'More options' }).click();
  await expect(email.getByRole('menuitem', { name: /Dark mode|Light mode/ })).toHaveCount(0);
  await email.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(email.getByRole('heading', { name: 'This device' })).toHaveCount(0);
  await expect(email.getByText('Inside of Deft Email has the colours of Deft.')).toBeVisible();
  await email.getByRole('button', { name: 'Sign out' }).click();
  await email.getByRole('dialog', { name: /Sign out/ }).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(title(email, ASK)).toBeVisible();
  expect([await kept(email), await lives(place, session)]).toEqual([null, false]);
  await enter(context, page);
  await email.getByRole('button', { name: phone ? 'Places' : /places and mailboxes/ }).click();
  await email.getByRole('dialog').getByRole('button', { name: 'More options' }).click();
  await email.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(email.getByRole('dialog', { name: /Sign out/ })).toBeVisible();
});

test('what stands in place of the mail reads well, light and dark, and has room for a finger', async ({ place, browserName }) => {
  test.skip(browserName !== 'chromium', 'the rules are the same in every browser');
  test.setTimeout(60_000);
  const context = await place.browser(), page = await place.deft(context, MAYA), email = inside(page), look = async (name: string, at: Page = page) => {
    if (process.env.PICTURES) await at.screenshot({ path: `test-results/inside/${name}-${isPhone(page) ? 'phone' : 'desk'}.png` });
    expect([name, await quietly(at)]).toEqual([name, []]);
    for (const one of [...await (at === page ? email : at).getByRole('link').all(), ...await (at === page ? email : at).getByRole('button').all()]) if (isPhone(page) && await one.evaluate((el) => el.matches('.btn'))) expect((await one.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  };
  await expect(title(email, ASK)).toBeVisible();
  await look('sign-in-light');
  await deft(page, 'Dark');
  await expect(email.locator('html')).toHaveClass('dark');
  await look('sign-in-dark');
  const tab = await opens(context, () => press(page, signIn(email)));
  await tab.waitForURL(/\/oauth\/authorize/);
  await email.locator('html').evaluate(() => { dispatchEvent(new Event('focus')); });
  await expect(title(email, APART)).toBeVisible({ timeout: 10_000 });
  await look('apart-dark');
  await visit(tab, `${EMAIL}/signed-in?error=access_denied&state=${new URL(tab.url()).searchParams.get('state')!}`);
  await expect(title(tab, AGAIN)).toBeVisible();
  await look('again-light', tab);
  await press(tab, tab.getByRole('button', { name: 'Try again' }));
  await allow(tab, 'Maya');
  await expect(title(tab, 'You are signed in')).toBeVisible();
  await look('done-light', tab);
  await expect(row(email, SUBJECT)).toBeVisible();
  if (process.env.PICTURES) await look('inbox-dark');
});

test.describe('two names that are two sites', () => {
  test.use({ names: { email: ELSEWHERE } });
  test('Email says that it needs a window of its own, and works there from the first moment', async ({ place }) => {
    const context = await place.browser(), page = await place.deft(context, MAYA);
    await expect(title(page, 'Email opens in its own window.')).toBeVisible();
    expect(await heard(page)).toEqual([{ is: 'deft-app', v: 1, say: 'own' }]);
    const tab = await opens(context, () => page.getByRole('link', { name: 'Open Email' }).click());
    await allow(tab, 'Maya');
    await expect(row(tab, SUBJECT)).toBeVisible();
    expect(new URL(tab.url()).origin).toBe(ELSEWHERE);
  });
});

test.describe('both on one computer', () => {
  test.use({ names: async ({}, use, { parallelIndex }) => { await use({ deft: `http://localhost:${5760 + parallelIndex}`, email: `http://127.0.0.1:${5770 + parallelIndex}` }); } }); // eslint-disable-line no-empty-pattern
  test('they are two sites to a browser: a window of its own, which begins empty and ends in the inbox', async ({ place }) => {
    const context = await place.browser(), page = await place.deft(context, MAYA);
    await expect(title(page, 'Email opens in its own window.')).toBeVisible();
    const tab = await opens(context, () => page.getByRole('link', { name: 'Open Email' }).click());
    await allow(tab, 'Maya');
    await expect(row(tab, SUBJECT)).toBeVisible();
    // Somebody else opens it in the same browser.
    const seen = await watch(context, /Maya|Lindqvist|Paper samples/, place.email), hanne = await context.newPage();
    await visit(hanne, `${place.email}/for#${HANNE}.w_studio`);
    await allow(hanne, 'Hanne');
    await expect(row(hanne, HERS)).toBeVisible();
    expect(seen).toEqual([]);
  });
});
