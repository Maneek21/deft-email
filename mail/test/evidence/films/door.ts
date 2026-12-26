import { expect, test, type Page } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { rig, type Rig } from '../../help/server.ts';
import { showLog } from '../window.ts';
import { DESK, PAGE } from '../world.ts';

const addressIn = (one: Rig) => /http\S+$/.exec(one.lines.findLast((line) => line.includes('/#/door/')) ?? '')![0], ours = (one: Rig) => one.store.meta('workspace');
test('a server for a team', ({ browser }) => make(new Film('21-a-server-for-a-team', 'A server for a team', browser), async (film) => {
  // As it is on a server: others can reach it, so it belongs to nobody before somebody opens it.
  const begin = (port: number) => rig({ page: PAGE, config: { port, url: `http://localhost:${port}`, host: '0.0.0.0' } }), one = await begin(5923), late = await begin(5924), url = one.config.url;
  try {
    /** Another browser, of somebody else. */
    const browserOf = async () => { const page = await (await browser.newContext(DESK)).newPage(); film.hear(page); return page; };
    const log = await browserOf(), hers = await browserOf(), colleagues = await browserOf(), strangers = await browserOf(), later = await browserOf(), hand = new Hand(log), address = addressIn(one), asked = 'Bring in your mail';
    /** The mouse goes along to the page in front. */
    const front = async (page: Page) => { const next = new Hand(page); next.screen = hand.screen; await film.front(page); return next; };
    const agree = async (person: Hand, name: string) => { await person.press(person.button('Sign in with Deft')); await expect(person.button(new RegExp(`Allow as ${name}`))).toBeVisible(); await person.page.waitForTimeout(1200); await person.press(person.button(new RegExp(`Allow as ${name}`))); };
    const alert = (page: Page) => page.getByRole('alert');
    await showLog(log, `The server ${url}`, one.lines, address);
    film.aside = 'The server and its log are real. The Deft in this film is a small one on this machine';
    await film.open(hand);
    await film.step('A new server, and the address in its log', async (see) => {
      await see('it says that it belongs to no workspace yet, and what to do', () => expect(log.getByText('This Email does not belong to a workspace yet. An owner or admin of yours opens this address within an hour and signs in:')).toBeVisible());
      await see('it belongs to nobody', () => !ours(one));
      await log.waitForTimeout(3000);
    }, 'the-log');
    const owner = await (async () => { await hers.goto(address); return new Hand(hers); })();
    await film.step('Hanne, an owner of Studio, opens that address', async (see) => {
      owner.screen = hand.screen;
      await film.front(hers);
      await see('the page says what she can do here', async () => { await expect(hers.getByRole('heading', { name: 'Open Email for your workspace' })).toBeVisible(); await expect(hers.getByText('Sign in as an owner or admin of your workspace in Deft. From then on everybody in it can use Email here.')).toBeVisible(); });
      await see('the code has left the address of the page', () => { expect(hers.url()).toBe(`${url}/`); });
      await hers.waitForTimeout(1500);
    }, 'open-email-for-your-workspace');
    await film.step('She signs in with Deft', async (see) => {
      await agree(owner, 'Hanne');
      await see('she is in, and asked for her mailbox', () => expect(hers.getByRole('heading', { name: asked })).toBeVisible());
      await see('the server belongs to Studio now', () => ours(one) === 'w_studio');
    }, 'the-owner-is-in');
    film.aside = `Another browser, at the plain address ${url}`;
    await film.step('Maya, a colleague, signs in at the plain address', async (see) => {
      await colleagues.goto(url);
      const maya = await front(colleagues);
      await see('it is the usual page', () => expect(colleagues.getByRole('heading', { name: 'Your mail, next to your work' })).toBeVisible());
      await colleagues.waitForTimeout(800);
      await agree(maya, 'Maya');
      await see('she is in as well', () => expect(colleagues.getByRole('heading', { name: asked })).toBeVisible());
    }, 'a-colleague-is-in');
    film.aside = `A third browser, at the plain address ${url}`;
    const priya = new Hand(strangers), elsewhere = 'This Email belongs to another workspace of Deft. Open the Email of your own workspace, or sign in to Deft with your account there.';
    await film.step('Priya belongs to another workspace, and is refused', async (see) => {
      await strangers.goto(url);
      priya.screen = hand.screen;
      await film.front(strangers);
      await strangers.waitForTimeout(500);
      await agree(priya, 'Priya');
      await see('she is told why, and where to go', () => expect(alert(strangers)).toHaveText(elsewhere));
      await strangers.waitForTimeout(1200);
    }, 'another-workspace');
    film.aside = 'Priya is an owner too, of the workspace Harbour';
    await film.step('The address from the log once more: it opens nothing now', async (see) => {
      // The same browser, in another tab.
      const tab = await strangers.context().newPage();
      film.hear(tab);
      await tab.goto(address);
      await expect(tab.getByRole('heading', { name: 'Open Email for your workspace' })).toBeVisible();
      const again = await front(tab);
      await tab.waitForTimeout(1200);
      await agree(again, 'Priya');
      await see('she is refused in the same words', () => expect(alert(tab)).toHaveText(elsewhere));
      await see('the server still belongs to Studio', () => ours(one) === 'w_studio');
      await tab.waitForTimeout(1200);
    }, 'the-address-once-more');
    film.aside = 'Another new server that nobody has opened. Its clock is set ahead by an hour';
    await film.step('An address that nobody used within its hour has run out', async (see) => {
      const old = addressIn(late);
      late.clock.ahead += 61 * 60_000;
      await later.goto(old);
      const hanne = await front(later);
      await later.waitForTimeout(800);
      await hanne.press(hanne.button('Sign in with Deft'));
      await see('the page says so, and how to get a new one', () => expect(alert(later)).toHaveText('This address has run out, or it was used already. Whoever runs this server starts it again. Then a new address stands in its log.'));
      await see('the server belongs to nobody', () => !ours(late));
      await later.waitForTimeout(1500);
    }, 'run-out');
    await film.step('Started again, its log has a new address', async (see) => {
      const old = addressIn(late), before = late.lines.length;
      await late.restart();
      await showLog(log, `The server ${late.config.url}`, late.lines.slice(before), addressIn(late));
      await front(log);
      await see('it is another one', () => { expect(addressIn(late)).not.toBe(old); });
      await log.waitForTimeout(1500);
    }, 'a-new-address');
    await film.finish();
    for (const page of [log, hers, colleagues, strangers, later]) await page.context().close();
  } finally { await one.stop(); await late.stop(); }
}));
