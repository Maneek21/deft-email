/** What a person wrote and pressed stays, whatever the browser does with its store, whoever else signs in here, and however long it takes. */
import { IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Mail } from './mail.ts';
import { SESSION, type Session } from './session.ts';
import { Browser, file, inside, settle, texts, until, write, type Tab } from './stand-in/browser.ts';

const DAY = 86_400_000;
let it: Browser;
beforeEach(() => { it = new Browser(); });
afterEach(() => { vi.restoreAllMocks(); it.close(); });

const plans = () => it.server.draftList().filter((one) => one.subject === 'Plan');
const session = () => JSON.parse(it.kept.get(SESSION) ?? 'null') as Session | null;
/** From now on nothing goes into these parts of the store, as with a disk that is full. */
function full(...stores: string[]): () => void {
  const real = IDBObjectStore.prototype.put, one = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (stores.includes(this.name)) throw new DOMException('no room', 'QuotaExceededError');
    return real.apply(this, args);
  });
  return () => one.mockRestore();
}
async function signIn({ mail }: Tab): Promise<void> {
  const url = new URL(await mail.signIn('page'));
  expect(await mail.finish(url.searchParams.get('code')!, url.searchParams.get('state')!)).toBe(true);
  void mail.enter();
}
/** Nothing of the mail is on the screen or in memory. */
const nothing = (mail: Mail) => expect([mail.book.base.size, mail.book.lists.size, mail.threads.size, mail.outgoing.size, mail.defty.size, mail.notes.size, mail.links.size, mail.drafts.list().length]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

// ── A store that does not take it ───────────────────────────────
test('a browser that gives no place at all: the person signs in and stays signed in until the page is closed', async () => {
  const no = () => { throw new DOMException('not here', 'SecurityError'); }, storage = { getItem: no, setItem: no, removeItem: no } as unknown as Storage;
  for (const place of [storage, null]) {
    const tab = it.page({ storage: place, second: place, indexedDB: null });
    await tab.mail.enter();
    expect(tab.mail.phase).toBe('signed-out');
    await signIn(tab);
    await until(() => tab.mail.phase === 'in' && tab.mail.me);
    const id = write(tab);
    await until(() => tab.mail.drafts.state(id) === 'saved');
    expect(await tab.mail.send(id)).toMatchObject({ subject: 'Plan' });
    expect(tab.mail.kept()).not.toBeNull();
    it.kill(tab);
  }
});
test('a place that is only full for the session: this tab alone keeps it', () => {
  const place = (full: boolean) => { const all = new Map<string, string>(); return { all, getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => { if (full) throw new DOMException('no room', 'QuotaExceededError'); all.set(key, value); }, removeItem: (key: string) => void all.delete(key) }; };
  const first = place(true), second = place(false), { mail } = it.page({ storage: first as unknown as Storage, second: second as unknown as Storage });
  // An older one lies there, of a session that is over.
  first.all.set(SESSION, JSON.stringify({ session: 'old', until: it.clock + DAY, who: null, name: '' }));
  mail.keeper.begin('new', it.clock + 30 * DAY, it.clock, null, '', null);
  expect([mail.kept()!.session, first.all.get(SESSION), JSON.parse(second.all.get(SESSION)!).session]).toEqual(['new', undefined, 'new']);
});
test('words, presses and files that the store does not take: they stay in memory, are counted for every tab, and go in as soon as there is room', async () => {
  const one = await it.open(), two = await it.open();
  await it.offline();
  const room = full('writing', 'waiting', 'files'), id = write(one);
  one.mail.uploads.add(id, [file('plan.pdf')]);
  one.mail.act(['po'], { do: 'star', star: true });
  await until(() => one.mail.atRisk() === 3);
  // The draft with its file is one, the press is another.
  await until(async () => (await two.mail.unsentAll()).drafts >= 1);
  expect([texts(one), one.mail.uploads.of(id).length, one.mail.waiting.length, (await it.store(two)).writing.filter((x) => x.unsaved).length]).toEqual([['Here it is.'], 1, 1, 0]);
  room();
  await until(() => one.mail.atRisk() === 0);
  const three = await it.reload(one);
  expect([texts(three), three.mail.uploads.of(id).map((x) => x.name), three.mail.waiting.map((x) => x.what.is)]).toEqual([['Here it is.'], ['plan.pdf'], ['act']]);
});
test('when the disk is full, the copy of the mail makes room for what was written', async () => {
  const one = await it.open();
  await until(async () => { const db = inside(one.mail).copy!; return (await db.thread('po')) !== null; });
  await it.offline();
  const put = IDBObjectStore.prototype.put, clear = IDBObjectStore.prototype.clear;
  let room = false;
  vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (this: IDBObjectStore) { if (this.name === 'threads') room = true; return clear.call(this); });
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) { if (!room) throw new DOMException('no room', 'QuotaExceededError'); return put.apply(this, args); });
  write(one);
  await until(async () => (await it.store(one)).writing.some((x) => x.unsaved));
  expect([one.mail.atRisk(), await inside(one.mail).copy!.thread('po')]).toEqual([0, null]);
});
test('a mail never goes without a file that it should have', async () => {
  const one = await it.open(), id = write(one);
  await until(() => plans().length);
  await it.offline();
  full('files');
  one.mail.uploads.add(id, [file('plan.pdf')]);
  void one.mail.send(id);
  await until(async () => (await inside(one.mail).copy!.unsent())!.presses.length === 1);
  // The tab dies, and its file with it. What it pressed is in the store.
  it.kill(one);
  const two = it.page();
  void two.mail.enter();
  await until(() => two.mail.waiting.length === 1);
  await it.offline(false);
  await until(() => two.said.length);
  expect([two.said[0]!.text, it.asked(/\/send$/).length, texts(two)]).toEqual(['Not sent. plan.pdf is not in it any more.', 0, ['Here it is.']]);
});
test('two tabs that press in the same moment make two numbers', async () => {
  const one = await it.open(), two = await it.open();
  await it.offline();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  one.mail.act(['po'], { do: 'star', star: true });
  two.mail.act(['po'], { do: 'read', read: true });
  await until(async () => (await inside(one.mail).copy!.unsent())!.presses.length === 2);
  await it.offline(false);
  await until(() => !one.mail.waiting.length && !two.mail.waiting.length);
  await until(async () => (await inside(one.mail).copy!.unsent())!.presses.length === 0);
  expect(it.asked(/^POST \/api\/actions$/).map((x) => (x.body as { do: string }).do).sort()).toEqual(['read', 'star']);
});

// ── Whose session it is ─────────────────────────────────────────
test('another tab signs in somebody else: this one shows nothing any more and leaves the other session alone', async () => {
  const one = await it.open(), late = it.hold(/^PATCH \/api\/settings$|^GET \/api\/threads/);
  await until(() => one.mail.threads.size || one.mail.book.base.size);
  const id = write(one);
  await until(() => plans().length === 1);
  await it.offline(); one.mail.drafts.write(id, { html: '<div>Only here.</div>' });
  await until(async () => (await it.store(one)).writing.some((x) => x.unsaved));
  it.server.offline = false;
  void one.mail.setting({ undoSeconds: 30 });
  await settle();
  it.server.turn('signInAs', 'tomas');
  const two = it.page();
  await signIn(two);
  await until(() => one.mail.phase === 'signed-out' && two.mail.phase === 'in');
  nothing(one.mail);
  expect(one.mail.out.problem?.text).toMatch(/Somebody else/);
  late.go();
  await settle();
  // What was asked before is not shown, and not written into anybody's store.
  nothing(one.mail);
  expect([one.mail.me, session()!.name, two.mail.me!.person.name]).toEqual([null, 'Tomás Rey', 'Tomás Rey']);
  // Neither a late no nor a sign-out of the old tab touches the session of the other person.
  one.mail.outElsewhere(); await one.mail.signOut();
  expect([session()!.name, two.mail.phase]).toEqual(['Tomás Rey', 'in']);
  // And what was written waits in the first one's own store.
  const [mine] = (await it.indexedDB!.databases()).filter((x) => x.name!.includes('ines'));
  expect(mine).toBeDefined();
});
test('the same person signs in anew in another tab: this one goes on with that session', async () => {
  const one = await it.open(), two = it.page();
  await two.mail.enter();
  await signIn(two);
  await until(() => two.mail.phase === 'in' && two.mail.me && one.mail.phase === 'in');
  await until(() => one.mail.session!.session === two.mail.session!.session);
  const id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  expect(one.mail.kept()!.session).toBe(two.mail.session!.session);
});
test('every way the server says that a session is over locks what is here', async () => {
  for (const [why, code] of [['ended', 'sign-in'], ['grant', 'sign-in-again']] as const) {
    it.close(); it = new Browser();
    const one = await it.open();
    await it.offline(); write(one);
    await until(async () => (await it.store(one)).writing.some((x) => x.unsaved));
    it.server.turn('signOutAll', why);
    const answer = await (it.server.offline = false, it.server.fetch('/api/me', { headers: { authorization: 'Bearer stand-in' } }));
    expect([answer.status, ((await answer.json()) as { error: { code: string } }).error.code]).toEqual([401, code]);
    await until(() => one.mail.phase === 'signed-out');
    expect(one.mail.out).toMatchObject({ why: 'ended', locked: { name: 'Ines Marlow' } });
    await until(() => one.mail.out.locked!.unsent === 1);
    nothing(one.mail);
  }
});
test('answers that come after signing out change and say nothing', async () => {
  const one = await it.open(), late = it.hold(/settings|outgoing\/|\/api\/search|\/api\/me$/);
  void one.mail.setting({ undoSeconds: 30 });
  let more: unknown = 'no answer';
  void one.mail.call('threads', { in: { q: 'where:inbox' } } as never).then((x) => { more = x; }, () => {});
  one.mail.network(true);
  await until(() => late.held >= 2);
  it.server.turn('signOutAll', 'ended');
  await until(() => one.mail.phase === 'signed-out');
  late.go();
  await settle();
  nothing(one.mail);
  expect([one.mail.phase, one.mail.me, one.said, more]).toEqual(['signed-out', null, [], 'no answer']);
});
test('texts that were read or being kept when the person signed out do not come back into memory', async () => {
  const one = await it.open(), { copy } = inside(one.mail), slow: (() => void)[] = [];
  const keep = copy!.keepThreads.bind(copy), read = copy!.thread.bind(copy);
  copy!.keepThreads = async (...all) => { await keep(...all); await new Promise<void>((go) => { slow.push(go); }); };
  copy!.thread = async (id) => { const text = await read(id); await new Promise<void>((go) => { slow.push(go); }); return text; };
  it.server.turn('arrive');
  one.mail.threads.clear();
  void one.mail.open('po');
  await until(() => slow.length >= 2);
  it.server.turn('signOutAll', 'ended');
  await until(() => one.mail.phase === 'signed-out');
  slow.forEach((go) => go());
  await settle();
  nothing(one.mail);
});
test('signing out counts what no tab has brought to the server, each thing once', async () => {
  const one = await it.open(), two = await it.open();
  await it.offline();
  write(one); write(two, { subject: 'Bill' });
  one.mail.act(['po'], { do: 'star', star: true });
  await until(async () => (await it.store(one)).writing.filter((x) => x.unsaved).length === 2);
  await until(async () => (await inside(one.mail).copy!.unsent())!.presses.length === 1);
  // This tab has no words of its own, and one that was closed has left some.
  const three = it.page();
  void three.mail.enter();
  await until(() => three.mail.phase === 'in');
  it.kill(two);
  expect(await three.mail.unsentAll()).toEqual({ drafts: 2, presses: 1 });
  expect(await one.mail.unsentAll()).toEqual({ drafts: 2, presses: 1 });
});

// ── A long time ─────────────────────────────────────────────────
test('after 30 days without the server an open page shows nothing of the mail, and keeps what was written until it is back', async () => {
  const one = await it.open(), id = write(one);
  await until(() => plans().length === 1);
  await one.mail.look([{ where: 'inbox', group: 'needs' }]);
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>Not sent yet.</div>' });
  await until(async () => (await it.store(one)).writing.some((x) => x.unsaved));
  let forgot = 0;
  one.mail.onForget(() => { forgot++; });
  it.clock += 31 * DAY;
  one.mail.checkAge();
  expect([one.mail.phase, one.mail.tooOld, forgot]).toEqual(['asking', true, 1]);
  nothing(one.mail);
  // Neither does the next one that is opened, nor the store.
  await until(async () => (await inside(one.mail).copy!.thread('po')) === null);
  const two = it.page();
  void two.mail.enter();
  await settle();
  nothing(two.mail);
  it.server.offline = false;
  await until(() => one.mail.phase === 'in' && one.mail.me && !one.mail.drafts.unsent());
  expect([texts(one), plans().map((x) => x.html)]).toEqual([['Not sent yet.'], ['<div>Not sent yet.</div>']]);
});
test('a clock that is wrong by weeks keeps nobody from signing in, or from staying signed in', async () => {
  for (const wrong of [-90, -3, 3, 45, 400]) {
    it.close(); it = new Browser(); it.kept.clear();
    const tab = it.page({ now: () => it.clock + wrong * DAY });
    await tab.mail.enter();
    await signIn(tab);
    await until(() => tab.mail.phase === 'in' && tab.mail.me);
    expect(tab.mail.kept()!.until - (it.clock + wrong * DAY)).toBeGreaterThan(20 * DAY);
    expect(tab.mail.kept()!.until - (it.clock + wrong * DAY)).toBeLessThan(400 * DAY);
  }
});
