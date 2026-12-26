/** What an agent asks about a draft, on the page: where the thread stands, what a press and its undo do to the question, and that it changes no written word. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ThreadRow } from '../../../shared/types.ts';
import { draftsOf } from '../lib/lists.ts';
import { Book } from './book.ts';
import { before, type Do } from './rows.ts';
import { Browser, settle, texts, until, write, type Tab } from './stand-in/browser.ts';

const row = (id: string, at: number, more: Partial<ThreadRow> = {}): ThreadRow => ({
  id, mailbox: 'm1', subject: id, snippet: '', at, people: [], count: 1, unread: false, starred: false, files: 0, places: ['inbox'], labels: [], group: 'needs',
  why: null, due: null, snoozedUntil: null, owner: null, draft: null, sending: null, links: 0, notes: 0, version: 1, ...more,
});
const needs = { where: 'inbox', group: 'needs' } as const, all = { where: 'all' } as const, asks = { by: 'Codex', at: 90, note: 'Says yes.' };
const page = (threads: ThreadRow[]) => ({ threads, total: threads.length, cursor: null, groups: null }), ids = (rows: ThreadRow[]) => rows.map((one) => one.id).join(' ');
const act = (id: string, what: Do, one: ThreadRow) => ({ id, do: what, threads: [{ id: one.id, seen: one.version, at: one.at }] });

test('in the inbox a thread with a question stands at the time it was asked, everywhere else where its last mail says', () => {
  const book = new Book(), b = row('b', 50);
  book.page(needs, page([b, row('a', 10)]), true, book.asking()); book.page(all, page([b, row('a', 10)]), true, book.asking());
  book.tell([row('a', 10, { version: 2, asks })]);
  expect([ids(book.rows(needs)), ids(book.rows(all))]).toEqual(['a b', 'b a']);
  // A question that is over leaves the thread where it was before.
  book.tell([row('a', 10, { version: 3 })]);
  expect(ids(book.rows(needs))).toBe('b a');
});
test('whoever puts the thread away is done with the question, and an undo brings it back', () => {
  const book = new Book(), a = row('a', 10, { asks }), after = (what: Do) => { book.setPresses([act('1', what, a)]); return book.row('a')!.asks; };
  book.page(needs, page([a]), true, book.asking());
  expect([after({ do: 'move', to: 'archive' }), after({ do: 'move', to: 'bin' }), after({ do: 'snooze', until: 200 }), after({ do: 'group', group: 'rest' })]).toEqual([undefined, undefined, undefined, undefined]);
  expect([after({ do: 'star', star: true }), after({ do: 'read', read: true }), after({ do: 'group', group: 'needs' })]).toEqual([asks, asks, asks]);
  book.setPresses([act('1', { do: 'move', to: 'archive' }, a), { id: '2', undo: { a: before(a) } }]);
  expect(book.row('a')!.asks).toEqual(asks);
});

// ── With the made-up server ─────────────────────────────────────
let browser: Browser, tab: Tab;
beforeEach(async () => { browser = new Browser(); tab = await browser.open(); });
afterEach(() => browser.close());
const byAgent = () => tab.mail.drafts.list().find((one) => one.draft?.writtenBy === 'Codex');

test('a draft that waits for the person stands above the newer ones, and "Not now" puts it back among them', async () => {
  browser.server.turn('draftBy', null, 'Codex', 'Here is the list.', 'The list for Friday.', 'The list');
  await until(() => byAgent());
  browser.clock += 60_000;
  write(tab);
  await until(() => browser.server.draftList().some((one) => one.subject === 'Plan'));
  const first = () => draftsOf(tab.mail, null)[0]!.body.subject;
  expect(first()).toBe('The list');
  const id = byAgent()!.id, now = await tab.mail.call('notNow', { at: { id } });
  expect([now.askedToSend, now.html]).toEqual([null, byAgent()!.body.html]);
  await until(() => !byAgent()!.draft!.askedToSend);
  expect(first()).toBe('Plan');
});
test('a question that comes or goes while the person writes takes no word from them', async () => {
  browser.server.turn('draftBy', null, 'Codex', 'Here is the list.', 'The list for Friday.', 'The list');
  await until(() => byAgent());
  const { id } = byAgent()!, held = browser.hold(new RegExp(`PUT /api/drafts/${id}`));
  tab.mail.drafts.write(id, { html: '<div>Mine.</div>' });
  await tab.mail.call('notNow', { at: { id } });
  await until(() => !byAgent()!.draft!.askedToSend);
  expect([byAgent()!.body.html, byAgent()!.unsaved]).toEqual(['<div>Mine.</div>', true]);
  held.go();
  await until(() => !byAgent()!.unsaved);
  await settle();
  expect(browser.server.draftList().find((one) => one.id === id)!.html).toBe('<div>Mine.</div>');
  expect(texts(tab)).not.toContain('Here is the list.');
});
test('a draft of an agent that is begun anew, because it was deleted elsewhere, is still known as one of an agent', async () => {
  browser.server.turn('draftBy', null, 'Codex', 'Here is the list.', 'The list for Friday.', 'The list');
  await until(() => byAgent());
  const { id } = byAgent()!, held = browser.hold(new RegExp(`PUT /api/drafts/${id}`));
  tab.mail.drafts.write(id, { html: '<div>Mine.</div>' });
  (browser.server as unknown as { drafts: Map<string, unknown> }).drafts.delete(id);
  held.go();
  await until(() => tab.mail.drafts.list().some((one) => one.body.html === '<div>Mine.</div>' && !one.unsaved));
  const [now] = tab.mail.drafts.list();
  expect([now!.id === id, now!.draft?.writtenBy, now!.author]).toEqual([false, null, 'Codex']);
});
