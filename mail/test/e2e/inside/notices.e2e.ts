/** What stands on the screen of a device that more than one person uses: the notices of one of them, when they sign out of Deft or when somebody else signs in. */
import type { BrowserContext, Page } from '@playwright/test';
import { until } from '../../help/server.ts';
import { ready } from '../ways/told.ts';
import { nameOf, type Who } from '../../../web/src/data/copy.ts';
import { EMAIL, expect, HANNE, HERS, inside, MAYA, row, SUBJECT, test, visit, type Town } from './town.ts';

test.use({ channel: 'chromium', launchOptions: { args: ['--ignore-certificate-errors'] } });
test.skip(({ browserName }) => browserName !== 'chromium', 'only there a test can see what the device shows');

type Left = { notices: string[]; again: boolean };
/** Maya has signed in in Email's own window, with notices that say who and what about. One of them has come, and the window is closed. */
async function told(place: Town, context: BrowserContext): Promise<{ session: string; left: () => Promise<Left> }> {
  const own = await context.newPage(), read = (key: string) => own.evaluate((key) => localStorage.getItem(key), key);
  await visit(own, `${EMAIL}/for#${MAYA}.w_studio`);
  await own.getByRole('button', { name: /Allow as Maya/ }).click();
  await expect(row(own, SUBJECT)).toBeVisible();
  await ready(own);
  const { session, who } = JSON.parse((await read('deft-email:session'))!) as { session: string; who: Who };
  await own.evaluate(async ([who, thread, subject]) => {
    localStorage.setItem('deft-email:notices', JSON.stringify({ who, endpoint: 'https://push.example/1', says: 'who', which: 'all', quiet: null }));
    await (await navigator.serviceWorker.getRegistration('/'))!.showNotification('Bea Oduya', { body: subject!, data: { threads: [thread], back: [], drafts: [] } });
  }, [nameOf(who), (await row(own, SUBJECT).getAttribute('data-row'))!, SUBJECT]);
  await own.close();
  // A picture of Email: it is at the same address, and nothing of Email runs in it.
  const still = await context.newPage();
  await still.goto(`${EMAIL}/app/icon-192.png`);
  const left = () => still.evaluate(async () => ({ notices: (await (await navigator.serviceWorker.getRegistration('/'))!.getNotifications()).map((one) => one.title), again: (JSON.parse(localStorage.getItem('deft-email:notices') ?? '{}') as { again?: true }).again === true }));
  expect(await left()).toEqual({ notices: ['Bea Oduya'], again: false });
  return { session, left };
}
const over = async ({ one }: Town, session: string) => (await one.page(session).ask('me')).status === 401;
const deft = (page: Page, name: string) => page.getByRole('navigation', { name: 'Deft' }).getByRole('button', { name, exact: true }).click();

test('signing out of Deft takes them away, and no other one comes', async ({ place }) => {
  const context = await place.browser({ permissions: ['notifications'] }), { session, left } = await told(place, context), page = await place.deft(context, MAYA);
  await expect(row(inside(page), SUBJECT)).toBeVisible();
  await deft(page, 'Sign out');
  await expect(page.getByRole('heading', { name: 'Sign in to Deft' })).toBeVisible();
  // By now Deft has taken the page of Email away.
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(await left()).toEqual({ notices: [], again: true });
  await until(() => over(place, session), 'the session goes on');
});

test('somebody else who only looks at Email in Deft leaves them, and once that person has signed in they are gone', async ({ place }) => {
  const context = await place.browser({ permissions: ['notifications'] }), { session, left } = await told(place, context), page = await place.deft(context, HANNE), email = inside(page);
  await expect(email.getByRole('link', { name: 'Sign in' })).toBeVisible();
  expect([await left(), await over(place, session)]).toEqual([{ notices: ['Bea Oduya'], again: false }, false]);
  const [tab] = await Promise.all([context.waitForEvent('page'), email.getByRole('link', { name: 'Sign in' }).click()]);
  await tab.getByRole('button', { name: /Allow as Hanne/ }).click();
  await expect(tab.getByRole('heading', { name: 'You are signed in' })).toBeVisible();
  await expect(row(email, HERS)).toBeVisible();
  await expect.poll(left).toEqual({ notices: [], again: true });
  await until(() => over(place, session), 'the session goes on');
});
