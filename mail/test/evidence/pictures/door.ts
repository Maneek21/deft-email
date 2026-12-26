import { expect, test, type Page } from '@playwright/test';
import { rig, type Rig } from '../../help/server.ts';
import { make, Part, type See } from '../film.ts';
import { Hand } from '../hand.ts';
import { LOOKS, PAGE } from '../world.ts';

const addressIn = (one: Rig) => /http\S+$/.exec(one.lines.findLast((line) => line.includes('/#/door/')) ?? '')![0], ours = (one: Rig) => one.store.meta('workspace');
test('the door of a team, in every state', ({ browser }) => make(new Part('24-the-door-of-a-team', 'The door of a new server, in every state', browser), async (part) => {
  const begin = (port: number) => rig({ page: PAGE, config: { port, url: `http://localhost:${port}`, host: '0.0.0.0' } }), one = await begin(5925), late = await begin(5926);
  late.clock.ahead += 61 * 60_000;
  try {
    for (const { on, name, size, theme, options } of LOOKS) {
      const opens = async (address: string) => { const page = part.page = await (await browser.newContext(options)).newPage(); part.hear(page); await page.goto(address); return new Hand(page, size === 'phone'); };
      const looks = async (see: See, page: Page) => { await see('nothing stands over the edge', async () => await page.evaluate('document.documentElement.scrollWidth <= innerWidth')); await see(`it is ${theme}`, () => expect(page.locator('html')).toHaveClass(theme)); };
      const hand = await opens(addressIn(one)), { page } = hand;
      await part.step(`The address from the log: ${on}`, async (see) => {
        await see('it says for whom this page is, and what comes after', async () => { await expect(page.getByRole('heading', { name: 'Open Email for your workspace' })).toBeVisible(); await expect(page.getByText('Sign in as an owner or admin of your workspace in Deft. From then on everybody in it can use Email here.')).toBeVisible(); });
        await looks(see, page);
      }, `door-open-${name}`);
      await part.step(`Somebody who is no owner or admin: ${on}`, async (see) => {
        await hand.press(hand.button('Sign in with Deft'));
        await hand.press(hand.button(/Allow as Maya/));
        await see('she is told who can do it', () => expect(page.getByRole('alert')).toContainText('Only an owner or admin of your workspace can open this Email for it.'));
        await see('the server belongs to nobody yet', () => !ours(one));
        await looks(see, page);
      }, `door-no-owner-${name}`);
      await page.context().close();
      const over = await opens(addressIn(late));
      await part.step(`An address whose hour is over: ${on}`, async (see) => {
        await over.press(over.button('Sign in with Deft'));
        await see('it says so, and how to get a new one', () => expect(over.page.getByRole('alert')).toHaveText('This address has run out, or it was used already. Whoever runs this server starts it again. Then a new address stands in its log.'));
        await looks(see, over.page);
      }, `door-run-out-${name}`);
      await over.page.context().close();
    }
  } finally { await one.stop(); await late.stop(); }
}));
