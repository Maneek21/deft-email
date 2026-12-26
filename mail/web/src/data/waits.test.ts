/** Waiting for an answer, on the page: what a press shows at once, what an undo brings back, and what the page keeps of the saved replies. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ThreadRow } from '../../../shared/types.ts';
import { unanswered } from '../lib/text.ts';
import { sinceDay } from '../lib/time.ts';
import { Book } from './book.ts';
import { before, type Do } from './rows.ts';
import { Browser, settle, until, write, type Tab } from './stand-in/browser.ts';

const row = (id: string, at: number, more: Partial<ThreadRow> = {}): ThreadRow => ({
  id, mailbox: 'm1', subject: id, snippet: '', at, people: [], count: 1, unread: false, starred: false, files: 0, places: ['sent'], labels: [], group: 'rest',
  why: null, due: null, snoozedUntil: null, owner: null, draft: null, sending: null, links: 0, notes: 0, version: 1, ...more,
});
const waiting = { where: 'waiting' } as const, needs = { where: 'inbox', group: 'needs' } as const, page = (threads: ThreadRow[]) => ({ threads, total: threads.length, cursor: null, groups: null });
const ids = (rows: ThreadRow[]) => rows.map((one) => one.id).join(' '), act = (id: string, what: Do, one: ThreadRow) => ({ id, do: what, threads: [{ id: one.id, seen: one.version, at: one.at }] });
const running = { since: 3, until: 99, back: null, automatic: false }, back = { ...running, back: 99 };

test('who waits sees it in the list at once, with the day of the mail, and an undo takes it away again', () => {
  const book = new Book(), a = row('a', 3);
  book.page(waiting, page([]), true, book.asking()); book.page({ where: 'sent' }, page([a]), true, book.asking());
  book.setPresses([act('1', { do: 'remind', at: 99 }, a)]);
  expect(book.row('a')!.waits).toEqual(running);
  expect(ids(book.rows(waiting))).toBe('a');
  book.setPresses([act('1', { do: 'remind', at: 99 }, a), { id: '2', undo: { a: before(a) } }]);
  expect([book.row('a')!.waits, ids(book.rows(waiting))]).toEqual([undefined, '']);
});
test('another time keeps the day of the mail, and nobody is told any more after the last press', () => {
  const book = new Book(), a = row('a', 5, { waits: running });
  book.page(waiting, page([a]), true, book.asking());
  book.setPresses([act('1', { do: 'remind', at: 120 }, a)]);
  expect(book.row('a')!.waits).toEqual({ ...running, until: 120 });
  book.setPresses([act('1', { do: 'remind', at: 120 }, a), act('2', { do: 'remind', at: null }, a)]);
  expect([book.row('a')!.waits, ids(book.rows(waiting))]).toEqual([undefined, '']);
});
test('what came back is no more waited for. Archived it is over, and snoozed it comes once more', () => {
  const book = new Book(), a = row('a', 9, { places: ['inbox', 'sent'], group: 'needs', waits: back });
  book.page(waiting, page([]), true, book.asking()); book.page(needs, page([a]), true, book.asking());
  expect([ids(book.rows(needs)), ids(book.rows(waiting))]).toEqual(['a', '']);
  book.setPresses([act('1', { do: 'move', to: 'archive' }, a)]);
  expect(book.row('a')!.waits).toBeUndefined();
  book.setPresses([act('1', { do: 'snooze', until: 200 }, a)]);
  expect(book.row('a')).toMatchObject({ waits: { until: 200, back: null }, places: ['snoozed', 'sent'] });
});
test('archiving what one still waits for changes nothing about it. The bin ends it', () => {
  const book = new Book(), a = row('a', 9, { places: ['inbox', 'sent'], waits: running });
  book.page(waiting, page([a]), true, book.asking());
  book.setPresses([act('1', { do: 'move', to: 'archive' }, a)]);
  expect(book.row('a')!.waits).toEqual(running);
  book.setPresses([act('1', { do: 'move', to: 'bin' }, a)]);
  expect(book.row('a')!.waits).toBeUndefined();
});
test('a thread that comes back moves to the top of the inbox when the server says so', () => {
  const book = new Book(), a = row('a', 3, { waits: running }), b = row('b', 50, { places: ['inbox'], group: 'needs' });
  book.page(needs, page([b]), true, book.asking()); book.page(waiting, page([a]), true, book.asking());
  book.tell([row('a', 3, { version: 2, places: ['inbox', 'sent'], group: 'needs', waits: back })]);
  expect([ids(book.rows(needs)), ids(book.rows(waiting))]).toEqual(['a b', '']);
});
test('in every other list it stands where its last mail says, so a page that ends with it hides nothing', () => {
  const book = new Book(), all = { where: 'all' } as const, came = row('t', 60, { places: ['inbox', 'sent'], group: 'needs', waits: back });
  book.page(all, { threads: [row('a', 90), row('b', 80), row('c', 70), came], total: 6, cursor: 'more', groups: null }, true, book.asking());
  expect(ids(book.rows(all))).toBe('a b c t');
  book.page(all, page([row('d', 50), row('e', 40)]), false, book.asking());
  expect(ids(book.rows(all))).toBe('a b c t d e');
  // And the other way round: the inbox ends with it, and what is older than that is still to come.
  book.page(needs, { threads: [came], total: 2, cursor: 'more', groups: null }, true, book.asking());
  book.tell([row('f', 95, { version: 2, places: ['inbox'], group: 'needs' })]);
  expect(ids(book.rows(needs))).toBe('t');
});
test('it says since when, in the words of a person', () => {
  const now = Date.now(), day = 86_400_000, since = (n: number) => sinceDay(now - n * day);
  expect([since(0), since(1), since(3)]).toEqual(['today', 'yesterday', new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(now - 3 * day)]);
  expect(since(20)).toMatch(/^[A-Z][a-z]{2} \d+(, \d{4})?$/);
  expect([unanswered({ ...back, since: now - day }), unanswered({ ...back, since: now - day, automatic: true })]).toEqual(['Nobody has answered since yesterday', 'Only an automatic reply since yesterday']);
});

// ── With the made-up server ─────────────────────────────────────
let browser: Browser, tab: Tab;
beforeEach(async () => { browser = new Browser(); tab = await browser.open(); });
afterEach(() => browser.close());
const waits = (id: string) => tab.mail.book.row(id)?.waits;

test('a press goes to the server, its undo too, and a refusal takes the wait away again', async () => {
  const { mail } = tab, at = browser.clock + 86_400_000;
  mail.look([waiting, { where: 'sent' }]);
  await until(() => mail.book.list(waiting).read && mail.book.row('quote'));
  const press = mail.act(['quote'], { do: 'remind', at });
  expect(waits('quote')).toMatchObject({ until: at, back: null });
  await until(() => !mail.waiting.length);
  expect(browser.server.row((browser.server as unknown as { threads: Map<string, never> }).threads.get('quote')!).waits).toMatchObject({ until: at });
  press!.undo();
  await until(() => !mail.waiting.length);
  expect(waits('quote')).toBeUndefined();
  browser.server.refuseNext = { text: 'Not now.', fix: null };
  mail.act(['quote'], { do: 'remind', at });
  await until(() => !mail.waiting.length);
  expect(waits('quote')).toBeUndefined();
});
test('whoever may only read a mailbox can wait for an answer in it', async () => {
  browser.server.turn('may', 'hello', 'read');
  await until(() => tab.mail.mailbox('hello')?.may === 'read');
  const [id] = [...tab.mail.book.base.values()].filter((one) => one.mailbox === 'hello').map((one) => one.id);
  tab.mail.act([id!], { do: 'star', star: true });
  expect(tab.mail.waiting).toHaveLength(0);
  tab.mail.act([id!], { do: 'remind', at: browser.clock + 1000 });
  expect(tab.mail.waiting).toHaveLength(1);
});
test('the wish is saved with the draft, survives a reload, and can be taken away', async () => {
  const id = write(tab, { remind: { days: 3 } });
  await until(() => browser.server.draftList().some((one) => one.remind));
  const again = await browser.reload(tab), one = again.mail.drafts.list().find((x) => x.body.subject === 'Plan')!;
  expect(one.body.remind).toEqual({ days: 3 });
  again.mail.drafts.write(one.id, { remind: null });
  await until(() => browser.server.draftList().find((x) => x.subject === 'Plan')?.remind === null);
  expect(id).toBeTruthy();
});

test('saved replies come when they are asked for, are told anew, and are here without a line', async () => {
  const { mail } = tab;
  expect([mail.replies, browser.asked(/\/api\/replies/).length]).toEqual([null, 0]);
  await mail.askReplies();
  expect(mail.replies!.map((one) => one.name)).toEqual(['Thank you', 'A time to meet', 'Opening hours']);
  await mail.call('dropReply', { at: { id: 'reply-meet' }, in: { seen: 1 } });
  await until(() => mail.replies!.length === 2);
  await settle();
  await browser.offline();
  const next = await browser.reload(tab);
  await next.mail.askReplies();
  expect(next.mail.replies!.map((one) => one.name)).toEqual(['Thank you', 'Opening hours']);
});
test('an older answer does not bring back what was deleted since', async () => {
  const { mail } = tab, held = browser.hold(/GET \/api\/replies/), first = mail.askReplies();
  await until(() => held.held === 1);
  await mail.call('dropReply', { at: { id: 'reply-meet' }, in: { seen: 1 } });
  await until(() => held.held === 2);
  held.go(); await first; await settle();
  expect(mail.replies!.map((one) => one.id)).toEqual(['reply-thanks', 'reply-hours']);
});
test('the saved replies of a shared mailbox come and go with what the person may do in it', async () => {
  const { mail } = tab, names = () => mail.replies!.map((one) => one.name).join(', ');
  await mail.askReplies();
  browser.server.turn('may', 'hello', 'read');
  await until(() => names() === 'Thank you, A time to meet');
  browser.server.turn('may', 'hello', 'reply');
  await until(() => names() === 'Thank you, A time to meet, Opening hours');
});
test('with a mailbox its saved replies leave the page and this device, also when the line is cut just then', async () => {
  const { mail } = tab;
  await mail.askReplies();
  const cut = browser.lose(/GET \/api\/replies/);
  await mail.call('removeMailbox', { at: { id: 'hello' }, in: { sure: 'yes' } });
  await until(() => !mail.mailbox('hello') && cut.lost === 1);
  expect(mail.replies!.map((one) => one.name)).toEqual(['Thank you', 'A time to meet']);
  await settle();
  await browser.offline();
  const next = await browser.reload(tab);
  await next.mail.askReplies();
  expect(next.mail.replies!.map((one) => one.name)).toEqual(['Thank you', 'A time to meet']);
});

test('after a restore the saved replies are those that the backup has', async () => {
  const { mail } = tab;
  await mail.askReplies();
  const [first] = mail.replies!;
  await mail.call('dropReply', { at: { id: first!.id }, in: { seen: first!.version } });
  await until(() => mail.replies!.length === 2);
  browser.server.turn('restore');
  // What was here before is not shown any more, and whoever asks gets them as they are now.
  await until(() => mail.replies === null);
  await until(() => mail.phase === 'in');
  await mail.askReplies();
  expect(mail.replies!.map((one) => one.name)).toEqual(['Thank you', 'A time to meet', 'Opening hours']);
});
