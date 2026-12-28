import { expect, test } from '@playwright/test';
import { install, computerWith, later, NOW, numbered, putTogether, root, signIn, world as outside, type Started } from '../../../scripts/test/computer.ts';
import { packed, standIn } from '../../../scripts/test/github.ts';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, HANNE, IVO } from '../letters.ts';
import { showWindow } from '../window.ts';
import { DESK, mailHouse } from '../world.ts';

const NEXT = later(1), PRICE = 'The price of the grey paper', WORDS = 'We take forty sheets, and we need them by', OPEN = /Open Email here: (http:\/\/127\.0\.0\.1:\d+)/;
/** Email on a computer of one's own, with the real window. GitHub is a small stand-in on this machine, with the tags and the folders of two versions. */
test('a version of its own', ({ browser }) => make(new Film('35-a-version-of-its-own', 'Email has versions of its own', browser), async (film) => {
  const around = await outside(), github = await standIn(), house = await mailHouse(), HOUR = 3_600_000, now = Date.now();
  let one: Started | null = null;
  try {
    await house.deliver(HANNE.email, [
      { id: 'light-1', from: IVO, subject: 'Light in the shop', text: 'Hi Hanne,\n\nThe lamp over the table makes the grey look green. Shall I bring another one?\n\nIvo', at: now - 5 * HOUR },
      { id: 'price-1', from: BEA, subject: PRICE, text: 'Hi Hanne,\n\nThe grey one is 40 cents a sheet. How many do you need, and when?\n\nBea', at: now - 2 * HOUR, unread: true },
    ].map((letter) => ({ ...letter, to: [HANNE] })) as Parameters<typeof house.deliver>[1]);
    const made = await putTogether(around, { built: true }), next = await putTogether(around, { name: 'the next', change: numbered(NEXT) });
    const folders = { [`mail-v${NOW}`]: packed(around.path, root, `mail-v${NOW}`), [`mail-v${NEXT}`]: packed(around.path, next, `mail-v${NEXT}`) };
    const computer = await computerWith(around, made, 'hanne');
    // Nobody can put a version together without the internet, so it lies there already.
    Object.assign(computer.env, github.env, { NODE_OPTIONS: `${computer.env.NODE_OPTIONS}${github.env.NODE_OPTIONS}`, npm_config_registry: 'http://127.0.0.1:1/' });
    const context = await browser.newContext(DESK), page = await context.newPage(), hand = new Hand(page);
    // What stands in the window, and the letter that is typed behind its last line.
    const line = 'sh start.sh', look = async (before = '') => { await showWindow(page, line, `${before}${one!.said().replace(/^\n+/, '')}`.trimEnd()); await page.evaluate('scrollTo(0, document.body.scrollHeight)'); };
    const types = async (letter: string, ...says: (string | RegExp)[]) => {
      const before = '  > ';
      one!.mark();
      await showWindow(page, line, before);
      await page.waitForTimeout(500);
      await showWindow(page, line, `${before}${letter}`);
      one!.type(letter);
      for (const words of says) { await one!.shows(words, 90_000); await look(`${before}${letter}\n`); await page.waitForTimeout(700); }
    };
    const versionIs = async (number: string) => {
      const part = page.getByRole('region', { name: 'Backup and server' });
      await hand.settings();
      await expect(part.getByText('Version', { exact: true })).toBeVisible();
      await part.getByText('Version', { exact: true }).evaluate((it: { scrollIntoView(how: object): void }) => it.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(900);
      await expect(part.locator('dd').last()).toHaveText(number);
      await expect(part.locator('dd').last()).toBeInViewport();
    };
    const begunIs = async () => { await hand.goTo('Drafts'); await expect(hand.row(PRICE).or(hand.row(`Re: ${PRICE}`)).first()).toBeVisible(); await hand.press(page.locator('.row[data-row]').first().locator('[data-main]')); await expect(hand.editor).toContainText(WORDS); };

    // Before the film: she has used Email for a while.
    one = computer.start(root);
    const base = (await one.shows(OPEN))[1]!, first = one.said();
    // Only now: a good start tidies away what is not in use.
    install(computer, next);
    const answer = await (await signIn(base, 'u_hanne')).ask('connect', { in: { kind: 'password', email: HANNE.email, password: house.password, servers: house.servers } });
    expect(answer.status).toBe(200);
    await page.goto(base);
    await hand.press(hand.button('Sign in with Deft'));
    await page.getByRole('button', { name: /Allow as Hanne/ }).click();
    const go = hand.button('Go to my mail');
    await expect(hand.rows.first().or(go)).toBeVisible({ timeout: 30_000 });
    if (await go.isVisible()) await go.click();
    await expect(hand.row(PRICE)).toBeVisible({ timeout: 30_000 });
    film.hear(page);
    await showWindow(page, line, '');
    await film.open(hand);

    await film.step('Start Email: the window says which version it is', async (see) => {
      await showWindow(page, line, first.replace(/^\n+/, '').trimEnd());
      await see(`it says "This is version ${NOW}."`, () => first.replace(/\s+/g, ' ').includes(`This is version ${NOW}.`));
      await page.waitForTimeout(1200);
    }, 'the-window-says-its-version');
    await film.step('The settings say the same', async (see) => {
      await page.goto(base);
      await see(`Version ${NOW} stands in the settings`, () => versionIs(NOW));
    }, 'the-settings-say-it-too');
    await film.step('She begins an answer, and does not send it', async (see) => {
      await page.goto(base);
      await hand.open(PRICE);
      await hand.answer();
      await hand.say('Hi Bea,', '', WORDS);
      await hand.saved();
      await see('it is saved as a draft', () => expect(hand.editor).toContainText(WORDS));
    }, 'an-answer-is-begun');
    await film.step('She types u, and there is nothing newer', async (see) => {
      github.tags = { [`mail-v${NOW}`]: folders[`mail-v${NOW}`]!, 'v1.9.0-preview.35': null };
      await types('u', `You have the newest version. It is ${NOW}.`);
      await see(`it says that ${NOW} is the newest, though the earlier app has tags with higher numbers`, () => one!.said().replace(/\s+/g, ' ').includes(`You have the newest version. It is ${NOW}.`));
    }, 'nothing-newer');
    await film.step('GitHub does not answer: Email stays as it is', async (see) => {
      github.instead = (_, to) => { to.destroy(); return true; };
      await types('u', 'Is this computer on the internet? Email stays as it is.');
      await see('Email still runs', async () => (await context.request.get(base)).ok());
      github.instead = null;
    }, 'github-does-not-answer');
    await film.step(`Version ${NEXT} is out. She types u`, async (see) => {
      github.tags = { ...folders, 'v1.9.0-preview.35': null };
      await types('u', `Fetching version ${NEXT}.`, 'The new version is in use.', `This is version ${NEXT}.`);
      await see(`the new version is in use, and it is ${NEXT}`, () => one!.said().replace(/\s+/g, ' ').includes(`This is version ${NEXT}.`));
      await page.waitForTimeout(800);
    }, 'the-new-version-is-in-use');
    await film.step('She is still signed in, and her answer is there', async (see) => {
      await page.goto(base);
      await see('nobody asks her to sign in, and the draft has every word', begunIs);
    }, 'the-answer-is-still-there');
    await film.step('The settings name the new version', async (see) => {
      await page.goto(base);
      await see(`Version ${NEXT} stands in the settings`, () => versionIs(NEXT));
    }, 'the-settings-name-the-new-one');
    await film.step('The way back: x, then 2, then yes', async (see) => {
      await types('x', 'Type 1 to remove everything, or 2 to remove the program and keep your data.');
      await types('2', 'Remove the program and keep your data?');
      await types('yes', 'Your data as it was right before the last update:', 'Your data is still here');
      await see('the window names the file with her mail as it was right before the update', () => /right before the last update:\s+\S.*workspace\.db/.test(one!.said().replace(/\s+/g, ' ')));
      await one!.read();
    }, 'the-window-names-the-copy');
    await film.step(`She starts version ${NOW} from its folder`, async (see) => {
      install(computer, made);
      await showWindow(page, line, '');
      one = computer.start(root);
      await one.shows(`This is version ${NOW}.`);
      await look();
      await see(`it is version ${NOW} again`, () => one!.said().replace(/\s+/g, ' ').includes(`This is version ${NOW}.`));
    }, 'the-version-before-again');
    await film.step('Everything is there', async (see) => {
      await page.goto(base);
      await see('she is still signed in, and the draft has every word', begunIs);
    }, 'and-her-answer');
    await film.finish();
    await context.close();
  } finally { if (one) { one.type('q'); one.process.stdin?.end(); await one.ended; } github.close(); await house.close(); await around.stop(); }
}));
