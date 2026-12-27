/** What the page shows is never older than what it has heard, in memory and in the store, and it finds its way back to the server by itself. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Event, Numbered } from '../../../shared/events.ts';
import type { ThreadRow } from '../../../shared/types.ts';
import { itemsOf, queries } from '../lib/lists.ts';
import type { Mail } from './mail.ts';
import type { Query } from './rows.ts';
import { Browser, FELIX, file, inside, settle, until, write, type Tab } from './stand-in/browser.ts';
import { addFiles } from './upload.ts';

const DAY = 86_400_000, INBOX: Query = { where: 'inbox' }, NEEDS: Query = { where: 'inbox', group: 'needs' };
let it: Browser;
beforeEach(() => { it = new Browser(); });
afterEach(() => { vi.restoreAllMocks(); it.close(); });

/** What lies in the store, whole. */
async function lies<T>({ mail }: Tab, store: 'rows' | 'threads' | 'about', key: string): Promise<T | undefined> {
  return await inside(mail).copy!.in([store], 'readonly', (at) => new Promise<T>((done) => { const ask = at(store).get(key); ask.onsuccess = () => done(ask.result as T); })) ?? undefined;
}
const rowOf = async (tab: Tab, id: string) => (await lies<{ row: ThreadRow }>(tab, 'rows', id))?.row;
const texts = async (tab: Tab) => await lies<Map<string, number>>(tab, 'about', 'texts') ?? new Map<string, number>();
/** The stream says this. */
const tell = (mail: Mail, event: Event) => { const all = mail as unknown as { hear: (one: Numbered) => void }; all.hear({ n: (mail.event ?? 0) + 1, event }); };
const asks = (what: RegExp) => it.asked(what).length;

// ── Late answers ────────────────────────────────────────────────
test('an older answer writes no row, no text and no number over newer ones, here or in the store', async () => {
  const one = await it.open(), { mail } = one, row = mail.book.base.get('po')!, unread = mail.book.total(NEEDS).unread;
  await until(async () => (await texts(one)).has('po'));
  const page = it.hold(/^GET \/api\/threads\?/), full = it.hold(/^GET \/api\/threads\/po$/);
  mail.book.forgetLists();
  const read = [mail.load(NEEDS), mail.fetchThread('po')];
  await until(() => page.held && full.held);
  // While they are on their way it is read on another device.
  const post = it.server.fetch('/api/actions', { method: 'POST', headers: { authorization: 'Bearer stand-in', 'x-email-server': mail.me!.server }, body: JSON.stringify({ id: crypto.randomUUID(), threads: [{ id: 'po', seen: row.version }], do: 'read', read: true }) });
  expect((await post).status).toBe(200);
  await until(async () => (await rowOf(one, 'po'))?.unread === false);
  page.go(); full.go();
  await Promise.all(read);
  await settle();
  expect([mail.book.base.get('po')!.unread, (await rowOf(one, 'po'))!.unread, mail.book.total(NEEDS).unread]).toEqual([false, false, unread - 1]);
  expect((await rowOf(one, 'po'))!.version).toBeGreaterThan(row.version);
});
test('what is gone since a page of a list, a text or an action was asked for does not come back with it', async () => {
  const one = await it.open(), { mail } = one;
  await until(async () => (await texts(one)).has('po'));
  const page = it.hold(/^GET \/api\/threads\?/), act = it.hold(/^POST \/api\/actions$/);
  mail.book.forgetLists();
  const read = mail.load(NEEDS);
  mail.act(['po'], { do: 'star', star: true });
  await until(() => page.held && act.held);
  tell(mail, { is: 'threads', rows: [], gone: ['po'], arrived: [] });
  await until(async () => !await rowOf(one, 'po'));
  page.go(); act.go();
  await read;
  await until(() => !mail.waiting.length);
  await settle();
  expect([mail.book.base.has('po'), mail.book.rows(NEEDS).some((x) => x.id === 'po'), await rowOf(one, 'po')]).toEqual([false, false, undefined]);
});
test('an event about a thread of a mailbox that was taken away does not bring it back', async () => {
  const one = await it.open(), { mail } = one, row = mail.book.base.get('lead')!;
  tell(mail, { is: 'mailbox-gone', id: row.mailbox });
  expect(mail.book.base.has('lead')).toBe(false);
  tell(mail, { is: 'threads', rows: [{ ...row, version: row.version + 1, unread: false }], gone: [], arrived: ['lead'] });
  await settle();
  expect([mail.book.base.has('lead'), await rowOf(one, 'lead'), mail.arrived.has('lead')]).toEqual([false, undefined, false]);
});
test('a mail that could not be read is asked for anew when its thread is opened, and by itself when the person tries again', async () => {
  const one = await it.open(), { mail } = one, missing = () => mail.threads.get('po')!.messages.at(-1)!.missing;
  it.server.turn('stopReading', 'po');
  await until(() => mail.book.base.get('po')!.version > 10);
  await mail.open('po');
  expect(missing()).toMatch(/^This mail could not be read/);
  const threads = asks(/^GET \/api\/threads\/po$/);
  // It is here and has not changed. The server knows whether it is time to read it again.
  await mail.open(null); await mail.open('po');
  expect([asks(/^GET \/api\/threads\/po$/), asks(/^GET \/api\/messages\//), missing() === null]).toEqual([threads + 1, 0, false]);
  await mail.tryAgain('po');
  expect([asks(/^GET \/api\/messages\//), missing(), mail.threads.get('po')!.messages.at(-1)!.text !== '']).toEqual([1, null, true]);
  await mail.tryAgain('po');
  expect(asks(/^GET \/api\/messages\//)).toBe(1);
});
test('a thread that changed while it was read is read again', async () => {
  const one = await it.open(), { mail } = one;
  const late = it.hold(/^GET \/api\/threads\/po$/);
  void mail.open('po'); mail.threads.delete('po');
  void mail.fetchThread('po');
  await until(() => late.held);
  it.server.turn('arriveOn', 'po', 'It is here now.');
  await until(() => (mail.book.base.get('po')?.count ?? 0) > 2);
  late.go();
  await until(() => mail.threads.get('po')!.messages.length === mail.book.base.get('po')!.count);
  expect(asks(/^GET \/api\/threads\/po$/)).toBeLessThan(5);
});
test('numbers that were asked for before something was told are asked for once more', async () => {
  const { mail } = await it.open(), late = it.hold(/^GET \/api\/threads\?/), total = mail.book.total(NEEDS).count;
  mail.countAgain(0);
  await until(() => late.held);
  it.server.turn('arrive');
  await until(() => mail.book.base.size && mail.arrived.size);
  const now = mail.book.total(NEEDS).count + mail.book.total({ where: 'inbox', group: 'rest' }).count;
  late.go();
  // The next question has no answer yet, and the older one has changed nothing.
  const next = it.hold(/^GET \/api\/threads\?/);
  await until(() => next.held);
  expect(mail.book.total(NEEDS).count + mail.book.total({ where: 'inbox', group: 'rest' }).count).toBe(now);
  next.go();
  await settle();
  expect(mail.book.total(NEEDS).count + mail.book.total({ where: 'inbox', group: 'rest' }).count).toBe(now);
  expect(mail.book.total(NEEDS).count).toBeGreaterThanOrEqual(total);
});

// ── Rows that the page fetched by itself ────────────────────────
test('mail that a search or the panel brings changes no number in the menu', async () => {
  const { mail } = await it.open(), row = mail.book.rows(NEEDS)[0]!, before = [mail.book.total(NEEDS), mail.book.total(INBOX)];
  mail.book.show([{ ...row, id: 'old-one', at: row.at - 300 * DAY, unread: true, version: 1 }]);
  expect([mail.book.total(NEEDS), mail.book.total(INBOX)]).toEqual(before);
  // One that really comes in does.
  tell(mail, { is: 'threads', rows: [{ ...row, id: 'new-one', at: it.clock, unread: true, version: 1 }], gone: [], arrived: ['new-one'] });
  expect(mail.book.total(NEEDS)).toEqual({ count: before[0]!.count + 1, unread: before[0]!.unread + 1 });
});

// ── The line ────────────────────────────────────────────────────
test('one request that failed does not leave the page without a line, also when the stream has died without a word', async () => {
  const { mail } = await it.open(), real = it.server.fetch;
  let broken = true;
  it.server.fetch = async (url, init) => { if (broken) throw new TypeError('Failed to fetch'); return real(url, init); };
  await mail.check([mail.me!.mailboxes[0]!]).catch(() => {});
  expect(mail.line.up).toBe(false);
  broken = false;
  // Nobody presses anything, and the browser says nothing of its network.
  await until(() => mail.line.up);
});
test('while there is no line the pauses between two questions grow', () => {
  const { mail } = it.page({ hurry: false });
  expect([0, 1, 2, 3, 4, 5, 9].map((n) => mail.wait(n))).toEqual([1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]);
});
test('after the page was hidden for a minute, or the computer slept, the stream is begun again at once', async () => {
  const { mail } = await it.open(), streams = () => asks(/^GET \/api\/events/), before = streams();
  mail.seen(false); it.clock += 20_000; mail.seen(true);
  await settle();
  expect(streams()).toBe(before);
  // Hidden for a minute, and the clock went on evenly all the time.
  mail.seen(false);
  for (let n = 0; n < 4; n++) { it.clock += 20_000; await settle(50); }
  expect(streams()).toBe(before);
  mail.seen(true);
  await until(() => streams() > before);
  // It goes on from the last event that was heard.
  expect(mail.line.up).toBe(true);
  await settle(100);
  const then = streams();
  it.clock += 3_600_000;
  await until(() => streams() > then);
  it.server.turn('arrive');
  await until(() => mail.arrived.size);
});

// ── Filling the store ───────────────────────────────────────────
test('what would be thrown away again is not fetched for the store', async () => {
  const one = await it.open(), { mail } = one, { copy } = inside(mail), { missing } = await import('./tidy.ts');
  await until(async () => (await texts(one)).has('po'));
  const row = mail.book.base.get('po')!, many = Array.from({ length: 1200 }, (_, i) => ({ ...row, id: `t-${i}`, at: it.clock - i * 1000 })), old = { ...row, id: 'old', at: it.clock - 40 * DAY };
  const wanted = missing(copy!, [...many, old], it.clock, 5000);
  expect([wanted.length, wanted.includes('t-0'), wanted.includes('t-1100'), wanted.includes('old')]).toEqual([1000, true, false, false]);
});
test('two tabs fill one store: neither loses the texts of the other', async () => {
  const one = await it.open(), two = await it.open();
  await until(async () => (await texts(one)).has('po'));
  const thread = one.mail.threads.get('po') ?? await one.mail.call('thread', { at: { id: 'po' } }), as = (id: string) => ({ ...thread, id, version: 1 });
  await Promise.all([inside(one.mail).copy!.keepThreads([as('a'), as('b')], it.clock), inside(two.mail).copy!.keepThreads([as('c')], it.clock)]);
  const all = await texts(one);
  expect(['a', 'b', 'c'].filter((id) => all.has(id))).toEqual(['a', 'b', 'c']);
  // One tab throws a text away, and the list of the other one does not bring it back.
  await inside(one.mail).copy!.save({ gone: ['c'] }, it.clock);
  await inside(two.mail).copy!.keepThreads([as('d')], it.clock);
  expect([(await texts(one)).has('c'), await inside(two.mail).copy!.thread('c')]).toEqual([false, null]);
});
test('when the store does not take a text, it does not count as kept', async () => {
  const one = await it.open(), { copy } = inside(one.mail);
  await until(async () => (await texts(one)).has('po'));
  const thread = await one.mail.call('thread', { at: { id: 'po' } });
  // The transaction is broken off in the end.
  await copy!.index(['rows'], (store, all) => { all.set('x', 1); store('threads').put({ id: 'x', thread }); (store('threads').transaction).abort(); });
  expect([copy!.texts.has('x'), await copy!.thread('x')]).toEqual([false, null]);
});

test('rows that are read on are written down as the page holds them, get their texts for the time without a line, and the store is put in order once in a while', async () => {
  it.close(); it = new Browser({ rows: 400 });
  const one = await it.open(), { mail } = one, REST: Query = { where: 'inbox', group: 'rest' }, { copy } = inside(mail), order = vi.spyOn(copy!, 'trim');
  await until(() => mail.book.list(REST).read && !mail.filling);
  const before = new Set(mail.book.base.keys()), late = it.hold(/^GET \/api\/threads\?.*cursor/), more = mail.load(REST, true);
  await until(() => late.held);
  // One of them is archived while they are on their way.
  const { threads } = await mail.call('threads', { in: { where: 'inbox', group: 'rest', limit: 120 } }), moved = threads.find((row) => !before.has(row.id))!;
  tell(mail, { is: 'threads', rows: [{ ...moved, places: ['archive'], version: moved.version + 1 }], gone: [], arrived: [] });
  await settle();
  late.go();
  await more;
  const fresh = [...mail.book.base.values()].filter((row) => !before.has(row.id) && row.id !== moved.id);
  expect(fresh.length).toBeGreaterThan(100);
  await until(async () => { const all = await texts(one); return fresh.every((row) => all.has(row.id)); });
  expect(await rowOf(one, moved.id)).toBeUndefined();
  const times = order.mock.calls.length;
  for (let i = 1; i < 6; i++) { tell(mail, { is: 'threads', rows: [{ ...mail.book.base.get('po')!, version: 100 + i }], gone: [], arrived: [] }); await until(() => !mail.filling); await settle(5); }
  expect([times <= 1, order.mock.calls.length]).toEqual([true, times]);
  it.clock += 11 * 60_000;
  tell(mail, { is: 'threads', rows: [{ ...mail.book.base.get('po')!, version: 200 }], gone: [], arrived: [] });
  await until(() => order.mock.calls.length === times + 1);
});

// ── On the screen ───────────────────────────────────────────────
test('the groups come on the screen from the top: none says that there is nothing while its mail is on its way, and nothing stands below it that would move', async () => {
  const [needs, rest] = [it.hold(/group=needs/), it.hold(/group=rest/)], view = { where: 'inbox', box: null, label: null } as const, open = { needs: false, waiting: false, rest: false };
  it.signedIn();
  const { mail } = it.page(), seen = (closed = open) => itemsOf(mail, view, closed).flatMap((one) => (one.kind === 'thread' ? [] : [one.id]));
  void mail.enter();
  await until(() => mail.phase === 'in' && mail.me);
  mail.look(queries(view));
  await until(() => mail.book.list({ where: 'inbox', group: 'waiting' }).read && needs.held && rest.held);
  expect(mail.book.total(NEEDS).count).toBeGreaterThan(0);
  expect(itemsOf(mail, view, open)).toEqual([]);
  // One that is closed shows no mail, so nothing waits for it.
  expect(seen({ ...open, needs: true })).toEqual(['head-needs', 'head-waiting']);
  rest.go();
  await until(() => mail.book.list({ where: 'inbox', group: 'rest' }).read);
  expect(itemsOf(mail, view, open)).toEqual([]);
  // Without a line it does not come: then what is here can be read, and the rest says so.
  mail.network(false);
  expect(itemsOf(mail, view, open).filter((one) => one.kind !== 'thread').slice(0, 2)).toMatchObject([{ id: 'head-needs' }, { id: 'none-needs', away: true }]);
  expect(itemsOf(mail, view, open).some((one) => one.kind === 'thread')).toBe(true);
  mail.network(true);
  await until(() => mail.line.up);
  needs.go();
  await until(() => mail.book.list(NEEDS).read);
  expect(seen().slice(0, 3)).toEqual(['head-needs', 'head-waiting', 'head-rest']);
});

// ── Files ───────────────────────────────────────────────────────
test('a file that failed waits before it is tried again, whatever else goes on', async () => {
  const { mail } = await it.open(), id = write({ mail } as Tab), real = it.server.fetch, { host } = mail.uploads;
  await until(() => mail.drafts.state(id) === 'saved');
  vi.spyOn(host, 'wait').mockReturnValue(200);
  let tries = 0;
  it.server.fetch = async (url, init) => { if (/\/files/.test(String(url)) && init?.method === 'POST') { tries++; return Response.json({ error: { code: 'busy', text: 'Not now.', fix: null } }, { status: 503 }); } return real(url, init); };
  addFiles(mail.uploads, id, [file('plan.pdf')]);
  await until(() => tries === 1);
  for (let n = 0; n < 5; n++) { mail.uploads.run(); await settle(5); }
  expect(tries).toBe(1);
  await until(() => tries === 2);
});
test('the address of a picture is given back when its draft is gone and can not come back', async () => {
  const { mail } = await it.open(), gone = vi.spyOn(URL, 'revokeObjectURL'), id = write({ mail } as Tab, { to: [FELIX] });
  await until(() => mail.drafts.state(id) === 'saved');
  const [up] = addFiles(mail.uploads, id, [file('hall.png', 300, 'image/png')], true), url = mail.uploads.urls.get(up!)!;
  mail.drafts.write(id, { html: `<img src="mail-file:${up}">` });
  await until(() => !mail.uploads.of(id).length && !mail.drafts.unsent());
  const back = mail.drafts.drop(id);
  expect(gone).not.toHaveBeenCalled();
  back();
  expect([mail.uploads.urls.get(up!), gone.mock.calls.length]).toEqual([url, 0]);
  mail.drafts.drop(id);
  await mail.drafts.dropNow();
  await until(() => gone.mock.calls.some(([one]) => one === url));
  expect(mail.uploads.urls.size).toBe(0);
});

// ── Whose a thread is ───────────────────────────────────────────
test('a colleague’s press moves a thread between the lists by itself, and who is given something is told once', async () => {
  const MINE: Query = { where: 'mine' }, NOBODY: Query = { where: 'nobody' }, one = await it.open(), { mail } = one, given: [string, string[]][] = [];
  mail.onGiven = (by, threads) => given.push([by, threads]);
  mail.look([MINE, NOBODY]);
  await until(() => mail.book.list(MINE).read && mail.book.list(NOBODY).read);
  const free = mail.book.total(NOBODY).count, ids = (q: Query) => mail.book.rows(q).map((row) => row.id);
  expect([ids(MINE), ids(NOBODY).includes('lead'), ids(NOBODY).includes('proof')]).toEqual([[], true, false]);
  it.server.turn('gives', 'tomas', ['lead', 'po'], 'ines'); it.server.turn('gives', 'tomas', ['fennel'], 'hanne');
  await until(() => ids(MINE).length === 2);
  expect([given, mail.book.total(MINE).count, mail.book.total(NOBODY).count]).toEqual([[['tomas', ['lead', 'po']]], 2, free - 3]);
  // The press of this person counts before the server has answered.
  const hold = it.hold(/^POST \/api\/actions$/);
  mail.act(['lead'], { do: 'own', person: 'bea' });
  expect([ids(MINE), mail.book.row('lead')!.owner]).toEqual([['po'], 'bea']);
  await until(() => hold.held);
  it.server.turn('gives', 'hanne', ['lead'], null);
  hold.go();
  // The later one counts, and here that is the colleague's.
  await until(() => mail.book.row('lead')!.owner === null);
  expect(ids(NOBODY)).toContain('lead');
});

test('a mailbox that is shared now, or not any more, stands in other lists at once', async () => {
  const NOBODY: Query = { where: 'nobody' }, one = await it.open(), { mail } = one;
  mail.look([NOBODY]);
  await until(() => mail.book.list(NOBODY).read);
  expect(mail.book.rows(NOBODY).some((row) => row.mailbox === 'ines')).toBe(false);
  it.server.turn('shareWith', 'ines', 'jonas', 'reply');
  await until(() => mail.book.list(NOBODY).read && mail.book.rows(NOBODY).some((row) => row.id === 'proof'));
  it.server.turn('shareWith', 'ines', 'jonas', null);
  await until(() => mail.book.list(NOBODY).read && !mail.book.rows(NOBODY).some((row) => row.mailbox === 'ines'));
  expect(mail.book.rows(NOBODY).some((row) => row.id === 'lead')).toBe(true);
});
