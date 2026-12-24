/** The built page on the real server, with a small Deft beside it: signing in, the policy of the page, and the end of a session. */
import { expect, type Page } from '@playwright/test';
import { rig, type Rig } from '../../test/help/server.ts';
import { isPhone, test } from './page.ts';

let one: Rig;
test.beforeEach(async ({ built }, info) => {
  const port = 5300 + info.parallelIndex;
  one = await rig({ page: built, config: { port, url: `http://localhost:${port}` } });
});
test.afterEach(async () => { await one.stop(); });

async function signIn(page: Page) {
  await page.goto(one.config.url);
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await page.getByRole('button', { name: /Allow as Maya/ }).click();
  await expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible();
}
const kept = (page: Page) => page.evaluate(async () => ({ copies: (await indexedDB.databases()).length, session: Object.keys(localStorage).filter((key) => key.includes('session')).length }));

test('signs in through Deft and is still there after a reload', async ({ page }) => {
  await signIn(page);
  expect(page.url()).toBe(`${one.config.url}/`);
  await expect.poll(() => kept(page)).toEqual({ copies: 1, session: 1 });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible();
});
test('when Deft lets the person in no longer, everything goes from the device by itself', async ({ page, quiet }) => {
  await signIn(page);
  await expect.poll(() => kept(page)).toEqual({ copies: 1, session: 1 });
  // Deft ends the sign-in of somebody it takes out. A colleague is asked whether that was the reason.
  await one.signIn('u_jonas');
  one.deft.remove('u_maya');
  one.clock.ahead += 10 * 60_000;
  // The server looks again before it says the next thing.
  one.deps.events.say({ is: 'draft-gone', id: 'd' }, { person: one.person('u_maya') });
  await expect(page.getByRole('heading', { name: 'You cannot use Email here any more' })).toBeVisible();
  await expect.poll(() => kept(page)).toEqual({ copies: 0, session: 0 });
  quiet.length = 0;
});
test('signing out by hand ends the session on the server too', async ({ page }) => {
  test.skip(isPhone(page));
  await signIn(page);
  const session = await page.evaluate(() => (JSON.parse(localStorage.getItem('deft-email:session')!) as { session: string }).session);
  await page.getByRole('button', { name: /more options/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible();
  await expect.poll(() => kept(page)).toEqual({ copies: 0, session: 0 });
  expect((await one.page(session).ask('me')).status).toBe(401);
});
