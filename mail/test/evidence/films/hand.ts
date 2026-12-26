import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';
import { besides, Device, devices, startPush } from '../device.ts';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, IVO, MAYA } from '../letters.ts';
import { showIcon, showMails, showSite } from '../window.ts';
import { DESK, enter, signIn, until, world } from '../world.ts';

const MOVE = 'Can we move Thursday to 14:00?', PAPER = 'Paper samples for the spring book';
const ASKS = { id: 'asks-1', from: BEA, subject: 'Which grey for the cover?', text: 'Hi Maya,\n\nWhich grey shall I take for the cover? Oscar waits for it.\n\nBea', unread: true };
const TITLE = 'A page for the fair', TEXT = 'I would like a page in the book of the fair.';
const ADDRESS = `mailto:${encodeURIComponent(`Bea Oduya<${BEA.email}>`)}?cc=${IVO.email}&subject=${encodeURIComponent(TITLE)}&body=${encodeURIComponent(`Hello Bea,\r\n\r\n${TEXT}`)}`;
test('at hand', ({ browser }) => make(new Film('14-at-hand', 'At hand', browser), async (film) => {
  // A browser with a place of its own on the disk. Only there Email can be installed, and only there it is remembered who opens the addresses of other pages.
  const place = mkdtempSync(join(tmpdir(), 'browser-')), it = await world(5914), service = await startPush(it.one);
  const context = await chromium.launchPersistentContext(place, { ...DESK, channel: 'chromium', slowMo: 300, permissions: ['notifications'] });
  try {
    const device = await Device.of(service, context, it.url);
    let page = await signIn(await context.newPage(), it.url, 'Maya'), hand = new Hand(page);
    const tab = await context.newPage(), line = await context.newCDPSession(tab), app = { manifestId: `${it.url}/` };
    let installed = false;
    /** The number for the icon, as the browser says it. */
    const badge = async () => (await line.send('PWA.getOsAppState', app)).badgeCount;
    const standsAlone = (one: Page) => one.evaluate("matchMedia('(display-mode: standalone)').matches") as Promise<boolean>;
    const windows = () => context.pages().filter((one) => one.url().startsWith(it.url));
    const needs = () => it.one.store.mail(it.id.studio).counts('inbox').needs.count;
    /** Another window of Email comes to the front. */
    const front = async (next: Page) => { const { screen } = hand; page = next; hand = new Hand(page); hand.screen = screen; film.hear(page); await film.front(page); };
    // A private window. There no browser offers to install anything.
    const other = await enter(browser, it.url, 'Maya'), there = new Hand(other), asApp = (within: Page) => within.getByRole('group', { name: 'Email as an app', exact: true });
    await expect(there.row(PAPER)).toBeVisible();
    for (const one of [page, other]) film.hear(one);
    await page.bringToFront();
    await expect(hand.row(PAPER)).toBeVisible();
    // So that the number is told while Email is closed, too.
    await hand.thisDevice();
    await hand.press(page.getByRole('group', { name: 'Tell me also while Email is closed', exact: true }).getByText('Yes', { exact: true }));
    await until(() => devices(it.one).length === 1, 'it was not switched on');
    // The browser looks for a while before it offers to install a page.
    await expect(asApp(page).getByRole('button', { name: 'Install Email' })).toBeVisible({ timeout: 30_000 });
    await showSite(tab, 'Book Fair', ['The fair is open from the 12th to the 15th of March, from ten to six.', 'The book of the fair is printed in February. It has a page for everybody who shows something.', 'Would you like one? Bea Oduya makes the book:'], { words: 'Write to Bea', address: ADDRESS });
    const right = await besides(browser, async () => ({ number: installed ? await badge() : null, windows: await Promise.all(windows().map(async (one) => (await standsAlone(one) ? 'A window of its own' : 'A page in the browser'))) }), showIcon);
    film.aside = 'A private window, where no browser offers to install anything';
    await film.open(there, right.hand);
    hand.screen = there.screen;
    await right.hand.screen!.point(420, 900, 1);
    await film.step('One quiet line says how Email is installed on this device', async (see) => {
      await there.thisDevice();
      await see('in the words of this browser, and nothing comes up by itself', async () => { await expect(asApp(other)).toContainText('Or open the menu of Chrome, choose “Cast, save and share”, then “Install Email”.'); await expect(asApp(other).getByRole('button')).toHaveCount(0); });
    }, 'how-to-install');
    film.aside = 'Her own browser. Right: what it says of Email';
    await film.step('Where the browser offers it, there is one button', async (see) => {
      await film.front(page);
      await see('the button is there', () => expect(asApp(page).getByRole('button', { name: 'Install Email' })).toBeInViewport());
      await see('the browser finds nothing that stands in the way', async () => { const own = await context.newCDPSession(page); expect((await own.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([]); await own.detach(); });
      await page.waitForTimeout(1000);
    }, 'the-browser-offers-it');
    film.aside = 'Without a screen nobody can say yes to the browser, so the browser is told to install it';
    await film.step('Installed: Email opens in a window of its own', async (see) => {
      await line.send('PWA.install', { ...app, installUrlOrBundleUrl: it.url });
      await line.send('PWA.changeAppUserSettings', { ...app, displayMode: 'standalone' });
      installed = true;
      const old = page, opened = context.waitForEvent('page');
      await line.send('PWA.launch', app);
      const next = await opened;
      await expect(new Hand(next).row(PAPER)).toBeVisible();
      await front(next);
      await old.close();
      await see('it is a window without the bars of the browser', () => standsAlone(page));
      await hand.thisDevice();
      await see('the settings say that it is an app here', () => expect(asApp(page)).toContainText('Email is an app on this device.'));
    }, 'installed');
    film.aside = 'Right: the number that the browser holds for the icon. No icon is seen without a screen';
    await film.step('The number on the icon: threads that need her', async (see) => {
      await hand.press(hand.button('Close the settings'));
      await see('it is the number of threads under “Needs you”', async () => { await expect(page.getByText(`${needs()} threads need you`)).toBeVisible(); await expect.poll(badge, { timeout: 10_000 }).toBe(needs()); });
    }, 'number-on-the-icon', () => right.hand.page);
    await film.step('She archives one', async (see) => {
      const before = needs();
      await hand.open(MOVE);
      await hand.press(hand.button('Archive', hand.bar));
      await see('one less needs her, and the number follows', async () => { await expect.poll(badge, { timeout: 10_000 }).toBe(before - 1); expect(needs()).toBe(before - 1); });
    }, 'one-less', () => right.hand.page);
    film.aside = 'The browser asks her once whether she agrees. Here it is told to say yes';
    await film.step('She lets Email open the addresses on other pages', async (see) => {
      const own = await context.newCDPSession(page);
      await own.send('Page.setRPHRegistrationMode', { mode: 'autoAccept' });
      await hand.thisDevice();
      await hand.press(hand.button('Open them in Email'));
      await see('the page says what comes now', () => expect(page.getByText('Your browser asks you once whether you agree.')).toBeVisible());
    }, 'addresses');
    film.aside = 'Email hears of it from a push service. That one is a stand-in on this machine';
    await film.step('Email is closed, Bea asks something, and the number goes up', async (see) => {
      const before = needs();
      await film.front(tab);
      await page.close();
      await it.house.deliver(MAYA.email, [{ ...ASKS, at: Date.now() }]);
      await see('one more, with no window of Email open', async () => { await expect.poll(badge, { timeout: 12_000 }).toBe(before + 1); expect(windows()).toEqual([]); });
    }, 'one-more', () => right.hand.page);
    film.aside = 'The page of somebody else, and the browser itself opens Email';
    await film.step('She presses the address of Bea on another page', async (see) => {
      const site = new Hand(tab);
      site.screen = hand.screen;
      await site.press(tab.getByRole('link', { name: 'Write to Bea' }));
      page = tab; hand = site;
      film.hear(page);
      await see('a new mail opens in Email', async () => { await expect(hand.editor).toBeVisible(); expect(new URL(page.url()).origin).toBe(it.url); });
      await see('Bea, Ivo, the subject and the text stand in it', async () => { await expect(page.locator('.to-chip')).toHaveText([/Bea Oduya/, new RegExp(IVO.email)]); await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue(TITLE); await expect(hand.editor).toContainText(TEXT); });
      await hand.saved();
      // There is something to read.
      await page.waitForTimeout(2000);
    }, 'new-mail-to-bea');
    film.aside = film.title;
    await film.step('Nothing was sent: the mailbox of Bea', async (see) => {
      const look = await context.newPage();
      await showMails(look, `The mailbox ${BEA.email}`, it.house.lies(BEA.email).map((one) => one.raw));
      await film.front(look);
      await see('nothing lies there', () => !it.house.lies(BEA.email).length);
      await see('the server has it as a draft, and nothing that goes out', async () => { expect((await it.ask('drafts')).drafts.map((one: { subject: string }) => one.subject)).toEqual([TITLE]); expect(it.row<{ n: number }>('SELECT count(*) AS n FROM outgoing')!.n).toBe(0); expect(it.house.went()).toEqual([]); });
    }, 'nothing-sent');
    await film.finish();
    await other.context().close();
    await right.stop();
    device.stop();
  } finally { await context.close(); await it.close(); await service.stop(); rmSync(place, { recursive: true, force: true }); }
}));
