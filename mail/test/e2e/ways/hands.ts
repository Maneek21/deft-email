/**
 * One way through Email, walked by three hands: with the mouse at 1440x900, with the keyboard alone, and with a finger at 390x844. A journey is written once, in what a person wants ("open this mail",
 * "archive it"), and each hand does it its own way. The hand on the keys never touches the page otherwise: what it cannot reach with Tab, arrows and shortcuts it does not reach.
 *
 * Beside each journey somebody watches. At its end these must be true, or it fails: nothing went wrong in the page without a word, no request was refused or lost without its words on the screen,
 * no mail left twice or after it was taken back, no press was done twice, and the page, the server and the mailbox say the same.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { routes as content } from '../../../server/content/index.ts';
import { Pictures } from '../../../server/content/outside.ts';
import type { FakeMail } from '../../../server/providers/fake/index.ts';
import { sql } from '../../../server/sync/file.ts';
import { here, lines } from '../../../server/sync/test/same.ts';
import { testNet } from '../../../server/providers/imap/test/rig.ts';
import { rig, until as first, type Page as Caller, type Rig } from '../../help/server.ts';
import { expect, test as base } from '../site.ts';
import { House, realServers, type Box } from './house.ts';

export { expect };
/** A mail that is on its way from one folder to another lies in both or in none for a moment. */
class OnItsWay extends Error {}
/** Waits until something is so. */
export const until = <T>(look: () => T | Promise<T>, why?: string, ms?: number) => first(async () => { try { return await look(); } catch (error) { if (error instanceof OnItsWay) return false as T; throw error; } }, why, ms);
export type Hand = 'mouse' | 'keys' | 'touch';
export const BEA = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, OSCAR = { name: 'Oscar Lind', email: 'oscar@harbourprint.example' }, IVO = { name: 'Ivo Marsh', email: 'ivo@coastline.example' };
export const MAYA = 'maya@studio.example', HELLO = 'hello@studio.example';
const HOUR = 3_600_000;

/** What stands in the two mailboxes when a journey begins, the newest first. */
export const SEEDS: (FakeMail & { in?: 'hello' })[] = [
  { from: BEA, subject: 'Paper samples for the spring book', text: 'Hi Maya,\n\nThe three samples have arrived. The grey one comes out a little warm.\n\nBea', messageId: 'paper-1@made-up.example' },
  { from: OSCAR, subject: 'Proof of the cover', text: 'Hi Maya,\n\nHere is the proof. Shall we talk on Monday at 11:00?\n\nOscar', messageId: 'proof-1@made-up.example' },
  { from: IVO, subject: 'Lunch on Thursday', text: 'Would noon suit you?', messageId: 'lunch-1@made-up.example' },
  { from: BEA, subject: 'Colours of the walls', text: 'Hi Maya, I like the second one.', messageId: 'walls-1@made-up.example', unread: false },
  { from: OSCAR, subject: 'Invoice 2041', text: 'Please find the invoice for October.', messageId: 'invoice-1@made-up.example', unread: false },
  { in: 'hello', from: IVO, to: [{ name: '', email: HELLO }], subject: 'A question about your workshop', text: 'Is there still a place on Saturday?', messageId: 'workshop-1@made-up.example' },
  { in: 'hello', from: BEA, to: [{ name: '', email: HELLO }], subject: 'Opening hours in January', text: 'Are you open on the second?', messageId: 'hours-1@made-up.example', unread: false },
];

type Failed = { line: string; status: number; text: string; at: number };
/** Listens to everything that a person could not see. One for all tabs of a browser. */
export class Watch {
  readonly wrong: string[] = []; readonly said: { text: string; at: number }[] = []; readonly failed: Failed[] = [];
  /** What may fail without a word in this journey, and why. */
  private readonly may: RegExp[] = [];
  async on(context: BrowserContext): Promise<void> {
    await context.exposeBinding('heardBySomebody', (_, text: string) => { this.said.push({ text, at: Date.now() }); });
    await context.addInitScript(() => {
      if (window !== top) return;
      const known = new WeakMap<Element, string>(), look = () => {
        for (const one of document.querySelectorAll('[role="alert"], [role="status"], [role="note"], .toast, .notice, .stop, .missing, .wrong, .empty, .delivery, .up-failed, .search-line, .card-form, .files-stage, .first-box')) {
          const text = one.textContent ?? '';
          if (text && known.get(one) !== text) { known.set(one, text); void (window as unknown as { heardBySomebody: (text: string) => Promise<void> }).heardBySomebody(text); }
        }
      };
      new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
    });
    context.on('weberror', (one) => { const error = one.error(); this.wrong.push(String(error.stack || error)); });
    context.on('console', (one) => {
      // Of a refusal the browser speaks by itself, and those are looked at below. axe and the clock of a test want to run in the frames of the mails too, and may not.
      if (one.type() === 'error' && !/Failed to load resource|Blocked script execution/.test(one.text())) this.wrong.push(one.text());
    });
    context.on('requestfailed', (one) => { const { pathname } = new URL(one.url()), why = one.failure()?.errorText ?? ''; if (pathname.startsWith('/api/') && why !== 'net::ERR_ABORTED') this.lost.push(`${one.method()} ${pathname}: ${why}`); });
    context.on('response', (answer) => {
      const url = new URL(answer.url());
      if (answer.status() < 400 || !url.pathname.startsWith('/api/')) return;
      const one: Failed = { line: `${answer.request().method()} ${url.pathname}`, status: answer.status(), text: '', at: Date.now() };
      this.failed.push(one);
      void answer.json().then((body: { error?: { text?: string } }) => { one.text = body.error?.text ?? ''; }).catch(() => {});
    });
  }
  /** Requests that got no answer at all. The page leaves some of them alone by itself, and those do not count. */
  readonly lost: string[] = [];
  /** This may be refused without a word, because there is nothing a person should know. */
  quietly(what: RegExp): void { this.may.push(what); }
  /** Whether these words stood on the screen. */
  heard(text: string): boolean { const bare = (some: string) => some.replace(/\s+/g, ' ').replace(/[.…]+$/, '').trim(); return this.said.some((one) => bare(one.text).includes(bare(text))); }
  async over(): Promise<void> {
    const silent = () => this.failed.filter((one) => !this.may.some((may) => may.test(`${one.line} ${one.status}`)) && !(one.text && this.heard(one.text)));
    for (let i = 0; i < 20 && silent().length; i++) await new Promise((go) => setTimeout(go, 100));
    expect(silent().map(({ line, status, text }) => `${line} was answered with ${status} (${text}), and nothing on the screen says so`)).toEqual([]);
    const lost = this.lost.filter((one) => !this.may.some((may) => may.test(one)));
    if (lost.length) expect(this.said.some((one) => /You are offline|back online|Email does not answer|(cannot|could not|can not) be reached/.test(one.text)), `no answer to ${lost[0]}, and nothing on the screen says so`).toBe(true);
    expect(this.wrong).toEqual([]);
  }
}

/** Where the pictures of newsletters lie. It writes down who asks. */
export type Outside = { url: string; asked: string[] };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
export class Way {
  outside: Outside = { url: '', asked: [] };
  readonly page: Page; readonly hand: Hand; readonly one: Rig; readonly url: string; readonly watch: Watch;
  /** Her own mailbox and one more. A journey that begins without them puts in here what it connects. */
  maya: { box: Box; id: string }; hello: { box: Box; id: string }; readonly caller: Caller;
  /** The real mail servers, when they are asked for. */
  house: House | null = null;
  /** What a journey has opened beside it. It is closed after the server. */
  readonly closes: (() => Promise<void>)[] = [];
  constructor(page: Page, hand: Hand, one: Rig, watch: Watch, maya: Way['maya'], hello: Way['hello'], caller: Caller) { this.page = page; this.hand = hand; this.one = one; this.url = one.config.url; this.watch = watch; this.maya = maya; this.hello = hello; this.caller = caller; }
  /** The same hand in another tab, or in another browser. */
  in(page: Page): Way { const other = new Way(page, this.hand, this.one, this.watch, this.maya, this.hello, this.caller); other.outside = this.outside; other.house = this.house; return other; }
  get touch() { return this.hand === 'touch'; }

  /** The page at its address, or loaded anew, until its list is there. */
  async load(): Promise<void> { if (this.page.url().startsWith(this.url)) await this.page.reload(); else await this.page.goto(this.url); await expect(this.page.locator('.row[data-row]').first()).toBeVisible(); }

  // ── The hand ────────────────────────────────────────────────────
  /** The keyboard goes there: with Tab, and with the arrows inside of a menu, a bar of tools or a row of choices. */
  async reach(to: Locator, most = 150): Promise<void> {
    const { keyboard } = this.page;
    await expect(to).toBeVisible();
    for (let i = 0; i < most; i++) {
      // Where it is from here: at it, before it, behind it, or in something that has arrows of its own.
      const way = await to.evaluate((el) => {
        const at = document.activeElement ?? document.body;
        if (el === at) return 'here';
        const own = el.closest('[role="menu"], [role="toolbar"], [role="radiogroup"], [role="listbox"]');
        if (own?.contains(at)) return own.matches('[role="toolbar"]') ? 'ArrowRight' : 'ArrowDown';
        if (el instanceof HTMLInputElement && el.type === 'radio' && at instanceof HTMLInputElement && at.type === 'radio' && at.name === el.name) return 'ArrowRight';
        return el.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING ? 'Shift+Tab' : 'Tab';
      }).catch(() => 'Tab');
      if (way === 'here') return;
      await keyboard.press(way);
    }
    throw new Error(`the keyboard does not get to ${String(to)}, it is at ${await this.page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? 'nothing')}`);
  }
  /** A button, a link, a choice. */
  async press(what: Locator): Promise<void> {
    if (this.hand === 'mouse') return what.click();
    if (this.hand === 'touch') return what.tap();
    await this.reach(what);
    // A choice is on as soon as the arrows are at it.
    if (await what.evaluate((el) => el instanceof HTMLInputElement && el.type === 'radio').catch(() => false)) return;
    await this.page.keyboard.press(await what.evaluate((el) => el instanceof HTMLInputElement && el.type === 'checkbox').catch(() => false) ? 'Space' : 'Enter');
  }
  /** Writes into a field, in place of what stands there. */
  async fill(field: Locator, text: string): Promise<void> {
    if (this.hand === 'mouse') await field.click(); else if (this.hand === 'touch') await field.tap(); else await this.reach(field);
    await this.page.keyboard.press('ControlOrMeta+a');
    if (text) await this.page.keyboard.type(text); else await this.page.keyboard.press('Delete');
  }
  button(name: string | RegExp, within: Page | Locator = this.page): Locator { return within.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) }); }
  /** Something out of a menu that is open. */
  async choose(name: string | RegExp): Promise<void> { await this.press(this.page.getByRole('menuitem', { name }).or(this.page.getByRole('menuitemcheckbox', { name })).or(this.page.locator('.menu').getByRole('button', { name })).first()); }

  // ── The list ────────────────────────────────────────────────────
  row(subject: string): Locator { return this.page.locator('.row[data-row]', { hasText: subject }); }
  get toasts(): Locator { return this.page.getByRole('region', { name: 'What just happened' }); }
  get last(): Locator { return this.page.locator('.message').last(); }
  words(text: string): Locator { return this.page.locator('.mail-frame').last().contentFrame().getByText(text); }
  /** The list again. On a phone a thread stands in its place. */
  async list(): Promise<void> { const close = this.button('Close, keep as draft'); if (this.touch && await close.count()) await close.tap(); const back = this.button('Back to the list'); if (this.touch && await back.count()) await back.tap(); }
  /** Goes with the keys to a row, as somebody who reads the list. */
  private async walk(subject: string): Promise<void> {
    const { keyboard } = this.page, here = () => this.page.evaluate(() => document.querySelector<HTMLElement>('.row[data-current="true"]')?.dataset.row ?? null), to = await this.row(subject).getAttribute('data-row');
    for (const key of ['j', 'k']) for (let i = 0, before = await here(); i < 40 && before !== to; i++) {
      await keyboard.press(key);
      const now = await here();
      // The end of the list.
      if (now === before) break;
      before = now;
    }
    if (await here() !== to) throw new Error(`the keys do not get to ${subject}`);
  }
  async open(subject: string): Promise<void> {
    await this.list();
    if (this.hand === 'keys') { await this.walk(subject); await this.page.keyboard.press('Enter'); } else await this.press(this.row(subject).locator('[data-main]'));
    await expect(this.page.locator('.thread')).toHaveAttribute('aria-label', new RegExp(subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await expect(this.page.locator('.mail-frame').first()).toBeAttached();
  }
  /** Opens a draft, or a mail that waits for its hour, out of its list. */
  async openWritten(subject: string): Promise<void> {
    const main = this.page.locator('.row', { hasText: subject }).locator('[data-main]');
    if (this.hand !== 'keys') return this.press(main);
    await expect(main).toBeVisible();
    for (let i = 0; i < 20 && !await main.evaluate((el) => el === document.activeElement); i++) await this.page.keyboard.press('j');
    await this.page.keyboard.press('Enter');
  }
  /** A place out of the menu. */
  async goTo(place: string): Promise<void> {
    const { page } = this, letter = { Inbox: 'i', Starred: 's', Snoozed: 'b', Waiting: 'w', Drafts: 'd', Sent: 't', 'All mail': 'a' }[place];
    if (this.hand === 'keys' && letter) { await page.keyboard.press('g'); await page.keyboard.press(letter); }
    else if (this.hand === 'keys') { await page.keyboard.press('Control+k'); await expect(page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused(); await page.keyboard.type(place === 'Archive' ? 'Go to the archive' : place); await page.keyboard.press('Enter'); }
    else {
      await this.list();
      const menu = page.getByRole('dialog', { name: 'Places', exact: true });
      if (this.touch) await page.getByRole('navigation', { name: 'Main actions' }).getByRole('button', { name: 'Places' }).tap(); else await this.button('All places, mailboxes and labels').click();
      const one = menu.getByRole('button', { name: new RegExp(`^${place}`) }).first();
      if (!await one.count()) await this.press(this.button('More', menu));
      await this.press(one);
    }
    await expect(page.getByRole('heading', { level: 1, name: place })).toBeVisible();
  }

  // ── One thread ──────────────────────────────────────────────────
  /** Something that is done to the thread on the screen. */
  async act(what: 'archive' | 'star' | 'bin' | 'spam' | 'unread' | 'inbox' | 'not spam'): Promise<void> {
    const { page, hand } = this, key = { archive: 'e', star: 's', bin: '#', spam: '!', unread: 'Shift+U', inbox: 'e', 'not spam': 'e' }[what];
    if (hand === 'keys') return page.keyboard.press(key);
    const bar = page.locator('.thread-bar'), foot = page.getByRole('navigation', { name: 'This thread' });
    if (what === 'star') return this.press(bar.getByRole('button', { name: /^(Star|Remove the star)$/ }));
    if (what === 'archive') return this.press(this.button('Archive', this.touch ? foot : bar));
    if (what === 'bin' && !this.touch) return this.press(this.button('Delete', bar));
    await this.press(this.button('More', this.touch ? foot : bar));
    await this.choose({ bin: 'Delete', spam: 'Mark as spam', unread: 'Mark unread', inbox: 'Back to the inbox', 'not spam': 'Not spam' }[what]);
  }
  /** One of the windows over a thread. */
  async menu(what: 'Snooze' | 'Label' | 'Move to' | 'More' | 'Remind me if nobody answers'): Promise<void> {
    if (this.hand === 'keys') return this.page.keyboard.press({ Snooze: 'b', Label: 'l', 'Move to': 'v', More: '.', 'Remind me if nobody answers': 'w' }[what]);
    const place = this.touch ? this.page.getByRole('navigation', { name: 'This thread' }) : this.page.locator('.thread-bar');
    if (what === 'Snooze' || what === 'More') return this.press(this.button(what, place));
    await this.press(this.button('More', place));
    await this.choose(what);
  }
  /** Takes back what was done last. */
  async undo(): Promise<void> { if (this.hand === 'keys') await this.page.keyboard.press('z'); else await this.press(this.toasts.getByRole('button', { name: 'Undo' }).last()); }
  /** Something from the menu "More" of a thread. */
  async more(name: string | RegExp): Promise<void> { await this.menu('More'); await this.choose(name); }

  // ── Writing ─────────────────────────────────────────────────────
  get editor(): Locator { return this.page.getByRole('textbox', { name: 'Message' }); }
  get composer(): Locator { return this.page.locator('.composer'); }
  get stop(): Locator { return this.page.locator('.composer .stop'); }
  async write(kind: 'new' | 'reply' | 'all' | 'forward'): Promise<void> {
    const { page } = this;
    if (this.hand === 'keys') await page.keyboard.press({ new: 'c', reply: 'r', all: 'a', forward: 'f' }[kind]);
    else if (kind === 'new') { await this.list(); await this.press(this.touch ? this.button('Write') : this.button('New message')); }
    else if (kind === 'reply' || !this.touch) await this.press(this.button({ reply: 'Reply', all: 'Reply all', forward: 'Forward' }[kind], this.touch ? page.getByRole('navigation', { name: 'This thread' }) : page.locator('.thread-foot')));
    else await this.more(kind === 'all' ? 'Reply all' : 'Forward');
    await expect(kind === 'new' || kind === 'forward' ? page.getByRole('combobox', { name: 'To' }) : this.editor).toBeFocused();
  }
  /** Writes at the end of the text. */
  async say(text: string): Promise<void> {
    if (!await this.editor.evaluate((el) => el === document.activeElement)) { if (this.hand === 'keys') await this.reach(this.editor); else await this.press(this.editor); }
    await this.page.keyboard.press('ControlOrMeta+End');
    await this.page.keyboard.type(text);
  }
  /** One of the tools under the text. Where there is little room, some of them stand in a menu. */
  async tool(name: string): Promise<void> { const one = this.button(name, this.composer); if (await one.isVisible()) return this.press(one); await this.press(this.button('More tools', this.composer)); await this.choose(name); }
  async saved(): Promise<void> { await expect(this.page.locator('.saved').first()).toHaveText(/^Saved (?!on this device)/); }
  async send(): Promise<void> { if (this.hand === 'keys') await this.page.keyboard.press('ControlOrMeta+Enter'); else await this.press(this.button('Send', this.composer)); }

  /** The settings, out of the menu of the person. */
  async settings(): Promise<void> {
    const { page } = this;
    await this.list();
    if (this.hand === 'keys') { await page.keyboard.press('Control+k'); await expect(page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused(); await page.keyboard.type('Settings'); await page.keyboard.press('Enter'); }
    else { if (this.touch) { await this.press(this.button('Places')); await this.press(page.getByRole('dialog').getByRole('button', { name: 'More options' })); } else await this.press(this.button(/more options/)); await this.choose('Settings'); }
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeFocused();
  }
  /** Agrees on the page of Deft, and comes back to Email. */
  async allow(name = 'Maya'): Promise<void> { const button = this.page.getByRole('button', { name: new RegExp(`Allow as ${name}`) }); await expect(button).toBeVisible(); await this.press(button); await this.page.waitForURL((url) => url.origin === new URL(this.url).origin); }

  // ── Outside ─────────────────────────────────────────────────────
  /** Time passes for the server: what waits for its hour goes, and what was snoozed comes back. */
  later(ms: number): void { this.one.clock.ahead += ms; for (const { id } of [this.maya, this.hello].filter(Boolean)) { this.one.deps.inside.emit('outgoing', id); this.one.deps.inside.emit('check', id); } }
  /** The time to undo is over, and so many mails have left in all. */
  async gone(n: number): Promise<Box['went']> {
    // The server has the mail before its clock goes on: the time to undo begins there.
    await until(() => this.went.length >= n || this.one.store.db.prepare("SELECT 1 FROM outgoing WHERE closed_at IS NULL AND state = 'held' LIMIT 1").get(), 'the server has no mail that waits');
    this.later(31_000);
    return until(() => this.went.length >= n && this.went, `${n} mails did not leave: ${JSON.stringify(this.one.store.db.prepare('SELECT state, text FROM outgoing').all())}`);
  }
  get went(): Box['went'] { return [this.maya, this.hello].filter(Boolean).flatMap(({ box }) => box.went); }
  wire(i = -1): string { return Buffer.from(this.went.at(i)!.wire).toString(); }
  /** Where a mail lies at its provider. */
  at(messageId: string) { const all = [this.maya, this.hello].filter(Boolean).flatMap(({ box }) => box.mails()).filter((mail) => mail.messageId === messageId); if (all.length !== 1) throw new OnItsWay(`${messageId} lies there ${all.length} times`); return all[0]!; }
  async lies(messageId: string, place: string): Promise<void> { await until(() => this.at(messageId).place === place, `${messageId} did not come to ${place}`); }

  // ── At the end ──────────────────────────────────────────────────
  /** No mail left twice, none after it was taken back, and no press was done twice in a row. */
  once(): void {
    const { db } = this.one.store, went = this.went.map((one) => one.operation), back = (db.prepare("SELECT id, message_id FROM outgoing WHERE closed_at IS NOT NULL AND state IN ('held', 'scheduled', 'queued', 'on-hold')").raw().all() as string[][]).flat();
    expect(went.length, 'a mail left twice').toBe(new Set(went).size);
    expect(went.filter((id) => back.includes(id)), 'a mail left that was taken back').toEqual([]);
    const acts = db.prepare('SELECT a.what, a.undone_at AS undone, group_concat(DISTINCT m.thread) AS threads FROM actions a LEFT JOIN action_messages m ON m.action = a.id GROUP BY a.id ORDER BY a.at, a.rowid').all() as { what: string; undone: number | null; threads: string | null }[];
    expect(acts.filter((one, i) => { const before = acts[i - 1]; return before && before.undone === null && before.what === one.what && before.threads === one.threads && one.threads; }).map((one) => one.what), 'a press was done twice').toEqual([]);
  }
  /** The mailbox at the provider and the one on the server, and what the page shows after it was loaded anew. */
  async alike(page = this.page): Promise<void> {
    const { store, deps } = this.one;
    for (const { box, id } of [this.maya, this.hello].filter(Boolean)) {
      if (!store.mailbox(id) || box.behaviour.signedOut) continue;
      deps.inside.emit('check', id);
      const there = () => JSON.stringify(lines(box.mails().map(({ messageId, place, labels, unread, starred }) => ({ id: messageId ?? '', place, labels, unread, starred })))), mine = () => JSON.stringify(lines(here(store.mail(id))));
      await until(() => !store.db.prepare('SELECT 1 FROM wishes WHERE mailbox = ? LIMIT 1').get(id) && there() === mine(), '').catch(() => { expect(JSON.parse(mine()), `${box.options.email} is not as at its provider`).toEqual(JSON.parse(there())); });
    }
    await page.goto(this.url);
    const rows = async () => page.$$eval('.row[data-row]', (all) => all.map((one) => (one as HTMLElement).dataset.row!).sort()), inbox = async () => ((await this.caller.ask('threads', { in: { where: 'inbox', limit: 200 } })).body as { threads: { id: string }[] }).threads.map((row) => row.id).sort();
    if ((await inbox()).length) await expect(page.locator('.row[data-row]').first()).toBeVisible();
    // The last press can still be on its way to the server, so that is asked anew each time. Of a long list only what is in view is drawn.
    await expect.poll(async () => { const all = await rows(), mine = await inbox(); return mine.length > 12 ? all.length > 5 && all.every((id) => mine.includes(id)) : String(all) === String(mine) || { page: all, server: mine }; }, 'the inbox on the page is not the one of the server').toEqual(true);
  }
}
/** What a mail of ours says on its way, by its subject. */
export const outgoing = (way: Way, subject: string) => way.one.store.db.prepare('SELECT * FROM outgoing WHERE subject = ? ORDER BY made_at DESC, rowid DESC LIMIT 1').get(subject) as { id: string; state: string; goes_at: number } | undefined;
/** Looks into a mailbox file. */
export const inFile = <T>(way: Way, id: string, what: string): T[] => sql(way.one.store.mail(id), what).all() as T[];

/**
 * `boxes`: false when no mailbox is connected yet. `backups`: whether copies are made, into a folder of their own. `ends`: false when the page does not stand at the end, or shows somebody else's mail.
 * `real`: the mailboxes lie on Dovecot, and what is sent goes through Postfix.
 */
export type Options = { hand: Hand; real: boolean; begin: { seeds?: typeof SEEDS; signedIn?: boolean; boxes?: boolean; backups?: boolean; ends?: boolean; undoSeconds?: number } };
export const test = base.extend<Options & { way: Way; watch: Watch }>({
  hand: ['mouse', { option: true }], real: [false, { option: true }], begin: [{}, { option: true }], timezoneId: 'Europe/Berlin', locale: 'en-US', contextOptions: { reducedMotion: 'reduce' },
  watch: async ({ context }, use) => { const watch = new Watch(); await watch.on(context); await use(watch); },
  way: async ({ page, site, hand, real, watch, begin }, use, info) => {
    base.skip(real && !realServers, 'Dovecot and Postfix are not installed, or this is not root');
    const house = real ? await House.open([MAYA, HELLO]) : null;
    const asked: string[] = [], shop: Server = createServer((ask, say) => { asked.push(ask.url!); say.setHeader('Content-Type', 'image/png'); say.end(PNG); });
    await new Promise<void>((go) => shop.listen(0, '127.0.0.1', go));
    const out = (shop.address() as AddressInfo).port, pictures = new Pictures({ allowed: () => true, ports: new Set(['', String(out)]), lookup: (_host, done) => done(null, [{ address: '127.0.0.1', family: 4 }]) });
    const backups = mkdtempSync(join(tmpdir(), 'email-backups-')), port = 5800 + info.parallelIndex, one = await rig({ page: site, config: { port, url: `http://localhost:${port}`, net: testNet(), backups: begin.backups ? backups : null }, parts: { content: { routes: (deps) => content(deps, pictures) } } });
    let closes: Way['closes'] = [];
    try {
      const maya = await one.signIn('u_maya');
      await one.signIn('u_hanne');
      const inHouse = async (email: string, how: Parameters<House['box']>[1], put: (box: Box) => void) => {
        const box = house!.box(email, how);
        put(box);
        const { status, body } = await maya.ask('connect', { in: { kind: 'password', email, password: house!.password, servers: house!.servers } });
        if (status !== 200) throw new Error(`${email} was not connected: ${JSON.stringify(body)}`);
        return { box, id: body.mailbox.id as string };
      };
      const seeds = begin.seeds ?? SEEDS, fill = (which: 'maya' | 'hello', box: Box) => { for (const [i, { in: place, ...mail }] of [...seeds.entries()].reverse()) if ((place ?? 'maya') === which) box.deliver({ to: [{ name: 'Maya Lindqvist', email: place === 'hello' ? HELLO : MAYA }], at: Date.now() - (i + 1) * HOUR, ...mail }); };
      const made = (which: 'maya' | 'hello', email: string, more: Parameters<Rig['connect']>[2]) => { const it = one.connect('u_maya', email, more); fill(which, it.box); return it; };
      const boxes: { maya: Way['maya']; hello: Way['hello'] } = begin.boxes === false ? { maya: undefined!, hello: undefined! } : house ? { maya: await inHouse(MAYA, { sent: true }, (box) => fill('maya', box)), hello: await inHouse(HELLO, { folders: ['Clients'] }, (box) => fill('hello', box)) }
        : { maya: made('maya', MAYA, { style: 'labels', labels: [{ ref: 'print', name: 'Print', color: '#7c5cff' }, { ref: 'work', name: 'Work', color: null }] }), hello: made('hello', HELLO, { style: 'folders', labels: [{ ref: 'clients', name: 'Clients', color: null }] }) };
      if (boxes.hello) one.store.changeMailbox(boxes.hello.id, { name: 'Hello' });
      for (const { id } of Object.values(boxes).filter(Boolean)) await one.live(id);
      await maya.ask('settings', { in: { undoSeconds: begin.undoSeconds ?? 5 } });
      const way = new Way(page, hand, one, watch, boxes.maya, boxes.hello, maya);
      way.house = house;
      closes = way.closes;
      way.outside = { url: `http://pictures.example:${out}`, asked };
      if (begin.signedIn !== false) {
        await page.addInitScript((kept) => { if (window !== top || sessionStorage.getItem('begun')) return; sessionStorage.setItem('begun', 'yes'); localStorage.setItem('deft-email:session', JSON.stringify(kept)); }, { session: maya.session, until: Date.now() + 90 * 86_400_000, who: null, name: '' });
        await page.goto(one.config.url);
        if (seeds.length && boxes.maya) await expect(page.locator('.row[data-row]').first()).toBeVisible();
      }
      await use(way);
      if (info.status === info.expectedStatus) {
        if (begin.ends !== false) await way.alike(page.isClosed() ? page.context().pages().at(-1)! : page);
        way.once();
        await watch.over();
      }
    } finally {
      // The server is stopped next. A page that is still open would rightly complain about that.
      for (const tab of page.context().pages()) await tab.goto('about:blank').catch(() => {});
      await one.stop();
      await house?.close();
      for (const close of closes) await close();
      rmSync(backups, { recursive: true, force: true });
      shop.closeAllConnections(); shop.close();
    }
  },
});
