/**
 * Email inside of Deft, both as they are: a whole Deft from an image that was built on this machine, Email from ours, walked in a browser from the window that sets Email up to the day it is taken out again.
 * DEFT_IMAGE=<that image> DEFT_FOLDER=<the source it was built from> node test/beside/inside.ts
 * It needs what walk.ts needs. The pictures, the three films and summary.json go to test-results/inside-deft.
 */
import { AxeBuilder } from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect as plain, type Browser, type BrowserContext, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { Film } from './film.ts';
import { connectMailbox, invite, join as joinDeft, PASSWORD, signUp } from './people.ts';
import { DEFT, EMAIL, MAIL, PEOPLE, sleep, Town, until } from './town.ts';

const OUT = join(MAIL, 'test-results/inside-deft'), IMAGE = process.env.DEFT_IMAGE ?? '', FOLDER = process.env.DEFT_FOLDER ?? '', began = Date.now(), HOLD = 1500;
/** A name on another site than Deft's, and one where something else answers. */
const ELSEWHERE = 'https://mails.example', SHOP = 'https://shop.team.example';
const expect = plain.configure({ timeout: 15_000 });
if (!IMAGE || !FOLDER) throw new Error('DEFT_IMAGE names the image of Deft that was built on this machine, and DEFT_FOLDER the source it was built from.');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// ── What is written down ────────────────────────────────────────
type Check = { check: string; ok: boolean; why?: string; /** A fault on Deft's side that is known and does not stop the walk. */ inDeft?: string };
type Step = { step: string; part: string; ok: boolean; seconds: number; pictures: string[]; checks: Check[]; why?: string };
const steps: Step[] = [], films: { film: string; seconds: number; megabytes: number; steps: number }[] = [], town = new Town();
const seconds = (since = began) => Math.round((Date.now() - since) / 1000), said = (error: unknown) => String((error as Error)?.stack ?? error).replace(/\u001b\[\d+m/g, '').slice(0, 1500);
let now: Step = { step: '', part: '', ok: true, seconds: 0, pictures: [], checks: [] }, part = 'Before', film: Film | null = null, here: Page, pictures = 0;

/** One thing that must be so. When it is not, the step ends there and the run fails. */
const see = async (check: string, look: () => unknown): Promise<void> => { try { await look(); now.checks.push({ check, ok: true }); } catch (error) { now.checks.push({ check, ok: false, why: said(error) }); throw error; } };
/** The same for something that is wrong in the Deft of today. It is said, and the walk goes on. */
const seeInDeft = async (check: string, file: string, look: () => unknown): Promise<void> => { try { await look(); now.checks.push({ check, ok: true }); } catch (error) { now.checks.push({ check, ok: false, why: said(error).slice(0, 300), inDeft: file }); console.log(`in Deft       ${check} (${file})`); } };
const show = async (page: Page): Promise<void> => { here = page; await film?.show(page); };
const picture = async (name: string, page = here): Promise<void> => { const file = `${String(++pictures).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/^(.{70}[^-]*)-.*$/, '$1')}.png`; await page.screenshot({ path: join(OUT, file) }).then(() => now.pictures.push(file), () => { pictures--; }); };
/** Nothing turns any more, and nothing is on its way into its place. */
const calm = (page: Page): Promise<unknown> => until(async () => (await Promise.all(page.frames().map(async (frame) => {
  for (let one = frame; one.parentFrame(); one = one.parentFrame()!) if (!await one.frameElement().then((el) => el.isVisible(), () => false)) return true;
  return frame.evaluate(() => ![...document.querySelectorAll('[aria-busy="true"], .animate-spin, .ring')].some((el) => el.checkVisibility({ visibilityProperty: true })) && !document.getAnimations().some((one) => one.playState === 'running' && one.effect?.getComputedTiming().iterations !== Infinity)).catch(() => false);
}))).every(Boolean), 'something still turns or moves');
const step = async (name: string, page: Page | undefined, work: () => Promise<void>): Promise<void> => {
  const at = Date.now();
  now = { step: name, part, ok: true, seconds: 0, pictures: [], checks: [] };
  film?.step(name);
  try {
    if (!page) throw new Error('the page that this step begins with was never opened');
    await show(page);
    // Time to read the words, before anything moves.
    if (film) await sleep(HOLD / 3);
    await work();
    await calm(here);
  } catch (error) { now.ok = false; now.why = said(error); }
  if (film) await sleep(HOLD);
  await picture(now.ok ? name : `FAILED ${name}`);
  now.seconds = seconds(at);
  steps.push(now);
  console.log(`${now.ok ? 'ok    ' : 'NOT SO'} ${String(seconds()).padStart(5)} s  ${name}${now.why ? `\n${now.why}` : ''}`);
};
/** A film of what is done in `work`, with one line of words for each step. */
const filmed = async (file: string, screen: ConstructorParameters<typeof Film>[1], work: () => Promise<void>): Promise<void> => {
  const count = steps.length;
  film = new Film(OUT, screen);
  part = file;
  try { await work(); } finally {
    const done = film, path = join(OUT, `${file}.webm`);
    film = null;
    now = { step: `${file} can be watched`, part: file, ok: true, seconds: 0, pictures: [], checks: [] };
    try {
      await done.save(path);
      const long = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], { encoding: 'utf8' })), large = statSync(path).size / 1e6;
      films.push({ film: `${file}.webm`, seconds: Math.round(long), megabytes: Math.round(large * 100) / 100, steps: steps.length - count });
      await see('it has 30 to 150 seconds', () => { if (!(long >= 30 && long <= 150)) throw new Error(`it has ${long} seconds`); });
      await see('it has less than 10 MB', () => { if (large >= 10) throw new Error(`it has ${large} MB`); });
    } catch (error) { now.ok = false; now.why = said(error); console.error(now.why); }
    steps.push(now);
    part = 'More';
  }
};

// ── People, and what the browser says about them ────────────────
const wrong: string[] = [], /** What was said about a server that does not run, and about what is only the doing of this walk. */ leftOut: string[] = [];
let /** Email does not run, or it starts just now. */ stopped = false, /** The one who looks for faults puts a script into every frame, also into the one of a mail, which lets none in. */ looking = false;
const desk = { viewport: { width: 1440, height: 960 }, colorScheme: 'light' } as const, phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, colorScheme: 'light' } as const;
type Person = { name: string; context: BrowserContext; page: Page };
const person = async (name: string, browser: Browser = town.browser, screen: Parameters<Browser['newContext']>[0] = desk): Promise<Person> => {
  const context = await browser.newContext(screen);
  context.setDefaultTimeout(15_000);
  context.on('weberror', (error) => { wrong.push(`${name}, ${now.step}: ${said(error.error()).slice(0, 400)}`); });
  context.on('console', (line) => {
    if (line.type() !== 'error') return;
    const text = `${line.text()} ${line.location().url}`;
    // A container that starts or stops changes the networks of this machine, a moment later too, and the browser breaks off what it is loading just then.
    const ours = (stopped && /Failed to load resource|net::ERR_|WebSocket connection/.test(text)) || /ERR_NETWORK_CHANGED/.test(text) || (looking && /Blocked script execution in '[^']*' because the document's frame is sandboxed/.test(text));
    (ours ? leftOut : wrong).push(`${name}, ${now.step}: ${text.slice(0, 400)}`);
  });
  const page = await context.newPage(), go = page.goto.bind(page);
  page.goto = (to, how) => go(to, how).catch((error: unknown) => { if (!/ERR_NETWORK_CHANGED/.test(String(error))) throw error; return go(to, how); });
  return { name, context, page };
};
/** While Email stops, starts or is away. */
const without = async <T>(work: () => Promise<T>): Promise<T> => { stopped = true; try { return await work(); } finally { stopped = false; } };

const inEmail = (page: Page): FrameLocator => page.frameLocator('iframe[title="Email"]').frameLocator('iframe');
const row = (at: Page | FrameLocator, subject: string): Locator => at.locator('.row[data-row]', { hasText: subject });
const menu = (page: Page, name: string): Locator => page.locator('aside').getByRole('link', { name, exact: true });
const card = (page: Page): Locator => page.getByRole('region', { name: 'Runs on your own server' });
/** The card lies at the end of a long page. */
const toCard = (page: Page): Promise<void> => card(page).evaluate((el) => el.scrollIntoView({ block: 'end' }));
const press = (page: Page, one: Locator): Promise<void> => (page.viewportSize()!.width < 720 ? one.tap() : one.click());
/** What a press opens in a tab of its own. */
const opens = async (page: Page, one: Locator): Promise<Page> => (await Promise.all([page.context().waitForEvent('page'), press(page, one)]))[0];
const more = async (page: Page, item: string): Promise<void> => { await page.getByRole('button', { name: 'More options' }).last().click(); await page.getByRole('menuitem', { name: item }).click(); };
const signInToDeft = async (page: Page, email: string): Promise<void> => { await page.locator('#login-email').fill(email); await page.locator('#login-password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.waitForURL((url) => !url.pathname.startsWith('/login')); };
const signOutOfDeft = async (page: Page): Promise<void> => { await more(page, 'Log out'); await page.waitForURL('**/login**'); };
const signIn = (page: Page): Locator => inEmail(page).getByRole('link', { name: 'Sign in' });
const allow = async (tab: Page): Promise<void> => {
  const yes = tab.getByRole('button', { name: 'Allow access' });
  // It lies at the end of the page of Deft.
  await yes.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  await expect(yes).toBeInViewport({ ratio: 1 });
  if (film) await sleep(HOLD / 2);
  await press(tab, yes);
};
/** From the way in that stands in the frame to the mail, over the tab in which Deft asks. */
const enter = async (page: Page): Promise<void> => { const tab = await opens(page, signIn(page)); await allow(tab); await expect(tab.getByRole('heading', { name: 'You are signed in' })).toBeVisible(); await tab.close(); };
const openMail = async (page: Page, subject: string): Promise<void> => { await press(page, row(inEmail(page), subject).locator('[data-main]')); await expect(inEmail(page).locator('.mail-frame').first()).toBeVisible(); };
const write = (page: Page, words: string): Promise<void> => inEmail(page).getByRole('textbox', { name: 'Message' }).pressSequentially(words, { delay: 35 });
/** A browser tells a page that the person is back from another tab. Playwright keeps every page as if they had never left it. */
const isBack = (page: Page): Promise<void> => inEmail(page).locator('html').evaluate(() => { dispatchEvent(new Event('focus')); });
/** The sign-in that Email keeps in this browser. */
const kept = (at: Page | FrameLocator): Promise<string | null> => at.locator('html').evaluate(() => (JSON.parse(localStorage.getItem('deft-email:session') ?? 'null') as { session: string } | null)?.session ?? null);
const ground = (at: Locator): Promise<string> => at.evaluate((el) => { for (let one: Element | null = el; one; one = one.parentElement) { const color = getComputedStyle(one).backgroundColor; if (color !== 'rgba(0, 0, 0, 0)') return color; } return ''; });
const looksLike = async (page: Page, look: 'light' | 'dark'): Promise<void> => { await more(page, look === 'dark' ? 'Dark mode' : 'Light mode'); await expect(page.locator('html')).toHaveClass(look === 'dark' ? /dark/ : /^(?!.*dark)/); };

/** What axe finds in one of the three places that are looked at here. What else it finds in Deft is only counted. */
const elsewhere = new Set<string>();
const faults = async (page: Page, within: string): Promise<string[]> => {
  looking = true;
  try {
    const { violations } = await new AxeBuilder({ page: page as never }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze(), found: string[] = [];
    for (const { id, nodes } of violations) for (const { target } of nodes) {
      const at = target.map(String), name = `${id}: ${at.join(' ')}`;
      if (at.length > 1 || await page.locator(at[0]!).first().evaluate((el, within) => el.closest(within) !== null, within).catch(() => false)) found.push(name); else elsewhere.add(name);
    }
    return found;
  } finally { looking = false; }
};
const CARD = 'section[aria-labelledby="address-apps-title"]', WINDOW = '[role="dialog"]', FRAME = '[data-address-app]';
const NAMES = 'apps/web/src/components/apps/home/address-apps-section.tsx: the button says "Change address" and is called "Change the address of Email"';

// ── The mail ────────────────────────────────────────────────────
const HOUR = 3_600_000, bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, oscar = { name: 'Oscar Lind', email: 'oscar@harbourprint.example' }, ines = { name: 'Ines Duarte', email: 'ines@northwind.example' }, tomas = { name: 'Tomás Reyes', email: 'tomas@papermill.example' };
const SAMPLES = 'Paper samples for the spring book', PROOF = 'Proof of the cover', TABLE = 'A table for six on Tuesday', PAPERS = 'Five papers for winter', HALF = 'Dear Oscar, the cover looks very good. Only the title', REST = ' could stand a little higher';
const older: [string, string, string, string][] = [['Ines Duarte', ines.email, 'Can we move Thursday to 14:00?', 'The printer comes at eleven now.'], ['Tomás Reyes', tomas.email, 'Cooler grey, 120 g', 'Number 14 is on its way to you.'], ['City Library', 'info@library.example', 'New opening hours', 'From January on we open at nine.'], ['Harbour Trains', 'service@trains.example', 'Your trip on Friday', 'Coach 4, seat 61.'], ['Type Notes', 'letter@typenotes.example', 'A serif with good manners', 'It reads well in small sizes.'], ['Bindery Guild', 'list@bindery.example', 'Thread or glue?', 'A short answer to a long question.'], ['Ana Prado', 'ana@bookcorner.example', 'Do you still have the calendar?', 'I would like two of them.'], ['Lena Holm', 'lena@holm.example', 'Thank you', 'The notebooks are lovely.'], ['Paper Museum', 'visit@papermuseum.example', 'A walk through the mill', 'Every first Sunday.']];
/** A cover as a picture, drawn by the browser itself. */
const cover = async (): Promise<Buffer> => { const page = await town.browser.newPage({ viewport: { width: 640, height: 860 } }); try { await page.setContent('<body style="margin:0;height:100vh;background:#d9e2dc;font-family:Georgia,serif;color:#22342c;display:grid;grid-template-rows:1fr auto;padding:72px 56px;box-sizing:border-box"><div><div style="font-size:74px;line-height:1.02">The Tide<br>Table</div><div style="margin-top:22px;font-size:24px">Poems for a harbour</div><div style="margin-top:70px;height:230px;border-radius:50%;background:radial-gradient(circle at 34% 32%,#f7efdc,#e0b56c 58%,#b9793a)"></div></div><div style="font-size:20px">Lantern Books, spring</div>'); return await page.screenshot(); } finally { await page.close(); } };
const withCover = (to: string, picture: Buffer): Buffer => Buffer.from(['Message-ID: <proof@made-up.example>', `From: ${oscar.name} <${oscar.email}>`, `To: ${to}`, `Subject: ${PROOF}`, `Date: ${new Date(Date.now() - 2 * HOUR).toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain; charset=utf-8', '', 'Hi Hanne,', '', 'Here is the proof of the cover. Is the title where you want it?', '', 'Oscar', '--b', 'Content-Type: image/png; name="Cover.png"', 'Content-Disposition: attachment; filename="Cover.png"', 'Content-Transfer-Encoding: base64', '', picture.toString('base64').replace(/.{76}/g, '$&\r\n'), '--b--', ''].join('\r\n'));

const git = (folder: string): string => execFileSync('git', ['-c', 'safe.directory=*', '-C', folder, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const commits = { email: git(MAIL), deft: git(FOLDER) };
try {
  await town.begin(Object.values(PEOPLE), { slowMo: 300, sites: { [ELSEWHERE]: 'reverse_proxy 127.0.0.1:8790', [SHOP]: 'header Content-Type "text/html; charset=utf-8"\n  respond `<!doctype html><title>The shop</title><h1>The shop opens at nine</h1>`' } });
  const box = town.house.box(PEOPLE.hanne, { folders: ['Sent', 'Archive'], sent: true }), hers = town.house.box(PEOPLE.maya, { folders: ['Sent'] });
  older.forEach(([name, email, subject, text], i) => box.deliver({ from: { name, email }, subject, text, at: Date.now() - (i + 1) * 21 * HOUR, unread: false }));
  box.deliver({ from: { name: 'The Weekly Sheet', email: 'news@weeklysheet.example' }, subject: PAPERS, text: 'What came in this week.', html: `<p>What came in this week. <a href="${SHOP}/">All five</a> are in the shop.</p>`, at: Date.now() - 26 * HOUR, unread: false });
  box.deliver({ raw: withCover(PEOPLE.hanne, await cover()), at: Date.now() - 2 * HOUR });
  box.deliver({ from: bea, subject: SAMPLES, text: 'Hi Hanne,\n\nThe three samples have arrived. The uncoated one feels right, but the grey is a little warm.\n\nCould you ask the mill for a cooler grey? I need it by Friday.\n\nBea', messageId: 'samples@made-up.example', at: Date.now() - HOUR });
  hers.deliver({ from: tomas, subject: 'The harbour in the morning', text: 'A picture follows when the fog is gone.', at: Date.now() - 30 * HOUR, unread: false });
  hers.deliver({ from: ines, subject: TABLE, text: 'Hi Maya,\n\nShall I book the table by the window for six? They keep it until tonight.\n\nInes', messageId: 'table@made-up.example', at: Date.now() - HOUR / 2 });

  // ── A Deft without any such app ───────────────────────────────
  if (!process.env.MORE_COMPOSE) town.email('build');
  await town.startDeft();
  /** One person at a desk, and a phone. A true phone keeps the frames of one site in one process, and only so the browser counts its points once in them. */
  const small = await town.open(300, '--disable-site-isolation-trials'), hanne = await person('Hanne'), maya = await person('Maya', small, phone), page = hanne.page, email = inEmail(page), dialog = page.getByRole('dialog');
  const invited: Record<'maya' | 'jonas', string> = { maya: '', jonas: '' };
  await step('A Deft to which nobody has added an app: its menu is as ever', page, async () => {
    await signUp(page, 'Hanne Vik', 'hanne@studio.example', 'Studio');
    await page.getByText('Skip for now').click();
    await page.waitForURL('**/dashboard');
    await see('this Deft was built from the commit that is named', () => expect(execFileSync('docker', ['image', 'inspect', IMAGE, '--format', '{{index .Config.Labels "org.opencontainers.image.revision"}}'], { encoding: 'utf8' }).trim()).toBe(commits.deft));
    await see('the menu has what it always had, and nothing more', async () => { await expect(menu(page, 'Notifications')).toBeVisible(); expect(await page.locator('aside a.deft-nav-row').allInnerTexts()).toEqual(['Chat', 'Tasks', 'Knowledge', 'Calendar', 'Drive', 'Notifications']); });
    await see('nothing in the page is in a frame', () => expect(page.locator('iframe')).toHaveCount(0));
    // Deft says once that it has no AI provider. It would lie over the pictures.
    await page.getByRole('status').filter({ hasText: 'AI features are off' }).getByRole('button', { name: 'Dismiss' }).click();
  });
  if (!steps[0]!.ok) throw new Error('nobody is there to go on');
  // What the others need, and a word in the chat.
  invited.maya = await invite(page, 'maya@studio.example');
  invited.jonas = await invite(page, 'jonas@studio.example', 'guest');
  await page.goto(`${DEFT}/chat`);
  await page.getByRole('textbox', { name: 'Message #general' }).fill('Good morning! The paper samples are on my desk.');
  await page.keyboard.press('Enter');
  await expect(page.getByText('The paper samples are on my desk.')).toBeVisible();
  await page.goto(`${DEFT}/dashboard`);
  const me = await page.evaluate(async () => (await (await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${localStorage.getItem('deft-access-token')}` } })).json()) as { org: { id: string }; user: { id: string } });

  // ── Film 1: from nothing to an answer that has arrived ────────
  let lines: string[] = [];
  const typed = () => page.getByRole('region', { name: 'What to type on your server' }).innerText().then((text) => text.split('\n'));
  /** Email is started with what the window of Deft shows, and with nothing else. */
  const startAs = async (lines: string[]) => without(async () => { for (const line of lines) { const [, name, value] = /^echo (\w+)=(\S+) >>? \.env$/.exec(line) ?? []; if (name) town.settings[name] = value!; } town.email('up', '-d', '--no-build', '--wait'); await town.answers(); });
  await filmed('film-1-set-up-sign-in-and-answer', { width: 1440, height: 960 }, async () => {
    await step('An owner opens Settings, then Apps', page, async () => { await more(page, 'Settings'); await menu(page, 'Apps').click(); await see('the page of the apps is open', () => expect(page.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible()); });
    await step('At its end stands what runs on your own server: Email, not added yet', page, async () => {
      await card(page).evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'smooth' }));
      await see('the card says that Email is not added yet', () => expect(card(page)).toContainText('Not added yet'));
    });
    await step('Set up: Deft proposes an address, and shows what to type on the server', page, async () => {
      await card(page).getByRole('button', { name: 'Set up Email' }).click();
      await see('the address lies beside the one of Deft', () => expect(dialog.getByLabel('Where will Email be?')).toHaveValue(EMAIL));
      lines = await typed();
      const guide = /```sh\n( {3}git clone[\s\S]+?)```/.exec(readFileSync(join(MAIL, 'README.md'), 'utf8').split('## Email inside Deft')[1]!)![1]!.trimEnd().split('\n').map((line) => line.trim().replace('the-id-of-your-workspace', me.org.id));
      await see('the lines are those of the guide of Email, with the id of this workspace', () => expect(lines).toEqual(guide));
      await seeInDeft('every line has its margin in the box', 'apps/web/src/components/apps/address-app-setup.tsx: the box of the lines is too narrow for the one with the id of the workspace', async () => { expect(await page.getByRole('region', { name: 'What to type on your server' }).evaluate(async (el) => { await document.fonts.ready; const text = document.createRange(); text.selectNodeContents(el); return Math.round(el.getBoundingClientRect().right - text.getBoundingClientRect().right); }), 'points between the longest line and the edge').toBeGreaterThanOrEqual(10); });
    });
    await step('They were typed on the server. "Check" asks whether Email answers', page, async () => {
      await film!.rest(() => startAs(lines));
      await see('Email runs with what the window showed', () => { const env = JSON.parse(execFileSync('docker', ['inspect', 'deft-email-email-1', '--format', '{{json .Config.Env}}'], { encoding: 'utf8' })) as string[]; for (const [name, value] of [['DEFT_URL', DEFT], ['DEFT_EMAIL_URL', EMAIL], ['DEFT_EMAIL_WORKSPACE', me.org.id], ['DEFT_API_URL', '']]) expect(env).toContain(`${name}=${value}`); });
      await see('and it belongs to this workspace from its first start, without an address in the log', () => { const log = town.email('logs', '--no-log-prefix', 'email'); expect(log).toContain(`Deft answers at ${DEFT}.`); expect(log).not.toContain('/#/door/'); });
      await dialog.getByRole('button', { name: 'Check' }).click();
      await see('Email answers', () => expect(dialog.getByText('Email answers.')).toBeVisible());
    });
    await step('"Add it for everybody", and where the key of its data is', page, async () => {
      await dialog.getByRole('button', { name: 'Add it for everybody' }).click();
      await see('the window says that everybody but guests has it now', () => expect(dialog).toContainText('Everybody but guests has it in the menu now.'));
      const command = await page.getByRole('region', { name: 'What to type to see the key' }).innerText();
      await see('the line for the key is the one of the guide, and it shows the key', () => { expect(readFileSync(join(MAIL, 'README.md'), 'utf8')).toContain(command); expect(town.email('exec', '-T', ...command.split(' ').slice(3))).toMatch(/^[A-Za-z0-9+/]{43}=$/m); });
    });
    await step('Email is in the menu of Deft', page, async () => {
      await dialog.getByRole('button', { name: 'Done' }).click();
      await see('the card says that it is added, and where', async () => { await expect(card(page)).toContainText('Added'); await expect(card(page)).toContainText(new URL(EMAIL).host); });
      await seeInDeft('the card is still in sight', 'apps/web/src/components/apps/home/address-apps-section.tsx: after "Done" the page is at its top, because the button that opened the window is gone', () => expect(card(page)).toBeInViewport({ timeout: 2000 }));
      // Whoever wants to see it goes down again.
      await card(page).evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'smooth' }));
      await calm(page);
      await picture('The card says that Email is added');
      await sleep(HOLD);
      await page.getByRole('link', { name: 'Back to workspace' }).click();
      await see('the menu has one row more', async () => { await expect(menu(page, 'Email')).toBeVisible(); expect(await page.locator('aside a.deft-nav-row').allInnerTexts()).toEqual(['Chat', 'Tasks', 'Knowledge', 'Calendar', 'Drive', 'Email', 'Notifications']); });
    });
    await step('It opens beside the menu, and asks her to sign in once', page, async () => {
      await menu(page, 'Email').click();
      await see('Email asks for the sign-in', () => expect(email.getByRole('heading', { name: 'Sign in to Email with your Deft account' })).toBeVisible());
      await see('above it stands whose page it is', () => expect(page.locator(FRAME).getByText(new URL(EMAIL).host, { exact: true })).toBeVisible());
      await see('it has the ground of the page around it', async () => expect(await ground(email.locator('main'))).toBe(await ground(page.locator(FRAME))));
    });
    let tab!: Page;
    await step('A new tab: Deft shows what Email may do', page, async () => {
      tab = await opens(page, signIn(page));
      await show(tab);
      await see('Deft asks, with its own page at its own address', async () => { await expect(tab.getByText('Connect Deft to Email?')).toBeVisible(); expect(new URL(tab.url()).origin).toBe(DEFT); await expect(tab.getByText('Signed in as Hanne Vik')).toBeVisible(); });
    });
    await step('She allows it, and may close that tab', tab, async () => {
      await allow(tab);
      await see('the tab says that it can be closed', async () => { await expect(tab.getByRole('heading', { name: 'You are signed in' })).toBeVisible(); await expect(tab.getByText('Go back to Deft; this tab can be closed.')).toBeVisible(); });
    });
    await step('Inside of Deft Email knows her now, and asks for her mailbox', page, async () => { await tab.close(); await see('the way to a mailbox is there without a press', () => expect(email.getByLabel('Email address')).toBeVisible()); });
    await step('She connects it, and her mail stands inside of Deft', page, async () => {
      await connectMailbox(email, PEOPLE.hanne, town.house.password);
      await see('the list has her mail', async () => { await expect(row(email, SAMPLES)).toBeVisible({ timeout: 30_000 }); await expect(row(email, 'New opening hours')).toBeAttached(); });
      await see('there is one menu, the one of Deft', () => expect(email.getByRole('complementary', { name: 'Menu' })).toHaveCount(0));
    });
    await step('She reads a mail', page, async () => { await openMail(page, SAMPLES); await see('its text is there', () => expect(email.locator('.mail-frame').first().contentFrame().getByText('Could you ask the mill for a cooler grey?')).toBeVisible()); });
    await step('She answers it', page, async () => {
      await email.getByRole('button', { name: 'Reply', exact: true }).first().click();
      await write(page, 'Hi Bea,\n\nI ask them today. You have the sheets on Thursday.\n\nHanne');
      await see('it is saved while she writes', () => expect(email.getByText(/^Saved \d/)).toBeVisible());
    });
    await step('Send: for ten seconds she could still take it back', page, async () => { await email.getByRole('button', { name: 'Send', exact: true }).click(); await see('Email counts', () => expect(email.getByText(/^Sending/)).toBeVisible()); });
    await step('It is sent, and it has arrived', page, async () => {
      await film!.rest(() => see('Email says so', () => expect(email.getByText('Sent.', { exact: true })).toBeVisible({ timeout: 40_000 })));
      await picture('Email says that the answer is sent');
      await see('the mail server has it, for the right person and with her words', () => { const [mail] = box.went; expect(mail!.to).toEqual([bea.email]); expect(Buffer.from(mail!.wire).toString('utf8')).toContain('You have the sheets on Thursday.'); });
      await see('a copy lies in Sent', () => until(() => box.mails().some((one) => one.place === 'sent' && Buffer.from(one.raw).includes('I ask them today.')), 'there is no copy in Sent'));
      await see('and nothing waits any more', () => expect(email.locator('.delivery')).toHaveCount(0));
    });
  });

  // ── Film 2: between the two ───────────────────────────────────
  // A task needs a project, and a new Deft has none.
  await menu(page, 'Tasks').click();
  await page.getByRole('button', { name: 'Create project' }).last().click();
  await page.getByPlaceholder('e.g. Mobile App').fill('Spring book');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await page.waitForURL(/project=/);
  await menu(page, 'Email').click();
  await expect(row(email, PROOF)).toBeVisible();
  let own!: Page;
  await filmed('film-2-between-email-and-deft', { width: 1440, height: 960 }, async () => {
    await step('A reply, half written', page, async () => { await openMail(page, PROOF); await email.getByRole('button', { name: 'Reply', exact: true }).first().click(); await write(page, HALF); await email.locator('html').evaluate(() => { document.documentElement.dataset.never = 'loaded anew'; }); });
    await step('She goes to her tasks in Deft', page, async () => { await menu(page, 'Tasks').click(); await see('Deft shows its tasks, and nothing of Email', async () => { await expect(page.getByRole('button', { name: 'New task' }).first()).toBeVisible(); await expect(page.locator(FRAME)).toBeHidden(); }); });
    await step('Back in Email everything stands as it was', page, async () => {
      await menu(page, 'Email').click();
      await see('her words are there, in the same editor', () => expect(email.getByRole('textbox', { name: 'Message' })).toContainText(HALF));
      await see('the frame was never loaded anew', () => expect(email.locator('html[data-never]')).toHaveCount(1));
    });
    await step('Another mail becomes a task', page, async () => { await openMail(page, SAMPLES); await email.locator('.thread-bar').getByRole('button', { name: 'Make a task' }).click(); await see('Email has read the title and the day out of it', async () => { await expect(email.locator('#task-title')).toHaveValue(/cooler grey/); await expect(email.getByLabel('Due')).toHaveValue(/^\d{4}-\d\d-\d\d$/); }); });
    await step('The task is in Deft, and stands under the subject', page, async () => { await email.getByRole('dialog').getByRole('button', { name: /^Create task/ }).click(); await see('Email says so', () => expect(email.getByText('The task is in Deft.')).toBeVisible()); await see('it stands under the subject', () => expect(email.locator('.links a.chip', { hasText: 'cooler grey' })).toBeVisible()); });
    await step('She presses it, and Deft opens it beside its menu', page, async () => {
      const tabs = hanne.context.pages().length;
      await email.locator('.links a.chip', { hasText: 'cooler grey' }).click();
      await see('Deft shows the task, in this same tab', async () => { await page.waitForURL(/\/tasks\?task=/); await expect(page.getByText('Due date', { exact: true }).last()).toBeVisible(); await expect(page.getByText(/cooler grey/).last()).toBeVisible(); await expect(menu(page, 'Email')).toBeVisible(); });
      await see('no new tab', () => expect(hanne.context.pages()).toHaveLength(tabs));
    });
    await step('A file of a mail: "Save to Drive" needs one more yes', page, async () => {
      await menu(page, 'Email').click();
      await row(email, PROOF).locator('[data-main]').click();
      await email.getByRole('button', { name: /Cover\.png/ }).first().click();
      await expect(email.getByRole('dialog').getByRole('img').first()).toBeVisible();
      await email.getByRole('dialog').getByRole('button', { name: 'Save to Drive' }).click();
      await see('Email says what it needs, and why', () => expect(email.getByRole('dialog')).toContainText('To save files, Email needs one more permission from Deft.'));
    });
    await step('She gives it in a new tab, comes back, and saves the file', page, async () => {
      const tab = await opens(page, email.getByRole('button', { name: 'Allow in Deft' }));
      await show(tab);
      await allow(tab);
      await tab.waitForURL((url) => url.origin === EMAIL);
      await expect(tab.getByRole('button', { name: 'Save to Drive' })).toBeVisible();
      await tab.close();
      await show(page);
      await isBack(page);
      await expect(email.getByRole('button', { name: 'Allow in Deft' })).toHaveCount(0);
      await email.getByRole('dialog').getByRole('button', { name: 'Save to Drive' }).click();
      await see('Email says that it is in the drive', () => expect(email.getByText('Cover.png is in your drive.')).toBeVisible({ timeout: 30_000 }));
      await sleep(HOLD);
      await email.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
      await see('it stands under the subject', () => expect(email.locator('.links a.chip', { hasText: 'Cover.png' })).toBeVisible());
    });
    await step('The file opens in Deft', page, async () => {
      await email.locator('.links a.chip', { hasText: 'Cover.png' }).click();
      await see('Deft shows the file', async () => { await page.waitForURL(/\/f\/[0-9a-f-]{36}$/); await expect(page.getByRole('heading', { name: 'Cover.png' })).toBeVisible(); await expect(page.getByRole('img', { name: 'Cover.png' })).toBeVisible(); });
    });
    await step('Dark in Deft, and Email goes along', page, async () => {
      await menu(page, 'Email').click();
      await expect(row(email, PROOF)).toBeVisible();
      await looksLike(page, 'dark');
      await see('Email is dark too, on the same ground', async () => { await expect(email.locator('html')).toHaveClass('dark'); expect(await ground(email.locator('main'))).toBe(await ground(page.locator(FRAME))); });
    });
    await step('And light again', page, async () => { await looksLike(page, 'light'); await see('Email is light too, on the same ground', async () => { await expect(email.locator('html')).toHaveClass('light'); expect(await ground(email.locator('main'))).toBe(await ground(page.locator(FRAME))); }); });
    await step('The link above the frame: a mail in the own window of Email', page, async () => {
      own = await opens(page, page.getByRole('link', { name: /Open in its own window/ }));
      await show(own);
      await expect(row(own, SAMPLES)).toBeVisible();
      await row(own, SAMPLES).locator('[data-main]').click();
      await see('she is signed in there, and reads the same mail', async () => { await expect(own.locator('.thread')).toContainText(SAMPLES); expect(new URL(own.url()).origin).toBe(EMAIL); });
      await see('there Email has a menu of its own', () => expect(own.getByRole('complementary', { name: 'Menu' })).toBeVisible());
    });
    await step('Back in Deft she writes a little more', page, async () => { await email.getByRole('button', { name: 'Go on with your reply' }).click(); await expect(email.getByRole('textbox', { name: 'Message' })).toContainText(HALF); await email.getByRole('textbox', { name: 'Message' }).click(); await page.keyboard.press('Control+Home'); await page.keyboard.press('End'); await page.keyboard.type(REST, { delay: 35 }); });
    await step('She signs out of Deft', page, async () => { await signOutOfDeft(page); await see('Deft asks who is there, and holds nothing of Email', async () => { await expect(page.locator('#login-email')).toBeVisible(); await expect(page.locator('iframe')).toHaveCount(0); }); });
    await step('Email is signed out in this browser too', own, async () => { await see('its own window holds no mail any more', async () => { await expect(own.getByRole('button', { name: 'Sign in with Deft' })).toBeVisible(); await expect(row(own, SAMPLES)).toHaveCount(0); expect(await kept(own)).toBeNull(); }); await see('and says that what she wrote is kept', () => expect(own.locator('main')).toContainText('You were signed out, so your mail is locked here.')); });
    await step('She signs in to Deft again, and to Email', page, async () => { await own.close(); await signInToDeft(page, 'hanne@studio.example'); await menu(page, 'Email').click(); await expect(signIn(page)).toBeVisible(); await enter(page); await see('her mail is back', () => expect(row(email, PROOF)).toBeVisible()); });
    await step('What was half written is there again', page, async () => { await row(email, PROOF).locator('[data-main]').click(); await email.getByRole('button', { name: 'Go on with your reply' }).click(); await see('all of it, to the last word', () => expect(email.getByRole('textbox', { name: 'Message' })).toContainText(HALF + REST)); });
  });

  // ── Film 3: a phone ───────────────────────────────────────────
  const hand = maya.page, small3 = inEmail(hand);
  await joinDeft(hand, invited.maya, 'Maya Lindqvist');
  /** Behind the name of a row can stand how much is new there. */
  const onPhone = (name: string) => hand.locator('a.deft-nav-row', { hasText: new RegExp(`^${name}`) }).last();
  await filmed('film-3-on-a-phone', { width: 390, height: 844, scale: 2 }, async () => {
    await step('A member opens the menu of Deft on her phone', hand, async () => { await hand.getByRole('button', { name: 'Open navigation' }).tap(); await see('Email is in it', () => expect(onPhone('Email')).toBeInViewport()); });
    await step('Email asks her to sign in once', hand, async () => { await onPhone('Email').tap(); await see('the way in is there', () => expect(signIn(hand)).toBeInViewport()); await see('it is as wide as the phone', async () => expect(await small3.locator('html').evaluate(() => innerWidth)).toBe(390)); });
    let tab!: Page;
    await step('Deft shows in a new tab what Email may do', hand, async () => { tab = await opens(hand, signIn(hand)); await show(tab); await see('Deft names her', () => expect(tab.getByText('Signed in as Maya Lindqvist')).toBeVisible()); });
    await step('She allows it, and goes back to Deft', tab, async () => { await allow(tab); await see('the tab can be closed', () => expect(tab.getByRole('heading', { name: 'You are signed in' })).toBeVisible()); });
    await step('She connects her mailbox', hand, async () => { await tab.close(); await expect(small3.getByLabel('Email address')).toBeVisible(); await connectMailbox(small3, PEOPLE.maya, town.house.password); await see('her mail is there', () => expect(row(small3, TABLE)).toBeVisible({ timeout: 30_000 })); await see('and no mail of somebody else', () => expect(row(small3, SAMPLES)).toHaveCount(0)); });
    await step('She reads a mail', hand, async () => { await openMail(hand, TABLE); await see('its text is there', () => expect(small3.locator('.mail-frame').first().contentFrame().getByText('Shall I book the table by the window for six?')).toBeVisible()); });
    await step('She answers', hand, async () => { await small3.getByRole('button', { name: 'Reply', exact: true }).first().tap(); await write(hand, 'Yes please. I am there at seven.'); await see('what she writes is saved', () => expect(small3.getByText(/^Saved/).first()).toBeVisible()); });
    await step('It is sent, and it has arrived', hand, async () => {
      const before = box.went.length;
      await small3.getByRole('button', { name: /^Send/ }).first().tap();
      await expect(small3.getByText(/^Sending/)).toBeVisible();
      await sleep(HOLD);
      await film!.rest(() => see('Email says so', () => expect(small3.getByText('Sent.', { exact: true })).toBeVisible({ timeout: 40_000 })));
      await see('the mail server has it, for the right person and with her words', () => { const mail = box.went[before]; expect(mail!.to).toEqual([ines.email]); expect(Buffer.from(mail!.wire).toString('utf8')).toContain('I am there at seven.'); });
    });
    await step('Back to the chat of Deft', hand, async () => { await hand.getByRole('button', { name: 'Open navigation' }).tap(); await sleep(HOLD / 2); await onPhone('Chat').tap(); await see('the chat is there, and nothing of Email', async () => { await expect(hand.getByText('The paper samples are on my desk.')).toBeVisible(); await expect(hand.locator(FRAME)).toBeHidden(); }); });
    await step('She writes a word there', hand, async () => { await hand.getByRole('textbox', { name: 'Message #general' }).pressSequentially('Thank you! I come by after lunch.', { delay: 35 }); await hand.getByRole('button', { name: 'Send message' }).tap(); await see('it stands in the chat', () => expect(hand.locator('main').getByText('I come by after lunch.')).toBeVisible()); });
    await step('In Email the mail is still open where she left it', hand, async () => { await hand.getByRole('button', { name: 'Open navigation' }).tap(); await onPhone('Email').tap(); await see('it is the same thread, with her answer', () => expect(small3.locator('.thread')).toContainText(TABLE)); });
  });

  // ── Who has it, and who does not ──────────────────────────────
  await step('A guest has no row in the menu, and nothing at that address', page, async () => {
    const jonas = await person('Jonas');
    await show(jonas.page);
    await joinDeft(jonas.page, invited.jonas, 'Jonas Weber');
    await see('his menu has no Email', async () => { await expect(menu(jonas.page, 'Notifications')).toBeVisible(); await expect(menu(jonas.page, 'Email')).toHaveCount(0); });
    await jonas.page.goto(`${DEFT}/apps/at/email`);
    await see('at that address nothing is', async () => { await expect(jonas.page.getByRole('heading', { name: 'This app is not here' })).toBeVisible(); await expect(jonas.page.locator('iframe')).toHaveCount(0); });
    await see('and his page does not know where Email is', async () => expect(await jonas.page.content()).not.toContain(new URL(EMAIL).host));
  });
  await step('A plain member sees the card without its buttons', page, async () => {
    const other = await person('Maya at a desk');
    await show(other.page);
    await other.page.goto(`${DEFT}/login`);
    await signInToDeft(other.page, 'maya@studio.example');
    await other.page.goto(`${DEFT}/settings/apps`);
    await toCard(other.page);
    await see('it is added, and there is a way to open it', async () => { await expect(card(other.page)).toContainText('Added'); await expect(card(other.page).getByRole('link', { name: 'Open' })).toBeVisible(); });
    await see('nothing to change or to remove', () => expect(card(other.page).getByRole('button')).toHaveCount(0));
  });
  await step('A second workspace of the same Deft has nothing of it', page, async () => {
    // Deft makes only one workspace by its own pages. This one is written into its database, with an owner of its own.
    const id = 'gen_random_uuid()::text';
    town.deft('exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'deft', '-v', 'ON_ERROR_STOP=1', '-c', `with u as (insert into users (id, name, email, password_hash, email_verified) select ${id}, 'Selma Aas', 'selma@harbour.example', password_hash, true from users where email = 'hanne@studio.example' returning id), o as (insert into orgs (id, name, slug) values (${id}, 'Harbour', 'harbour') returning id), m as (insert into org_members (id, org_id, user_id, role) select ${id}, o.id, u.id, 'owner' from o, u) insert into onboarding_state (id, user_id, org_created, completed) select ${id}, id, true, true from u; insert into user_appearance (user_id, mode) select id, 'system' from users where email = 'selma@harbour.example';`);
    const selma = await person('Selma');
    await show(selma.page);
    await selma.page.goto(`${DEFT}/login`);
    await signInToDeft(selma.page, 'selma@harbour.example');
    await see('its menu has no Email', async () => { await expect(menu(selma.page, 'Notifications')).toBeVisible(); await expect(menu(selma.page, 'Email')).toHaveCount(0); });
    await selma.page.goto(`${DEFT}/apps/at/email`);
    await see('at that address nothing is', () => expect(selma.page.getByRole('heading', { name: 'This app is not here' })).toBeVisible());
    await selma.page.goto(`${DEFT}/settings/apps`);
    await toCard(selma.page);
    await see('its owner could add one of its own', () => expect(card(selma.page)).toContainText('Not added yet'));
  });

  // ── Two people, one browser ───────────────────────────────────
  // Whatever a page of Email ever shows is looked at, as long as it stands.
  const words = { hanne: `Hanne|${PEOPLE.hanne}|${SAMPLES}|${PROOF}|cooler grey`, maya: `Maya|${PEOPLE.maya}|${TABLE}|by the window` }, seen: string[] = [];
  let looks: keyof typeof words | null = null;
  await hanne.context.exposeBinding('saw', (_, whose: keyof typeof words, text: string) => { if (looks && whose !== looks) seen.push(`${looks} saw of ${whose}: ${text}`); });
  await hanne.context.addInitScript(([host, words]) => {
    if (location.origin !== host) return;
    const look = () => { const text = `${document.title} ${document.body?.innerText ?? ''} ${[...document.querySelectorAll('input, textarea')].map((one) => (one as HTMLInputElement).value).join(' ')}`; for (const [whose, which] of Object.entries(words)) { const found = new RegExp(which).exec(text); if (found) (window as unknown as { saw(...it: string[]): void }).saw(whose, found[0]); } };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  }, [EMAIL, words] as const);
  let session: string | null = null;
  await step('Somebody else at the same browser sees nothing of the one before', page, async () => {
    session = await kept(email);
    // She is at another place of Deft when she signs out, so Email is not told, and keeps her sign-in.
    await page.goto(`${DEFT}/dashboard`);
    await signOutOfDeft(page);
    looks = 'maya';
    await signInToDeft(page, 'maya@studio.example');
    await menu(page, 'Email').click();
    await see('Email asks her to sign in, and names nobody', () => expect(email.getByRole('heading', { name: 'Sign in to Email with your Deft account' })).toBeVisible());
    await see('the sign-in of the first one is as it was', async () => { expect(session).not.toBeNull(); expect(await kept(email)).toBe(session); });
  });
  await step('The first one is back, and her mail is there at once', page, async () => {
    await signOutOfDeft(page);
    looks = 'hanne';
    await signInToDeft(page, 'hanne@studio.example');
    await menu(page, 'Email').click();
    await see('without another sign-in', async () => { await expect(row(email, PROOF)).toBeVisible(); expect(await kept(email)).toBe(session); });
  });
  await step('The second one signs in to Email there, and has only her own mail', page, async () => {
    await page.goto(`${DEFT}/dashboard`);
    await signOutOfDeft(page);
    looks = 'maya';
    await signInToDeft(page, 'maya@studio.example');
    await menu(page, 'Email').click();
    await expect(signIn(page)).toBeVisible();
    await enter(page);
    await see('her mail is there', async () => { await expect(row(email, TABLE)).toBeVisible(); await expect(email.getByText('Everything else can wait.')).toBeVisible(); });
    await see('and none of the other one', () => expect(row(email, PROOF)).toHaveCount(0));
    await see('no page of Email has ever shown her a word of the other one, or the other way round', () => expect(seen).toEqual([]));
  });
  looks = null;
  await signOutOfDeft(page);
  await signInToDeft(page, 'hanne@studio.example');
  await menu(page, 'Email').click();
  await expect(signIn(page)).toBeVisible();
  await enter(page);
  await expect(row(email, SAMPLES)).toBeVisible();

  // ── What else a person does in the frame ──────────────────────
  await step('A link in a mail opens in a new tab, and a file can be downloaded', page, async () => {
    await openMail(page, PAPERS);
    await see('the link opens beside Deft', async () => { const [tab] = await Promise.all([hanne.context.waitForEvent('page'), email.locator('.mail-frame').first().contentFrame().getByRole('link', { name: 'All five' }).click()]); await expect(tab.getByRole('heading', { name: 'The shop opens at nine' })).toBeVisible(); await tab.close(); });
    await openMail(page, PROOF);
    await email.getByRole('button', { name: /Cover\.png/ }).first().click();
    await see('the browser gets the file', async () => { const [file] = await Promise.all([page.waitForEvent('download'), email.getByRole('dialog').getByText('Download', { exact: true }).click()]); expect(file.suggestedFilename()).toBe('Cover.png'); });
    await email.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  });
  await step('The keys of Email, right after the press on its row in the menu', page, async () => {
    await page.goto(`${DEFT}/dashboard`);
    await menu(page, 'Email').click();
    await expect(row(email, SAMPLES)).toBeVisible();
    await expect(email.getByText('Open the first')).toBeVisible();
    await page.keyboard.press('j');
    await seeInDeft('J opens the first mail, as Email says', 'apps/web/src/components/address-app-shell.tsx: the keyboard stays in the menu until somebody presses into the frame, and Email may not take it by itself', () => expect(email.locator('.mail-frame').first()).toBeVisible({ timeout: 2000 }));
    await row(email, SAMPLES).locator('[data-main]').click();
    await expect(email.locator('.thread')).toContainText(SAMPLES);
    await page.keyboard.press('j');
    await see('they work as soon as the person has pressed into the frame', () => expect(email.locator('.thread')).not.toContainText(SAMPLES));
  });
  await step('Back on the phone goes from the mail to the list, and then to Deft', hand, async () => {
    await hand.goto(`${DEFT}/dashboard`);
    await hand.getByRole('button', { name: 'Open navigation' }).tap();
    await onPhone('Email').tap();
    await openMail(hand, TABLE);
    // Only the page in the frame goes back, and Playwright waits for the one around it.
    const back = () => hand.evaluate(() => { history.back(); });
    await back();
    await see('first the list', async () => { await expect(row(small3, TABLE)).toBeVisible(); expect(new URL(hand.url()).pathname).toBe('/apps/at/email'); });
    await picture('Back once: the list');
    await back();
    await see('then Deft, where she was before', async () => { await hand.waitForURL('**/dashboard'); await expect(hand.locator(FRAME)).toBeHidden(); });
  });

  // ── Whether everybody can use it, light and dark ──────────────
  for (const look of ['light', 'dark'] as const) {
    await step(`The frame at a desk, ${look}`, page, async () => { await page.goto(`${DEFT}/apps/at/email`); await expect(row(email, SAMPLES)).toBeVisible(); if (look === 'dark') await looksLike(page, 'dark'); await openMail(page, SAMPLES); await calm(page); await see('no fault in the frame', async () => expect(await faults(page, FRAME)).toEqual([])); });
    await step(`The card, ${look}`, page, async () => {
      await page.goto(`${DEFT}/settings/apps`);
      await toCard(page);
      await calm(page);
      const found = await faults(page, CARD), name = 'label-content-name-mismatch';
      await see('no fault in the card but the one that is known', () => expect(found.filter((one) => !one.startsWith(name))).toEqual([]));
      await seeInDeft('each button is called what it says', NAMES, () => expect(found.filter((one) => one.startsWith(name))).toEqual([]));
    });
    await step(`The window, ${look}`, page, async () => { await card(page).getByRole('button', { name: 'Change the address of Email' }).click(); await expect(dialog).toBeVisible(); await calm(page); await see('no fault in the window', async () => expect(await faults(page, WINDOW)).toEqual([])); });
    await step(`The phone, ${look}`, hand, async () => {
      await hand.goto(`${DEFT}/apps/at/email`);
      await expect(row(small3, TABLE)).toBeVisible();
      if (look === 'dark') { await hand.getByRole('button', { name: 'Open navigation' }).tap(); await looksLike(hand, 'dark'); await hand.getByRole('button', { name: 'Close navigation' }).tap(); }
      await expect(small3.locator('html')).toHaveClass(look);
      await calm(hand);
      await see('no fault in the list', async () => expect(await faults(hand, FRAME)).toEqual([]));
      await picture(`The list on the phone, ${look}`);
      await openMail(hand, TABLE);
      await calm(hand);
      await see('no fault in the mail', async () => expect(await faults(hand, FRAME)).toEqual([]));
    });
  }
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await looksLike(page, 'light');

  // ── When something is away ────────────────────────────────────
  await page.getByRole('link', { name: 'Back to workspace' }).click();
  await menu(page, 'Email').click();
  await expect(row(email, SAMPLES)).toBeVisible();
  stopped = true;
  await step('Email is stopped while it is open: it says so, and the list stays', page, async () => { town.email('stop'); await see('it says that it does not answer', () => expect(email.getByText('Email does not answer.')).toBeVisible({ timeout: 60_000 })); await see('the list is still there', () => expect(row(email, SAMPLES)).toBeVisible()); });
  await step('Whoever opens it now reads that nothing answers', page, async () => { await page.goto(`${DEFT}/apps/at/email`); await see('Deft says it after ten seconds, with what to do', async () => { await expect(page.getByRole('heading', { name: `Nothing answers at ${new URL(EMAIL).host}.` })).toBeVisible({ timeout: 20_000 }); await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible(); }); await see('nothing of the page that the proxy shows is to be seen', () => expect(page.locator('iframe[title="Email"]')).toBeHidden()); });
  await step('Email runs again, and "Try again" brings it back', page, async () => { town.email('start'); await town.answers(); await page.getByRole('button', { name: 'Try again' }).click(); await see('her mail is there', () => expect(row(email, SAMPLES)).toBeVisible()); });
  await expect(small3.getByText('Email does not answer.')).toHaveCount(0, { timeout: 90_000 });
  stopped = false;
  await step('An address where another page answers: the check finds no Email', page, async () => {
    await page.goto(`${DEFT}/settings/apps`);
    await card(page).getByRole('button', { name: 'Change the address of Email' }).click();
    await dialog.getByLabel('Where will Email be?').fill(SHOP);
    await see('for another address there are lines of their own, which leave the other settings as they are', async () => expect(await typed()).toEqual(['cd deft-email/mail', `echo DEFT_EMAIL_URL=${SHOP} >> .env`, 'docker compose up -d --wait']));
    await dialog.getByRole('button', { name: 'Check' }).click();
    await seeInDeft('one ring turns while it looks', 'apps/web/src/components/apps/address-app-setup.tsx: the button has a ring of its own beside the one that every busy button gets', () => expect(dialog.getByRole('button', { name: 'Checking…' }).locator('svg')).toHaveCount(0, { timeout: 1000 }));
    await see('it says so after ten seconds', () => expect(dialog.getByText(`Nothing answers at ${new URL(SHOP).host}. Either it is not running, or it belongs to another Deft.`)).toBeVisible({ timeout: 20_000 }));
  });
  await step('Saved all the same, Deft shows nothing of that other page', page, async () => {
    await dialog.getByRole('button', { name: 'Save it all the same' }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('link', { name: 'Back to workspace' }).click();
    await menu(page, 'Email').click();
    await see('it says that nothing answers there', () => expect(page.getByRole('heading', { name: `Nothing answers at ${new URL(SHOP).host}.` })).toBeVisible({ timeout: 20_000 }));
    await see('the other page is not to be seen', () => expect(page.locator('iframe[title="Email"]')).toBeHidden());
  });
  /** The window with another address in it, up to the answer of the check. */
  const change = async (to: string, open: string) => { await page.goto(`${DEFT}/settings/apps`); await card(page).getByRole('button', { name: open }).click(); await dialog.getByLabel('Where will Email be?').fill(to); };
  await change(EMAIL, 'Change the address of Email');
  await dialog.getByRole('button', { name: 'Check' }).click();
  await dialog.getByRole('button', { name: 'Save the address' }).click();
  await expect(dialog).toHaveCount(0);
  await hand.goto(`${DEFT}/apps/at/email`);
  await expect(row(small3, TABLE)).toBeVisible();
  await step('Email is taken out: the window says what that means', page, async () => { await card(page).getByRole('button', { name: 'Remove Email' }).click(); await see('nothing on its own server is touched', () => expect(dialog).toContainText('Nothing on its own server is touched')); });
  await step('It is gone from Settings', page, async () => { await dialog.getByRole('button', { name: 'Remove' }).click(); await see('Deft says so', async () => { await expect(card(page).getByText('Email is removed.')).toBeVisible(); await expect(card(page)).toContainText('Not added yet'); }); });
  await step('And where somebody had it open it closes', hand, async () => {
    await see('the phone says that it is not here any more', async () => { await expect(hand.getByRole('heading', { name: 'This app is not here' })).toBeVisible(); await expect(hand.locator('iframe')).toHaveCount(0); });
    await picture('This app is not here any more');
    await hand.getByRole('button', { name: 'Open navigation' }).tap();
    await see('its row in the menu is gone', async () => { await expect(onPhone('Notifications')).toBeInViewport(); await expect(onPhone('Email')).toHaveCount(0); });
  });

  // ── A name on another site ────────────────────────────────────
  await step('A name on another site: the check says what that means', page, async () => {
    await change(ELSEWHERE, 'Set up Email');
    await startAs(await typed());
    await dialog.getByRole('button', { name: 'Check' }).click();
    await see('it says that a sign-in would not hold, and which name would be better', () => expect(dialog.getByText(/belong to two sites, so a sign-in would not hold in here\. Give it a name next to Deft’s, like email\.team\.example\./)).toBeVisible({ timeout: 20_000 }));
  });
  await step('Then Email opens in its own window', page, async () => {
    await dialog.getByRole('button', { name: 'Add it all the same' }).click();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('link', { name: 'Back to workspace' }).click();
    await menu(page, 'Email').click();
    await see('Deft says so, with the way there', async () => { await expect(page.getByRole('heading', { name: 'Email opens in its own window.' })).toBeVisible(); await expect(page.getByRole('link', { name: /^Open Email/ })).toHaveAttribute('href', `${ELSEWHERE}/for#${me.user.id}.${me.org.id}`); });
  });
  await step('And there it works like everywhere', page, async () => {
    const tab = await opens(page, page.getByRole('link', { name: /^Open Email/ }));
    await show(tab);
    await allow(tab);
    await see('her mail is there, at that name', async () => { await expect(row(tab, SAMPLES)).toBeVisible(); expect(new URL(tab.url()).origin).toBe(ELSEWHERE); });
  });
  part = 'All of it';
  now = { step: 'The console of the browser', part, ok: true, seconds: 0, pictures: [], checks: [] };
  try { await see('no error but those that the browser writes about a stopped server', () => expect(wrong).toEqual([])); } catch (error) { now.ok = false; now.why = said(error); console.error(now.why); }
  steps.push(now);
} catch (error) {
  steps.push({ step: 'The whole walk', part, ok: false, seconds: seconds(), pictures: [], checks: [], why: said(error) });
  console.error(error);
} finally {
  for (const [name, log] of [['email', () => town.email('logs', '--no-color')], ['deft', () => town.deft('logs', '--no-color', '--tail', '400', 'deft')]] as const) try { writeFileSync(join(OUT, `${name}.log`), log().replace(/(#\/door\/)\S+/g, '$1…')); } catch { /* it did not get that far */ }
  await town.end();
  /** On GitHub it stands on the page of the run as well, for whoever does not fetch the pictures. */
  const tell = (how: 'error' | 'notice', title: string, text: string) => { if (process.env.CI) console.log(`::${how} title=${title.replace(/[%\r\n:,]/g, ' ')}::${text.slice(0, 3000).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`); };
  const failed = steps.filter((one) => !one.ok), checks = steps.flatMap((one) => one.checks), inDeft = checks.filter((one) => one.inDeft);
  writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify({ commits, passed: failed.length === 0, seconds: seconds(), steps: steps.length, checks: checks.length, checksPassed: checks.filter((one) => one.ok).length, knownInDeft: [...new Set(inDeft.map((one) => one.inDeft))], axeElsewhereInDeft: elsewhere.size, consoleLeftOut: leftOut, films, pictures, walk: steps }, null, 2)}\n`);
  console.log(`${steps.length - failed.length} steps are so, ${failed.length} are not, with ${checks.length} checks, ${pictures} pictures and ${films.length} films, after ${seconds()} seconds. ${inDeft.length} checks show something on Deft's side.`);
  for (const one of failed.slice(0, 9)) tell('error', one.step, one.why ?? '');
  tell('notice', 'Email inside of Deft', `${steps.length} steps, ${checks.length} checks of which ${checks.filter((one) => one.ok).length} passed, ${pictures} pictures, ${seconds()} seconds.\n${films.map((one) => `${one.film}: ${one.seconds} seconds, ${one.megabytes} MB, ${one.steps} steps`).join('\n')}\nEmail ${commits.email}, Deft ${commits.deft}.\nOn Deft's side:\n${[...new Set(inDeft.map((one) => `${one.check}: ${one.inDeft}`))].join('\n')}`);
  process.exit(failed.length ? 1 : 0);
}
