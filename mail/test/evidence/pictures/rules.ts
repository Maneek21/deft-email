import { expect, test, type Page } from '@playwright/test';
import { make, Part, type See } from '../film.ts';
import { asksAtGoogle } from '../google.ts';
import { Hand } from '../hand.ts';
import { FAIR, HOME, INES, MAYA, pdf, raw, studio, type Letter } from '../letters.ts';
import { enter, LOOKS, until, world } from '../world.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR, ALWAYS = 'Always do this with such mail', BILL = 'Your bill for November', NEXT = 'Your bill for December', HALLS = 'Plan of the halls', LONG = 'Your seats to the fair and back on Friday', ROSA = { name: 'Rosa Bell', email: 'rosa@rosabell.example' }, THANKS = 'Pictures of the notebooks';
const ENERGY = { name: 'Northlight Energy', email: 'billing@northlight.example' }, WORDS = 'I am away for a few days, and answer when I am back.\n\nMaya', INSIDE = 'I am away for a few days. Ruben has the plan of the halls.', OUTSIDE = 'I am away. Please write to office@bookfair.example.';
/** It comes over a list, and with a file. */
const LIST: Letter = { id: 'halls-2', from: { name: 'Book Fair Office', email: 'office@bookfair.example' }, subject: HALLS, text: 'Dear all,\n\nthe plan of the halls is attached. You find your table on page two.\n\nBook Fair Office', at: Date.now() - 20 * HOUR, files: [{ name: 'Plan of the halls.pdf', type: 'application/pdf', bytes: pdf('Book Fair Office', 'Plan of the halls') }], headers: { 'List-Id': '<exhibitors.bookfair.example>', 'List-Unsubscribe': '<mailto:leave@bookfair.example>' } };
const TRAIN: Letter = { id: 'trip-2', from: { name: 'Harbour Trains', email: 'service@harbourtrains.example' }, subject: LONG, text: 'Your two seats are 31 and 32, by the window.\n\nHave a good trip.', at: Date.now() - 6 * HOUR, headers: { 'Auto-Submitted': 'auto-generated' } };
/** Four who write each week: one for each way of looking at the page, because Email asks once about each. */
const WEEKLY = [['Harbour Reads', 'letter@harbourreads.example', 'Books for a dark evening'], ['Ink and Thread', 'post@inkandthread.example', 'How a book is sewn'], ['The Paper Post', 'hello@paperpost.example', 'Blue paper is back'], ['Fair Notes', 'notes@fairnotes.example', 'Who comes to the fair']].map(([name = '', email = '', subject = ''], n) => ({ name, all: ['', ', part two', ', part three'].map((more, i): Letter => ({ id: `weekly-${n}-${i}`, from: { name, email }, subject: `${subject}${more}`, text: `${subject}.\n\nYou get this letter because you asked for it.`, at: Date.now() - (n + 1) * HOUR - (2 - i) * 60_000 })) }));

test('rules and out of office, in every state', ({ browser }) => make(new Part('29-rules-in-every-state', 'Rules and out of office, in every state', browser), async (part) => {
  const it = await world(5926, { boxes: ['home', 'studio', 'hello', 'fair', 'shop'], letters: [...studio().filter((one) => !/^(sheet-2|type|library|fair|bags|off|trip)-?/.test(one.id)), LIST, TRAIN] });
  try {
    const four = async (name: string) => Promise.all(LOOKS.map(async (look) => { const page = await enter(browser, it.url, name, look.options); part.hear(page); await expect(page.locator('.row[data-row]').first()).toBeVisible(); return { look, page, hand: new Hand(page, look.size === 'phone') }; }));
    type Four = Awaited<ReturnType<typeof four>>;
    /** Nothing goes over the edge of the window, and no words are cut off in what this part is about. */
    const inside = (page: Page) => page.evaluate(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.dialog, .menu, .toast, .rule-says, .ruled, .kept-rule, .away-line, .away-boxes li, .notice')].every((one) => { const { left, right } = one.getBoundingClientRect(); return left >= 0 && right <= innerWidth && one.scrollWidth <= one.clientWidth + 1; })`);
    const each = async (pages: Four, what: string, picture: string, go: (hand: Hand, n: number) => Promise<unknown>, says: string, look: (hand: Hand) => unknown, after?: (hand: Hand) => Promise<unknown>) => {
      for (const [n, { look: { on, name, theme }, page, hand }] of pages.entries()) {
        part.page = page;
        await part.step(`${what}: ${on}`, async (see: See) => { await go(hand, n); if (!hand.touch) await page.mouse.move(1436, 956); await see(says, () => look(hand)); await see('nothing stands over the edge, and no words are cut off', async () => await inside(page) as boolean); await see(`it is ${theme}`, () => expect(page.locator('html')).toHaveClass(theme)); }, `${picture}-${name}`);
        await after?.(hand);
      }
    };
    /** The page as somebody finds it who opens it now, and the settings as far down as one part of them. */
    const home = async ({ page }: Hand) => { await page.goto(it.url); await expect(page.locator('.row[data-row]').first()).toBeVisible(); };
    const settings = (name: string) => async (hand: Hand) => { await home(hand); await hand.settings(); await expect(part_(hand, name)).toBeVisible(); await expect(hand.page.getByText('There are none yet.').or(hand.page.locator('.kept-rule')).first()).toBeVisible(); await hand.down(name, 12); };
    const part_ = ({ page }: Hand, name: string) => page.getByRole('region', { name, exact: true });
    const says = ({ page }: Hand) => page.locator('.rule-says'), fits = ({ page }: Hand) => page.locator('.rule-fits [role="status"]'), word = (hand: Hand, what: string) => says(hand).getByRole('button', { name: new RegExp(`^${what}: `) }), kept = ({ page }: Hand) => page.locator('.kept-rule'), away = ({ page }: Hand) => page.getByRole('dialog', { name: 'Out of office' });
    /** Only this mailbox in the list, which is short then. */
    const only = async (hand: Hand, box: string) => { const menu = hand.page.getByRole('dialog', { name: 'Places', exact: true }); await home(hand); await hand.press(hand.button(hand.touch ? 'Places' : 'All places, mailboxes and labels')); await hand.press(menu.getByRole('button', { name: new RegExp(`^${box}`) }).first()); await expect(menu).toHaveCount(0); };
    const rule = async (hand: Hand, box: string, subject: string) => { await only(hand, box); await hand.open(subject); await hand.more(ALWAYS); await expect(says(hand)).toBeVisible(); };
    const maya = await four('Maya');

    // ── No rule yet ───────────────────────────────────────────────
    await each(maya, 'Rules in the settings, and there are none', 'rules-none', settings('Rules'), 'it is said where one begins', (hand) => expect(part_(hand, 'Rules')).toContainText('There are none yet. The best place for one is a mail: choose “Always do this with such mail” in its menu.'));
    await each(maya, 'The window of a new rule', 'rule-new', (hand) => rule(hand, 'Home', BILL), 'one sentence says what it does, and under it stands which mail fits', async (hand) => { await expect(says(hand)).toHaveText('Mail from Northlight Energy leaves the inbox.'); await expect(fits(hand)).toHaveText('1 mail of the last three months fits:'); });
    await each(maya, 'One word of it is open', 'rule-word', (hand) => hand.press(word(hand, 'Whose mail')), 'it can be this one, everybody at the firm, or somebody else', async ({ page }) => { const menu = page.locator('.menu'); await expect(menu).toContainText('Everybody at northlight.example'); await expect(menu.getByLabel('An address, or a domain')).toBeVisible(); });
    await each(maya, 'Which label', 'rule-label', async (hand) => { await rule(hand, 'Home', BILL); await hand.press(hand.button('Do more with it')); await hand.choose('Give it a label'); }, 'her labels are there, and a new one can be made', async ({ page }) => { const menu = page.locator('.menu'); for (const name of ['House', 'Money']) await expect(menu).toContainText(name); await expect(menu.getByLabel('New label')).toBeVisible(); });
    await each(maya, 'A long sentence', 'rule-long', async (hand) => {
      await rule(hand, 'Work', HALLS);
      for (const [more, name] of [['Only some of it', 'With a file'], ['Only some of it', 'From a mailing list'], ['Do more with it', 'Give it a star'], ['Do more with it', 'Mark it read'], ['Do more with it', 'Put it into a folder']] as const) { await hand.press(hand.button(more)); await hand.choose(name); }
      await hand.choose('Suppliers');
      await hand.press(hand.button('Only some of it')); await hand.choose('With words in the subject'); await hand.page.getByRole('textbox', { name: 'Words in the subject' }).fill('plan of the halls'); await hand.page.keyboard.press('Enter');
    }, 'all of it stands there, and one mail fits', async (hand) => { await expect(says(hand)).toHaveText('Mail from Book Fair Office with a file and “plan of the halls” in the subject that came over a mailing list goes to the folder Suppliers, leaves the inbox, gets a star and is marked read.'); await expect(fits(hand)).toHaveText('1 mail of the last three months fits:'); });
    await each(maya, 'The window for a mail with a long subject', 'rule-long-subject', (hand) => rule(hand, 'Work', LONG), 'it stands under the sentence, and the button beside Cancel', async (hand) => { await expect(hand.page.locator('.rule-fits li')).toContainText(LONG); await expect(hand.button('Always do this')).toBeVisible(); });
    await each(maya, 'A new rule from the settings, still empty', 'rule-empty', async (hand) => { await settings('Rules')(hand); await hand.press(hand.button('New rule')); }, 'it asks whose mail it is for, and cannot be kept so', async (hand) => { await expect(says(hand)).toHaveText('Mail from whom? leaves the inbox.'); await expect(hand.page.getByText('Choose which mail it is for.')).toBeVisible(); await expect(hand.button('Always do this')).toBeDisabled(); });
    await each(maya.filter(({ hand }) => !hand.touch), 'Among the commands', 'rule-commands', async (hand) => { await home(hand); await hand.page.keyboard.press('Control+k'); await expect(hand.page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused(); await hand.type('always'); }, 'it is found by its name', ({ page }) => expect(page.getByRole('option', { name: ALWAYS })).toBeVisible());

    // ── The offer ─────────────────────────────────────────────────
    await it.house.deliver(MAYA.email, WEEKLY.flatMap((one) => one.all));
    const known = async () => ((await it.ask('threads', { in: { where: 'inbox', limit: 200 } })).threads as { id: string; version: number; subject: string }[]).filter((one) => WEEKLY.some(({ all }) => all.some((mail) => mail.subject === one.subject)));
    await until(async () => (await known()).length === 12, 'the weekly letters did not come', 20_000);
    // Two of each are archived before, each by itself.
    for (const { id, version, subject } of await known()) if (!subject.endsWith('three')) await it.ask('act', { in: { id: crypto.randomUUID(), do: 'move', to: 'archive', threads: [{ id, seen: version }] } });
    await each(maya, 'After the third time a rule is offered', 'rule-offer', async (hand, n) => { const { subject } = WEEKLY[n]!.all[2]!; await only(hand, 'Work'); await hand.open(subject); await hand.press(hand.button('Archive', hand.bar)); }, 'it asks in the line that says what was done, and Undo is still there', async (hand) => { const line = hand.toasts.locator('.toast').last(); await expect(line).toContainText(/Thread archived\. Always do this with mail from (Harbour Reads|Ink and Thread|The Paper Post|Fair Notes)\?/); for (const name of ['Always', 'No', /^Undo/]) await expect(line.getByRole('button', { name })).toBeVisible(); });

    // ── Several rules ─────────────────────────────────────────────
    const make_ = (box: string, when: object, then: object) => it.ask('newRule', { params: { id: box }, in: { key: crypto.randomUUID(), when, then } }), label = async (box: string, name: string) => ((await it.ask('me')).labels as { id: string; name: string; mailbox: string }[]).find((one) => one.mailbox === box && one.name === name)!.id;
    const printers = (await it.ask('makeLabel', { params: { id: it.id.home }, in: { name: 'Printers', color: null } })) as { id: string };
    await make_(it.id.home, { from: { domain: 'inkjets.example' } }, { label: printers.id });
    const { rule: off } = await make_(it.id.home, { from: { domain: 'boatclub.example' } }, { place: 'rest' });
    await it.ask('changeRule', { params: { id: off.id }, in: { on: false } });
    await make_(it.id.home, { from: { name: 'Greta Holst', email: 'greta@holst.example' } }, { star: true });
    await make_(it.id.home, { from: ENERGY }, { label: await label(it.id.home, 'Money'), place: 'out' });
    await make_(it.id.studio, { from: INES, file: true }, { label: await label(it.id.studio, 'Clients') });
    await make_(it.id.hello, { from: ROSA }, { place: 'out', star: true });
    await it.ask('dropLabel', { params: { id: printers.id } });
    const now = Date.now();
    it.account.deliver({ raw: await raw({ id: 'energy-2', from: ENERGY, to: [HOME], subject: NEXT, text: 'Dear Maya Lindqvist,\n\nyour bill for December is 71.80. We take it from your account on the 5th.\n\nNorthlight Energy', at: now }), at: now, unread: true });
    await until(() => it.account.mails().some((one) => one.messageId === 'energy-2@made-up.example' && one.place === 'archive' && one.labels.length === 1), 'the bill was not filed at Google', 30_000);
    await each(maya, 'The line in a thread that a rule has moved', 'ruled', async (hand) => { await home(hand); await hand.goTo('Money'); await hand.open(NEXT); }, 'it says what was done, and how it is put back', async ({ page }) => { const line = page.locator('.ruled'); await expect(line).toContainText('A rule took this out of the inbox and gave it the label Money.'); for (const name of ['Put it back', 'Change the rule']) await expect(line.getByRole('button', { name })).toBeVisible(); });
    await each(maya, 'Rules in the settings, several, and one with something wrong', 'rules-several', settings('Rules'), 'each is a sentence, in the order in which they count, and one says that its label is gone', async (hand) => { await expect(kept(hand)).toHaveCount(6); const all = part_(hand, 'Rules'); await expect(all).toContainText('Printers is not there any more, so this rule does nothing. Change it, or remove it.'); await expect(all).toContainText('1 mail filed this month'); await expect(all).toContainText('Off. Nothing filed this month'); });
    await each(maya, 'The rule with something wrong, opened', 'rule-wrong', async (hand) => { await settings('Rules')(hand); await hand.press(hand.button('Change this rule', kept(hand).filter({ hasText: 'inkjets.example' }))); }, 'it says what is missing, and cannot be kept so', async (hand) => { await expect(hand.page.getByRole('dialog', { name: 'Change the rule' }).getByRole('alert')).toHaveText('Printers is not there any more. Choose another one.'); await expect(hand.button('Save', hand.page.getByRole('dialog', { name: 'Change the rule' }))).toBeDisabled(); });
    await each(maya, 'A rule is removed', 'rule-removed', async (hand) => { await settings('Rules')(hand); await hand.press(hand.button('Remove this rule', kept(hand).filter({ hasText: 'Greta Holst' }))); }, 'it is gone, and one press brings it back', async (hand) => { await expect(kept(hand)).toHaveCount(5); await expect(hand.toasts).toContainText('The rule is removed.'); await expect(hand.toasts.getByRole('button', { name: /^Undo/ })).toBeVisible(); }, async (hand) => { await hand.undo(); await expect(kept(hand)).toHaveCount(6); });

    // ── A colleague who reads ─────────────────────────────────────
    await it.hanne();
    const { list: from, people } = await it.ask('access', { params: { id: it.id.hello } }) as { list: string; people: { id: string; may: string }[] };
    await it.ask('setAccess', { params: { id: it.id.hello }, in: { from, people: [...people.map(({ id, may }) => ({ id, may })), { id: 'u_hanne', may: 'read' }] } });
    await it.house.deliver('hello@studio.example', [{ id: 'thanks-2', from: ROSA, to: [{ name: 'Studio', email: 'hello@studio.example' }], subject: THANKS, text: 'Hello,\n\nhere they lie on my table. I use the small one every day.\n\nRosa', at: Date.now(), unread: true }]);
    await until(() => it.house.lies('hello@studio.example').some((one) => one.messageId === 'thanks-2@made-up.example' && one.place === 'archive' && one.starred), 'the mail of Rosa was not filed', 30_000);
    const hanne = await four('Hanne');
    await each(hanne, 'A colleague who only reads the shared mailbox: its rules', 'reader-rules', settings('Rules'), 'Hanne sees them, and has nothing to change them with', async (hand) => { const all = part_(hand, 'Rules').getByRole('group', { name: 'Rules of Studio' }); await expect(all).toContainText('Mail from Rosa Bell leaves the inbox and gets a star.'); await expect(all).toContainText('Whoever manages this mailbox changes them.'); await expect(all.getByRole('button')).toHaveCount(0); });
    await each(hanne, 'The same colleague, in a thread that a rule has moved', 'reader-ruled', async (hand) => { await home(hand); await hand.goTo('Archive'); await hand.open(THANKS); }, 'Hanne reads what the rule did, and cannot put it back', async ({ page }) => { await expect(page.locator('.ruled')).toContainText('A rule took this out of the inbox and gave it a star.'); await expect(page.locator('.ruled').getByRole('button')).toHaveCount(0); });
    for (const { page } of hanne) await page.context().close();

    // ── Out of office ─────────────────────────────────────────────
    const opens = async (hand: Hand, box: string) => {
      await home(hand);
      if (hand.touch) { await hand.press(hand.button('Places')); await hand.press(hand.page.getByRole('dialog').getByRole('button', { name: 'More options' })); } else await hand.press(hand.button(/more options/));
      await hand.choose('Out of office');
      await away(hand).getByLabel('Mailbox').selectOption({ label: box });
    };
    for (const { page } of maya) await asksAtGoogle(page.context(), HOME.email);
    const words = (hand: Hand, name = 'Your words') => away(hand).getByRole('textbox', { name });
    await each(maya, 'Out of office, off', 'away-off', async (hand) => { await opens(hand, 'Home'); await words(hand).fill(WORDS); }, 'the days, the words and who gets them stand in one window', async (hand) => { await expect(words(hand)).toHaveValue(WORDS); await expect(hand.button('Switch it on')).toBeVisible(); await expect(hand.button('Switch it off')).toHaveCount(0); });
    await each(maya, 'The question for the permission', 'away-asks', (hand) => hand.press(hand.button('Switch it on')), 'it says that Google has to allow it first, and that nothing written is lost', async (hand) => { await expect(away(hand).getByRole('alert')).toContainText('Google has to allow this first. You come back here, and what you wrote stays.'); await expect(hand.button('Go to Google')).toBeInViewport({ ratio: 1 }); await expect(words(hand)).toHaveValue(WORDS); });
    await each(maya, 'She said no there', 'away-no', async (hand) => { await hand.press(hand.button('Go to Google')); await expect(hand.page).toHaveTitle('Made-up Google'); await hand.press(hand.page.getByRole('link', { name: 'No', exact: true })); }, 'it says so, and her words are still there', async (hand) => { await expect(hand.toasts).toContainText('Google did not allow it.'); await expect(words(hand)).toHaveValue(WORDS); });
    await each(maya, 'A provider that is only named', 'away-there', (hand) => opens(hand, 'Shop'), 'it says where the reply is set, and leads to the page of the provider', async (hand) => { await expect(away(hand)).toContainText('The automatic reply of Shop is set at Gmail, and not here.'); await expect(away(hand).getByRole('link', { name: 'Show me where' })).toHaveAttribute('href', 'https://support.google.com/mail/answer/25922'); });
    // Both providers allow it now, as on their pages.
    for (const [box, kind, agree] of [['home', 'google', (goTo: string) => it.google.agree(goTo, HOME.email)], ['fair', 'microsoft', (goTo: string) => it.microsoft!.agree(goTo, FAIR.email)]] as const) {
      const { goTo } = await it.ask('reconnect', { params: { id: it.id[box] }, in: { kind, browser: it.maya.browser, alsoFor: 'away' } }), back = await agree(goTo);
      await it.ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: it.maya.browser } });
    }
    const set = (box: 'home' | 'fair', more: object = {}) => it.ask('setAway', { params: { id: it.id[box] }, in: { on: true, from: Date.now(), until: Date.parse(`${new Date(Date.now() + 5 * DAY).toISOString().slice(0, 10)}T09:00:00Z`) - it.ahead, text: WORDS, outside: null, who: 'everybody', ...more } });
    const line = ({ page }: Hand) => page.locator('.away-line'), set_ = (hand: Hand, box: string) => part_(hand, 'Out of office').getByRole('listitem').filter({ hasText: box });
    await set('home');
    await each(maya, 'Out of office is on', 'away-on', home, 'the line over the list says which mailbox, and until when', async (hand) => { await expect(line(hand)).toHaveCount(1); await expect(line(hand)).toContainText(/Home answers by itself until .+, 9:00 AM\./); await expect(line(hand).getByRole('button')).toBeVisible(); });
    await each(maya, 'The window while it is on', 'away-change', (hand) => opens(hand, 'Home'), 'it has what Google has, and can be changed or switched off', async (hand) => { await expect(words(hand)).toHaveValue(WORDS); for (const name of ['Switch it off', 'Save']) await expect(hand.button(name, away(hand))).toBeInViewport({ ratio: 1 }); });
    await each(maya, 'For two texts, at a company at Microsoft', 'away-two-texts', async (hand) => { await opens(hand, 'Fair'); await words(hand, 'To people in your company').fill(INSIDE); await words(hand, 'To everybody else').fill(OUTSIDE); await hand.press(away(hand).getByText('Only people I know')); }, 'one text for the company, one for everybody else', async (hand) => { await expect(words(hand, 'To people in your company')).toHaveValue(INSIDE); await expect(words(hand, 'To everybody else')).toHaveValue(OUTSIDE); await expect(away(hand)).toContainText('Those are the people in your contacts at Microsoft.'); });
    await set('fair', { text: INSIDE, outside: OUTSIDE });
    await each(maya, 'On for two mailboxes', 'away-two-mailboxes', home, 'each has its line', async (hand) => { await expect(line(hand)).toHaveCount(2); for (const box of ['Home', 'Fair']) await expect(line(hand).filter({ hasText: box })).toBeVisible(); });
    await set('fair', { text: INSIDE, outside: OUTSIDE, from: Date.now() + 2 * DAY });
    await each(maya, 'Out of office is planned', 'away-planned', (hand) => opens(hand, 'Fair'), 'the first day is still to come', async (hand) => { expect(Date.parse(`${await away(hand).getByLabel('From', { exact: true }).inputValue()}Z`) - it.ahead).toBeGreaterThan(Date.now() + DAY); await expect(hand.button('Switch it off', away(hand))).toBeVisible(); });
    await each(maya, 'In the settings: on, planned, off and at the provider', 'away-in-the-settings', settings('Out of office'), 'each mailbox says how it is', async (hand) => { await expect(set_(hand, 'Home')).toContainText(/On, until .+/); await expect(set_(hand, 'Fair')).toContainText(/Begins .+, until .+/); for (const box of ['Work', 'Studio', 'Shop']) await expect(set_(hand, box)).toContainText('Set at your mail provider'); });
    await each(maya, 'A planned one has no line over the list yet', 'away-planned-list', home, 'only the one that answers now is named', async (hand) => { await expect(line(hand)).toHaveCount(1); await expect(line(hand)).toContainText('Home'); });
    for (const { page } of maya) await page.context().close();
  } finally { await it.close(); }
}));
