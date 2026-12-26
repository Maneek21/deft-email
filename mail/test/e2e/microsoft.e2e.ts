/** A mailbox at Microsoft from the page itself: over there, back again, every no in words, and then a day with it. Microsoft is made up (test/fake-microsoft). */
import type { Page } from '@playwright/test';
import { hurry } from '../../server/providers/graph/test/world.ts';
import { LOOK } from '../../server/sync/keep.ts';
import { startFakeMicrosoft, type FakeMicrosoft, type MicrosoftMailbox } from '../fake-microsoft/index.ts';
import { rig, until, type Rig } from '../help/server.ts';
import { FIRST, journey, signIn, SUBJECT } from './journey.ts';
import { expect, isPhone, test } from './site.ts';

const EMAIL = 'maya@studio.example', OTHER = 'maya.private@outlook.example', NONE = 'nobox@studio.example', bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' };
let one: Rig, microsoft: FakeMicrosoft, box: MicrosoftMailbox;
test.beforeEach(async ({ site }, info) => {
  // New mail is asked for every 25 seconds. Here nobody waits that long.
  LOOK.ms = 1000;
  const port = 5800 + info.parallelIndex, url = `http://localhost:${port}`;
  microsoft = await startFakeMicrosoft({ back: `${url}/signed-in` });
  box = microsoft.account(EMAIL, 'Maya Lindqvist');
  for (const email of [EMAIL, OTHER]) hurry(email);
  one = await rig({ page: site, config: { port, url, microsoft: microsoft.config } });
});
test.afterEach(async () => { await one.stop(); await microsoft.stop(); });

const go = (page: Page) => page.getByRole('button', { name: 'Continue with Microsoft' }).click();
/** Over to Microsoft from the first question on, and one word there. */
const over = async (page: Page, there: string) => {
  await page.getByLabel('Email address').fill('maya@outlook.com');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await go(page);
  await page.getByRole('link', { name: there, exact: true }).click();
};
/** Nothing stands over the edge, and nobody has to scroll sideways to read it. */
const fits = async (page: Page) => expect(await page.locator('html').evaluate((html) => html.scrollWidth <= html.clientWidth && [...html.querySelectorAll('.wrong, .wrong a, .steps')].every((it) => { const { left, right } = it.getBoundingClientRect(); return left >= 0 && right <= html.clientWidth && it.scrollWidth <= it.clientWidth + 1; }))).toBe(true);

test('every no of Microsoft is said in words, then the mailbox comes in, is signed out there and comes back', async ({ page, quiet }) => {
  test.setTimeout(60_000);
  quiet(page, /status of 4\d\d/);
  for (let i = 1; i <= 12; i++) box.deliver({ from: bea, subject: `Paper samples ${i}`, text: `The grey one, sample ${i}.`, at: Date.now() - i * 3_600_000 });
  microsoft.account(NONE, 'Nobody').hasMailbox = false;
  const no = page.locator('.first-box').getByRole('alert');
  await signIn(page, one.config.url, 'Maya');

  await over(page, 'Cancel');
  await expect(no).toContainText('Nobody agreed on the page of Microsoft. Try again.');
  await expect(page.getByLabel('Email address')).toHaveValue('maya@outlook.com');
  await over(page, `Accept a part as ${EMAIL}`);
  await expect(no).toContainText('Sign in again and agree to everything the page of Microsoft asks for.');
  await over(page, `Accept as ${NONE}`);
  await expect(no).toContainText('This Microsoft account has no mailbox that we can open. Sign in with the account your mail is in.');
  microsoft.behaviour.adminFirst = true;
  await over(page, `Accept as ${EMAIL}`);
  await expect(no).toContainText('Your company wants its admin to agree before this app may read your mail. Send this address to the person who runs your company’s Microsoft accounts');
  await expect(no.getByRole('link')).toHaveAttribute('href', `https://login.microsoftonline.com/organizations/adminconsent?client_id=${microsoft.config.id}`);
  await fits(page);
  microsoft.behaviour.adminFirst = false;
  expect(one.store.db.prepare('SELECT count(*) FROM mailboxes').pluck().get()).toBe(0);

  await over(page, `Accept as ${EMAIL}`);
  await expect(page.locator('.row[data-row]')).toHaveCount(12);
  await expect(page.getByRole('region', { name: 'What just happened' })).toContainText(`${EMAIL} is connected, not maya@outlook.com.`);
  const mailbox = () => one.store.mailbox(one.store.db.prepare('SELECT id FROM mailboxes').pluck().get() as string)!;
  await until(() => mailbox().health.state === 'live', 'it did not fill');

  // The password is changed at Microsoft. Another account does not take its place.
  microsoft.takeAway(EMAIL);
  microsoft.account(OTHER, 'Maya', { personal: true });
  one.deps.inside.emit('check', mailbox().id);
  const notice = page.locator('.notice', { hasText: 'is signed out.' });
  await notice.getByRole('button', { name: 'Sign in again' }).click({ timeout: 20_000 });
  await expect(page.locator('.first-box')).toContainText('Microsoft does not let us into this mailbox any more.');
  await go(page);
  await page.getByRole('link', { name: `Accept as ${OTHER}`, exact: true }).click();
  await expect(no).toContainText(EMAIL);
  await expect(page.getByRole('heading', { name: /^Sign in to .* again$/ })).toBeVisible();
  await fits(page);
  box.deliver({ from: bea, subject: 'After the change', text: 'Here again.' });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  // The same one is not brought in a second time.
  if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Connect a mailbox' }).click();
  await over(page, `Accept as ${EMAIL}`);
  await expect(no).toContainText('This mailbox is here already.');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to your mail' }).click();
  await notice.getByRole('button', { name: 'Sign in again' }).click();
  await go(page);
  await page.getByRole('link', { name: `Accept as ${EMAIL}`, exact: true }).click();
  await until(() => mailbox().health.state === 'live', 'the mailbox did not come back');
  await expect(page.locator('.row', { hasText: 'After the change' })).toBeVisible({ timeout: 20_000 });
  await expect(notice).toHaveCount(0);

  await page.goto('about:blank');
  expect(one.store.db.prepare('SELECT count(*) FROM mailboxes').pluck().get()).toBe(1);
});

test('without an app at Microsoft the page says what is missing, who can add it and where that is written', async ({ page, quiet, site }, info) => {
  quiet(page);
  const port = 5850 + info.parallelIndex, other = await rig({ page: site, config: { port, url: `http://localhost:${port}` } });
  try {
    await signIn(page, other.config.url, 'Maya');
    await page.getByLabel('Email address').fill('maya@outlook.com');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.locator('.steps')).toContainText('takes no passwords');
    await expect(page.locator('.steps').getByRole('link')).toHaveAttribute('href', /microsoft\.md$/);
    await expect(page.getByRole('button', { name: 'Continue with Microsoft' })).toHaveCount(0);
    await fits(page);
    await page.goto('about:blank');
  } finally { await other.stop(); }
});

test('sign in, read, archive, undo, reply, take back, send, and mail that comes by itself', async ({ page, browser, quiet }) => {
  test.setTimeout(60_000);
  const maya = await one.signIn('u_maya');
  await one.signIn('u_hanne');
  for (let i = 0; i < 12; i++) box.deliver({ from: { name: 'The Weekly Sheet', email: 'news@weeklysheet.example' }, subject: `Papers for winter, no. ${i + 1}`, text: 'Five papers, and where to buy them.', at: Date.now() - (30 - i) * 60 * 60_000, unread: i > 9 });
  box.deliver({ from: bea, subject: SUBJECT, text: 'Hi Maya,\n\nThe three samples have arrived. The grey one comes out a little warm.\n\nBea', messageId: FIRST });
  const back = await microsoft.agree((await maya.ask('connect', { in: { kind: 'microsoft', browser: maya.browser } })).body.goTo, EMAIL);
  const { id } = (await maya.ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).body.mailbox;
  await until(() => one.store.mailbox(id)!.health.state === 'live', 'it did not fill');
  const hanne = one.connect('u_hanne', 'hanne@studio.example');
  hanne.box.deliver({ subject: 'A mail for Hanne', text: 'Only for her.' });
  await one.live(hanne.id);
  await journey({ one, page, browser, quiet, outside: {
    // Microsoft tells the time of a mail in whole seconds. An answer never comes in the second of the mail that it answers.
    deliver: async ({ answers, ...mail }) => { const second = () => Math.floor(Date.now() / 1000), now = second(); while (second() === now) await new Promise((done) => setTimeout(done, 20)); box.deliver({ ...mail, from: bea, ...(answers ? { answers: [answers] } : {}) }); },
    places: async (messageId) => box.mails().filter((mail) => mail.messageId === messageId).map((mail) => mail.place),
    went: async () => box.went.map((mail) => ({ to: mail.to, wire: Buffer.from(mail.wire).toString() })),
  } });
});
