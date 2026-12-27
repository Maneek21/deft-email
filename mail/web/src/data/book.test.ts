import { beforeEach, expect, test } from 'vitest';
import type { Label, ThreadRow } from '../../../shared/types.ts';
import { Book } from './book.ts';
import { before, pressed, type Do } from './rows.ts';

const row = (id: string, at: number, more: Partial<ThreadRow> = {}): ThreadRow => ({
  id, mailbox: 'm1', subject: id, snippet: '', at, people: [], count: 1, unread: false, starred: false, files: 0, places: ['inbox'], labels: [], group: 'rest',
  why: null, due: null, snoozedUntil: null, owner: null, draft: null, sending: null, links: 0, notes: 0, version: 1, ...more,
});
const inbox = { where: 'inbox' } as const, rest = { where: 'inbox', group: 'rest' } as const, archive = { where: 'archive' } as const;
const page = (threads: ThreadRow[], total = threads.length, cursor: string | null = null) => ({ threads, total, cursor, groups: null });
const ids = (rows: ThreadRow[]) => rows.map((one) => one.id).join(' ');
const act = (id: string, what: Do, ...rows: ThreadRow[]) => ({ id, do: what, threads: rows.map((one) => ({ id: one.id, seen: one.version, at: one.at })) });
const labels = [{ id: 'l1', kind: 'label' }, { id: 'f1', kind: 'folder' }, { id: 'f2', kind: 'folder' }] as Label[];

let book: Book;
beforeEach(() => { book = new Book(); });

test('a press shows at once, and a refusal puts the row back', () => {
  const a = row('a', 3), b = row('b', 2);
  book.page(inbox, page([a, b]), true, book.asking());
  book.setPresses([act('1', { do: 'move', to: 'archive' }, a)]);
  expect(ids(book.rows(inbox))).toBe('b');
  expect(ids(book.rows(archive))).toBe('a');
  expect(book.total(inbox).count).toBe(1);
  book.setPresses([]);
  expect(ids(book.rows(inbox))).toBe('a b');
  expect(book.total(inbox).count).toBe(2);
});

test('presses lie over each other in order, and an undo brings back what was there', () => {
  const a = row('a', 3, { unread: true });
  book.page(inbox, page([a]), true, book.asking());
  const back = before(a);
  book.setPresses([act('1', { do: 'star', star: true }, a), act('2', { do: 'snooze', until: 99 }, a)]);
  expect(book.row('a')).toMatchObject({ starred: true, places: ['snoozed'], snoozedUntil: 99 });
  book.setPresses([act('1', { do: 'star', star: true }, a), act('2', { do: 'snooze', until: 99 }, a), { id: '3', undo: { a: { ...back, starred: true } } }]);
  expect(book.row('a')).toMatchObject({ starred: true, places: ['inbox'], snoozedUntil: null, unread: true });
});

test('a lower version never replaces a newer one, from wherever it comes', () => {
  book.page(inbox, page([row('a', 3, { version: 5, subject: 'new' })]), true, book.asking());
  book.tell([row('a', 3, { version: 4, subject: 'old' })]);
  book.page(inbox, page([row('a', 3, { version: 3, subject: 'older' })]), true, book.asking());
  book.recall([row('a', 3, { version: 2, subject: 'oldest' })]);
  expect(book.row('a')!.subject).toBe('new');
});

test('mail that comes after the press stays in the inbox', () => {
  const a = row('a', 3);
  book.page(inbox, page([a]), true, book.asking());
  book.setPresses([act('1', { do: 'move', to: 'archive' }, a)]);
  expect(ids(book.rows(inbox))).toBe('');
  book.tell([row('a', 9, { version: 2, unread: true })]);
  expect(ids(book.rows(inbox))).toBe('a');
});

test('what was told while a page was on its way is newer than the page', () => {
  book.page(inbox, page([row('a', 5), row('b', 4)]), true, book.asking());
  const asked = book.asking();
  book.tell([row('new', 6), row('a', 5, { version: 2, places: ['archive'] })], ['b']);
  book.page(inbox, page([row('a', 5), row('b', 4)]), true, asked);
  expect(ids(book.rows(inbox))).toBe('new');
});

test('the first page takes away what is no longer there, but only as far as it reaches', () => {
  book.recall([row('a', 9), row('b', 8), row('c', 7), row('old', 1)]);
  expect(ids(book.rows(inbox))).toBe('a b c old');
  book.page(inbox, page([row('a', 9), row('c', 7)], 40, 'more'), true, book.asking());
  expect(ids(book.rows(inbox))).toBe('a c');
  expect(book.total(inbox).count).toBe(40);
  book.recall([row('left', 5)]);
  book.page(inbox, page([row('d', 6), row('old', 1)], 4), false, book.asking());
  expect(ids(book.rows(inbox))).toBe('a c d old');
});

test('a thread that goes to another group while the groups are asked for side by side stands in one of them', () => {
  const needs = { where: 'inbox', group: 'needs' } as const, rest = { where: 'inbox', group: 'rest' } as const, before = row('a', 5, { group: 'needs', version: 1 }), after = row('a', 5, { group: 'rest', version: 2 });
  for (const turns of [[[needs, before], [rest, after]], [[rest, after], [needs, before]]] as const) {
    const book = new Book(), asked = book.asking();
    for (const [q, one] of turns) book.page(q, page([one]), true, asked);
    // The event that tells of it comes last, and says nothing new.
    book.tell([after]);
    expect([book.rows(needs), book.rows(rest)].map((some) => some.map(({ id }) => id))).toEqual([[], ['a']]);
  }
});
test('counts follow what is told and what is pressed', () => {
  const groups = { needs: { count: 1, unread: 1 }, waiting: { count: 0, unread: 0 }, rest: { count: 300, unread: 20 } };
  const a = row('a', 9, { group: 'needs', unread: true });
  book.page({ where: 'inbox', group: 'needs' }, { ...page([a]), groups }, true, book.asking());
  book.page(rest, { ...page([row('r', 5)], 300, 'more'), groups }, true, book.asking());
  const needs = { where: 'inbox', group: 'needs' } as const;
  expect(book.total(needs)).toEqual({ count: 1, unread: 1 });
  book.setPresses([act('1', { do: 'group', group: 'rest' }, a)]);
  expect(book.total(needs)).toEqual({ count: 0, unread: 0 });
  expect(book.total(rest)).toEqual({ count: 301, unread: 21 });
  book.setPresses([]);
  expect(book.tell([row('a', 9, { group: 'rest', unread: false, version: 2 })])).toBe(false);
  expect(book.total(needs)).toEqual({ count: 0, unread: 0 });
  expect(book.total(rest)).toEqual({ count: 301, unread: 20 });
  expect(book.tell([row('far', 1)])).toBe(true);
});

test('the server decides what stands in a list', () => {
  const a = row('a', 3, { places: ['sent'], group: 'waiting' });
  book.page(inbox, page([a]), true, book.asking());
  book.tell([{ ...a, version: 2, unread: true }]);
  book.setPresses([act('1', { do: 'star', star: true }, a)]);
  expect(ids(book.rows(inbox))).toBe('a');
  expect(book.total(inbox).count).toBe(1);
  book.setPresses([act('1', { do: 'move', to: 'archive' }, a)]);
  expect(ids(book.rows(inbox))).toBe('');
});

test('a list keeps the same array while nothing in it has changed', () => {
  book.page(inbox, page([row('a', 3)]), true, book.asking());
  book.page(archive, page([row('z', 2, { places: ['archive'] })]), true, book.asking());
  const one = book.rows(inbox);
  book.tell([row('z', 2, { places: ['archive'], starred: true, version: 2 })]);
  expect(book.rows(inbox)).toBe(one);
});

test('a folder holds a thread instead of the inbox, a label does not', () => {
  book.setLabels(labels);
  const a = row('a', 3, { labels: ['l1', 'f1'], places: ['archive'] });
  expect(pressed(a, { do: 'label', label: 'f2', on: true }, 3, book.labels)).toMatchObject({ labels: ['l1', 'f2'], places: ['archive'] });
  expect(pressed(a, { do: 'label', label: 'f1', on: false }, 3, book.labels)).toMatchObject({ labels: ['l1'], places: ['inbox'] });
  expect(pressed(row('b', 3), { do: 'label', label: 'l1', on: true }, 3, book.labels)).toMatchObject({ labels: ['l1'], places: ['inbox'] });
});

test('what one has and what nobody has are lists of the shared mailboxes alone, and a press moves a thread from one to the other', () => {
  book.whose = { me: 'u_ines', shared: new Set(['m1']) };
  const mine = { where: 'mine' } as const, below = { where: 'mine-elsewhere' } as const, nobody = { where: 'nobody' } as const, ada = row('ada', 5, { owner: 'u_ada' }), a = row('a', 4, { owner: 'u_ines' }), b = row('b', 3), put = row('put', 2, { owner: 'u_ines', places: ['archive'] }), thrown = row('thrown', 2, { owner: 'u_ines', places: ['bin'] }), own = row('own', 1, { mailbox: 'm2' });
  book.page(inbox, page([ada, a, b, own]), true, book.asking()); book.page(mine, page([a]), true, book.asking()); book.page(below, page([put]), true, book.asking()); book.page(nobody, page([b]), true, book.asking());
  book.show([thrown]);
  const now = () => [mine, below, nobody].map((q) => `${ids(book.rows(q))} ${book.total(q).count}`);
  expect(now()).toEqual(['a 1', 'put 1', 'b 1']);
  book.setPresses([act('1', { do: 'own', person: 'u_ines' }, b)]);
  expect(now()).toEqual(['a b 2', 'put 1', ' 0']);
  book.setPresses([act('1', { do: 'own', person: null }, a), act('2', { do: 'move', to: 'inbox' }, put)]);
  expect(now()).toEqual(['put 1', ' 0', 'a b 2']);
  // A refusal takes the press away, and a colleague's press is told by the server.
  book.setPresses([]);
  book.tell([{ ...a, owner: 'u_ada', version: 2 }, { ...ada, owner: null, version: 2 }]);
  expect(now()).toEqual([' 0', 'put 1', 'ada b 2']);
  // What came back for the person stands at that time, as in the inbox.
  book.tell([{ ...put, places: ['inbox', 'archive'], waits: { since: 1, until: 8, back: 9, automatic: false }, version: 2 }, { ...b, owner: 'u_ines', version: 2 }]);
  expect(now()).toEqual(['put b 2', ' 0', 'ada 1']);
});

test('5,000 rows are laid out in a few milliseconds', () => {
  const many = Array.from({ length: 5000 }, (_, i) => row(`t${i}`, i));
  book.page(rest, page(many), true, book.asking());
  book.rows(rest);
  const start = performance.now();
  for (let i = 0; i < 20; i++) { book.setPresses([act('1', { do: 'move', to: 'archive' }, many[i]!)]); expect(book.rows(rest).length).toBe(4999); }
  expect((performance.now() - start) / 20).toBeLessThan(12);
});
