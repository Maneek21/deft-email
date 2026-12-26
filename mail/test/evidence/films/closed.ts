import { expect, test } from '@playwright/test';
import { beside, Device, devices, startPush } from '../device.ts';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, INES, IVO, MAYA, OSCAR, TOMAS } from '../letters.ts';
import { showMail, showMails, showSite } from '../window.ts';
import { DESK, enter, until, world } from '../world.ts';

// The small browser of the other films shows no notices.
test.use({ channel: 'chromium' });
const SHEETS = { id: 'sheets-1', from: BEA, subject: 'The grey sheets are here', text: 'Hi Maya,\n\nThe grey sheets came this morning. Could you look at them today?\n\nBea' };
const LAMP = { id: 'lamp-1', from: IVO, subject: 'Which lamp for the shop?', text: 'Hi Maya,\n\nI found two lamps for the long table. Which one do you want, the white or the green?\n\nIvo' };
const THREE = [
  { id: 'run-1', from: BEA, subject: 'Thirty more copies?', text: 'Hi Maya,\n\nThe bookshops ask for thirty more. Can we still add them?\n\nBea' },
  { id: 'press-2', from: OSCAR, subject: 'The press is free on Monday', text: 'Hi Maya,\n\nThe press is free on Monday. Shall I keep it for you?\n\nOscar' },
  { id: 'date-1', from: INES, subject: 'A new date for the review', text: 'Hello Maya,\n\nWould Tuesday at ten work for you too?\n\nInes' },
];
const LATE = { id: 'late-1', from: TOMAS, subject: 'Forty sheets or fifty?', text: 'Hello Maya,\n\nDo you want forty sheets of number 14, or fifty?\n\nTomás' };
test('new mail while Email is closed', ({ browser }) => make(new Film('12-new-mail-while-closed', 'New mail while Email is closed', browser), async (film) => {
  const it = await world(5912), service = await startPush(it.one);
  try {
    // Another browser of hers, where nothing was switched on.
    const second = await enter(browser, it.url, 'Maya'), there = new Hand(second);
    const first = await enter(browser, it.url, 'Maya', { ...DESK, permissions: ['notifications'] }), context = first.context(), device = await Device.of(service, context, it.url), tab = await context.newPage();
    let page = first, hand = new Hand(page);
    await page.bringToFront();
    await page.reload();
    await expect(hand.rows.first()).toBeVisible();
    await expect.poll(() => context.serviceWorkers().length, { timeout: 15_000 }).toBe(1);
    for (const one of [page, second]) film.hear(one);
    const group = (name: string, within = page) => within.getByRole('group', { name, exact: true });
    const right = await beside(browser, device, it.one);
    await showSite(tab, 'Book Fair', ['The fair is open from the 12th to the 15th of March, from ten to six.', 'Tables are set up from seven in the morning.']);
    /** Mail comes in through her mail server. Email hears of it there, as from every provider. */
    const comes = async (...letters: { id: string; from: typeof BEA; subject: string; text: string }[]) => it.house.deliver(MAYA.email, letters.map((one) => ({ ...one, at: Date.now(), unread: true })));
    const lies = (id: string) => it.house.lies(MAYA.email).find((one) => one.messageId === `${id}@made-up.example`)!;
    const cards = right.hand.page.getByRole('button'), shows = async (...all: { title: string; body: string }[]) => { await expect.poll(() => device.shown(), { timeout: 12_000 }).toEqual(all); await expect(cards).toHaveCount(all.length); };
    /** Every notice that was sent to this browser. */
    const told = () => device.browser.got.flatMap((one) => ('title' in one.said ? [one.said as { title: string; body: string }] : []));
    const close = async () => { await film.front(tab); await page.close(); await expect.poll(() => device.windows()).toBe(0); };
    /** A window that opens at this address. */
    const opens = async (path: string) => { const { screen } = hand; page = await context.newPage(); hand = new Hand(page); hand.screen = screen; film.hear(page); await page.goto(it.url + path); await film.front(page); };
    /** She presses a notice, and the browser opens the window that the worker asks for. */
    const presses = async (title: string) => { await right.hand.press(cards.filter({ hasText: title })); const path = await device.press(title); if (path !== null) await opens(path); await right.hand.screen!.point(420, 900); return path; };

    const WORDS = 'Right: what the worker shows, word for word. The push service is a stand-in on this machine', PRESS = 'This tool tells the worker of the press, and opens the window that the worker asks for';
    film.aside = WORDS;
    await film.open(hand, right.hand);
    await right.hand.screen!.point(420, 900, 1);
    await film.step('Settings, “This device”', async (see) => {
      await hand.thisDevice();
      await see('it is off', () => expect(group('Tell me also while Email is closed').getByRole('radio', { name: 'No' })).toBeChecked());
      await see('the server has no device', () => !devices(it.one).length);
    });
    film.aside = 'Her browser was told before that Email may show notices';
    await film.step('She switches it on', async (see) => {
      await hand.press(group('Tell me also while Email is closed').getByText('Yes', { exact: true }));
      await see('it says only that there is mail, as long as she chooses nothing else', () => expect(group('What it says').getByRole('radio', { name: 'Only that there is mail' })).toBeChecked());
      await see('the server has this one device', () => { expect(devices(it.one)).toEqual([{ person: MAYA.name, name: 'Chrome on Linux', says: 'that', which: 'needs', quiet: null }]); });
    }, 'switched-on');
    film.aside = WORDS;
    await film.step('She closes Email', async (see) => {
      await close();
      await see('no window of Email is open in this browser', async () => await device.windows() === 0);
      await see('nothing was said so far', () => !told().length);
    });
    await film.step('Bea writes: one notice, with no word of the mail', async (see) => {
      await comes(SHEETS);
      await showMail(tab, `The mailbox ${MAYA.email}`, lies(SHEETS.id).raw);
      await see('there is one notice, and it says only that there is mail', () => shows({ title: 'New mail', body: 'Open Email to read it.' }));
      await see('nothing that was sent to the browser has a word of the mail or its sender', () => { const said = device.browser.got.map((one) => one.text).join(' '); for (const word of [BEA.name, BEA.email, SHEETS.subject, ...`${SHEETS.subject} ${SHEETS.text}`.match(/\p{L}{4,}/gu)!]) expect(said.toLowerCase()).not.toContain(word.toLowerCase()); });
      await see('it was sent once', () => told().length === 1);
    }, 'only-that-there-is-mail', () => right.hand.page);
    film.aside = PRESS;
    await film.step('She presses it, and the mail opens', async (see) => {
      const path = await presses('New mail');
      await see('it leads to this one thread', () => { expect(path).toMatch(/^\/t\//); });
      await see('the mail is open', async () => { await expect(hand.thread).toHaveAttribute('aria-label', SHEETS.subject); await expect(hand.words('Could you look at them today?')).toBeVisible(); });
      await see('the notice has gone', () => shows());
    }, 'pressed');
    film.aside = WORDS;
    await film.step('She chooses “Who and what about”', async (see) => {
      await hand.thisDevice();
      await hand.press(group('What it says').getByText('Who and what about', { exact: true }));
      await see('the server knows it', () => until(() => devices(it.one)[0]?.says === 'who', 'it does not'));
    }, 'who-and-what-about');
    await film.step('Email is closed, and Ivo writes: his name and what it is about', async (see) => {
      await close();
      await comes(LAMP);
      await showMail(tab, `The mailbox ${MAYA.email}`, lies(LAMP.id).raw);
      await see('the notice names both', () => shows({ title: IVO.name, body: LAMP.subject }));
      await see('it was sent once', () => told().length === 2);
    }, 'who-and-what', () => right.hand.page);
    await film.step('She reads it in another browser, and the notice here goes', async (see) => {
      there.screen = hand.screen;
      await film.front(second);
      await there.open(LAMP.subject);
      await see('the mail is read there', () => expect(there.words('the white or the green?')).toBeVisible());
      await see('no window of Email is open here', async () => await device.windows() === 0);
      await see('its notice has gone', () => shows());
    }, 'read-elsewhere');
    await film.step('Three mails at once: one notice', async (see) => {
      await comes(...THREE);
      await showMails(tab, `The mailbox ${MAYA.email}`, THREE.map((one) => lies(one.id).raw));
      await film.front(tab);
      await see('one notice stands for all three, with who wrote', async () => { await shows({ title: '3 new threads', body: expect.stringMatching(/^(?=.*Bea Oduya)(?=.*Oscar Lind)(?=.*Ines Duarte)/) as unknown as string }); });
      await see('it was sent once', () => told().length === 3);
    }, 'three-at-once', () => right.hand.page);
    film.aside = PRESS;
    await film.step('She presses it, and the list opens with all three', async (see) => {
      const path = await presses('3 new threads');
      await see('it leads to the list, because there are several', () => { expect(path).toBe('/'); });
      await see('all three stand there', async () => { for (const one of THREE) await expect(hand.row(one.subject)).toBeInViewport(); });
      await see('the notice has gone', () => shows());
    }, 'pressed-three');
    film.aside = WORDS;
    await film.step('She signs out', async (see) => {
      await hand.press(hand.button(/more options/));
      await hand.choose('Sign out');
      await hand.press(hand.button('Sign out', page.getByRole('dialog')));
      await see('she is signed out here', () => expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible());
      await see('the server has thrown the address of this device away', () => { expect(devices(it.one)).toEqual([]); expect(it.row<{ n: number }>('SELECT count(*) AS n FROM push_mail')!.n).toBe(0); });
    }, 'signed-out');
    await film.step('Tomás writes, and nothing is said', async (see) => {
      const asked = service.asked.length;
      await close();
      await comes(LATE);
      await showMail(tab, `The mailbox ${MAYA.email}`, lies(LATE.id).raw);
      await see('the mail is in Email: her other browser has it', () => expect(there.row(LATE.subject)).toBeAttached({ timeout: 10_000 }));
      // Longer than the server waits for more mail.
      await tab.waitForTimeout(4000);
      await see('no notice stands here', () => shows());
      await see('the push service was asked for nothing', () => service.asked.length === asked);
      await see('nothing is left in the table of the server', () => !devices(it.one).length);
    }, 'nothing-is-said', () => right.hand.page);
    await film.finish();
    await right.stop();
    device.stop();
    await context.close(); await second.context().close();
  } finally { await it.close(); await service.stop(); }
}));
