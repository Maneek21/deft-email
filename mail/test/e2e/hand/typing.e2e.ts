/**
 * What somebody typed must never get lost: every place where one types something that is not saved yet, against every way to leave it, in one table.
 * Each test types words that stand nowhere else, leaves at once, comes back as a person would, and looks where a person would look. `kept`: they are there. `asked`: the page said so before they went.
 * Anything else fails. What fails today stands in `KNOWN`, with what a person sees: such a test turns red as soon as its fault is mended, and then its line goes.
 *
 * `quick`: a local line. `slow`: the server does it at once and answers after three seconds. `late`: everything takes three seconds to get to the server, and the parts of the page to come.
 * Every pair at every speed is `TYPING=all`; without it the quick ones run.
 */
import type { Locator, Page, Route } from '@playwright/test';
import { BEA, expect, MAYA, test as base, until, type Way } from '../ways/hands.ts';
import { rulesOf } from '../../../server/rules/kept.ts';
import { KNOWN, SOMETIMES } from './typing-known.ts';

const PAPER = 'Paper samples for the spring book', LUNCH = 'Lunch on Thursday', HOUR = '2031-05-06T10:30';
const SPEEDS = ['quick', 'slow', 'late'] as const, EXITS = ['stay', 'close', 'escape', 'back', 'other', 'folder', 'again', 'kind', 'reload', 'tab', 'signout', 'expired', 'offline', 'error', 'twotabs', 'mail', 'restart'] as const;
type Speed = (typeof SPEEDS)[number]; type Exit = (typeof EXITS)[number];
const LEAVES: Record<Exit, string> = {
  stay: 'nothing happens', close: 'the button that closes it', escape: 'Escape', back: 'back in the browser, and forward', other: 'another thread, or a press beside the window', folder: 'another folder', again: 'closed, and the same key at once',
  kind: 'closed, and the key of another kind of answer', reload: 'the page loaded anew', tab: 'the tab closed, and a new one', signout: 'signed out and in', expired: 'the sign-in runs out', offline: 'no line for a while', error: 'the server fails while it saves',
  twotabs: 'the same in a second tab', mail: 'new mail comes', restart: 'the server stops and starts',
};
type Place = {
  id: string; name: string;
  /** `draft`: it is kept in Drafts. `beside`: a field beside the mail. `settings`: a form in the settings. `window`: a form in a window over the page. */
  is: 'draft' | 'beside' | 'settings' | 'window';
  /** Goes there as a person does, and again when they come back. */
  open(at: At): Promise<unknown>; type(at: At, words: string): Promise<unknown>; field(at: At): Locator;
  key?: string; other?: string; make?: (n: number) => string; close?: string; save?: string; thread?: boolean; phone?: boolean; sends?: boolean;
  /** Only when it stands somewhere else than in the value or the text of the field. */
  read?(at: At): Promise<string>;
  /** Back to it, when that is another way than the first one. */
  back?(at: At): Promise<unknown>; twice?: boolean;
};

/** One tab of the person, and the line it hangs on. */
class At {
  way: Way; speed: Speed = 'quick'; fails = false; asked: string[] = []; patience = 5000;
  constructor(way: Way) { this.way = way; this.listen(way.page); }
  get page(): Page { return this.way.page; }
  get phone() { return this.way.touch; }
  listen(page: Page) { page.on('dialog', (one) => { this.asked.push(`the browser asks: ${one.type()}`); void one.accept().catch(() => {}); }); }
  press(what: Locator) { return this.phone ? what.tap({ timeout: this.patience * 2 }) : what.click({ timeout: this.patience * 2 }); }
  async line(): Promise<void> {
    await this.page.context().route((url) => url.origin === new URL(this.way.url).origin && !url.pathname.startsWith('/api/events'), (route) => this.pass(route).catch(() => { /* The page has gone meanwhile. */ }));
  }
  private async pass(route: Route): Promise<void> {
    const ask = route.request(), { pathname } = new URL(ask.url()), api = pathname.startsWith('/api/'), wait = () => new Promise((go) => setTimeout(go, 3000));
    if (this.fails && api && ask.method() !== 'GET' && !pathname.startsWith('/api/auth')) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'broken', text: 'Something went wrong on the server.', fix: 'Try again.' } }) });
    if (this.speed === 'late') { await wait(); return route.continue(); }
    if (this.speed === 'slow' && api) {
      // Playwright does not hand on the bytes of a file.
      if (/\/files/.test(pathname)) { await wait(); return route.continue(); }
      const answer = await route.fetch(); await wait(); return route.fulfill({ response: answer });
    }
    return route.continue();
  }
  async list(): Promise<void> { if (this.phone) for (const name of ['Close, keep as draft', 'Back to the list']) { const one = this.page.getByRole('button', { name, exact: true }); if (await one.count()) await one.tap().catch(() => {}); } }
  async thread(subject = PAPER): Promise<void> {
    await this.list();
    const row = this.way.row(subject);
    // Windows close one after the other, and what was typed in them is asked for before.
    for (let i = 0; i < 3 && await this.page.locator('.scrim, .menu').count(); i++) await this.page.keyboard.press('Escape');
    if (!await row.waitFor({ timeout: 1000 }).then(() => true, () => false)) await this.folder('Inbox');
    await this.press(row.locator('[data-main]'));
    await expect(this.page.locator('.thread')).toHaveAttribute('aria-label', new RegExp(subject), { timeout: this.patience * 2 });
  }
  /** The mail is on the screen, so that nothing is typed too early where that is not what is asked. */
  async mail(): Promise<void> { await this.thread(); await expect(this.page.locator('.mail-frame').first()).toBeAttached({ timeout: this.patience * 2 }); }
  async folder(name: string): Promise<void> {
    await this.list();
    if (this.phone) { await this.press(this.page.getByRole('button', { name: 'Places' })); await this.press(this.page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${name}`) }).first()); }
    else await this.press(this.page.locator('.sidebar').getByRole('button', { name: new RegExp(`^${name}`) }).first());
    await expect(this.page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: this.patience });
  }
  async menu(name: string): Promise<void> {
    await this.list();
    if (this.phone) { await this.press(this.page.getByRole('button', { name: 'Places' })); await this.press(this.page.getByRole('dialog').getByRole('button', { name: 'More options' })); } else await this.press(this.page.getByRole('button', { name: /more options/ }));
    await this.press(this.page.getByRole('menuitem', { name }));
  }
  async settings(): Promise<Locator> { const all = this.page.locator('.settings'); if (!await all.count()) { await this.menu('Settings'); await expect(all).toBeVisible({ timeout: this.patience * 2 }); } return all; }
  async mailbox(): Promise<void> { await this.settings(); const head = this.page.locator('.set-box-head').first(); if (await head.getAttribute('aria-expanded') !== 'true') await this.press(head); }
  async signIn(): Promise<void> {
    await this.press(this.page.getByRole('button', { name: 'Sign in with Deft' }));
    await this.press(this.page.getByRole('button', { name: /Allow as Maya/ }));
    await expect(this.page.locator('.row[data-row]').first()).toBeVisible({ timeout: this.patience * 4 });
  }
}
const key = (letters: string) => async (at: At) => { await at.page.keyboard.press(letters); };
const typed = async (at: At, words: string) => { await at.page.keyboard.type(words); };
const into = (field: (at: At) => Locator, anew = false) => async (at: At, words: string) => { await at.press(field(at)); await at.page.keyboard.press(anew ? 'ControlOrMeta+a' : 'ControlOrMeta+End'); await at.page.keyboard.type(words); };
const write = (kind: 'new' | 'reply' | 'all' | 'forward') => async (at: At) => {
  const { page } = at;
  if (kind === 'new') { await at.list(); if (at.phone) await at.press(page.getByRole('button', { name: 'Write' })); else await page.keyboard.press('c'); }
  else { await at.mail(); if (await page.locator('.composer').count()) return; await start(at, kind); }
  await expect(page.locator('.composer')).toBeVisible({ timeout: at.patience * 2 });
};
const start = async (at: At, kind: 'reply' | 'all' | 'forward') => {
  if (!at.phone) return at.page.keyboard.press({ reply: 'r', all: 'a', forward: 'f' }[kind]);
  const foot = at.page.getByRole('navigation', { name: 'This thread' });
  if (kind === 'reply') return at.press(foot.getByRole('button', { name: /^(Reply|Go on)$/ }));
  await at.press(foot.getByRole('button', { name: 'More' })); await at.press(at.page.getByRole('menuitem', { name: kind === 'all' ? 'Reply all' : 'Forward' }));
};
/** The only draft there is. */
const fromDrafts = async (at: At) => { await at.folder('Drafts'); const [one] = [at.page.locator('.row [data-main]').first()]; await one.waitFor({ timeout: at.patience }).catch(() => {}); if (await one.count()) await at.press(one); };
const editor = (at: At) => at.page.getByRole('textbox', { name: 'Message' }), composer = (at: At) => at.page.locator('.composer'), dialog = (at: At) => at.page.getByRole('dialog').last();
const line = (at: At, name: string) => at.page.getByRole('combobox', { name, exact: true });
/** All of the lines of people, as chips or as letters. */
const people = (at: At, name: string) => composer(at).locator('.to-row', { has: line(at, name) });
const draft = (id: string, name: string, more: Partial<Place> & Pick<Place, 'type'>): Place => ({ id, name, is: 'draft', open: write('new'), field: editor, back: fromDrafts, key: 'c', phone: true, twice: true, ...more });
const answer = (id: 'reply' | 'all' | 'forward', name: string, k: string, other: string): Place => draft(id, name, { open: write(id), type: into(editor), back: write(id), key: k, other, thread: true, sends: id !== 'forward' });
const own = (n: number) => `quince${n}@faraway.example`;
const inLine = (name: 'To' | 'Cc' | 'Bcc') => draft(`new-${name.toLowerCase()}`, `an address in ${name} of a new mail`, {
  make: own, type: async (at, words) => { if (name !== 'To') await at.press(composer(at).getByRole('button', { name, exact: true })); await into((x) => line(x, name))(at, words); },
  field: (at) => people(at, name), read: async (at) => `${await people(at, name).innerText()} ${await people(at, name).locator('[title]').evaluateAll((all) => all.map((one) => one.getAttribute('title')).join(' '))} ${await line(at, name).inputValue()}`,
  // The other lines are folded away until somebody asks for them.
  back: async (at) => { await fromDrafts(at); const who = composer(at).locator('.who-line'); if (await who.count()) await at.press(who); },
});
const setting = (id: string, name: string, more: Pick<Place, 'open' | 'type' | 'field'> & Partial<Place>): Place => ({ id, name, is: 'settings', close: 'Close the settings', ...more });
const over = (id: string, name: string, more: Pick<Place, 'open' | 'type' | 'field'> & Partial<Place>): Place => ({ id, name, is: 'window', close: 'Close', thread: true, ...more });
const byKey = (letters: string) => async (at: At) => { await at.mail(); await key(letters)(at); await expect(at.page.locator('.dialog, .menu').last()).toBeVisible({ timeout: at.patience * 2 }); };
const hour = (at: At) => at.page.locator('#pick-time');
const newReply = async (at: At) => { await at.settings(); const form = at.page.getByRole('form', { name: 'New saved reply' }); if (!await form.count()) await at.press(at.page.getByRole('button', { name: 'New saved reply' })); };
const defty = async (at: At) => { await at.mail(); if (!await at.page.getByRole('region', { name: 'Defty' }).count()) { /* Its key does nothing before the page knows that Defty is offered. */ await expect(at.page.getByRole('button', { name: 'Ask Defty' }).first()).toBeVisible({ timeout: at.patience * 2 }); await key('d')(at); } await expect(ask(at)).toBeVisible({ timeout: at.patience * 2 }); }, ask = (at: At) => at.page.getByLabel('What should Defty do?');
const ruleWord = async (at: At) => { await at.press(at.page.getByRole('button', { name: 'Only some of it' })); await at.press(at.page.getByRole('menuitem', { name: 'With words in the subject' })); };
const rule = async (at: At) => { if (await at.page.locator('.rule-says').count()) return; await at.mail(); await key('.')(at); await at.press(at.page.getByRole('menuitem', { name: 'Always do this with such mail' })); await ruleWord(at); };
const note = (at: At) => at.page.getByRole('textbox', { name: 'Private note' });
const named = (label: string) => (at: At) => at.page.getByLabel(label, { exact: true }), inWindow = (label: string) => (at: At) => dialog(at).getByLabel(label, { exact: true });

export const PLACES: Place[] = [
  draft('new-text', 'the text of a new mail', { type: async (at, words) => { await into((x) => line(x, 'To'))(at, BEA.email); await key('Enter')(at); await into((x) => x.page.getByLabel('Subject'))(at, 'The mill'); await into(editor)(at, words); }, sends: true }),
  inLine('To'), inLine('Cc'), inLine('Bcc'),
  draft('new-subject', 'the subject of a new mail', { type: into((at) => at.page.getByLabel('Subject')), field: (at) => at.page.getByLabel('Subject') }),
  draft('new-file', 'a file for a new mail', { make: (n) => `quince-${n}.pdf`, type: (at, name) => at.page.getByLabel('Files to attach').setInputFiles([{ name, mimeType: 'application/pdf', buffer: Buffer.alloc(40_000, 7) }]), field: composer }),
  answer('reply', 'a reply', 'r', 'a'), answer('all', 'a reply to all', 'a', 'f'), answer('forward', 'a mail that is passed on', 'f', 'r'),
  // The key and the words come in one go, before the text of the mail has.
  { ...answer('reply', 'a reply that is typed before the mail is there', 'r', 'a'), id: 'ahead', phone: false, open: (at) => at.thread(), type: async (at, words) => { await key('r')(at); await typed(at, words); } },
  { id: 'note', name: 'a private note', is: 'beside', thread: true, key: 'Shift+N', open: async (at) => { await at.mail(); if (!await note(at).count()) await key('Shift+N')(at); await expect(note(at)).toBeVisible({ timeout: at.patience * 2 }); }, type: into(note), field: note, save: 'Add note', close: 'Close', twice: true },
  { id: 'defty', name: 'what Defty is asked', is: 'beside', thread: true, key: 'd', open: defty, type: into(ask), field: ask, close: 'Close Defty' },
  // Only the panel has it, and it was paid for.
  { id: 'defty-says', name: 'what Defty has answered', is: 'beside', thread: true, key: 'd', open: defty, type: async (at, words) => { at.way.one.deft.defty.answer = words; await at.press(at.page.getByRole('button', { name: 'What was agreed?' })); await expect(at.page.getByRole('region', { name: 'Defty' })).toContainText(words, { timeout: 20_000 }); }, field: (at) => at.page.getByRole('region', { name: 'Defty' }), close: 'Close Defty' },
  { id: 'defty-draft', name: 'the draft that Defty made', is: 'draft', thread: true, key: 'r', other: 'a', open: defty, type: async (at, words) => { at.way.one.deft.defty.answer = words; await at.press(at.page.getByRole('button', { name: 'Draft a reply' })); await expect(editor(at)).toContainText(words, { timeout: 20_000 }); }, field: editor, back: write('reply') },
  setting('signature', 'the signature', { open: (at) => at.mailbox(), type: into((at) => at.page.getByRole('textbox', { name: 'Signature' })), field: (at) => at.page.getByRole('textbox', { name: 'Signature' }), save: 'Save', twice: true }),
  setting('box-name', 'the name of a mailbox', { open: (at) => at.mailbox(), type: into(named('Name in the menu'), true), field: named('Name in the menu'), save: 'Save', twice: true }),
  setting('send-as', 'one more address to send from', { make: own, open: async (at) => { await at.mailbox(); const more = at.page.getByRole('button', { name: 'Add an address' }); if (await more.count()) await at.press(more); }, type: into(named('Email address')), field: named('Email address'), save: 'Add' }),
  setting('saved-name', 'the name of a new saved reply', { open: newReply, type: into((at) => at.page.locator('.kept-form').getByLabel('Name', { exact: true })), field: (at) => at.page.locator('.kept-form').getByLabel('Name', { exact: true }) }),
  setting('saved-text', 'the text of a new saved reply', { open: newReply, type: into((at) => at.page.locator('.kept-form').getByRole('textbox', { name: 'Text' })), field: (at) => at.page.locator('.kept-form').getByRole('textbox', { name: 'Text' }), save: 'Save' }),
  setting('saved-change', 'a saved reply that is changed', { open: async (at) => { await at.settings(); const one = at.page.getByRole('button', { name: 'Change Hours' }); await expect(one.or(at.page.locator('.kept-form')).first()).toBeVisible({ timeout: at.patience * 2 }); if (await one.count()) await at.press(one); }, type: into((at) => at.page.locator('.kept-form').getByRole('textbox', { name: 'Text' })), field: (at) => at.page.locator('.kept-form').getByRole('textbox', { name: 'Text' }), save: 'Save', twice: true }),
  over('agent', 'the name of a new agent', { thread: false, open: async (at) => { await at.settings(); const form = at.page.getByPlaceholder('Claude Code'); if (!await form.count()) await at.press(at.page.getByRole('button', { name: 'Add an agent' })); }, type: into((at) => at.page.getByPlaceholder('Claude Code')), field: (at) => at.page.getByPlaceholder('Claude Code') }),
  setting('connect', 'the address of a mailbox to connect', { make: own, open: async (at) => { const field = at.page.locator('.big-input[type="email"]'); if (await field.count()) return; await at.settings(); await at.press(at.page.getByRole('button', { name: 'Connect a mailbox' })); }, type: into((at) => at.page.locator('.big-input[type="email"]')), field: (at) => at.page.locator('.big-input[type="email"]'), close: undefined! }),
  over('away', 'the words of the automatic reply', { thread: false, open: async (at) => { await at.menu('Out of office'); }, type: into((at) => at.page.getByRole('textbox', { name: 'Your words' })), field: (at) => at.page.getByRole('textbox', { name: 'Your words' }), save: 'Switch it on', twice: true }),
  over('away-days', 'the days of the automatic reply', { thread: false, make: () => HOUR, open: async (at) => { await at.menu('Out of office'); }, type: (at, words) => inWindow('Until')(at).fill(words), field: inWindow('Until') }),
  over('rule', 'the words of a rule', { open: rule, type: into((at) => at.page.locator('#rule-typed')), field: (at) => at.page.locator('#rule-typed'), close: undefined!,
    // The menu of the word goes, and its window stays. What was typed stands in the menu again when that is opened.
    back: async (at) => { if (await at.page.locator('.rule-says').count() && !await at.page.locator('#rule-typed').count()) await ruleWord(at); else await rule(at); } }),
  over('rule-whole', 'a rule that is put together and not saved', { open: rule, type: async (at, words) => { await into((x) => x.page.locator('#rule-typed'))(at, words); await at.page.keyboard.press('Enter'); await expect(at.page.locator('.rule-says')).toContainText(words); }, field: (at) => at.page.locator('.rule-says'), save: 'Always do this' }),
  over('save-as', 'the name of a reply that is saved out of a mail', { is: 'window', key: undefined!, open: async (at) => { await write('reply')(at); await into(editor)(at, 'We are open from nine to five.'); await at.press(composer(at).getByRole('button', { name: 'Saved replies' })); await at.press(at.page.getByRole('menuitem', { name: /Save as/ }).or(at.page.getByRole('option', { name: /Save/ })).or(at.page.locator('.dialog, .menu').getByRole('button', { name: /Save/ })).first()); }, type: into(inWindow('Name')), field: inWindow('Name'), save: 'Save' }),
  over('snooze', 'an hour to snooze until', { key: 'b', make: () => HOUR, open: byKey('b'), type: (at, words) => hour(at).fill(words), field: hour, close: undefined! }),
  over('send-later', 'an hour to send at', { make: () => HOUR, open: async (at) => { await write('reply')(at); await into(editor)(at, 'At this hour.'); await at.press(composer(at).getByRole('button', { name: 'Send later' })); }, type: (at, words) => hour(at).fill(words), field: hour, close: undefined! }),
  over('label', 'the name of a new label', { open: async (at) => { await byKey('l')(at); await at.press(at.page.getByRole('menuitem', { name: 'New label' })); }, type: into(inWindow('Name')), field: inWindow('Name') }),
  over('task', 'the title of a task', { key: 't', open: byKey('t'), type: into(inWindow('Title'), true), field: inWindow('Title'), save: 'Create task' }),
  over('page', 'what is saved to Knowledge', { key: 'Shift+S', open: byKey('Shift+S'), type: into((at) => dialog(at).getByRole('textbox', { name: 'What to keep' })), field: (at) => dialog(at).getByRole('textbox', { name: 'What to keep' }), save: 'Save' }),
  over('event', 'the place of an event', { open: async (at) => { await at.mail(); await key('Control+k')(at); await expect(at.page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused({ timeout: at.patience * 2 }); await typed(at, 'Make an event'); await key('Enter')(at); }, type: into(inWindow('Place')), field: inWindow('Place') }),
  { id: 'link', name: 'the address of a link in a mail', is: 'beside', thread: true, make: (n) => `quince${n}.example`, open: async (at) => { await write('reply')(at); if (!await at.page.getByLabel('Address of the link').count()) { if (!(await editor(at).innerText()).includes('Look here')) await into(editor)(at, 'Look here '); await at.press(composer(at).getByRole('button', { name: 'Link', exact: true })); } }, type: into((at) => at.page.getByLabel('Address of the link')), field: (at) => at.page.getByLabel('Address of the link') },
  { id: 'search', name: 'the words of a search', is: 'beside', key: '/', open: async (at) => { if (!await at.page.locator('#mail-search').count()) await key('/')(at); }, type: into((at) => at.page.locator('#mail-search')), field: (at) => at.page.locator('#mail-search') },
];

/** Whether somebody can leave this place in this way at all. */
export function fits(place: Place, exit: Exit): boolean {
  switch (exit) {
    case 'close': return place.is === 'draft' || Boolean(place.close);
    case 'other': return place.id !== 'search';
    // A window lies over the menu.
    case 'folder': case 'signout': return place.is !== 'window' && !(exit === 'folder' && place.id === 'search');
    case 'again': return Boolean(place.key);
    case 'kind': return Boolean(place.other);
    case 'twotabs': return Boolean(place.twice);
    default: return true;
  }
}
/** What a finger can do. */
const onPhone = (exit: Exit) => !['escape', 'again', 'kind'].includes(exit);

const text = async (place: Place, at: At): Promise<string> => {
  const one = place.field(at).first();
  if (!await one.isVisible().catch(() => false)) return '';
  if (place.read) return place.read(at).catch(() => '');
  return one.evaluate((el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : (el as HTMLElement).innerText)).catch(() => '');
};
const sees = async (place: Place, at: At, words: string, ms: number): Promise<boolean> => { for (const end = Date.now() + ms; ;) { if ((await text(place, at)).includes(words)) return true; if (Date.now() > end) return false; await at.page.waitForTimeout(100); } };
/** What the server has, with these words in it. */
const drafts = (way: Way, words: string) => (way.one.store.db.prepare('SELECT thread, body FROM drafts WHERE sent_at IS NULL').all() as { thread: string | null; body: string }[]).filter((one) => one.body.replace(/&nbsp;/g, ' ').includes(words));
const notes = (way: Way, words: string) => (way.one.store.db.prepare('SELECT text FROM notes').pluck().all() as string[]).filter((one) => one.includes(words));
/** The page says that something would be gone. */
const ASKS = /not saved|Save what you changed|only in this page|is lost|are lost|and lose|changed somewhere else|Two versions|\d+ versions of this draft|Throw it away\?/;
const says = async (at: At): Promise<void> => { const all = await at.page.locator('[role="alert"], .toast, .stop, h1, h2').allInnerTexts().catch(() => []); for (const one of all) if (ASKS.test(one)) at.asked.push(one.replace(/\s+/g, ' ').slice(0, 160)); };

/** The page asks before it throws away what was typed. */
const throws = (at: At) => at.page.getByRole('dialog', { name: 'Throw it away?' });
/** Goes away. True: the person was asked, and has not gone. */
async function leave(place: Place, exit: Exit, at: At, words: string): Promise<boolean> {
  const { way } = at, { page } = at, context = page.context();
  const shut = async () => { if (place.is === 'draft') await at.press(page.getByRole('button', { name: 'Close, keep as draft' }).first()); else if (place.id === 'note') await key('Escape')(at); else await key('Escape')(at); };
  switch (exit) {
    case 'stay': return false;
    case 'close':
      if (place.is === 'draft') await shut();
      else if (place.id === 'note') { await key('Escape')(at); await key('i')(at); }
      else await at.press((place.is === 'window' ? dialog(at) : page).getByRole('button', { name: place.close!, exact: true }).first());
      return false;
    case 'escape': await key('Escape')(at); return false;
    // There is nothing before the page on a desk, so this leaves it. On a phone it closes what is on top.
    case 'back':
      await page.goBack({ waitUntil: 'commit' }).catch(() => null); if (!page.url().startsWith(way.url)) await page.goForward({ waitUntil: 'commit' }).catch(() => null);
      // Once in a while the browser of the test comes back to an empty page. A person loads it.
      if (!await page.locator('.row[data-row], .thread, .settings').first().waitFor({ timeout: at.patience * 2 }).then(() => true, () => false)) await page.goto(way.url, { waitUntil: 'commit' });
      return false;
    case 'other':
      if (place.is === 'window') { await page.mouse.click(6, 6); return false; }
      if (at.phone) await at.list();
      await at.press(way.row(LUNCH).locator('[data-main]'));
      return false;
    case 'folder':
      // The question stands in the way of the folder.
      await at.folder('Sent').catch(async (error: Error) => { if (!await throws(at).count()) throw error; });
      return false;
    case 'again': await shut(); await key(place.key!)(at); return false;
    case 'kind': await shut(); await key(place.other!)(at); return false;
    case 'reload': await page.reload({ waitUntil: 'commit' }); return false;
    case 'tab': {
      const gone = page.waitForEvent('close');
      await page.close({ runBeforeUnload: true }); await gone;
      const next = await context.newPage();
      at.way = way.in(next); at.listen(next);
      await next.goto(way.url, { waitUntil: 'commit' });
      return false;
    }
    case 'signout': {
      await at.menu('Sign out');
      const box = page.getByRole('dialog', { name: 'Sign out of Email?' });
      await expect(box).toBeVisible({ timeout: at.patience * 2 });
      await page.waitForTimeout(300);
      // It counts drafts, presses that have not gone out, notes and questions that were begun, and forms.
      await says(at);
      if (at.asked.length) return true;
      await at.press(box.getByRole('button', { name: /^Sign out/ }));
      await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible({ timeout: at.patience * 3 });
      await at.signIn();
      return false;
    }
    case 'expired': {
      const who = way.one.person('u_maya');
      way.one.store.db.prepare('DELETE FROM sessions WHERE person = ?').run(who);
      const over = page.getByRole('button', { name: 'Sign in with Deft' });
      if (place.save) await page.getByRole('button', { name: place.save, exact: true }).first().click({ timeout: 2000 }).catch(() => {});
      await over.waitFor({ timeout: 2000 }).catch(() => { way.one.deps.inside.emit('session-ended', who); });
      await expect(over).toBeVisible({ timeout: at.patience * 3 });
      await at.signIn();
      return false;
    }
    case 'offline': case 'error': {
      if (exit === 'offline') await context.setOffline(true); else at.fails = true;
      if (place.save) await page.getByRole('button', { name: place.save, exact: true }).first().click({ timeout: 2000 }).catch(() => {}); else if (place.is === 'draft') await shut();
      await page.waitForTimeout(2500);
      if (exit === 'offline') await context.setOffline(false); else at.fails = false;
      if (place.is === 'draft') { await page.waitForTimeout(500); await page.reload({ waitUntil: 'commit' }); }
      return false;
    }
    case 'twotabs': {
      const two = new At(way.in(await context.newPage()));
      two.speed = at.speed; two.patience = at.patience;
      await two.page.goto(way.url);
      await expect(two.page.locator('.row[data-row]').first()).toBeVisible({ timeout: at.patience * 3 });
      await (place.back ?? place.open)(two);
      // Whoever writes there writes something else.
      const theirs = place.make ? place.make(7) : 'Medlar 7';
      if (place.id === 'new-file') await place.type(two, theirs); else if (await place.field(two).first().isVisible().catch(() => false)) await (place.is === 'draft' && place.id !== 'new-text' ? place.type(two, theirs) : into(place.field)(two, theirs)).catch(() => {});
      if (place.save) await two.page.getByRole('button', { name: place.save, exact: true }).first().click({ timeout: 2000 }).catch(() => {});
      await two.page.waitForTimeout(1500);
      await two.page.close();
      if (place.is === 'draft') { await says(at); await page.reload({ waitUntil: 'commit' }); }
      return false;
    }
    case 'mail': {
      const before = await page.locator('.row[data-row]').count();
      way.maya.box.deliver({ from: BEA, to: [{ name: 'Maya Lindqvist', email: MAYA }], subject: `Re: ${PAPER}`, text: 'One more thing: the mill closes on Friday.', messageId: 'paper-2@made-up.example', answers: ['paper-1@made-up.example'] });
      way.one.deps.inside.emit('check', way.maya.id, true);
      await until(() => way.maya.box.mails().length > 5 && way.one.store.mail(way.maya.id).byMessageId('paper-2@made-up.example').length, 'the mail did not come in');
      if (place.thread) await expect(page.locator('.message')).toHaveCount(2, { timeout: at.patience * 3 }).catch(() => {}); else await page.waitForTimeout(1500);
      void before;
      return false;
    }
    case 'restart': await way.one.restart(); await page.waitForTimeout(1500); if (place.is === 'draft') await page.reload({ waitUntil: 'commit' }); return false;
  }
  throw new Error(words);
}

type Outcome = 'kept' | 'asked' | 'LOST' | 'wrong place' | 'twice';
/** What became of the words, and how one can tell. */
async function become(place: Place, exit: Exit, at: At, words: string): Promise<{ is: Outcome; how: string }> {
  const { way } = at;
  if (await leave(place, exit, at, words)) return { is: 'asked', how: at.asked.join(' / ') };
  // What closes is drawn a moment longer.
  await at.page.waitForTimeout(500);
  await says(at);
  // Whoever is asked and wants to keep it finds it as it was.
  if (await throws(at).count()) {
    await at.press(throws(at).getByRole('button', { name: 'Keep it' }));
    return await sees(place, at, words, at.patience) ? { is: 'asked', how: 'Throw it away?' } : { is: 'LOST', how: 'the page asked, and after "Keep it" the words are gone' };
  }
  const before = at.asked.length;
  let there = await sees(place, at, words, 300);
  if (!there) {
    if (['reload', 'tab', 'back', 'restart', 'offline', 'error'].includes(exit)) await at.page.locator('.row[data-row], .settings, .thread').first().waitFor({ timeout: at.patience * 5 }).catch(() => {});
    there = await sees(place, at, words, 300);
  }
  let trouble = '';
  if (!there) { await (place.back ?? place.open)(at).catch((error: Error) => { trouble = error.message.split('\n')[0]!; }); await says(at); if (!before && at.asked.length) at.asked.unshift('(only when coming back)'); there = await sees(place, at, words, at.patience * 0.6); }
  if (place.is === 'draft') {
    const slow = ['stay', 'mail'].includes(exit) ? 3000 : at.speed === 'quick' ? 12_000 : 30_000, saved = () => drafts(way, words);
    const lies = await until(() => saved().length > 0, '', slow).catch(() => false);
    if (lies) await at.page.waitForTimeout(at.speed === 'quick' ? 400 : 3500);
    await says(at);
    const all = saved();
    if (all.length > 1 && !at.asked.length) return { is: 'twice', how: `${all.length} drafts` };
    if (place.thread && all.length && all.every((one) => one.thread === null)) return { is: 'wrong place', how: 'it is a new message in Drafts and no answer to the thread' };
    if (!there && all.length) {
      if (at.asked.length) return { is: 'asked', how: at.asked.join(' / ') };
      // It lies there, and perhaps the page needs one more look.
      await at.page.reload({ waitUntil: 'commit' }); await at.page.locator('.row[data-row]').first().waitFor({ timeout: at.patience * 5 }).catch(() => {});
      await (place.back ?? place.open)(at).catch(() => {});
      return await sees(place, at, words, at.patience) ? { is: 'wrong place', how: 'the server has it, and the page shows it only when it is loaded once more' } : { is: 'wrong place', how: `the server has it, and it is not where it was typed ${trouble}` };
    }
    // Letters that are no address yet are taken in when somebody leaves.
    if (there && !lies && !['stay', 'mail'].includes(exit)) return { is: 'LOST', how: 'it stands in the page, and the server never gets it' };
  }
  if (place.id === 'note') {
    // Pressed in a tab that has closed since, it can lie in the store of the browser, and go out when the page is loaded anew.
    if (!there && exit === 'twotabs' && !await until(() => notes(way, words).length > 0, '', 10_000).catch(() => false)) {
      await at.page.reload({ waitUntil: 'commit' });
      if (await until(() => notes(way, words).length > 0, '', 30_000).catch(() => false)) return { is: 'wrong place', how: 'the browser has it, and the tab that is open shows it and sends it only when it is loaded once more' };
    }
    const all = notes(way, words);
    if (all.length > 1) return { is: 'twice', how: `${all.length} notes` };
    if (!there && all.length) return { is: 'kept', how: 'it is a note' };
  }
  if (there) return at.asked.length ? { is: 'asked', how: at.asked.join(' / ') } : { is: 'kept', how: '' };
  // What was pressed has been saved: the form is empty then, and rightly.
  if (place.save && inStore(way, words)) return { is: 'kept', how: 'it is saved' };
  if (at.asked.length) return { is: 'asked', how: at.asked.join(' / ') };
  const other = (await at.page.locator('body').innerText().catch(() => '')).includes(words);
  return other ? { is: 'wrong place', how: 'it stands somewhere else on the page' } : { is: 'LOST', how: trouble };
}
/** Saved, wherever that is. */
function inStore({ one, maya, hello }: Way, words: string): boolean {
  const { db } = one.store, some = (what: string) => (db.prepare(what).pluck().all() as (string | null)[]).some((x) => x?.includes(words));
  return some('SELECT signature FROM mailboxes') || some('SELECT name FROM mailboxes') || some('SELECT send_as FROM mailboxes') || some('SELECT html FROM replies') || some('SELECT name FROM replies') || JSON.stringify([maya.box.behaviour, (maya.box as unknown as { away?: unknown }).away, (hello.box as unknown as { away?: unknown }).away, one.deft.tasks, one.deft.pages]).includes(words) || JSON.stringify(rulesOf(one.deps as never, maya.id)).includes(words);
}
/** Sent once it is back: it leaves one time, with the words in it one time. */
async function goes(at: At, words: string): Promise<{ is: Outcome; how: string }> {
  const { way } = at;
  await at.press(composer(at).getByRole('button', { name: 'Send', exact: true }));
  await until(() => way.went.length || way.one.store.db.prepare("SELECT 1 FROM outgoing WHERE closed_at IS NULL AND state = 'held' LIMIT 1").get(), 'the server has no mail that waits', at.patience * 4);
  way.later(31_000);
  await until(() => way.went.length > 0, 'the mail did not leave');
  way.later(60_000); await at.page.waitForTimeout(500);
  const wire = Buffer.from(way.went[0]!.wire).toString().replace(/=\r?\n/g, ''), n = way.went.length, plain = wire.split(/Content-Type: text\/html/i)[0]!.split(words).length - 1;
  return n > 1 ? { is: 'twice', how: `it left ${n} times` } : plain !== 1 ? { is: plain ? 'twice' : 'LOST', how: `the words stand ${plain} times in the mail that left` } : { is: 'kept', how: 'sent once' };
}

const test = base.extend({ hand: async ({ isMobile }, use) => { await use(isMobile ? 'touch' : 'mouse'); } });
test.use({ begin: { ends: false } });
let count = 1000;
for (const speed of SPEEDS.filter((one) => one === 'quick' || ['all', 'measure'].includes(process.env.TYPING ?? ''))) test.describe(speed, () => {
  for (const place of PLACES) for (const exit of EXITS.filter((one) => fits(place, one))) {
    const name = `${place.id} ${exit} ${speed}`;
    test(`${name}: ${place.name}, and ${LEAVES[exit]}`, async ({ way, isMobile }, info) => {
      test.skip(isMobile && (!place.phone || !onPhone(exit)), 'What a finger does is asked of a new mail and of an answer.');
      const id = isMobile ? `phone ${name}` : name;
      test.fail(id in KNOWN, KNOWN[id]);
      test.setTimeout(speed === 'quick' ? 90_000 : 200_000);
      // What fails without a word is what this test looks for by itself.
      way.watch.quietly(/./);
      const at = new At(way), words = place.make ? place.make(++count) : `Quince ${++count}`;
      if (place.id.startsWith('defty')) { way.one.deft.defty.knows = true; way.one.clock.ahead += 61_000; await way.one.signIn('u_maya', way.caller, 'defty'); await way.load(); }
      if (place.id === 'saved-change') await way.caller.ask('newReply', { in: { key: crypto.randomUUID(), name: 'Hours', html: '<div>From nine to five.</div>', mailbox: null } });
      if (speed !== 'quick') at.patience = 12_000;
      if (speed !== 'quick' || exit === 'error') await at.line();
      // The mail itself is what is waited for there.
      if (place.id === 'ahead') { if (speed === 'quick') { await at.line(); at.speed = 'slow'; } else at.speed = speed; }
      await place.open(at);
      at.speed = speed;
      await place.type(at, words);
      const was = await become(place, exit, at, words), is = place.sends && was.is === 'kept' && !['stay', 'kind'].includes(exit) ? await goes(at, words) : was;
      info.annotations.push({ type: 'outcome', description: `${is.is}${is.how ? `: ${is.how}` : ''}` });
      if (!['kept', 'asked'].includes(is.is)) await info.attach('then', { body: await at.page.screenshot(), contentType: 'image/png' });
      way.watch.wrong.length = 0;
      if (id in SOMETIMES || process.env.TYPING === 'measure') return;
      expect(['kept', 'asked'], `${is.is}: ${is.how}`).toContain(is.is);
    });
  }
});
