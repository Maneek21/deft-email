/** What the walks of Email inside of a whole Deft have in common (inside.ts, defty.ts): steps with their checks and pictures, films of them, people with a browser, and the hands they have in both pages. What is found goes to test-results. */
import { AxeBuilder } from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect as plain, type Browser, type BrowserContext, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { Film } from './film.ts';
import { PASSWORD } from './people.ts';
import { DEFT, MAIL, sleep, Town, until } from './town.ts';

/** `DEFT_IMAGE` names an image of Deft that lies on this machine, and `DEFT_FOLDER` the source it was built from. */
export const IMAGE = process.env.DEFT_IMAGE ?? '', FOLDER = process.env.DEFT_FOLDER ?? '', HOLD = 1500;
if (!IMAGE || !FOLDER) throw new Error('DEFT_IMAGE names an image of Deft that lies on this machine, and DEFT_FOLDER the source it was built from.');
const began = Date.now(), git = (folder: string): string => execFileSync('git', ['-c', 'safe.directory=*', '-C', folder, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
export const commits = { email: git(MAIL), deft: git(FOLDER) }, expect = plain.configure({ timeout: 15_000 });
/** Where the pictures, the films and summary.json of this walk go. */
export let OUT = '';
export const goesTo = (folder: string): void => { OUT = join(MAIL, 'test-results', folder); rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true }); };

// ── What is written down ────────────────────────────────────────
export type Check = { check: string; ok: boolean; why?: string; /** A fault on Deft's side that is known and does not stop the walk. */ inDeft?: string };
export type Step = { step: string; part: string; ok: boolean; seconds: number; pictures: string[]; checks: Check[]; why?: string };
export const steps: Step[] = [], films: { film: string; seconds: number; megabytes: number; steps: number }[] = [], town = new Town();
export const seconds = (since = began) => Math.round((Date.now() - since) / 1000), said = (error: unknown) => String((error as Error)?.stack ?? error).replace(/\u001b\[\d+m/g, '').slice(0, 1500);
export let now: Step = { step: '', part: '', ok: true, seconds: 0, pictures: [], checks: [] }, part = 'Before', film: Film | null = null, here: Page, pictures = 0;

/** One thing that must be so. When it is not, the step ends there and the run fails. */
export const see = async (check: string, look: () => unknown): Promise<void> => { try { await look(); now.checks.push({ check, ok: true }); } catch (error) { now.checks.push({ check, ok: false, why: said(error) }); throw error; } };
/** The same for something that is wrong in the Deft of today. It is said, and the walk goes on. */
export const seeInDeft = async (check: string, file: string, look: () => unknown): Promise<void> => { try { await look(); now.checks.push({ check, ok: true }); } catch (error) { now.checks.push({ check, ok: false, why: said(error).slice(0, 300), inDeft: file }); console.log(`in Deft       ${check} (${file})`); } };
export const show = async (page: Page): Promise<void> => { here = page; await film?.show(page); };
export const picture = async (name: string, page = here): Promise<void> => { const file = `${String(++pictures).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/^(.{70}[^-]*)-.*$/, '$1')}.png`; await page.screenshot({ path: join(OUT, file) }).then(() => now.pictures.push(file), () => { pictures--; }); };
/** Nothing turns any more, and nothing is on its way into its place. */
export const calm = (page: Page): Promise<unknown> => until(async () => (await Promise.all(page.frames().map(async (frame) => {
  for (let one = frame; one.parentFrame(); one = one.parentFrame()!) if (!await one.frameElement().then((el) => el.isVisible(), () => false)) return true;
  return frame.evaluate(() => ![...document.querySelectorAll('[aria-busy="true"], .animate-spin, .ring')].some((el) => el.checkVisibility({ visibilityProperty: true })) && !document.getAnimations().some((one) => one.playState === 'running' && one.effect?.getComputedTiming().iterations !== Infinity)).catch(() => false);
}))).every(Boolean), 'something still turns or moves');
export const step = async (name: string, page: Page | undefined, work: () => Promise<void>): Promise<void> => {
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
export const filmed = async (file: string, screen: ConstructorParameters<typeof Film>[1], work: () => Promise<void>): Promise<void> => {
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
export const wrong: string[] = [], /** What was said about a server that does not run, and about what is only the doing of this walk. */ leftOut: string[] = [];
export let /** Email does not run, or it starts just now. */ stopped = false, /** The one who looks for faults puts a script into every frame, also into the one of a mail, which lets none in. */ looking = false;
export const desk = { viewport: { width: 1440, height: 960 }, colorScheme: 'light' } as const, phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, colorScheme: 'light' } as const;
export type Person = { name: string; context: BrowserContext; page: Page };
export const person = async (name: string, browser: Browser = town.browser, screen: Parameters<Browser['newContext']>[0] = desk): Promise<Person> => {
  const context = await browser.newContext(screen);
  context.setDefaultTimeout(15_000);
  context.on('weberror', (error) => { wrong.push(`${name}, ${now.step}: ${said(error.error()).slice(0, 400)}`); });
  context.on('console', (line) => {
    if (line.type() !== 'error') return;
    const text = `${line.text()} ${line.location().url}`;
    // A container that starts or stops changes the networks of this machine, a moment later too, and the browser breaks off what it is loading just then.
    // The pages of Deft's image ask for its packaged apps, and a server on which those are off, as they are by default, has no such list.
    const ours = [`${DEFT}/api/apps`, `${DEFT}/api/apps/navigation`].some((list) => text.endsWith(` status of 404 () ${list}`)) || (stopped && /Failed to load resource|net::ERR_|WebSocket connection/.test(text)) || /ERR_NETWORK_CHANGED/.test(text) || (looking && /Blocked script execution in '[^']*' because the document's frame is sandboxed/.test(text));
    (ours ? leftOut : wrong).push(`${name}, ${now.step}: ${text.slice(0, 400)}`);
  });
  const page = await context.newPage(), go = page.goto.bind(page);
  page.goto = (to, how) => go(to, how).catch((error: unknown) => { if (!/ERR_NETWORK_CHANGED/.test(String(error))) throw error; return go(to, how); });
  return { name, context, page };
};
/** While Email stops, starts or is away. */
export const without = async <T>(work: () => Promise<T>): Promise<T> => { stopped = true; try { return await work(); } finally { stopped = false; } };

export const inEmail = (page: Page): FrameLocator => page.frameLocator('iframe[title="Email"]').frameLocator('iframe');
export const row = (at: Page | FrameLocator, subject: string): Locator => at.locator('.row[data-row]', { hasText: subject });
export const menu = (page: Page, name: string): Locator => page.locator('aside').getByRole('link', { name, exact: true });
export const card = (page: Page): Locator => page.getByRole('region', { name: 'Runs on your own server' });
/** The card lies at the end of a long page. */
export const toCard = (page: Page): Promise<void> => card(page).evaluate((el) => el.scrollIntoView({ block: 'end' }));
export const press = (page: Page, one: Locator): Promise<void> => (page.viewportSize()!.width < 720 ? one.tap() : one.click());
/** What a press opens in a tab of its own. */
export const opens = async (page: Page, one: Locator): Promise<Page> => (await Promise.all([page.context().waitForEvent('page'), press(page, one)]))[0];
export const more = async (page: Page, item: string): Promise<void> => { await page.getByRole('button', { name: 'More options' }).last().click(); await page.getByRole('menuitem', { name: item }).click(); };
export const signInToDeft = async (page: Page, email: string): Promise<void> => { await page.locator('#login-email').fill(email); await page.locator('#login-password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.waitForURL((url) => !url.pathname.startsWith('/login')); };
export const signOutOfDeft = async (page: Page): Promise<void> => { await more(page, 'Log out'); await page.waitForURL('**/login**'); };
export const signIn = (page: Page): Locator => inEmail(page).getByRole('link', { name: 'Sign in' });
export const allow = async (tab: Page): Promise<void> => {
  const yes = tab.getByRole('button', { name: 'Allow access' });
  // It lies at the end of the page of Deft.
  await yes.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  await expect(yes).toBeInViewport({ ratio: 1 });
  if (film) await sleep(HOLD / 2);
  await press(tab, yes);
};
/** From the way in that stands in the frame to the mail, over the tab in which Deft asks. */
export const enter = async (page: Page): Promise<void> => { const tab = await opens(page, signIn(page)); await allow(tab); await expect(tab.getByRole('heading', { name: 'You are signed in' })).toBeVisible(); await tab.close(); };
export const openMail = async (page: Page, subject: string): Promise<void> => { await press(page, row(inEmail(page), subject).locator('[data-main]')); await expect(inEmail(page).locator('.mail-frame').first()).toBeVisible(); };
export const write = (page: Page, words: string): Promise<void> => inEmail(page).getByRole('textbox', { name: 'Message' }).pressSequentially(words, { delay: 35 });
/** A browser tells a page that the person is back from another tab. Playwright keeps every page as if they had never left it. */
export const isBack = (page: Page): Promise<void> => inEmail(page).locator('html').evaluate(() => { dispatchEvent(new Event('focus')); });
/** The sign-in that Email keeps in this browser. */
export const kept = (at: Page | FrameLocator): Promise<string | null> => at.locator('html').evaluate(() => (JSON.parse(localStorage.getItem('deft-email:session') ?? 'null') as { session: string } | null)?.session ?? null);
export const ground = (at: Locator): Promise<string> => at.evaluate((el) => { for (let one: Element | null = el; one; one = one.parentElement) { const color = getComputedStyle(one).backgroundColor; if (color !== 'rgba(0, 0, 0, 0)') return color; } return ''; });
export const looksLike = async (page: Page, look: 'light' | 'dark'): Promise<void> => { await more(page, look === 'dark' ? 'Dark mode' : 'Light mode'); await expect(page.locator('html')).toHaveClass(look === 'dark' ? /dark/ : /^(?!.*dark)/); };

/** What axe finds in one of the three places that are looked at here. What else it finds in Deft is only counted. */
export const elsewhere = new Set<string>();
export const faults = async (page: Page, within: string): Promise<string[]> => {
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
export const CARD = 'section[aria-labelledby="address-apps-title"]', WINDOW = '[role="dialog"]', FRAME = '[data-address-app]';

// ── The end ─────────────────────────────────────────────────────
/** One look at the whole of it, without a page. */
export const atLast = async (name: string, check: string, look: () => unknown): Promise<void> => {
  part = 'All of it';
  now = { step: name, part, ok: true, seconds: 0, pictures: [], checks: [] };
  try { await see(check, look); } catch (error) { now.ok = false; now.why = said(error); console.error(now.why); }
  steps.push(now);
};
export const broke = (error: unknown): void => { steps.push({ step: 'The whole walk', part, ok: false, seconds: seconds(), pictures: [], checks: [], why: said(error) }); console.error(error); };
/** Email is stopped, starts or runs again, over several steps. */
export const away = (is: boolean): void => { stopped = is; };
/** Takes the town away, writes down what was found, and ends the program. */
export async function end(title: string): Promise<never> {
  for (const [name, log] of [['email', () => town.email('logs', '--no-color')], ['deft', () => town.deft('logs', '--no-color', '--tail', '400', 'deft')]] as const) try { writeFileSync(join(OUT, `${name}.log`), log().replace(/(#\/door\/)\S+/g, '$1…')); } catch { /* it did not get that far */ }
  await town.end();
  /** On GitHub it stands on the page of the run as well, for whoever does not fetch the pictures. */
  const tell = (how: 'error' | 'notice', title: string, text: string) => { if (process.env.CI) console.log(`::${how} title=${title.replace(/[%\r\n:,]/g, ' ')}::${text.slice(0, 3000).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`); };
  const failed = steps.filter((one) => !one.ok), checks = steps.flatMap((one) => one.checks), inDeft = checks.filter((one) => one.inDeft);
  writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify({ commits, passed: failed.length === 0, seconds: seconds(), steps: steps.length, checks: checks.length, checksPassed: checks.filter((one) => one.ok).length, knownInDeft: [...new Set(inDeft.map((one) => one.inDeft))], axeElsewhereInDeft: elsewhere.size, consoleLeftOut: leftOut, films, pictures, walk: steps }, null, 2)}\n`);
  console.log(`${steps.length - failed.length} steps are so, ${failed.length} are not, with ${checks.length} checks, ${pictures} pictures and ${films.length} films, after ${seconds()} seconds. ${inDeft.length} checks show something on Deft's side.`);
  for (const one of failed.slice(0, 9)) tell('error', one.step, one.why ?? '');
  tell('notice', title, `${steps.length} steps, ${checks.length} checks of which ${checks.filter((one) => one.ok).length} passed, ${pictures} pictures, ${seconds()} seconds.\n${films.map((one) => `${one.film}: ${one.seconds} seconds, ${one.megabytes} MB, ${one.steps} steps`).join('\n')}\nEmail ${commits.email}, Deft ${commits.deft}.\nOn Deft's side:\n${[...new Set(inDeft.map((one) => `${one.check}: ${one.inDeft}`))].join('\n')}`);
  process.exit(failed.length ? 1 : 0);
}
