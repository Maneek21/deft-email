import { devices as known, expect, test, type BrowserContextOptions, type Locator } from '@playwright/test';
import { Device, devices, startPush } from '../device.ts';
import { make, Part, type See } from '../film.ts';
import { Hand } from '../hand.ts';
import { HANNE, HELLO, type Letter } from '../letters.ts';
import { showPushed } from '../window.ts';
import { DESK, enter, PHONE as SMALL, signIn, until, world } from '../world.ts';

// The small browser of the other pictures asks nobody whether notices are allowed.
test.use({ channel: 'chromium' });
const PAPER = 'Paper samples for the spring book', CLOSED = 'Tell me also while Email is closed', LIST = 'Devices that hear of new mail', ASKED: BrowserContextOptions = { permissions: ['notifications'] };
/** What another browser does not have. */
const without = (...names: string[]) => names.map((one) => `delete window.${one}; delete Navigator.prototype.${one};`).join(' ');
/** A phone with Android, by the name it gives itself. Its browser lets no page open the addresses of others. */
const PHONE: BrowserContextOptions = { ...SMALL, userAgent: known['Pixel 7']!.userAgent };
const LOOKS = [['desk', 'light', DESK], ['desk', 'dark', DESK], ['phone', 'light', PHONE], ['phone', 'dark', PHONE]] as const;
test('this device, in every state', ({ browser }) => make(new Part('15-this-device', 'This device, in every state', browser), async (part) => {
  const it = await world(5915, { boxes: ['studio', 'hello'] }), service = await startPush(it.one), ours: Device[] = [];
  try {
    /** A browser of Maya, with the made-up push service, or with something else in its pages. */
    const opens = async (options: BrowserContextOptions, script?: string): Promise<Hand> => {
      const context = await browser.newContext(options);
      if (script === undefined) ours.push(await Device.of(service, context, it.url)); else await context.addInitScript(script);
      if (options.userAgent === PHONE.userAgent) await context.addInitScript(without('registerProtocolHandler'));
      const page = part.page = await signIn(await context.newPage(), it.url, 'Maya'), hand = new Hand(page, options.hasTouch);
      part.hear(page);
      await expect(hand.row(PAPER)).toBeVisible();
      return hand;
    };
    const group = ({ page }: Hand, name: string) => page.getByRole('group', { name, exact: true }), pick = (hand: Hand, of: string, name: string) => hand.press(group(hand, of).getByText(name, { exact: true }));
    /** So far down that this stands at the top. */
    const top = async (hand: Hand, what: Locator) => { await what.evaluate((one: { scrollIntoView(how: object): void }) => one.scrollIntoView({ block: 'start' })); await hand.page.waitForTimeout(200); };
    /** Another device of hers, as its own page tells the server of it. */
    const adds = async (name: string, more: object = {}) => { const page = await it.one.signIn('u_maya', it.one.page()), { endpoint, keys } = service.browser(name), { status, body } = await page.ask('addDevice', { in: { name, endpoint, keys, clears: false, says: 'that', which: 'needs', quiet: null, ...more } }); if (status !== 200) throw new Error(`${name} was answered with ${status}: ${JSON.stringify(body)}`); };
    const none = () => it.one.store.db.exec('DELETE FROM push_devices');

    for (const [size, theme, options] of LOOKS) {
      const hand = await opens({ ...options, ...ASKED, colorScheme: theme }), on = `${size}, ${theme}`, dark = (see: See) => see(`it is ${theme}`, () => expect(hand.page.locator('html')).toHaveClass(theme));
      await part.step(`Off: ${on}`, async (see) => {
        await hand.thisDevice();
        await see('it is off, as at the beginning', () => expect(group(hand, CLOSED).getByRole('radio', { name: 'No' })).toBeChecked());
        await see('how Email is installed here stands beside it, in the words of this browser', () => expect(group(hand, 'Email as an app')).toContainText(hand.touch ? 'Open the menu of your browser, then press “Add to Home screen” or “Install”.' : 'Or open the menu of Chrome, choose “Cast, save and share”, then “Install Email”.'));
        await see('and that it can open addresses, where the browser lets it', () => expect(hand.button('Open them in Email')).toHaveCount(hand.touch ? 0 : 1));
        await dark(see);
      }, `device-off-${size}-${theme}`);
      await part.step(`On, with quiet hours: ${on}`, async (see) => {
        await pick(hand, CLOSED, 'Yes');
        await pick(hand, 'What it says', 'Who and what about');
        await pick(hand, 'Quiet hours', 'Every day');
        await see('the server knows it', () => until(() => { const all = devices(it.one); return all.length === 1 && all[0]!.says === 'who' && all[0]!.quiet?.startsWith('{"from":"22:00","to":"07:00"'); }, 'it does not'));
        await see('the page says it in words', () => expect(group(hand, LIST)).toContainText('Who and what about, when it needs you, quiet from 10:00 PM to 7:00 AM'));
        if (hand.touch) await top(hand, group(hand, CLOSED));
        await dark(see);
      }, `device-on-${size}-${theme}`);
      await hand.page.context().close();
      none();
    }
    await part.step('Notices refused by the browser', async (see) => {
      const hand = await opens(DESK);
      await hand.thisDevice();
      await pick(hand, CLOSED, 'Yes');
      await see('the page says that the browser does not allow it, and where to change that', () => expect(group(hand, CLOSED)).toContainText('Your browser does not allow it. Change that beside the address of this page.'));
      await see('the browser itself says no', async () => await hand.page.evaluate('Notification.permission') === 'denied');
      await see('the server has no device', () => !devices(it.one).length);
    }, 'device-refused');
    await part.page.context().close();
    await part.step('A browser that cannot do it', async (see) => {
      const hand = await opens(DESK, without('PushManager'));
      await hand.thisDevice();
      await see('the page says so, and offers nothing', async () => { await expect(group(hand, CLOSED)).toContainText('This browser cannot do that.'); await expect(group(hand, CLOSED).getByRole('radio')).toHaveCount(0); });
    }, 'device-cannot');
    await part.page.context().close();
    for (const theme of ['light', 'dark'] as const) {
      await part.step(`On an iPhone, in the browser: ${theme}`, async (see) => {
        const hand = await opens({ ...PHONE, colorScheme: theme, userAgent: known['iPhone 15']!.userAgent }, without('PushManager', 'Notification', 'registerProtocolHandler'));
        await hand.thisDevice();
        await see('the page says how Email comes to the Home Screen', () => expect(group(hand, 'Email as an app')).toContainText('Press the Share button of your browser, then “Add to Home Screen”.'));
        await see('and that notices work from there', () => expect(group(hand, CLOSED)).toContainText('On an iPhone or iPad this works when Email is on the Home Screen. Open it from there.'));
      }, `device-iphone-${theme}`);
      await part.page.context().close();
    }
    await adds('Safari on iPhone', { says: 'who', quiet: { from: '22:00', to: '07:00', zone: 'Europe/Berlin' } });
    await adds('Edge on Windows', { which: 'all' });
    for (const [size, options] of [['desk', DESK], ['phone', PHONE]] as const) {
      const hand = await opens({ ...options, ...ASKED });
      await part.step(`Several devices: ${size}`, async (see) => {
        await hand.thisDevice();
        await pick(hand, CLOSED, 'Yes');
        await see('each stands there with what it hears, and can be ended', async () => { await expect(group(hand, LIST).getByRole('listitem')).toHaveCount(3); await expect(group(hand, LIST).getByRole('button', { name: /^End it on/ })).toHaveCount(3); });
        await see('the page knows which one is this', () => expect(group(hand, LIST).getByRole('listitem').filter({ hasText: 'This device' })).toHaveCount(1));
        await top(hand, group(hand, CLOSED));
      }, `device-several-${size}`);
      if (size === 'desk') { await pick(hand, CLOSED, 'No'); await until(() => devices(it.one).length === 2); }
      await hand.page.context().close();
    }
    none();
    for (let i = 0; i < 10; i++) await adds(['Safari on iPhone', 'Edge on Windows', 'Chrome on Android', 'Safari on Mac', 'Firefox on Windows'][i % 5]!);
    await part.step('Ten devices already', async (see) => {
      const hand = await opens({ ...DESK, ...ASKED });
      await hand.thisDevice();
      await pick(hand, CLOSED, 'Yes');
      await see('the page says why it stays off, and what to do', () => expect(hand.page.getByRole('alert')).toContainText('You have 10 devices already. End one that you do not use any more, then switch it on here.'));
      await see('the server has the ten it had', () => devices(it.one).length === 10);
      await top(hand, group(hand, CLOSED));
    }, 'device-too-many');
    await part.page.context().close();
    none();
    const first = await opens({ ...DESK, ...ASKED }), second = await opens({ ...DESK, ...ASKED });
    await first.thisDevice();
    await pick(first, CLOSED, 'Yes');
    await until(() => devices(it.one).length === 1);
    await part.step('She ends it from another device', async (see) => {
      await second.thisDevice();
      await second.press(second.button('End it on Chrome on Linux'));
      await see('it is said that it hears no more', () => expect(second.toasts).toContainText('Chrome on Linux hears of new mail no more.'));
      await see('the server has thrown its address away', () => !devices(it.one).length);
    }, 'device-ended-from-another', () => second.page);
    await part.step('The device that was ended', async (see) => {
      await first.page.goto(it.url);
      await expect(first.row(PAPER)).toBeVisible();
      await first.thisDevice();
      await see('it is off here too', () => expect(group(first, CLOSED).getByRole('radio', { name: 'No' })).toBeChecked());
      await see('the browser has forgotten its address', () => until(async () => await first.page.evaluate("navigator.serviceWorker.ready.then((one) => one.pushManager.getSubscription()).then((one) => one === null)"), 'it has not'));
    }, 'device-was-ended', () => first.page);
    await first.page.context().close(); await second.page.context().close();

    const small = await opens(SMALL), context = small.page.context(), files = () => small.page.evaluate("caches.keys().then((all) => all.length && caches.match('/index.html')).then(Boolean)");
    await until(files, 'the files of the page did not come', 15_000);
    // As when the browser needs the room, or the person has thrown away what pages keep: the sign-in and the files of the page are here, and no mail.
    const line = await context.newCDPSession(small.page);
    await small.page.goto('about:blank');
    await line.send('Storage.clearDataForOrigin', { origin: it.url, storageTypes: 'indexeddb' });
    let back = () => {};
    const started = it.one.restart(() => new Promise<void>((go) => { back = go; }));
    await part.step('Without a line, and nothing kept on this device', async (see) => {
      await until(() => fetch(it.url).then(() => false, () => true), 'the server still answers');
      await small.page.goto(it.url);
      await see('the page opens all the same, and says that Email does not answer', () => expect(small.page.locator('.notice').filter({ hasText: 'Email does not answer.' })).toBeVisible({ timeout: 20_000 }));
      await see('no mail is on it, because none is kept here', async () => { await expect(small.rows).toHaveCount(0); expect(await small.page.content()).not.toContain(PAPER); });
    }, 'nothing-kept', () => small.page);
    back();
    await started;
    await context.close();

    const her = await it.hanne();
    /** Maya lets Hanne read the mailbox of the studio, or not any more. */
    const lets = async (yes: boolean) => {
      const { list, people } = await it.ask('access', { params: { id: it.id.hello } }) as { list: string; people: { id: string; may: string }[] }, others = people.filter((one) => one.id !== 'u_hanne').map(({ id, may }) => ({ id, may }));
      await it.ask('setAccess', { params: { id: it.id.hello }, in: { from: list, people: yes ? [...others, { id: 'u_hanne', may: 'read' }] : others } });
    };
    await lets(true);
    const mayas = service.browser('Chrome on Linux'), hannes = service.browser('Chrome on Linux'), all: Parameters<typeof showPushed>[1] = [];
    for (const [who, { name, endpoint, keys }] of [[it.maya, mayas], [her, hannes]] as const) { const { status } = await who.ask('addDevice', { in: { name, endpoint, keys, clears: false, says: 'who', which: 'all', quiet: null } }); expect(status).toBe(200); }
    /** A mail comes, and this is what the push service gets for each of the two. */
    const comes = async (mail: string, to: string, letter: Letter) => {
      const before = [mayas.got.length, hannes.got.length];
      await it.house.deliver(to, [letter]);
      // The server waits two seconds for more mail. After five there is nothing on its way any more.
      await new Promise((go) => setTimeout(go, 5000));
      const [maya, hanne] = [mayas.got.slice(before[0]), hannes.got.slice(before[1])].map((got) => got.map((one) => one.said as { title: string; body: string }));
      all.push({ mail, got: [{ name: 'Maya', said: maya! }, { name: 'Hanne', said: hanne! }] });
      return { maya: maya!.map((one) => one.body), hanne: hanne!.map((one) => one.body) };
    };
    const letter = (id: string, subject: string, to: typeof HELLO): Letter => ({ id, from: { name: 'Rosa Bell', email: 'rosa@rosabell.example' }, to: [to], subject, text: `Hello,\n\n${subject}\n\nRosa`, at: Date.now(), unread: true });
    const look = part.page = await (await browser.newContext(DESK)).newPage();
    await part.step('A colleague who lost the mailbox hears nothing of it any more', async (see) => {
      const may = await comes('A mail to the studio, while Hanne may read its mailbox', HELLO.email, letter('while-1', 'Do you have the big notebook in red?', HELLO));
      await see('while she may read the mailbox, both are told', () => { expect(may).toEqual({ maya: ['Do you have the big notebook in red?'], hanne: ['Do you have the big notebook in red?'] }); });
      await lets(false);
      const not = await comes('The next one, after Maya has taken her out', HELLO.email, letter('after-1', 'And one in blue?', HELLO));
      await see('after that only Maya is told, and nothing goes to the browser of Hanne', () => { expect(not).toEqual({ maya: ['And one in blue?'], hanne: [] }); });
      const own = await comes('A mail to Hanne herself', HANNE.email, letter('own-1', 'Are you in the shop on Friday?', HANNE));
      await see('of her own mail she still hears', () => { expect(own).toEqual({ maya: [], hanne: ['Are you in the shop on Friday?'] }); });
      await showPushed(look, all);
    }, 'colleague-without-the-mailbox');
    const page = await enter(browser, it.url, 'Hanne'), hand = new Hand(page);
    await part.step('What she sees of it', async (see) => {
      await see('her own mail is there, and none of the studio', async () => { await expect(hand.row('Are you in the shop on Friday?')).toBeInViewport(); await expect(hand.row('Do you have the big notebook in red?')).toHaveCount(0); await expect(hand.row('And one in blue?')).toHaveCount(0); });
    }, 'colleague-inbox', () => page);
    await page.context().close(); await look.context().close();
  } finally { for (const one of ours) one.stop(); await it.close(); await service.stop(); }
}));
