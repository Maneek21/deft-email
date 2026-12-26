/** Out of office from the page itself, for a mailbox at Google and one at Microsoft: over there for the one permission more, back to the same words, and then it is on. Both providers are made up (test/fake-google, test/fake-microsoft). */
import type { Page } from '@playwright/test';
import { hurry } from '../../server/providers/graph/test/world.ts';
import { startFakeGoogle } from '../fake-google/index.ts';
import { startFakeMicrosoft } from '../fake-microsoft/index.ts';
import { rig, until, type Rig } from '../help/server.ts';
import { expect, isPhone, test } from './site.ts';

const EMAIL = 'maya@studio.example', WORDS = 'I am away.\n\nBack on Monday.', bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' };
type There = { config: object; way: 'google' | 'microsoft'; agree: (goTo: string, no?: boolean) => Promise<URL>; stop: () => Promise<unknown> };
/** A mailbox that is here already, and the page with its inbox. */
async function begin(page: Page, site: string, port: number, there: There): Promise<{ one: Rig; id: string }> {
  const one = await rig({ page: site, config: { port, url: `http://localhost:${port}`, [there.way]: there.config } }), maya = await one.signIn('u_maya'), back = await there.agree((await maya.ask('connect', { in: { kind: there.way, browser: maya.browser } })).body.goTo);
  const { id } = (await maya.ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).body.mailbox;
  await until(() => one.store.mailbox(id)!.health.state === 'live', 'it did not fill');
  const kept = { session: maya.session, until: Date.now() + 90 * 86_400_000, who: null, name: '' };
  await page.addInitScript({ content: `if (window === top && location.protocol !== 'about:' && !sessionStorage.getItem('begun')) { sessionStorage.setItem('begun', 'yes'); localStorage.setItem('deft-email:session', ${JSON.stringify(JSON.stringify(kept))}); }` });
  await page.goto(one.config.url);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  return { one, id };
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }), dialog = (page: Page) => page.getByRole('dialog', { name: 'Out of office' }), words = (page: Page, name = 'Your words') => page.getByRole('textbox', { name }), line = (page: Page) => page.locator('.away-line');
const openIt = async (page: Page) => { if (isPhone(page)) { await button(page, 'Places').click(); await page.getByRole('dialog').getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click(); await page.getByRole('menuitem', { name: 'Out of office' }).click(); await expect(dialog(page)).toBeVisible(); };

test('at Google: a no there takes nothing away, a yes brings the words back, and what is set is what Google has', async ({ page, site, quiet }, info) => {
  quiet(page, /status of 409/);
  const port = 5800 + info.parallelIndex, google = await startFakeGoogle({ back: `http://localhost:${port}/signed-in` }), box = google.account(EMAIL, 'Maya Lindqvist');
  box.deliver({ from: bea, subject: 'Paper samples', text: 'The grey one.' });
  const { one } = await begin(page, site, port, { way: 'google', config: google.config, agree: (goTo) => google.agree(goTo, EMAIL), stop: google.stop });
  try {
    let no = true;
    // The page of Google, where the person says no the first time.
    await page.route((url) => url.pathname === '/o/oauth2/v2/auth', async (route) => { const to = await google.agree(route.request().url(), EMAIL, { deny: no }); no = false; await route.fulfill({ status: 302, headers: { location: to.href } }); });
    await openIt(page);
    await words(page).fill(WORDS);
    await button(page, 'Switch it on').click();
    for (const toasted of ['Google did not allow it.', null]) {
      if (!toasted) await button(page, 'Switch it on').click();
      await button(page, 'Go to Google').click();
      if (toasted) await expect(page.getByRole('region', { name: 'What just happened' })).toContainText(toasted);
      await expect(button(page, 'Switch it on')).toBeVisible();
      await expect(words(page)).toHaveValue(WORDS);
    }
    await page.getByText('Only people I know').click();
    await button(page, 'Switch it on').click();
    await expect(line(page)).toContainText('answers by itself until');
    expect(box.vacation).toMatchObject({ enableAutoReply: true, responseBodyPlainText: WORDS, restrictToContacts: true });
    await line(page).getByRole('button').click();
    await expect(line(page)).toHaveCount(0);
    expect(box.vacation.enableAutoReply ?? false).toBe(false);
  } finally { /* On a phone the page can be on its way one step back. */ await page.goto('about:blank').catch(() => {}); await one.stop(); await google.stop(); }
});

test('at Microsoft: it can not be read before it is allowed, and then what was set in Outlook stands in the window, with its two texts', async ({ page, site, quiet }, info) => {
  quiet(page, /status of 409/);
  hurry(EMAIL);
  const port = 5800 + info.parallelIndex, microsoft = await startFakeMicrosoft({ back: `http://localhost:${port}/signed-in` }), box = microsoft.account(EMAIL, 'Maya Lindqvist');
  box.deliver({ from: bea, subject: 'Paper samples', text: 'The grey one.' });
  const { one } = await begin(page, site, port, { way: 'microsoft', config: microsoft.config, agree: (goTo) => microsoft.agree(goTo, EMAIL), stop: microsoft.stop });
  try {
    Object.assign(box.replies, { status: 'alwaysEnabled', externalAudience: 'contactsOnly', internalReplyMessage: '<p>Ask Jonas.</p>', externalReplyMessage: '<p>I am away.</p>' });
    await openIt(page);
    await expect(dialog(page)).toContainText('Microsoft has to allow this first.');
    // What is typed before that lies over what Outlook has, and all the rest is as it is there.
    await words(page, 'To people in your company').fill('Ask Ines.');
    await button(page, 'Go to Microsoft').click();
    await page.getByRole('link', { name: `Accept as ${EMAIL}`, exact: true }).click();
    await expect(words(page, 'To people in your company')).toHaveValue('Ask Ines.');
    await expect(words(page, 'To everybody else')).toHaveValue('I am away.');
    await expect(page.getByRole('radio', { name: 'Only people I know' })).toBeChecked();
    await expect(line(page)).toContainText('until it is switched off');
    await words(page, 'To everybody else').fill('Back on Monday.');
    await button(page, 'Save').click();
    await expect(dialog(page)).toHaveCount(0);
    expect(box.replies).toMatchObject({ status: 'alwaysEnabled', externalAudience: 'contactsOnly', internalReplyMessage: expect.stringContaining('Ask Ines.'), externalReplyMessage: expect.stringContaining('Back on Monday.') });
    await openIt(page);
    await dialog(page).getByRole('button', { name: 'Switch it off' }).click();
    await expect(line(page)).toHaveCount(0);
    expect(box.replies.status).toBe('disabled');
  } finally { /* On a phone the page can be on its way one step back. */ await page.goto('about:blank').catch(() => {}); await one.stop(); await microsoft.stop(); }
});
