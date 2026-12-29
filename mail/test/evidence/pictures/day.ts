import { expect, test, type BrowserContextOptions, type Page } from '@playwright/test';
import { HOST } from '../../../server/providers/imap/test/rig.ts';
import { make, Part, type See } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, HELLO, IVO, MAYA, OSCAR, studio, type Letter } from '../letters.ts';
import { DESK, enter, kept, PHONE, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', LUNCH = 'Lunch on Thursday', TRIP = 'Your trip on Friday', THREE = ['Your trip on Friday', 'Your parcel is on its way', 'Five papers for winter'], SHOWS = 'Two shows in January', NO_LIST = 'Email can not see whether your Deft has this permission.';
/** Its two pictures lie at the sender, and who asks for them tells the sender that the mail was opened. */
const PICTURES: Letter = { id: 'shows-1', from: { name: 'The Lighthouse Gallery', email: 'news@lighthousegallery.example' }, subject: SHOWS, at: Date.now() - 2 * 3_600_000, unread: true, text: 'We open two shows in January, and there is tea on both evenings.', html: '<p>Dear Maya,</p><p>We open two shows in January, and there is tea on both evenings.</p><p><img src="https://lighthousegallery.example/north.png" width="280" height="160" alt="The north room"></p><p><img src="https://lighthousegallery.example/south.png" width="280" height="160" alt="The south room"></p><p>The Lighthouse Gallery</p>' };
const LARGE: BrowserContextOptions = { ...DESK, viewport: { width: 1920, height: 1080 } };
/** Three sizes of the window, by day and in the dark. Each picture is exactly as large as the window. */
const LOOKS = ([['desk', DESK], ['large', LARGE], ['phone', PHONE]] as const).flatMap(([size, options]) => (['light', 'dark'] as const).map((theme) => ({ size, theme, on: `${options.viewport!.width}x${options.viewport!.height}, ${theme}`, name: `${size}-${theme}`, options: { ...options, deviceScaleFactor: 1, colorScheme: theme } satisfies BrowserContextOptions })));
type Look = (typeof LOOKS)[number];
type One = { look: Look; page: Page; hand: Hand };

test('a day with Email, in pictures', ({ browser }) => make(new Part('32-a-day-in-pictures', 'A day with Email, on three sizes of the window', browser), async (part) => {
  const it = await world(5929, { boxes: ['studio', 'home'], letters: [...studio(), PICTURES] });
  const opens = async (look: Look, url = it.url): Promise<One> => { const page = await enter(browser, url, 'Maya', look.options); part.hear(page); await expect(page.locator('.row[data-row]').first()).toBeVisible(); return { look, page, hand: new Hand(page, look.size === 'phone') }; };
  /** Nothing goes over the edge of the window, and no words are cut off in what lies over the page or in one line of it. */
  const inside = (page: Page) => page.evaluate(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.dialog, .menu, .toast, .notice, .line-note, .defty, .wrong, .composer')].every((one) => { const { left, right, top, bottom } = one.getBoundingClientRect(); return left >= 0 && right <= innerWidth && one.scrollWidth <= one.clientWidth + 1 && (!one.matches('.dialog, .menu, .toast') || (top >= 0 && bottom <= innerHeight)); })`);
  const each = async (pages: One[], what: string, picture: string, go: (hand: Hand, look: Look) => Promise<unknown>, says: string | ((look: Look) => string), look: (hand: Hand, look: Look) => unknown, after?: (hand: Hand) => Promise<unknown>) => {
    for (const { look: its, page, hand } of pages) {
      part.page = page;
      await part.step(`${what}: ${its.on}`, async (see: See) => {
        await go(hand, its);
        if (!hand.touch) await page.mouse.move(page.viewportSize()!.width - 4, page.viewportSize()!.height - 4);
        await see(typeof says === 'string' ? says : says(its), () => look(hand, its));
        await see('nothing stands over the edge, and no words are cut off', async () => await inside(page) as boolean);
        await see(`it is ${its.theme}`, () => expect(page.locator('html')).toHaveClass(its.theme));
      }, `${picture}-${its.name}`);
      await after?.(hand);
    }
  };
  try {
    /** The page as somebody finds it who opens it now. */
    const home = async ({ page }: Hand) => { await page.goto(it.url); await expect(page.locator('.row[data-row]').first()).toBeVisible(); };
    const main = (hand: Hand, subject: string) => hand.row(subject).locator('[data-main]'), group = ({ page }: Hand, name: string) => page.locator('.group', { hasText: name }), notice = ({ page }: Hand) => page.locator('.notice'), more = ({ page }: Hand) => page.getByRole('menu', { name: 'More' }), chosen = ({ page }: Hand) => page.locator('.row[data-chosen="true"]');
    const sent = () => it.row<{ n: number }>('SELECT count(*) AS n FROM outgoing')!.n;
    const all = await Promise.all(LOOKS.map((look) => opens(look))), desks = all.filter(({ hand }) => !hand.touch), phones = all.filter(({ hand }) => hand.touch), large = all.filter(({ look }) => look.size === 'large');

    // ── The list and its menus ────────────────────────────────────
    await each(all, 'The inbox', 'day-inbox', home, ({ size }) => ({ desk: 'the menu beside it is narrow, and can be made wide', large: 'the menu beside it has names: places, both mailboxes, labels and folders', phone: 'the mail stands in its groups' })[size], async (hand, { size }) => {
      const side = hand.page.locator('.sidebar');
      if (size === 'desk') { await expect(hand.button('Wide menu')).toBeVisible(); await expect(side.getByText('Clients')).toHaveCount(0); }
      if (size === 'large') for (const name of ['Inbox', 'Starred', 'Drafts', 'Work', 'Home', 'Clients', 'Money']) await expect(side.getByText(name, { exact: true })).toBeInViewport();
      for (const name of ['Needs you', 'Everything else']) await expect(group(hand, name)).toHaveCount(1);
      await expect(group(hand, 'Needs you')).toBeInViewport();
    });
    await each(desks, 'The right mouse button on a row', 'day-menu-of-a-row', async (hand) => { await home(hand); await hand.open(PAPER); await hand.press(main(hand, TRIP), { button: 'right' }); }, 'the menu of that row is there, and the row is marked, while another mail is open', async (hand) => {
      for (const name of [/^Reply/, /^Archive/, /^Snooze/, /^Label/, /^Move to/, /^Delete/]) await expect(more(hand).getByRole('menuitem', { name })).toBeInViewport();
      await expect(hand.row(TRIP)).toHaveAttribute('data-asked', 'true');
      await expect(hand.thread).toHaveAttribute('aria-label', PAPER);
    });
    await each(phones, 'The menu of a mail', 'day-menu-of-a-mail', async (hand) => { await home(hand); await hand.open(PAPER); await hand.press(hand.button('More', hand.bar)); }, 'what can be done with it comes up from below', async (hand) => { for (const name of ['Forward', 'Label', 'Move to']) await expect(hand.page.getByRole('menuitem', { name, exact: true })).toBeInViewport(); });
    await each(desks, 'The right mouse button on chosen rows', 'day-menu-of-several', async (hand) => { await home(hand); for (const one of THREE) await hand.press(main(hand, one), { modifiers: ['Control'] }); await hand.press(main(hand, THREE[1]!), { button: 'right' }); }, 'three are chosen, and the menu is for all three', async (hand) => {
      await expect(chosen(hand)).toHaveCount(3);
      await expect(hand.page.locator('.row[data-asked="true"]')).toHaveCount(3);
      await expect(more(hand).getByRole('menuitem', { name: 'Archive' })).toBeInViewport();
      // To answer is something for one mail.
      await expect(more(hand).getByRole('menuitem', { name: /^Reply/ })).toHaveCount(0);
    });
    await each(phones, 'Several rows are chosen', 'day-menu-of-several', async (hand) => { await home(hand); await hand.rest(main(hand, LUNCH)); await hand.press(main(hand, PAPER)); await hand.press(hand.button('Move to', hand.page.locator('.chosen-bar'))); }, 'two are chosen, and the menu is for both', async (hand) => { await expect(chosen(hand)).toHaveCount(2); await expect(hand.page.locator('.chosen-bar')).toContainText('2'); await expect(hand.page.getByRole('menuitem', { name: 'Archive' })).toBeInViewport(); });

    // ── Ctrl K ────────────────────────────────────────────────────
    const option = ({ page }: Hand) => page.getByRole('option'), commands = (words: string) => async (hand: Hand) => { await home(hand); await hand.page.keyboard.press('Control+k'); await expect(hand.page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused(); await hand.type(words); };
    await each(desks, 'Ctrl K with “trash”', 'day-ctrl-k-trash', commands('trash'), 'the bin stands first', (hand) => expect(option(hand).first()).toContainText('Bin'));
    await each(desks, 'Ctrl K with something out of the settings', 'day-ctrl-k-setting', commands('signature'), 'it leads there, and says that it is in the settings', async (hand) => { await expect(option(hand).first()).toContainText('Signature'); await expect(option(hand).first()).toContainText('Settings'); });
    await each(desks, 'Ctrl K with words that are no command', 'day-ctrl-k-other-words', commands('cooler shade'), 'all mail can be searched for them', async (hand) => { await expect(option(hand)).toHaveCount(1); await expect(option(hand)).toHaveText('Search all mail for “cooler shade”'); });

    // ── Writing ───────────────────────────────────────────────────
    await each(large, 'A thread with the answer below it', 'day-thread-and-answer', async (hand) => { await home(hand); await hand.open(PAPER); await hand.answer(); await hand.say('Hi Bea,', '', 'Yes, a little less for each. I send you the list today.', '', 'Maya'); await hand.saved(); }, 'the answer is as wide as the mail above it, and what Deft knows stands beside both', async (hand) => {
      const [mails, answer] = [(await hand.page.locator('.messages').boundingBox())!, (await hand.composer.boundingBox())!];
      expect([Math.round(mails.x - answer.x), Math.round(answer.x + answer.width - mails.x - mails.width)]).toEqual([8, 8]);
      await expect(hand.page.locator('aside.rail')).toBeInViewport();
      await expect(hand.editor).toContainText('I send you the list today.');
    }, (hand) => hand.press(hand.button('Delete this draft', hand.composer)));
    await each(all, 'A new mail with Cc and Bcc', 'day-cc-and-bcc', async (hand) => {
      await home(hand);
      await hand.press(hand.button(hand.touch ? 'Write' : 'New message'));
      await hand.type(`${BEA.email},`);
      for (const [line, key, who] of [['Cc', 'C', IVO], ['Bcc', 'B', OSCAR]] as const) {
        if (hand.touch) await hand.press(hand.button(line, hand.composer)); else await hand.page.keyboard.press(`Control+Shift+${key}`);
        await expect(hand.page.getByLabel(line, { exact: true })).toBeFocused();
        await hand.type(`${who.email},`);
      }
      await hand.press(hand.page.getByLabel('Subject'));
      await hand.type('The spring book is at the press');
      await hand.press(hand.editor);
      await hand.say('Hi Bea,', '', 'the first sheets are dry on Friday.', '', 'Maya');
      await hand.saved();
    }, 'each stands in the line where it was typed', async (hand) => { await expect(hand.composer.locator('.to-chip')).toHaveCount(3); for (const [line, name] of [['Cc', 'Ivo'], ['Bcc', 'Oscar']] as const) await expect(hand.composer.locator('.to-row', { has: hand.page.getByLabel(line, { exact: true }) })).toContainText(name); }, (hand) => hand.press(hand.button('Delete this draft', hand.composer)));
    await each(phones, 'A mail with pictures from outside', 'day-pictures-off', async (hand) => { await home(hand); await hand.open(SHOWS); }, 'the line says that they are off, and has two ways to see them', async (hand) => {
      const line = hand.page.locator('.line-note');
      await expect(line).toContainText('Pictures are off for your privacy.');
      for (const name of ['Show pictures', 'Always from The Lighthouse Gallery']) await expect(line.getByRole('button', { name })).toBeInViewport();
      await expect(hand.words('there is tea on both evenings')).toBeVisible();
    });

    // ── A wrong password ──────────────────────────────────────────
    await each(all, 'Connecting a mailbox with a wrong password', 'day-wrong-password', async (hand) => {
      const { page } = hand;
      await home(hand);
      await hand.settings();
      await hand.press(hand.button('Connect a mailbox'));
      await page.getByLabel('Email address').fill(HELLO.email);
      await hand.press(hand.button('Continue'));
      for (const [name, { port }] of [['Incoming mail (IMAP)', it.house.servers.imap], ['Outgoing mail (SMTP)', it.house.servers.smtp]] as const) { const door = page.getByRole('group', { name }); await door.getByLabel('Server').fill(HOST); await door.getByLabel('Port').fill(String(port)); }
      await page.getByLabel('Password', { exact: true }).fill('not this one');
      await hand.press(hand.button('Connect'));
    }, 'it is said what is wrong, right under the field where it is put right', async ({ page }) => {
      const wrong = page.getByRole('alert'), field = page.getByLabel('Password', { exact: true });
      await expect(wrong).toContainText('did not accept this address and password', { timeout: 20_000 });
      await expect(field).toBeFocused();
      for (const one of [wrong, field]) await expect(one).toBeInViewport();
      const [at, over] = [(await wrong.boundingBox())!, (await field.boundingBox())!];
      expect(at.y - over.y - over.height).toBeLessThan(30);
      expect(it.row<{ n: number }>('SELECT count(*) AS n FROM mailboxes')!.n).toBe(2);
    });

    // ── Groups with nothing in them ───────────────────────────────
    const act = (to: string, threads: { id: string; version: number }[]) => it.ask('act', { in: { id: crypto.randomUUID(), do: 'move', to, threads: threads.map(({ id, version }) => ({ id, seen: version })) } });
    const list = async (where: string) => (await it.ask('threads', { in: { where, limit: 200 } })).threads as { id: string; version: number; group: string }[], away = async (group: string) => { const some = (await list('inbox')).filter((one) => one.group === group); expect(some.length).toBeGreaterThan(0); await act('archive', some); return some.map((one) => one.id); };
    const heads = async ({ page }: Hand) => (await page.locator('.group').allInnerTexts()).map((one) => one.split('\n')[0]!.replace(/\d+/, '').trim());
    const gone = await away('waiting');
    await each(all, 'Nobody is waited for', 'day-no-empty-group', home, 'a group with nothing in it takes no room', async (hand) => { await expect.poll(() => heads(hand)).toEqual(['Needs you', 'Everything else']); });
    gone.push(...await away('needs'));
    await each(all, 'Nothing needs her', 'day-nothing-needs-you', home, 'that is said, because it is good news', async (hand) => { await expect.poll(() => heads(hand)).toEqual(['Needs you', 'Everything else']); await expect(hand.page.getByText('Nothing needs you right now.')).toBeInViewport(); });
    await act('inbox', (await list('archive')).filter((one) => gone.includes(one.id)));

    // ── What is said over the list ────────────────────────────────
    for (const look of LOOKS) {
      const one = await opens(look), { hand, page } = one;
      await expect(hand.row(LUNCH)).toBeVisible();
      await kept(page, 8);
      // The worker of the page comes two seconds after the list. Without a line the browser would say that it was lost.
      await page.evaluate('navigator.serviceWorker.ready.then(() => true)');
      await each([one], 'The device has no line', 'day-offline', () => page.context().setOffline(true), 'it is said over the list, and the mail is there', async () => { await expect(notice(hand)).toHaveText('You are offline. You can read, write and sort. Everything goes out when you are back online.'); await expect(hand.row(LUNCH)).toBeInViewport(); });
      await each([one], 'An answer that waits for the line', 'day-waits-to-go-out', async () => { await hand.open(LUNCH); await hand.answer(); await hand.say('Hi Ivo, noon suits me.'); await expect(page.locator('.saved').first()).toHaveText('Saved on this device'); await hand.send(); await expect(page.locator('.waits-line')).toBeVisible(); if (hand.touch) await hand.press(hand.button('Back to the list')); }, 'its row says “Waits to go out”, and nothing has gone', async () => { await expect(hand.row(LUNCH)).toBeInViewport(); await expect(hand.row(LUNCH)).toContainText('Waits to go out'); await expect(hand.row(LUNCH)).not.toContainText('Draft'); expect(sent()).toBe(0); });
      // This browser is thrown away with its answer, so the next one finds the thread as it was.
      await page.context().close();
    }
    let back = () => {};
    const started = it.one.restart(() => new Promise<void>((go) => { back = go; }));
    await each(all, 'Email does not answer', 'day-email-away', () => Promise.resolve(), 'it is said that it is Email, and not the line of the device', async (hand) => { await expect(notice(hand)).toHaveText('Email does not answer. You can read, write and sort. Everything goes out when it answers again.', { timeout: 30_000 }); expect(await hand.page.evaluate('navigator.onLine')).toBe(true); await expect(hand.rows.first()).toBeInViewport(); });
    back();
    await started;
    for (const { hand } of all) await expect(notice(hand)).toHaveCount(0, { timeout: 30_000 });
    await it.house.change(MAYA.email, 'a new one');
    await each(all, 'A mailbox is signed out', 'day-signed-out', () => Promise.resolve(), 'it is said which one, and one press leads to the sign-in', async (hand) => { await expect(notice(hand).filter({ hasText: 'Work is signed out.' })).toBeVisible({ timeout: 40_000 }); await expect(hand.button('Sign in again', notice(hand))).toBeInViewport(); });
    for (const { page } of all) await page.context().close();
  } finally { await it.close(); }

  // ── Deft does not say what it can ───────────────────────────────
  // A server of its own: this Deft has Defty, and something before it hides the list of its permissions.
  const other = await world(5954, { boxes: ['studio', 'home'] });
  try {
    Object.assign(other.one.deft.defty, { knows: true }); Object.assign(other.one.deft.behaviour, { hidesScopes: true });
    const all = await Promise.all(LOOKS.map((look) => opens(look, other.url)));
    await each(all, 'The list of permissions of Deft is hidden', 'day-permissions-hidden', async (hand) => { await hand.open(PAPER); await hand.press(hand.button('Ask Defty')); await hand.press(hand.button('Allow in Deft')); }, 'it is said that Email can not see it, and whom to tell', async (hand) => { await expect(hand.toasts).toContainText(NO_LIST); await expect(hand.toasts).toContainText('Tell whoever runs your Deft.'); });
    for (const { page } of all) await page.context().close();
  } finally { await other.close(); }
}));
