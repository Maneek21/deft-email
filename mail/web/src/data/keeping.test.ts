/** What a person wrote and pressed stays, whatever the browser does with its store, whoever else signs in here, and however long it takes. */
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { answer, Copy, nameOf } from './copy.ts';
import type { Mail } from './mail.ts';
import { LOCKED, NOTES, SESSION, type Session } from './session.ts';
import { Browser, file, inside, settle, texts, until, write, type Tab } from './stand-in/browser.ts';
import { addFiles } from './upload.ts';
import { tryAgainFor } from '../deft/drafts.ts';
import { heard, noting } from '../deft/notes.ts';
import { found } from './reading.ts';

const DAY = 86_400_000, WORDS = 'deft-email:words';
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
  const url = new URL(await mail.signIn());
  expect(await mail.finish(url.searchParams.get('code')!, url.searchParams.get('state')!)).toBe(true);
  void mail.enter();
}
/** Nothing of the mail is on the screen or in memory. */
const nothing = (mail: Mail) => expect([mail.book.base.size, mail.book.lists.size, mail.threads.size, mail.outgoing.size, mail.notes.size, mail.links.size, mail.drafts.list().length]).toEqual([0, 0, 0, 0, 0, 0, 0]);

// ── A store of an earlier page ──────────────────────────────────
test('texts that an earlier page has kept come again, because they do not say what a new one asks of them, and what the person wrote stays', async () => {
  const factory = new IDBFactory(), who = { deft: 'https://deft.example', workspace: 'w', person: 'p' }, ask = factory.open(nameOf(who), 3);
  ask.onupgradeneeded = () => {
    for (const [name, key] of [['rows', 'id'], ['threads', 'id'], ['pictures', 'key'], ['waiting', 'n'], ['writing', 'id'], ['files', 'id']] as const) ask.result.createObjectStore(name, { keyPath: key });
    ask.transaction!.objectStore('pictures').createIndex('thread', 'thread'); ask.transaction!.objectStore('writing').createIndex('key', 'key');
    const about = ask.result.createObjectStore('about');
    about.put({ t1: 4 }, 'texts'); about.put(7, 'event');
    for (const [name, one] of [['threads', { id: 't1' }], ['pictures', { key: 'x', thread: 't1' }], ['rows', { id: 't1' }], ['writing', { id: 'd1', key: 'k' }], ['waiting', { n: 1 }]] as const) ask.transaction!.objectStore(name).put(one);
  };
  (await answer(ask)).close();
  const copy = await Copy.open(who, factory), all = ['about', 'rows', 'threads', 'pictures', 'waiting', 'writing', 'files'] as const;
  const there = await copy.in(all, 'readonly', async (store) => Object.fromEntries(await Promise.all(all.map(async (name) => [name, (await answer(store(name).getAllKeys())).map(String)] as const))));
  expect(there).toEqual({ about: ['event'], rows: ['t1'], threads: [], pictures: [], waiting: ['1'], writing: ['d1'], files: [] });
  copy.close();
});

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
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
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
test('a press that is taken back before it left is not counted as something that could get lost', async () => {
  const one = await it.open();
  await it.offline();
  const room = full('waiting'), done = one.mail.act(['po'], { do: 'star', star: true })!;
  await until(() => one.mail.atRisk() === 1);
  done.undo();
  await until(() => one.mail.atRisk() === 0);
  expect(one.mail.waiting).toEqual([]);
  room();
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
  const one = await it.open(), late = it.hold(/settings|\/api\/threads\?|\/api\/me$/);
  void one.mail.setting({ undoSeconds: 30 });
  let more: unknown = 'no answer';
  void one.mail.call('threads', { in: { where: 'archive', limit: 5 } }).then((x) => { more = x; });
  one.mail.network(true);
  await until(() => late.held >= 3);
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
  expect(await three.mail.unsentAll()).toEqual({ drafts: 2, presses: 1, open: 0, forms: 0 });
  expect(await one.mail.unsentAll()).toEqual({ drafts: 2, presses: 1, open: 0, forms: 0 });
});
/** A task from a card, as the page gives it. */
const give = ({ mail }: Tab, title: string, key: string) => mail.make({ name: 'makeTask', at: { id: 'proof' }, in: { key: key as ReturnType<typeof crypto.randomUUID>, title, text: '', project: 'studio', who: null, due: null } }, 'proof', { kind: 'task', kept: { key, title, who: '', due: '', project: 'studio', text: '', quote: false, found: [] } });
/** What stands above the mail: its title, whether it is certain that it was not saved, why, and whether it is a press of its own by now. */
const stands = ({ mail }: Tab, key: string) => mail.unsure.map((x) => (x.what.is === 'ask' && x.what.card ? [x.what.card.kept.title, x.open!.no, x.open!.text, x.what.card.kept.key !== key && x.what.card.kept.key === (x.what.ask.in as { key: string }).key] : null));
const keyOf = ({ mail }: Tab) => { const { what } = mail.unsure[0]!; return what.is === 'ask' ? what.card!.kept.key : ''; };
const inDeft = () => (it.server as unknown as { links: { thread: string; title: string }[] }).links.filter((x) => x.thread === 'proof').map((x) => x.title);
test('the same card in two windows: what was typed in the slower one is not in Deft, stands above the mail, also after a reload, and can be saved as well', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID();
  await one.mail.open('proof'); await two.mail.open('proof');
  expect(await give(one, 'Ask the mill', key)).toMatchObject({ is: 'made', link: { title: 'Ask the mill' } });
  // Pressed twice with the same words it is one thing, and nothing is left to say.
  expect(((await give(two, 'Ask the mill', key)) as { link: { earlier?: boolean } }).link.earlier).toBeUndefined();
  expect(two.mail.unsure).toEqual([]);
  expect(await give(two, 'Ask the mill about the grey', key)).toMatchObject({ is: 'made', link: { title: 'Ask the mill', earlier: true } });
  expect(stands(two, key)).toEqual([['Ask the mill about the grey', true, 'An earlier one is there already, without what you typed here.', true]]);
  await until(async () => (await it.waits(two)).length === 1);
  it.kill(two);
  const three = await it.open();
  await until(() => three.mail.unsure.length === 1);
  expect(stands(three, key)[0]![0]).toBe('Ask the mill about the grey');
  expect(await give(three, 'Ask the mill about the grey', keyOf(three))).toMatchObject({ is: 'made', link: { title: 'Ask the mill about the grey' } });
  expect(inDeft()).toEqual(['Ask the mill', 'Ask the mill about the grey']);
});
test('Deft refuses a card in one window and takes the same card with other words from another one: what was typed in the first one stays, until somebody who saw it has seen to it', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID();
  await one.mail.open('proof'); await two.mail.open('proof');
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  expect(await give(one, 'Ask the mill about the grey', key)).toEqual({ is: 'not' });
  expect(stands(one, key)).toEqual([['Ask the mill about the grey', true, 'This project is closed.', false]]);
  await until(async () => (await it.waits(one)).length === 1);
  expect(await give(two, 'Ask the mill', key)).toMatchObject({ is: 'made', link: { title: 'Ask the mill' } });
  await until(() => stands(one, key)[0]?.[3]);
  expect(stands(one, key)).toEqual([['Ask the mill about the grey', true, EARLIER, true]]);
  await until(async () => { const [row, ...more] = await it.waits(one); return more.length === 0 && row?.what.is === 'ask' && (row.what.ask.in as { key: string }).key === keyOf(one); });
  // A window that has read it since sees to it: then it is over in the first one too.
  const three = await it.open(), now = keyOf(one);
  await until(() => three.mail.unsure.length === 1);
  three.mail.settled(three.mail.unsure[0]!);
  expect(await give(three, 'Ask the mill about the grey, please', now)).toMatchObject({ is: 'made' });
  await until(() => one.mail.unsure.length === 0);
  await settle();
  expect([one.mail.unsure, await it.waits(one), inDeft()]).toEqual([[], [], ['Ask the mill', 'Ask the mill about the grey, please']]);
});
test('the thing of another window can be there before Deft has said no here: what was typed here stays all the same, with its key, for only the server knows with which words it is there', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID();
  await one.mail.open('proof'); await two.mail.open('proof');
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  const late = it.hold(/\/task$/), first = give(one, 'Ask the mill about the grey', key);
  await until(() => late.held === 1);
  const other = give(two, 'Ask the mill', key);
  await until(() => one.mail.came.some((x) => x.link?.key === key));
  late.go();
  expect([await first, await other]).toMatchObject([{ is: 'not' }, { is: 'made' }]);
  expect(stands(one, key)).toEqual([['Ask the mill about the grey', true, 'One from another window is there already. What you typed here can be missing in it.', false]]);
  expect(one.mail.waiting).toEqual([]);
  // One row, and it is gone when they leave it.
  await until(async () => (await it.waits(one)).length === 1);
  await settle();
  expect((await it.waits(one)).map((x) => x.open?.no)).toEqual([true]);
  one.mail.settled(one.mail.unsure[0]!);
  await until(async () => (await it.waits(one)).length === 0);
});
test('a refusal after an answer that was lost is a refusal too: what was typed stays when another window saves the same card', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID();
  await one.mail.open('proof'); await two.mail.open('proof');
  // The first try did not get through, and the second one hears no.
  const real = it.server.fetch, answers = [['broken', 502], ['deft-said-no', 409]] as const;
  let n = 0;
  it.server.fetch = async (url, init) => { const answer = /\/task$/.test(String(url)) ? answers[n++] : undefined; return answer ? Response.json({ error: { code: answer[0], text: 'No.', fix: null } }, { status: answer[1] }) : real(url, init); };
  expect(await give(one, 'Ask the mill about the grey', key)).toEqual({ is: 'not' });
  expect(await give(two, 'Ask the mill', key)).toMatchObject({ is: 'made' });
  await until(() => stands(one, key)[0]?.[3]);
  expect(stands(one, key)[0]![0]).toBe('Ask the mill about the grey');
  await until(async () => { const all = await it.waits(one); return all.length === 1 && all[0]!.open?.text === EARLIER; });
});
/** Nobody knows what became of the next press for Deft, and it has made nothing. */
const loseNext = () => { it.server.loseDeft = 'not made'; };
const EARLIER = 'An earlier one is there already, without what you typed here.';
test('nobody knows what became of a card, and the same card is saved in another window with other words: what was typed stays, once, also when two windows hold its line', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID(), text = 'Ask the mill about the grey';
  await one.mail.open('proof'); await two.mail.open('proof');
  loseNext();
  expect(await give(one, text, key)).toEqual({ is: 'open' });
  await until(async () => (await it.waits(one)).length === 1);
  const three = await it.open(), all = () => [...stands(one, key), ...stands(three, key)];
  await until(() => three.mail.unsure.length === 1);
  expect(await give(two, 'Ask the mill', key)).toMatchObject({ is: 'made', link: { title: 'Ask the mill' } });
  await until(() => all().length === 1 && all()[0]![3]);
  await settle();
  expect([all(), (await it.waits(one)).length, one.mail.waiting, three.mail.waiting]).toEqual([[[text, true, EARLIER, true]], 1, [], []]);
});
test('nobody knows what became of a card, and it turns out to be there with these very words: then nothing is left to say', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID();
  await one.mail.open('proof'); await two.mail.open('proof');
  loseNext();
  expect(await give(one, 'Ask the mill', key)).toEqual({ is: 'open' });
  expect(await give(two, 'Ask the mill', key)).toMatchObject({ is: 'made' });
  await until(() => !one.mail.unsure.length && !one.mail.waiting.length);
  await settle();
  expect([one.mail.unsure, await it.waits(one), inDeft(), one.said]).toEqual([[], [], ['Ask the mill'], []]);
});
test('the thing of another window is there before this one hears that nobody knows what became of its own card: the words of this one stay', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID(), real = it.server.fetch;
  await one.mail.open('proof'); await two.mail.open('proof');
  let asked = 0;
  it.server.fetch = async (url, init) => {
    if (!/\/task$/.test(String(url)) || asked++) return real(url, init);
    await until(() => one.mail.came.some((x) => x.link?.key === key));
    return Response.json({ error: { code: 'not-known', text: 'Nobody can say.', fix: null } }, { status: 409 });
  };
  const mine = give(one, 'Ask the mill about the grey', key);
  await until(() => asked === 1);
  expect(await give(two, 'Ask the mill', key)).toMatchObject({ is: 'made' });
  expect(await mine).toMatchObject({ is: 'made', link: { title: 'Ask the mill', earlier: true } });
  expect(stands(one, key)).toEqual([['Ask the mill about the grey', true, EARLIER, true]]);
  await until(async () => (await it.waits(one)).length === 1);
});
test('the permission goes before it is known whether the thing that is there has these words: nobody says that it was not saved', async () => {
  const one = await it.open(), key = crypto.randomUUID(), real = it.server.fetch, answers = [['not-known', 409], ['needs-events', 403]] as const;
  await one.mail.open('proof');
  let asked = 0;
  it.server.fetch = async (url, init) => {
    if (!/\/task$/.test(String(url)) || asked >= 2) return real(url, init);
    const [code, status] = answers[asked++]!;
    // It is made, and the news of it is quicker than the answer.
    if (asked === 1) { await real(url, init); await until(() => one.mail.came.some((x) => x.link?.key === key)); }
    return Response.json({ error: { code, text: 'No.', fix: null } }, { status });
  };
  expect(await give(one, 'Ask the mill', key)).toEqual({ is: 'open' });
  expect([asked, one.mail.unsure.map((x) => x.open!.no ?? false), inDeft()]).toEqual([2, [false], ['Ask the mill']]);
  // With the permission the same once more finds it, and nothing is made twice.
  expect(await tryAgainFor(one.mail, one.mail.unsure[0]!)).toMatchObject({ is: 'made' });
  expect([one.mail.unsure, inDeft()]).toEqual([[], ['Ask the mill']]);
});
test('what was pressed in a window that is closed before it left goes out from one that stays open, and what it could not save stands there', async () => {
  const one = await it.open(), stuck = await it.open({ fetch: (url, init) => (/\/(notes|send|act)$/.test(String(url)) && init?.method === 'POST' ? new Promise(() => {}) : it.server.fetch(url, init)) }), key = crypto.randomUUID();
  await one.mail.open('proof'); await stuck.mail.open('proof');
  const draft = write(stuck);
  await until(() => !stuck.mail.drafts.all.get(draft)?.unsaved);
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  expect(await give(stuck, 'Ask the mill', key)).toEqual({ is: 'not' });
  void stuck.mail.later({ name: 'addNote', at: { id: 'proof' }, in: { key: crypto.randomUUID(), text: 'He pays late.', mentions: [], shared: false } }, 'proof');
  void stuck.mail.send(draft);
  await until(async () => (await it.waits(one)).length === 3);
  await settle();
  // It is seen to by its own window for as long as that one is open.
  expect([one.mail.waiting, one.mail.unsure]).toEqual([[], []]);
  it.kill(stuck);
  await until(() => one.mail.unsure.length === 1 && it.asked(/POST .*\/notes$/).length === 1 && it.asked(/\/send$/).length === 1);
  await until(() => !one.mail.waiting.length);
  expect([stands(one, key)[0]![0], (it.asked(/POST .*\/notes$/)[0]!.body as { text: string }).text, one.said]).toEqual(['Ask the mill', 'He pays late.', []]);
  await settle();
  expect([it.asked(/POST .*\/notes$/).length, it.asked(/\/send$/).length, (await it.waits(one)).length]).toEqual([1, 1, 1]);
});
test('and so does what a window has left that was opened long after the last look, or that came and went between two looks', async () => {
  const one = await it.open();
  await one.mail.open('proof');
  // It has looked, and nobody else was there.
  await settle(); await settle();
  const note = (tab: typeof one, text: string) => void tab.mail.later({ name: 'addNote', at: { id: 'proof' }, in: { key: crypto.randomUUID(), text, mentions: [], shared: false } }, 'proof');
  const stuck = () => it.open({ fetch: (url, init) => (/\/notes$/.test(String(url)) && init?.method === 'POST' ? new Promise(() => {}) : it.server.fetch(url, init)) }), said = () => it.asked(/POST .*\/notes$/).map((x) => (x.body as { text: string }).text);
  const two = await stuck();
  await two.mail.open('proof');
  note(two, 'He pays late.');
  await until(async () => (await it.waits(one)).length === 1);
  await settle();
  it.kill(two);
  await until(() => said().length === 1);
  const three = await stuck();
  await three.mail.open('proof');
  note(three, 'She pays early.');
  await until(async () => (await it.waits(one)).length === 1);
  it.kill(three);
  await until(() => said().length === 2 && !one.mail.waiting.length);
  expect(said()).toEqual(['He pays late.', 'She pays early.']);
});
test('a line of a closed window about something that this one knows to be in Deft is seen to at once', async () => {
  const one = await it.open(), key = crypto.randomUUID();
  await one.mail.open('proof');
  expect(await give(one, 'Ask the mill', key)).toMatchObject({ is: 'made' });
  // The other one never gets a clear answer.
  const two = await it.open({ fetch: async (url, init) => (/\/task$/.test(String(url)) ? Response.json({ error: { code: 'not-known', text: 'Nobody can say.', fix: null } }, { status: 409 }) : it.server.fetch(url, init)) });
  await two.mail.open('proof');
  expect(await give(two, 'Ask the mill', key)).toEqual({ is: 'open' });
  await until(async () => (await it.waits(one)).length === 1);
  it.kill(two);
  await until(async () => (await it.waits(one)).length === 0);
  await settle();
  expect([one.mail.unsure, one.mail.waiting, inDeft()]).toEqual([[], [], ['Ask the mill']]);
});
test('a line that two windows show is tried again in one of them, which is closed before it has left: the other one takes it over, once', async () => {
  const one = await it.open(), key = crypto.randomUUID();
  await one.mail.open('proof');
  loseNext();
  expect(await give(one, 'Ask the mill', key)).toEqual({ is: 'open' });
  await until(async () => (await it.waits(one)).length === 1);
  const two = await it.open({ fetch: (url, init) => (/\/task$/.test(String(url)) ? new Promise(() => {}) : it.server.fetch(url, init)) });
  await until(() => two.mail.unsure.length === 1);
  void tryAgainFor(two.mail, two.mail.unsure[0]!);
  await until(async () => { const [row, ...more] = await it.waits(one); return more.length === 0 && row && !row.open; });
  await settle();
  // While that window is there it is its own press.
  expect([one.mail.unsure.length, one.mail.waiting, inDeft()]).toEqual([1, [], []]);
  it.kill(two);
  await until(async () => inDeft().length === 1 && !one.mail.unsure.length && !one.mail.waiting.length && (await it.waits(one)).length === 0);
  await settle();
  expect([one.mail.unsure, one.mail.waiting, inDeft()]).toEqual([[], [], ['Ask the mill']]);
});
test('a refused card that two windows show is refused once more in one and then saved in the other one with the very same words: nothing is left to say', async () => {
  const one = await it.open(), key = crypto.randomUUID(), text = 'Ask the mill';
  await one.mail.open('proof');
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  expect(await give(one, text, key)).toEqual({ is: 'not' });
  await until(async () => (await it.waits(one)).length === 1);
  const two = await it.open();
  await two.mail.open('proof');
  await until(() => two.mail.unsure.length === 1);
  it.clock += 1000;
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  expect(await give(one, text, key)).toEqual({ is: 'not' });
  expect(await give(two, text, key)).toMatchObject({ is: 'made' });
  await until(async () => !one.mail.unsure.length && !two.mail.unsure.length && (await it.waits(one)).length === 0);
  await settle();
  expect([one.mail.unsure, one.mail.waiting, two.mail.unsure, inDeft()]).toEqual([[], [], [], [text]]);
});
test.each(['stays open', 'is closed'])('a refused line that two windows show is saved again in one, which hears no clear answer and %s: the other one no longer says that it was not saved', async (then) => {
  const one = await it.open(), key = crypto.randomUUID(), text = 'Ask the mill';
  await one.mail.open('proof');
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  expect(await give(one, text, key)).toEqual({ is: 'not' });
  await until(async () => (await it.waits(one)).length === 1);
  const two = await it.open({ fetch: async (url, init) => (/\/task$/.test(String(url)) ? Response.json({ error: { code: 'not-known', text: 'Nobody can say.', fix: null } }, { status: 409 }) : it.server.fetch(url, init)) });
  await two.mail.open('proof');
  await until(() => two.mail.unsure.length === 1);
  const line = two.mail.unsure[0]!, again = give(two, text, key);
  two.mail.settled(line);
  expect(await again).toEqual({ is: 'open' });
  await until(async () => { const [row, ...more] = await it.waits(one); return more.length === 0 && row?.open && !row.open.no; });
  if (then === 'is closed') it.kill(two);
  await until(() => one.mail.unsure.length === 1 && !one.mail.unsure[0]!.open!.no);
  await settle();
  expect([one.mail.unsure.length, (await it.waits(one)).length]).toEqual([1, 1]);
});
test('nobody knows what became of a card, and the same card is refused in another window for want of the permission: that no makes nothing certain', async () => {
  const answers = (code: string, status: number) => ({ fetch: async (url: string | URL | Request, init?: RequestInit) => (/\/task$/.test(String(url)) ? Response.json({ error: { code, text: 'No.', fix: null } }, { status }) : it.server.fetch(url, init)) });
  const one = await it.open(answers('not-known', 409)), two = await it.open(answers('needs-events', 403)), key = crypto.randomUUID();
  await one.mail.open('proof'); await two.mail.open('proof');
  expect(await give(one, 'Ask the mill', key)).toEqual({ is: 'open' });
  it.clock += 1000;
  expect(await give(two, 'Ask the mill', key)).toEqual({ is: 'not' });
  await until(async () => (await it.waits(one)).length === 2);
  await settle(100);
  expect(one.mail.unsure.map((x) => x.open!.no)).toEqual([undefined]);
  it.kill(two);
  await settle(100);
  expect(one.mail.unsure.map((x) => x.open!.no)).toEqual([undefined]);
});
/** The answers of the server to every task from now on, or its own. */
const taskSays = () => { const real = it.server.fetch, now = { says: null as [string, number] | null, asked: 0 }; it.server.fetch = async (url, init) => { if (!/\/task$/.test(String(url))) return real(url, init); now.asked++; return now.says ? Response.json({ error: { code: now.says[0], text: 'No.', fix: null } }, { status: now.says[1] }) : real(url, init); }; return now; };
test('two open windows show the same line of which nobody knows, it is there, and the permission is missing: they do not go on asking because of each other', async () => {
  const one = await it.open(), key = crypto.randomUUID(), task = taskSays();
  await one.mail.open('proof');
  task.says = ['not-known', 409];
  expect(await give(one, 'Ask the mill', key)).toEqual({ is: 'open' });
  await until(async () => (await it.waits(one)).length === 1);
  task.says = ['needs-events', 403];
  const two = await it.open(), links = [{ key }] as Parameters<typeof found>[1];
  await until(() => two.mail.unsure.length === 1);
  // Both have heard that it is there, and the second one asks, as when its mail is opened.
  for (const { mail } of [one, two]) mail.came.push({ at: 0, link: links[0]! });
  found(two.mail, links);
  await settle(200);
  const { asked } = task;
  await settle(300);
  expect([task.asked, one.mail.unsure.map((x) => x.open!.no), two.mail.unsure.map((x) => x.open!.no)]).toEqual([asked, [undefined], [undefined]]);
});
test.each(['Deft has refused', 'nobody knows of'])('an event that %s is saved in another window after all: the line goes here too, also where the permission seems to be missing still', async (which) => {
  const one = await it.open(), key = crypto.randomUUID(), event = ({ mail }: Tab) => mail.make({ name: 'makeEvent', at: { id: 'proof' }, in: { key, title: 'Look at the proof', start: 1, end: 2, place: '' } }, 'proof', { kind: 'event', kept: { key, title: 'Look at the proof', start: '', end: '', place: '' } });
  await one.mail.open('proof');
  if (which === 'nobody knows of') loseNext(); else it.server.refuseNext = { text: 'Not without the permission.', fix: '', of: 'makeEvent' };
  expect(await event(one)).toEqual({ is: which === 'nobody knows of' ? 'open' : 'not' });
  await until(async () => (await it.waits(one)).length === 1);
  const two = await it.open();
  await two.mail.open('proof');
  await until(() => two.mail.unsure.length === 1 && two.mail.deft);
  two.mail.deft = { ...two.mail.deft!, eventsAsk: true };
  it.clock += 1000;
  const line = one.mail.unsure[0]!, again = event(one);
  one.mail.settled(line);
  expect(await again).toMatchObject({ is: 'made' });
  await until(() => two.mail.unsure.length === 0);
  await settle();
  expect([two.mail.waiting, await it.waits(two), inDeft()]).toEqual([[], [], ['Look at the proof']]);
});
test('a line of which nobody knows is tried again in a second window, and Deft says no to it: then the first one says so too', async () => {
  const one = await it.open(), task = taskSays();
  await one.mail.open('proof');
  task.says = ['not-known', 409];
  expect(await give(one, 'Ask the mill', crypto.randomUUID())).toEqual({ is: 'open' });
  await until(async () => (await it.waits(one)).length === 1);
  const two = await it.open();
  await until(() => two.mail.unsure.length === 1);
  task.says = ['deft-said-no', 409];
  expect(await tryAgainFor(two.mail, two.mail.unsure[0]!)).toEqual({ is: 'not' });
  await until(() => one.mail.unsure.length === 1 && one.mail.unsure[0]!.open!.no);
  one.mail.settled(one.mail.unsure[0]!);
  it.kill(two);
  await settle(100);
  expect([one.mail.unsure, await it.waits(one)]).toEqual([[], []]);
});
test('a card is saved in a window that shows that nobody knows of it already, and the permission is gone: that no makes nothing certain either', async () => {
  const one = await it.open(), key = crypto.randomUUID(), task = taskSays(), text = 'Ask the mill';
  await one.mail.open('proof');
  task.says = ['deft-said-no', 409];
  expect(await give(one, text, key)).toEqual({ is: 'not' });
  await until(async () => (await it.waits(one)).length === 1);
  const two = await it.open();
  await two.mail.open('proof');
  await until(() => two.mail.unsure.length === 1);
  task.says = ['not-known', 409];
  it.clock += 1000;
  const line = one.mail.unsure[0]!, again = give(one, text, key);
  one.mail.settled(line);
  expect(await again).toEqual({ is: 'open' });
  await until(() => two.mail.unsure.length === 1 && !two.mail.unsure[0]!.open!.no);
  task.says = ['needs-events', 403];
  it.clock += 1000;
  expect(await give(two, text, key)).toEqual({ is: 'open' });
  await settle(100);
  expect([one, two].map(({ mail }) => mail.unsure.map((x) => x.open!.no))).toEqual([[undefined], [undefined]]);
});
test('the permission is gone when the same card is saved in a second window: nobody says that it was not saved, and tried again nothing is made twice', async () => {
  let gone = true;
  const one = await it.open(), key = crypto.randomUUID(), two = await it.open({ fetch: async (url, init) => (gone && /\/task$/.test(String(url)) ? Response.json({ error: { code: 'needs-events', text: 'No.', fix: null } }, { status: 403 }) : it.server.fetch(url, init)) });
  await one.mail.open('proof'); await two.mail.open('proof');
  expect(await give(one, 'Ask the mill', key)).toMatchObject({ is: 'made' });
  await until(() => two.mail.came.some((x) => x.link?.key === key));
  expect(await give(two, 'Ask the mill', key)).toEqual({ is: 'open' });
  expect([two.mail.unsure.map((x) => x.open!.no), two.said]).toMatchObject([[undefined], [{ text: 'No.', needs: { for: 'events' } }]]);
  gone = false;
  expect(await tryAgainFor(two.mail, two.mail.unsure[0]!)).toMatchObject({ is: 'made' });
  await until(async () => (await it.waits(two)).length === 0);
  expect([two.mail.unsure, inDeft()]).toEqual([[], ['Ask the mill']]);
});
test('a refused line that is asked about by itself takes no number twice either: no words go when the clock was put back', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID(), refused = async (title: string, key: string) => { it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' }; expect(await give(one, title, key)).toEqual({ is: 'not' }); };
  await one.mail.open('proof'); await two.mail.open('proof');
  await refused('Order the tin', crypto.randomUUID());
  it.clock -= 60_000;
  await refused('Ask the mill about the grey', key);
  await until(async () => (await it.waits(one)).length === 2);
  expect(await give(two, 'Ask the mill', key)).toMatchObject({ is: 'made' });
  await until(() => one.mail.unsure.some((x) => x.open!.text === EARLIER));
  await settle();
  const titles = (all: { what: { is: string; card?: { kept: { title: string } } } }[]) => all.map((x) => x.what.card!.kept.title).sort();
  expect([titles(one.mail.unsure as never), titles(await it.waits(one) as never)]).toEqual([['Ask the mill about the grey', 'Order the tin'], ['Ask the mill about the grey', 'Order the tin']]);
});
test('a line that is tried again never takes its own number, also when the clock was put back: what was typed lies in the store until it is in Deft', async () => {
  const one = await it.open();
  await one.mail.open('proof');
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  for (const back of [0, 60_000]) {
    loseNext();
    expect(await give(one, `Ask the mill ${back}`, crypto.randomUUID())).toEqual({ is: 'open' });
    await until(async () => (await it.waits(one)).length === 1);
    const old = one.mail.unsure[0]!, late = it.hold(/\/task$/);
    it.clock -= back;
    const again = tryAgainFor(one.mail, old);
    await until(() => late.held === 1);
    expect((await it.waits(one)).map((x) => [x.open, x.n > old.n])).toEqual([[undefined, true]]);
    late.go();
    expect(await again).toMatchObject({ is: 'made' });
    await until(async () => (await it.waits(one)).length === 0);
  }
  expect(inDeft()).toEqual(['Ask the mill 0', 'Ask the mill 60000']);
});
test('what is typed for Deft is in this window alone until it lies in the store, and a line that is tried again never leaves the store without it', async () => {
  const one = await it.open(), key = crypto.randomUUID(), copy = inside(one.mail).copy!, { storing } = one.mail.uploads;
  await one.mail.open('proof');
  loseNext();
  const first = give(one, 'Ask the mill', key);
  expect(storing.size).toBe(1);
  expect(await first).toEqual({ is: 'open' });
  await until(() => storing.size === 0);
  const keep = vi.spyOn(copy, 'keepWaiting'), drop = vi.spyOn(copy, 'dropWaiting'), line = one.mail.unsure[0]!, again = tryAgainFor(one.mail, line);
  await until(() => keep.mock.calls.length === 1 && drop.mock.calls.length >= 1);
  expect([keep.mock.invocationCallOrder[0]! < drop.mock.invocationCallOrder[0]!, drop.mock.calls[0]]).toEqual([true, [line.n]]);
  expect(await again).toMatchObject({ is: 'made' });
  await until(async () => (await it.waits(one)).length === 0);
  expect([storing.size, one.mail.unsure, inDeft()]).toEqual([0, [], ['Ask the mill']]);
  keep.mockRestore(); drop.mockRestore();
});
test('a file on its way into the store is in this window alone, so somebody who leaves then is asked', async () => {
  const one = await it.open(), draft = write(one), { copy } = inside(one.mail), keep = copy!.keepFile.bind(copy);
  let go = () => {};
  const wait = new Promise<void>((done) => { go = done; }), late = vi.spyOn(copy!, 'keepFile').mockImplementation(async (one) => { await wait; return keep(one); });
  addFiles(one.mail.uploads, draft, [file('proof.pdf')]);
  expect([one.mail.uploads.storing.size, one.mail.atRisk()]).toEqual([1, 0]);
  go();
  await until(() => one.mail.uploads.storing.size === 0);
  late.mockRestore();
  expect(one.mail.atRisk()).toBe(0);
});
test('two windows hold the line of the same refused card when the thing of a third one comes: its words stay once', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID(), text = 'Ask the mill about the grey';
  await one.mail.open('proof'); await two.mail.open('proof');
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  expect(await give(one, text, key)).toEqual({ is: 'not' });
  await until(async () => (await it.waits(one)).length === 1);
  const three = await it.open();
  await until(() => three.mail.unsure.length === 1);
  expect(await give(two, 'Ask the mill', key)).toMatchObject({ is: 'made' });
  const all = () => [...stands(one, key), ...stands(three, key)];
  await until(() => all().length === 1 && all()[0]![3]);
  await settle();
  const four = await it.reload(two);
  await until(() => four.mail.unsure.length === 1);
  expect([all().length, stands(four, key), (await it.waits(four)).length]).toEqual([1, [[text, true, EARLIER, true]], 1]);
});
test('a refused card that the store has no room for is in this window alone, so nobody else has seen to it', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID();
  await one.mail.open('proof'); await two.mail.open('proof');
  const room = full('waiting');
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  expect(await give(one, 'Ask the mill about the grey', key)).toEqual({ is: 'not' });
  expect(await give(two, 'Ask the mill', key)).toMatchObject({ is: 'made' });
  await until(() => stands(one, key)[0]?.[3] && one.mail.atRisk() === 1);
  expect(stands(one, key)[0]![0]).toBe('Ask the mill about the grey');
  room();
  await until(async () => (await it.waits(one)).length === 1 && one.mail.atRisk() === 0);
});
test('a line above the mail that gets into the store later than another one with its number has the number that it has there', async () => {
  const one = await it.open(), two = await it.open(), room = vi.spyOn(inside(one.mail).copy!, 'keepWaiting').mockResolvedValue(null);
  await one.mail.open('proof');
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  expect(await give(one, 'Ask the mill about the grey', crypto.randomUUID())).toEqual({ is: 'not' });
  await until(() => one.mail.atRisk() === 1);
  const line = one.mail.unsure[0]!, { n, what } = line;
  if (what.is !== 'ask' || what.ask.name !== 'makeTask') throw new Error('A task was given.');
  expect(await inside(two.mail).copy!.keepWaiting({ ...line, what: { ...what, ask: { ...what.ask, in: { ...what.ask.in, key: crypto.randomUUID(), title: 'Of another window' } } } })).toBe(n);
  room.mockRestore();
  await until(() => one.mail.unsure[0]!.n !== n);
  // So what is seen to is this one, and not the one of the other window.
  one.mail.settled(one.mail.unsure[0]!);
  await until(async () => (await it.waits(one)).length === 1);
  expect((await it.waits(one)).map((x) => x.n)).toEqual([n]);
});
test('the same card was refused in two windows with other words in each: both stand above the mail, and when one of them is saved the other one stays', async () => {
  const one = await it.open(), two = await it.open(), key = crypto.randomUUID(), no = { text: 'This project is closed.', fix: '', of: 'makeTask' } as const;
  await one.mail.open('proof'); await two.mail.open('proof');
  for (const [tab, title] of [[one, 'Ask for a cooler grey'], [two, 'Ask for a warmer grey']] as const) { it.server.refuseNext = no; expect(await give(tab, title, key)).toEqual({ is: 'not' }); }
  await until(async () => (await it.waits(one)).length === 2);
  it.kill(one); it.kill(two);
  const three = await it.open(), titles = () => stands(three, key).map((x) => x![0]).sort();
  await until(() => three.mail.unsure.length === 2);
  // As the cards do it: the line that it was opened from goes with the press.
  const save = (title: string) => { three.mail.settled(three.mail.unsure.find((x) => x.what.is === 'ask' && x.what.card?.kept.title === title)!); return give(three, title, key); };
  it.server.refuseNext = no;
  expect(await save('Ask for a cooler grey')).toEqual({ is: 'not' });
  expect(titles()).toEqual(['Ask for a cooler grey', 'Ask for a warmer grey']);
  expect(await save('Ask for a cooler grey')).toMatchObject({ is: 'made' });
  await until(() => stands(three, key)[0]?.[3]);
  expect(titles()).toEqual(['Ask for a warmer grey']);
});
test('signing out counts what Deft refused in another tab, and what is typed in the forms there', async () => {
  const one = await it.open(), two = await it.open(), who = nameOf(one.mail.session!.who!);
  it.server.refuseNext = { text: 'This project is closed.', fix: '', of: 'makeTask' };
  await one.mail.open('proof');
  const wish = { key: 'press-one', title: 'Ask the mill', text: '', project: 'studio', who: null, due: null };
  expect(await one.mail.make({ name: 'makeTask', at: { id: 'proof' }, in: wish } as never, 'proof', { kind: 'task', kept: { key: 'press-one', title: 'Ask the mill' } } as never)).toEqual({ is: 'not' });
  // As setup/unsaved.ts says it, also for somebody else.
  one.mail.world.tabs!.hold(`typed ${one.mail.name} 2 ${who}`); one.mail.world.tabs!.hold(`typed ${one.mail.name} 5 somebody`);
  await until(async () => (await two.mail.unsentAll()).open === 1);
  expect([two.mail.unsure.length, await two.mail.unsentAll(), (await one.mail.unsentAll()).forms]).toEqual([0, { drafts: 0, presses: 0, open: 1, forms: 2 }, 0]);
});
/** This browser has no room for anything of this name that is longer than that. */
function noRoom(name: string, over = 0) { const real = it.kept.set.bind(it.kept); it.kept.set = (key, value) => { if (key === name && value.length > over) throw new DOMException('No room.', 'QuotaExceededError'); return real(key, value); }; }
test.each(['with room for the word that they are leaving', 'without'])('a note that had no room but in one tab goes too when the person signs out by hand in another one, %s', async (room) => {
  if (room === 'without') noRoom('deft-email:leaving');
  const kept = new Map<string, string>(), second = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } as unknown as Storage;
  const one = await it.open({ second }), two = await it.open(), who = nameOf(one.mail.session!.who!);
  second.setItem(NOTES, JSON.stringify({ [who]: { proof: 'He pays late.' }, other: { lena: 'Hers.' } }));
  expect(one.mail.keeper.notes(who)).toEqual({ proof: 'He pays late.' });
  await two.mail.signOut();
  await until(() => one.mail.phase === 'signed-out');
  expect(JSON.parse(kept.get(NOTES)!)).toEqual({ other: { lena: 'Hers.' } });
});

/** From now on this browser has no room for one more letter than there are in it. */
function noMore() {
  const size = (without = '') => [...it.kept].reduce((sum, [key, value]) => sum + (key === without ? 0 : key.length + value.length), 0), most = size(), real = it.kept.set.bind(it.kept);
  it.kept.set = (key, value) => { if (size(key) + key.length + value.length > most) throw new DOMException('No room.', 'QuotaExceededError'); return real(key, value); };
}
test.each(['by the word of the lock', 'by what is left of the sign-in'])('a sign-in that ends by itself while the browser is full is no sign-out by hand for the other window, which hears it %s: what they have begun stays', async (how) => {
  const one = await it.open(), two = await it.open(), said = 'He pays late.';
  noting(one.mail, 'proof', said);
  noMore();
  if (how === 'by what is left of the sign-in') { const real = it.kept.set.bind(it.kept); it.kept.set = (key, value) => { const now = real(key, value); if (key === SESSION) two.mail.outElsewhere(); return now; }; }
  one.mail.leave('ended');
  await until(() => two.mail.phase === 'signed-out');
  await settle();
  expect([one, two].map(({ mail }) => [mail.out.why, mail.out.locked?.name])).toEqual([['ended', 'Ines Marlow'], ['ended', 'Ines Marlow']]);
  expect([it.kept.get(NOTES), it.kept.has(SESSION), it.kept.has(LOCKED)]).toEqual([expect.stringContaining(said), false, true]);
});
test('a browser with no room for one more letter still tells the other window that somebody signs out by hand', async () => {
  const kept = new Map<string, string>(), second = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } as unknown as Storage;
  const one = await it.open({ second }), two = await it.open();
  noting(one.mail, 'proof', 'He pays late.');
  noMore();
  noting(one.mail, 'proof', 'He pays late, and always has a reason.');
  expect(kept.get(NOTES)).toContain('and always has a reason.');
  await two.mail.signOut();
  await until(() => one.mail.phase === 'signed-out');
  expect([one.mail.out.why, one.mail.out.locked, kept.has(NOTES), it.kept.get('deft-email:leaving')]).toEqual(['by-hand', null, false, 'true']);
});
test('what is typed in another window for a note that has no room but in this one stays, in both of them', async () => {
  const kept = new Map<string, string>(), second = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } as unknown as Storage;
  const one = await it.open({ second }), who = nameOf(one.mail.session!.who!), here = () => one.mail.begun().get('proof');
  noting(one.mail, 'proof', 'He pays late.');
  const was = it.kept.get(NOTES)!, two = await it.open();
  noRoom(NOTES, was.length);
  noting(one.mail, 'proof', 'He pays late, and always has a reason.');
  expect([it.kept.get(NOTES), kept.get(NOTES)]).toEqual([was, JSON.stringify({ [who]: { proof: 'He pays late, and always has a reason.' } })]);
  // Typed over it there, letter by letter, with one that was wrong. The browser says each of them to every other window.
  let last = was;
  for (const text of ['C', 'Ca', 'Cs', 'Ca', 'Cal', 'Call', 'Call ', 'Call h', 'Call hi', 'Call him', 'Call him.']) { noting(two.mail, 'proof', text); const now = it.kept.get(NOTES)!; heard(one.mail, last, now); last = now; }
  expect(here()).toBe('Call him.\nHe pays late, and always has a reason.');
  // Said once more, or about another note, it changes nothing.
  heard(one.mail, was, it.kept.get(NOTES)!); heard(one.mail, it.kept.get(NOTES)!, it.kept.get(NOTES)!);
  expect(here()).toBe('Call him.\nHe pays late, and always has a reason.');
  // Whoever empties it has seen both.
  noting(one.mail, 'proof', '');
  expect([here(), it.kept.has(NOTES), kept.has(NOTES)]).toEqual([undefined, false, false]);
});
test('a line that this window has typed itself is not taken for one that another window has put there', async () => {
  const kept = new Map<string, string>(), second = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } as unknown as Storage;
  const one = await it.open({ second }), two = await it.open(), who = nameOf(one.mail.session!.who!);
  noRoom(NOTES, JSON.stringify({ [who]: { proof: 'Milk' } }).length);
  noting(one.mail, 'proof', 'Milk\nTea');
  expect(kept.has(NOTES)).toBe(true);
  let last: string | null = null;
  for (const text of ['M', 'Mi', 'Mil', 'Milk', 'Mil', 'Mi', 'M', '']) { noting(two.mail, 'proof', text); const now = it.kept.get(NOTES) ?? null; heard(one.mail, last, now); last = now; }
  expect(one.mail.begun().get('proof')).toBe('Milk\nTea');
});
test('a window that holds nothing of its own of a note, only that it was emptied there or what lay there before, takes nothing from what another one has typed since', async () => {
  const kept = new Map<string, string>(), second = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) } as unknown as Storage;
  for (const mine of ['', 'He pays late.']) {
    it.close(); it = new Browser(); kept.clear();
    const one = await it.open({ second }), who = nameOf(one.mail.session!.who!);
    noting(one.mail, 'proof', 'He pays late.');
    const was = it.kept.get(NOTES)!, two = await it.open();
    // There was no room for the other note, and so this one lies here too.
    kept.set(NOTES, JSON.stringify({ [who]: { proof: mine, po: 'Ask about the grey.' } }));
    noting(two.mail, 'proof', 'Call him.');
    const is = it.kept.get(NOTES)!;
    heard(one.mail, was, is);
    expect(one.mail.begun().get('proof')).toBe('Call him.');
    // There is room again.
    noting(one.mail, 'po', 'Ask about the grey, too.');
    expect(JSON.parse(it.kept.get(NOTES)!)).toEqual({ [who]: { proof: 'Call him.', po: 'Ask about the grey, too.' } });
    noting(two.mail, 'proof', '');
    heard(one.mail, is, it.kept.get(NOTES) ?? null);
    expect(one.mail.begun().get('proof')).toBeUndefined();
  }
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
test('a sign-in that is over by the clock of this device is nobody who signed out by hand: what they have begun stays, whichever page comes to it first', async () => {
  for (const other of [false, true]) {
    it.close(); it = new Browser();
    const one = await it.open();
    noting(one.mail, 'proof', 'He pays late.');
    it.kept.set(SESSION, JSON.stringify({ ...session()!, until: it.clock - 1 }));
    one.mail.session = { ...one.mail.session!, until: it.clock - 1 };
    if (other) await it.page().mail.enter();
    one.mail.seen(true);
    expect(one.mail.phase).toBe('signed-out');
    if (!other) expect([one.mail.out.why, one.mail.out.locked !== null]).toEqual(['ended', true]);
    expect(it.kept.get(NOTES)).toContain('He pays late.');
  }
});
test('whoever signs out by hand after their sign-in was over by the clock leaves nothing here either', async () => {
  const one = await it.open(), { who } = one.mail.session!;
  noting(one.mail, 'proof', 'He pays late.');
  await until(async () => (await Copy.open(who!, it.indexedDB)).read(it.clock).then((kept) => kept.rows.length > 0));
  it.kept.set(SESSION, JSON.stringify({ ...session()!, until: it.clock - 1 }));
  one.mail.session = { ...one.mail.session!, until: it.clock - 1 };
  await one.mail.signOut();
  expect([one.mail.phase, one.mail.out.why, one.mail.out.locked, it.kept.has(NOTES), it.kept.has(LOCKED)]).toEqual(['signed-out', 'by-hand', null, false, false]);
  const left = await (await Copy.open(who!, it.indexedDB)).read(it.clock);
  expect([left.me, left.rows]).toEqual([null, []]);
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

// ── The page is closed in the middle of a word ──────────────────
test('signing out counts what another open tab is still bringing into the store', async () => {
  const one = await it.open(), two = await it.open();
  inside(one.mail).copy!.keepWriting = () => new Promise(() => {});
  write(one);
  one.mail.leaveWords();
  expect((await two.mail.unsentAll()).drafts).toBe(1);
  // In its own tab it is counted once.
  expect((await one.mail.unsentAll()).drafts).toBe(1);
});
test('signing out does not count the words of a closed tab that are saved already', async () => {
  const one = await it.open(), two = await it.open(), id = write(one);
  await until(() => !one.mail.drafts.all.get(id)!.unsaved);
  await settle();
  one.mail.drafts.write(id, { html: '<div>The last words</div>' });
  one.mail.leaveWords();
  const left = it.kept.get(WORDS)!;
  // The tab is closed. The store has taken its words, and the other tab saves them.
  await until(() => two.mail.drafts.list().some((x) => /last words/.test(x.body.html ?? '')));
  it.kill(one);
  await until(() => two.mail.drafts.unsaved().length === 0 && it.server.draftList().some((x) => /last words/.test(x.html)));
  it.kept.set(WORDS, left);
  expect((await two.mail.unsentAll()).drafts).toBe(0);
});
test('words that the store had not taken when the page was closed are there in the next one, once, and nothing of them stays after a sign-out', async () => {
  const leave = (one: Tab) => { inside(one.mail).copy!.keepWriting = () => new Promise(() => {}); };
  let one = await it.open();
  const id = write(one);
  await until(() => !one.mail.drafts.all.get(id)!.unsaved);
  await settle();
  leave(one);
  one.mail.drafts.write(id, { html: '<div>Here it is, and one more wo</div>' });
  one.mail.leaveWords();
  expect(it.kept.has(WORDS)).toBe(true);
  it.kill(one);
  one = await it.open();
  expect(texts(one)).toEqual(['Here it is, and one more wo']);
  await until(() => !it.kept.has(WORDS) && it.server.draftList().some((x) => /one more wo/.test(x.html)));
  expect([texts(one), it.server.draftList().filter((x) => x.subject === 'Plan').length]).toEqual([['Here it is, and one more wo'], 1]);
  // Another tab has written in it since: then they are the other version.
  const two = await it.open(), draft = it.server.draftList().find((x) => x.subject === 'Plan')!.id;
  await settle();
  leave(one);
  one.mail.drafts.write(draft, { html: '<div>From the one that is closed.</div>' });
  one.mail.leaveWords();
  it.kill(one);
  await it.offline();
  two.mail.drafts.write(draft, { html: '<div>From the one that stays.</div>' });
  await settle();
  const three = it.page();
  void three.mail.enter();
  await until(() => texts(three).length === 2);
  expect(texts(three)).toEqual(['From the one that is closed.', 'From the one that stays.']);
  await it.offline(false);
  await until(() => !it.kept.has(WORDS));
  // Signing out takes along what lies there.
  leave(three);
  three.mail.drafts.write(three.mail.drafts.list()[0]!.id, { html: '<div>Never seen again.</div>' });
  three.mail.leaveWords();
  await three.mail.signOut();
  expect(it.kept.has(WORDS)).toBe(false);
});
test('the tab is closed at any step of a save, the first one or a later one: every letter is there in the next one, and on the server, once', async () => {
  for (const known of [false, true]) for (let steps = 0; steps < 26; steps += 2) {
    let one = await it.open();
    const id = write(one, { html: '' });
    if (known) { await until(() => one.mail.drafts.state(id) === 'saved'); await settle(); one.mail.drafts.write(id, { html: '<div>Every</div>' }); }
    const { cut } = it.cuts(one);
    void one.mail.drafts.save(id).catch(() => {});
    for (let n = 0; n < steps; n++) await new Promise((go) => setImmediate(go));
    one.mail.drafts.write(id, { html: '<div>Every letter</div>' });
    one.mail.leaveWords();
    cut();
    one = await it.open();
    await settle(60);
    expect([known, steps, texts(one), plans().map((x) => x.html), it.kept.has(WORDS)]).toEqual([known, steps, ['Every letter'], ['<div>Every letter</div>'], false]);
    it.close(); it = new Browser();
  }
});
test('a file that was not up yet when the tab was closed is with its draft in the next one, also when that had just got its name from the server', async () => {
  const one = await it.open(), copy = inside(one.mail).copy!, real = copy.keepWriting.bind(copy), slow = it.hold(/\/files$/);
  // The store hears of nothing after the server has given the name.
  copy.keepWriting = (words, ...more) => (words.draft ? new Promise(() => {}) : real(words, ...more));
  copy.hearWriting = async () => null;
  const id = write(one);
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  await until(() => one.mail.drafts.all.get(id)!.draft);
  one.mail.drafts.write(id, { html: '<div>Here it is, with the plan.</div>' });
  one.mail.leaveWords();
  it.kill(one);
  expect(it.kept.get(WORDS)).toContain(plans()[0]!.id);
  // The store has it under its first name.
  expect((await it.store(one)).files.map((x) => x.draft)).toEqual([id]);
  const two = await it.open(), [draft] = two.mail.drafts.list().filter((x) => x.body.subject === 'Plan');
  expect([draft!.id, two.mail.uploads.of(draft!.id).map((x) => x.name)]).toEqual([plans()[0]!.id, ['plan.pdf']]);
  slow.go();
  await until(() => plans()[0]!.files.some((x) => x.name === 'plan.pdf') && plans()[0]!.html === '<div>Here it is, with the plan.</div>');
  expect(plans().length).toBe(1);
});
test('a file that was just up when the tab was closed does not go up a second time', async () => {
  const one = await it.open(), copy = inside(one.mail).copy!, real = copy.keepWriting.bind(copy), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  // The store hears of nothing after the answer.
  copy.keepWriting = (words, ...more) => (words.names ? new Promise(() => {}) : real(words, ...more));
  copy.dropFiles = async () => {};
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  await until(() => one.mail.drafts.pending().some((x) => x.names));
  one.mail.leaveWords();
  it.kill(one);
  expect((await it.store(one)).files.length).toBe(1);
  const again = it.hold(/\/files$/), two = await it.open();
  await settle();
  expect(again.held).toBe(0);
  await until(() => plans()[0]!.files.length > 0 && two.mail.drafts.state(plans()[0]!.id) === 'saved');
  await settle();
  expect(plans().map((x) => x.files.map((y) => y.name))).toEqual([['plan.pdf']]);
});
test('words that another tab leaves while a new page takes up those of a closed one stay until somebody has them', async () => {
  const one = await it.open(), two = await it.open(), left = () => Object.values(JSON.parse(it.kept.get(WORDS) ?? '{}') as Record<string, { all: { body: { subject: string } }[] }>).flatMap((x) => x.all.map((y) => y.body.subject));
  await it.offline();
  for (const { mail } of [one, two]) inside(mail).copy!.keepWriting = () => new Promise(() => {});
  write(one, { subject: 'Of the closed one' });
  one.mail.leaveWords();
  it.kill(one);
  const three = it.page(), { drafts } = three.mail, late = drafts.late.bind(drafts);
  drafts.late = (words) => { write(two, { subject: 'Of the other one' }); two.mail.leaveWords(); return late(words); };
  void three.mail.enter();
  await until(() => !left().includes('Of the closed one'));
  await settle();
  expect([texts(three, 'Of the closed one').length, left()]).toEqual([1, ['Of the other one']]);
});
test('words of a closed tab that the store still refuses stay where they are, also when the page that took them up is closed too', async () => {
  let one = await it.open();
  await it.offline();
  const room = full('writing');
  write(one, { html: '<div>Only here</div>' });
  await until(() => one.mail.atRisk() === 1);
  one.mail.leaveWords();
  it.kill(one);
  for (let n = 0; n < 2; n++) {
    one = await it.open();
    await until(() => one.mail.atRisk() === 1);
    await settle();
    expect(texts(one)).toEqual(['Only here']);
    it.kill(one);
  }
  room();
  one = await it.open();
  expect(texts(one)).toEqual(['Only here']);
  await until(() => !it.kept.has(WORDS));
  expect((await it.store(one)).writing.map((x) => x.body.html)).toContain('<div>Only here</div>');
});
test('words of a closed tab that the store still refuses are not taken for old when one looks what other tabs wrote, and count before a sign-out', async () => {
  const one = await it.open();
  await it.offline();
  const id = write(one, { html: '<div>First words</div>' });
  await until(async () => (await it.store(one)).writing.some((x) => x.body.html === '<div>First words</div>'));
  await settle();
  full('writing');
  one.mail.drafts.write(id, { html: '<div>First words, and more</div>' });
  write(one, { subject: 'New', html: '<div>Never in the store</div>' });
  await until(() => one.mail.atRisk() === 2);
  one.mail.leaveWords();
  it.kill(one);
  const two = await it.open();
  // At once, while they are on their way, and when they were refused.
  for (let n = 0; n < 2; n++) {
    await two.mail.catchUp();
    expect([texts(two), texts(two, 'New')]).toEqual([['First words, and more'], ['Never in the store']]);
    await until(() => two.mail.atRisk() === 2);
  }
  expect((await two.mail.unsentAll()).drafts).toBe(2);
  two.mail.leaveWords();
  expect(it.kept.get(WORDS)).toContain('First words, and more');
});
test('words of a closed tab that the store still refuses: thrown away they do not come back with the next page, and undone they do', async () => {
  let one = await it.open();
  await it.offline();
  full('writing');
  write(one, { html: '<div>Only here</div>' });
  await until(() => one.mail.atRisk() === 1);
  const open = async () => {
    one.mail.leaveWords();
    it.kill(one);
    one = await it.open();
    await settle();
  };
  await open();
  const back = one.mail.drafts.drop(one.mail.drafts.list().find((x) => x.body.subject === 'Plan')!.id, 60_000);
  await settle();
  expect(it.kept.has(WORDS)).toBe(false);
  expect(back()).toBe(true);
  await settle();
  await open();
  expect(texts(one)).toEqual(['Only here']);
  one.mail.drafts.drop(one.mail.drafts.list().find((x) => x.body.subject === 'Plan')!.id, 60_000);
  await settle();
  await open();
  expect(texts(one)).toEqual([]);
});
test('a disk that is full between throwing away and undoing: the draft is there again, and goes in as soon as there is room', async () => {
  const one = await it.open();
  await it.offline();
  const id = write(one, { html: '<div>Only here</div>' });
  await settle();
  const back = one.mail.drafts.drop(id, 60_000), lies = async () => (await it.store(one)).writing.filter((x) => x.id === id).map((x) => [x.body.html, x.thrown !== undefined]);
  await until(async () => (await lies())[0]?.[1] === true);
  const room = full('writing');
  expect(back()).toBe(true);
  await until(() => one.mail.atRisk() === 1);
  await settle();
  expect([texts(one), await lies()]).toEqual([['Only here'], []]);
  one.mail.leaveWords();
  expect(it.kept.get(WORDS)).toContain('Only here');
  room();
  await until(() => one.mail.atRisk() === 0);
  expect([texts(one), await lies()]).toEqual([['Only here'], [['<div>Only here</div>', false]]]);
});
test('a saved draft that was thrown away and undone while the disk was full is not thrown away by the next page', async () => {
  const one = await it.open(), id = write(one, { html: '<div>Saved long ago</div>' });
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const draft = plans()[0]!.id, back = one.mail.drafts.drop(draft, 100);
  await until(async () => (await it.store(one)).writing.some((x) => x.id === draft && x.thrown !== undefined));
  full('writing');
  expect(back()).toBe(true);
  await settle();
  one.mail.leaveWords();
  it.kill(one);
  const two = await it.open();
  await settle(150);
  expect([plans().map((x) => x.id), texts(two)]).toEqual([[draft], ['Saved long ago']]);
});
test.each([1, 2])('undone on a full disk while the page reads the store, %i times: it stays on the screen', async (times) => {
  const one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const draft = plans()[0]!.id;
  let back = one.mail.drafts.drop(draft, 60_000);
  await until(async () => (await it.store(one)).writing.some((x) => x.id === draft && x.thrown !== undefined));
  full('writing');
  expect(back()).toBe(true);
  for (let n = 1; n < times; n++) { back = one.mail.drafts.drop(draft, 60_000); expect(back()).toBe(true); }
  await one.mail.catchUp();
  await settle();
  expect([texts(one), (await it.store(one)).writing.filter((x) => x.thrown !== undefined).length]).toEqual([['Here it is.'], 0]);
});
test('undone while the disk was full, with a second page that was opened in the time to undo: that one does not throw it away either', async () => {
  const one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const draft = plans()[0]!.id, back = one.mail.drafts.drop(draft, 400);
  await until(async () => (await it.store(one)).writing.some((x) => x.id === draft && x.thrown !== undefined));
  const two = await it.open();
  expect([two.mail.drafts.thrown.has(draft), texts(two)]).toEqual([true, []]);
  full('writing');
  expect(back()).toBe(true);
  await until(() => !two.mail.drafts.thrown.has(draft));
  await settle();
  expect([plans().map((x) => x.id), texts(one)]).toEqual([[draft], ['Here it is.']]);
});
test('thrown away during its first save and undone after the answer: it lies in the store once, under the name of the server', async () => {
  const one = await it.open(), real = it.server.fetch;
  let held = false, go = () => {};
  const line = new Promise<void>((done) => { go = done; });
  it.server.fetch = async (url, init) => { if (init?.method === 'POST' && String(url).endsWith('/drafts')) { held = true; await line; } return real(url, init); };
  const id = write(one);
  await until(() => held);
  const back = one.mail.drafts.drop(id, 60_000);
  go();
  await until(() => one.mail.drafts.thrown.get(id)?.one.draft);
  expect(back()).toBe(true);
  await settle();
  const [draft] = plans();
  expect((await it.store(one)).writing.filter((x) => x.body.subject === 'Plan').map((x) => [x.id, x.thrown])).toEqual([[draft!.id, undefined]]);
  // The next page does not throw it away either.
  it.kill(one);
  const two = await it.open();
  await settle();
  expect([plans().length, texts(two)]).toEqual([1, ['Here it is.']]);
  two.mail.drafts.drop(draft!.id);
  await until(() => plans().length === 0);
});
test('thrown away during its first save and undone after the answer, on a disk that is full by then: it stays on the screen, and the next page has it too', async () => {
  const one = await it.open(), real = it.server.fetch;
  let held = false, go = () => {};
  const line = new Promise<void>((done) => { go = done; });
  it.server.fetch = async (url, init) => { if (init?.method === 'POST' && String(url).endsWith('/drafts')) { held = true; await line; } return real(url, init); };
  const id = write(one);
  await until(() => held);
  const back = one.mail.drafts.drop(id, 60_000);
  await until(async () => (await it.store(one)).writing.some((x) => x.thrown !== undefined));
  go();
  await until(() => one.mail.drafts.thrown.get(id)?.one.draft);
  full('writing');
  expect(back()).toBe(true);
  await settle(200);
  expect([texts(one), (await it.store(one)).writing.filter((x) => x.thrown !== undefined).length]).toEqual([['Here it is.'], 0]);
  it.kill(one);
  const two = await it.open();
  await settle(150);
  expect([plans().length, texts(two)]).toEqual([1, ['Here it is.']]);
});
test.each([60_000, 150])('words of a closed tab whose draft was deleted on the phone, and that another tab throws away while they are saved: they stay away (%i ms to undo it)', async (wait) => {
  let one = await it.open();
  const id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const draft = plans()[0]!.id, real = it.server.fetch;
  await it.offline();
  one.mail.drafts.write(draft, { html: '<div>Typed on the train</div>' });
  one = await it.reload(one);
  // The server is busy whenever this one wants to save.
  const two = await it.open({ fetch: async (url, init) => (init?.method === 'PUT' ? Response.json({ error: { code: 'busy', text: 'Busy.', fix: null } }, { status: 503 }) : it.server.fetch(url, init)) });
  expect([texts(one), texts(two)]).toEqual([['Typed on the train'], ['Typed on the train']]);
  let held = 0, go = () => {};
  const line = new Promise<void>((done) => { go = done; });
  it.server.fetch = async (url, init) => { if (init?.method === 'PUT' && String(url).includes('/drafts/')) { held++; await line; } return real(url, init); };
  it.server.turn('offline', false);
  expect((await real(`/api/drafts/${draft}`, { method: 'DELETE', headers: { authorization: 'Bearer stand-in', 'x-email-server': '1' } })).ok).toBe(true);
  await until(() => held);
  two.mail.drafts.drop(draft, wait);
  const there = async () => (await it.store(two)).writing.filter((x) => x.id === draft).map((x) => x.thrown !== undefined);
  if (wait > 1000) await until(async () => (await there())[0]); else for (let i = 0; i < 60 && (await there()).length; i++) await settle(50);
  expect(await there()).toEqual(wait > 1000 ? [true] : []);
  go();
  await settle(200);
  expect([texts(one), texts(two), plans().length]).toEqual([[], [], 0]);
});
test('two pages with a saved draft that a server from a backup lacks: the one that hears of it later takes what the other has written in it since', async () => {
  let held = false, busy = false, go = () => {};
  const line = new Promise<void>((done) => { go = done; }), one = await it.open({ fetch: async (url, init) => (busy && init?.method && init.method !== 'GET' ? Response.json({ error: { code: 'busy', text: 'Busy.', fix: null } }, { status: 503 }) : it.server.fetch(url, init)) }), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const two = await it.open({ fetch: async (...args) => { if (held) await line; return it.server.fetch(...args); } });
  expect(texts(two)).toEqual(['Here it is.']);
  held = true;
  it.server.turn('restore');
  const now = () => one.mail.drafts.list().find((x) => x.body.subject === 'Plan')!;
  await until(() => now()?.mayHaveGone);
  // The server is busy: what is written now lies on this device only.
  busy = true;
  one.mail.drafts.write(now().id, { html: '<div>Here it is, with a word more.</div>' });
  await settle();
  go();
  await until(() => two.mail.me?.server === one.mail.me?.server);
  await settle(300);
  expect([texts(one), texts(two)]).toEqual([['Here it is, with a word more.'], ['Here it is, with a word more.']]);
  busy = false;
  await until(() => plans().some((x) => x.html.includes('a word more')));
  await settle();
  expect([texts(one), texts(two), plans().map((x) => x.html)]).toEqual([['Here it is, with a word more.'], ['Here it is, with a word more.'], ['<div>Here it is, with a word more.</div>']]);
});
test('thrown away, and the server came back from a backup without this draft before it was undone: it goes there anew', async () => {
  const one = await it.open(), id = write(one), before = one.mail.me!.server;
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const back = one.mail.drafts.drop(id, 60_000);
  it.server.turn('restore');
  await until(() => one.mail.me && one.mail.me.server !== before && one.mail.line.up);
  await settle(100);
  expect([back(), texts(one)]).toEqual([true, ['Here it is.']]);
  await until(() => plans().length === 1);
  await settle();
  expect([texts(one), one.mail.drafts.list().find((x) => x.body.subject === 'Plan')?.mayHaveGone]).toEqual([['Here it is.'], expect.stringContaining('may have gone out')]);
});
test('a server from a backup without this draft, no room on this device, and the page is closed before the draft is there anew: the next page brings it', async () => {
  let busy = false;
  const fetch: Mail['world']['fetch'] = async (url, init) => (busy && init?.method && init.method !== 'GET' ? Response.json({ error: { code: 'busy', text: 'Busy.', fix: null } }, { status: 503 }) : it.server.fetch(url, init));
  const one = await it.open({ fetch }), id = write(one), before = one.mail.me!.server;
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  busy = true;
  const room = full('writing');
  it.server.turn('restore');
  await until(() => one.mail.me && one.mail.me.server !== before && one.mail.drafts.atRisk().length);
  one.mail.leaveWords();
  it.kill(one);
  room(); busy = false;
  const two = await it.open({ fetch });
  await until(() => plans().length === 1);
  await settle();
  expect([texts(two), it.kept.has(WORDS)]).toEqual([['Here it is.'], false]);
});
test('typed without a line, and the server came back from a backup without this draft: another page that hears of it later does not put its old words over them', async () => {
  let held = false, go = () => {};
  const line = new Promise<void>((done) => { go = done; }), one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const two = await it.open({ fetch: async (...args) => { if (held) await line; return it.server.fetch(...args); } }), typed = 'Typed on the train';
  expect(texts(two)).toEqual(['Here it is.']);
  await it.offline();
  held = true;
  one.mail.drafts.write(one.mail.drafts.all.now(id), { html: `<div>${typed}</div>` });
  await settle();
  it.server.turn('restore');
  it.server.turn('offline', false);
  await until(() => plans().some((x) => x.html.includes(typed)));
  await settle();
  go();
  await until(() => two.mail.me?.server === one.mail.me?.server);
  await settle(300);
  expect([texts(one), texts(two), plans().map((x) => x.html)]).toEqual([[typed], [typed], [`<div>${typed}</div>`]]);
});
test.each(['before', 'after'])('and the other way round: the page with the old words is there first. What was typed takes their place (the list was asked for %s that)', async (when) => {
  let held = false, go = () => {};
  const line = new Promise<void>((done) => { go = done; }), typed = 'Typed on the train';
  const one = await it.open({ fetch: async (url, init) => { if (held && when === 'after') await line; const answer = await it.server.fetch(url, init); if (held && String(url).includes('/api/drafts') && (init?.method ?? 'GET') === 'GET') await line; return answer; } }), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const two = await it.open();
  await it.offline();
  one.mail.drafts.write(one.mail.drafts.all.now(id), { html: `<div>${typed}</div>` });
  await settle();
  held = true;
  it.server.turn('restore');
  it.server.turn('offline', false);
  await until(() => plans().length === 1 && two.mail.drafts.unsent() === 0);
  await settle(100);
  expect(plans().map((x) => x.html)).toEqual(['<div>Here it is.</div>']);
  go();
  await until(() => plans().some((x) => x.html.includes(typed)));
  await settle(300);
  expect([texts(one), texts(two), plans().map((x) => x.html)]).toEqual([[typed], [typed], [`<div>${typed}</div>`]]);
});
test('a draft that no server ever had, with other words in two pages, and the server came back from a backup: both are there', async () => {
  // A page that still waits for this part takes the words of the other one first, and has nothing of its own left.
  await import('./restored.ts');
  let one = await it.open();
  await it.offline();
  write(one);
  await settle();
  const two = await it.open();
  two.mail.drafts.write(two.mail.drafts.list().find((x) => x.body.subject === 'Plan')!.id, { html: '<div>Typed on the train</div>' });
  await settle();
  it.kill(two);
  it.server.turn('restore');
  it.server.turn('offline', false);
  // This page is closed before it has seen what the other one wrote.
  const mine = () => one.mail.drafts.list().find((x) => x.body.html?.includes('Here it is') && x.server !== '1');
  await until(mine);
  one.mail.drafts.write(mine()!.id, { html: '<div>Typed at home</div>' });
  await until(async () => (await it.store(one)).writing.some((x) => x.body.html?.includes('at home')));
  it.kill(one);
  one = await it.open();
  await until(() => plans().some((x) => x.html.includes('train')) && !one.mail.drafts.unsent());
  await settle(100);
  // What was there before both can be there as one more version. Nothing that somebody wrote is gone.
  expect(texts(one)).toEqual(expect.arrayContaining(['Typed at home', 'Typed on the train']));
});
test.each([1, 2])('thrown away and taken back in another tab, %i times: words typed here right after are no version of their own', async (times) => {
  const one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const draft = plans()[0]!.id;
  await it.offline();
  one.mail.drafts.write(draft, { html: '<div>Typed on the train</div>' });
  await settle();
  const two = await it.open();
  expect(texts(two)).toEqual(['Typed on the train']);
  for (let n = 0; n < times; n++) { one.mail.drafts.drop(draft, 60_000)(); await settle(); }
  two.mail.drafts.write(draft, { html: '<div>Typed on the train, and in the tunnel</div>' });
  await settle(100);
  expect((await it.store(two)).writing.filter((x) => x.body.subject === 'Plan').map((x) => x.body.html)).toEqual(['<div>Typed on the train, and in the tunnel</div>']);
});
test('a server that came back from a backup without a draft that this page has read out of the store: the draft goes there anew, with a warning', async () => {
  let one = await it.open();
  const id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  await it.offline();
  one = await it.reload(one);
  expect(texts(one)).toEqual(['Here it is.']);
  it.server.turn('offline', false);
  // The backup is from before it was written.
  it.server.turn('restore');
  await until(() => plans().length === 1);
  await settle();
  expect([texts(one), one.mail.drafts.list().find((x) => x.body.subject === 'Plan')?.mayHaveGone]).toEqual([['Here it is.'], expect.stringContaining('may have gone out')]);
});
test.each([['open', 1], ['open', 2], ['thrown away and taken back', 1], ['thrown away and taken back', 2]] as const)('a draft that is in the backup, and was written on and saved since: the newer words are there, with a warning (%s, saved %i times before)', async (how, times) => {
  const one = await it.open(), id = write(one), before = one.mail.me!.server, on = async (html: string) => { const { id: draft, revision } = plans()[0]!; one.mail.drafts.write(draft, { html }); await until(() => plans()[0]!.revision === revision + 1 && one.mail.drafts.state(draft) === 'saved'); await settle(); };
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  if (times === 2) await on('<div>Here it is again.</div>');
  it.server.turn('backup');
  await on('<div>Here it is, with a word more.</div>');
  const draft = plans()[0]!.id;
  const back = how === 'open' ? null : one.mail.drafts.drop(draft, 60_000);
  let said = 0;
  one.mail.onRestored = () => { said++; };
  it.server.turn('restore');
  await until(() => one.mail.me && one.mail.me.server !== before && one.mail.line.up);
  await settle(100);
  back?.();
  await until(() => plans().some((x) => x.html.includes('a word more')) && !one.mail.drafts.unsent());
  await settle(100);
  // Nobody has touched it there since the backup, so what it has is what these words were written over.
  expect([texts(one), plans().map((x) => x.html)]).toEqual([['Here it is, with a word more.'], ['<div>Here it is, with a word more.</div>']]);
  expect([one.mail.drafts.list().find((x) => x.body.html?.includes('a word more'))?.mayHaveGone, said]).toEqual([expect.stringContaining('may have gone out'), 1]);
});
test('typed without a line in a draft that is in the backup as it was saved: it stays one, with the new words', async () => {
  const one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const draft = plans()[0]!.id;
  one.mail.drafts.write(draft, { html: '<div>Here it is again.</div>' });
  await until(() => plans()[0]!.revision === 2 && one.mail.drafts.state(draft) === 'saved');
  await settle();
  it.server.turn('backup');
  await it.offline();
  one.mail.drafts.write(draft, { html: '<div>Typed on the train</div>' });
  await settle();
  it.server.turn('restore');
  it.server.turn('offline', false);
  await until(() => plans().some((x) => x.html.includes('train')) && !one.mail.drafts.unsent());
  await settle(100);
  expect([texts(one), plans().map((x) => x.html)]).toEqual([['Typed on the train'], ['<div>Typed on the train</div>']]);
});
test('a draft that is in the backup as it is here: it stays one', async () => {
  const one = await it.open(), id = write(one), before = one.mail.me!.server;
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  it.server.turn('backup');
  it.server.turn('restore');
  await until(() => one.mail.me && one.mail.me.server !== before && one.mail.line.up);
  await settle(200);
  expect([texts(one), plans().length, one.mail.drafts.unsent()]).toEqual([['Here it is.'], 1, 0]);
});
test('taken back while the drafts of a server from a backup are on their way: a draft it does not have goes there anew', async () => {
  let held = false, asked = 0, go = () => {};
  const line = new Promise<void>((done) => { go = done; });
  const one = await it.open({ fetch: async (url, init) => { const answer = await it.server.fetch(url, init); if (held && String(url).endsWith('/api/drafts') && (init?.method ?? 'GET') === 'GET') { asked++; await line; } return answer; } }), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const back = one.mail.drafts.drop(id, 60_000);
  held = true;
  it.server.turn('restore');
  await until(() => asked);
  expect(back()).toBe(true);
  go();
  await until(() => plans().length === 1);
  await settle(100);
  expect([texts(one), one.mail.drafts.list().find((x) => x.body.subject === 'Plan')?.mayHaveGone]).toEqual([['Here it is.'], expect.stringContaining('may have gone out')]);
});
/** Another device, with a store of its own. */
const elsewhere = () => {
  const place = (all = new Map<string, string>()) => ({ getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => void all.set(key, value), removeItem: (key: string) => void all.delete(key) }) as unknown as Storage;
  return { storage: place(new Map([[SESSION, JSON.stringify({ session: 'stand-in', until: it.clock + 90 * DAY, who: null, name: '' })]])), second: place(), indexedDB: new IDBFactory() };
};
test('typed without a line on two devices in a draft that a server from a backup lacks: the words of both are there', async () => {
  const one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const far = it.page(elsewhere()), draft = plans()[0]!.id;
  void far.mail.enter();
  await until(() => texts(far).length === 1);
  await settle(100);
  await it.offline();
  one.mail.drafts.write(draft, { html: '<div>Typed at home</div>' });
  far.mail.drafts.write(draft, { html: '<div>Typed on the train</div>' });
  await settle();
  it.server.turn('restore');
  it.server.turn('offline', false);
  await until(() => [one, far].every((x) => x.mail.me?.server === '2' && !x.mail.drafts.unsent()));
  await settle(100);
  expect(plans().map((x) => x.html).sort()).toEqual(['<div>Typed at home</div>', '<div>Typed on the train</div>']);
});
test.each(['two pages', 'two devices'])('a server from a backup lacks a draft, and before it is there anew somebody types in it on %s: the words of both are there', async (where) => {
  let held = false, go = () => {};
  const line = new Promise<void>((done) => { go = done; }), fetch: Mail['world']['fetch'] = async (url, init) => { if (held && init?.method === 'POST' && String(url).endsWith('/api/drafts')) await line; return it.server.fetch(url, init); };
  const one = await it.open({ fetch }), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const far = it.page({ fetch, ...(where === 'two devices' ? elsewhere() : {}) }), now = (tab: Tab) => tab.mail.drafts.list().find((x) => x.body.subject === 'Plan' && x.server === '2');
  void far.mail.enter();
  await until(() => texts(far).length === 1);
  await settle(100);
  held = true;
  it.server.turn('restore');
  await until(() => now(one) && now(far));
  one.mail.drafts.write(now(one)!.id, { html: '<div>Typed at home</div>' });
  far.mail.drafts.write(now(far)!.id, { html: '<div>Typed on the train</div>' });
  await settle();
  go();
  await until(() => ['home', 'train'].every((word) => plans().some((x) => x.html.includes(word))));
  await until(() => !one.mail.drafts.unsent() && !far.mail.drafts.unsent());
  await settle(100);
  expect(plans().map((x) => x.html).sort()).toEqual(['<div>Typed at home</div>', '<div>Typed on the train</div>']);
});
test('typed in a page that was closed before the store had it, and the server came back from a backup: the next page has it once', async () => {
  const one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  inside(one.mail).copy!.keepWriting = () => new Promise(() => {});
  one.mail.drafts.write(plans()[0]!.id, { html: '<div>Typed on the train</div>' });
  one.mail.leaveWords();
  it.kill(one);
  it.server.turn('restore');
  const two = await it.open();
  await until(() => plans().some((x) => x.html.includes('train')) && !two.mail.drafts.unsent());
  await settle(100);
  expect([texts(two), (await it.store(two)).writing.filter((x) => x.body.subject === 'Plan').map((x) => x.body.html)]).toEqual([['Typed on the train'], ['<div>Typed on the train</div>']]);
});
test('a server from a backup without this draft hears first of an older version from another device: the newer words are there too', async () => {
  let held = false, go = () => {};
  const line = new Promise<void>((done) => { go = done; }), one = await it.open({ fetch: async (...args) => { if (held) await line; return it.server.fetch(...args); } }), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  // The other device is closed before the draft goes on.
  const world = elsewhere(), far = it.page(world);
  void far.mail.enter();
  await until(() => texts(far).length === 1);
  await settle(100);
  it.kill(far);
  const draft = plans()[0]!.id;
  one.mail.drafts.write(draft, { html: '<div>Here it is, with a word more.</div>' });
  await until(() => plans()[0]!.revision === 2 && one.mail.drafts.state(draft) === 'saved');
  await settle();
  held = true;
  it.server.turn('restore');
  void it.page(world).mail.enter();
  await until(() => plans().length === 1);
  expect(plans().map((x) => x.html)).toEqual(['<div>Here it is.</div>']);
  go();
  await until(() => plans().some((x) => x.html.includes('a word more')));
  await settle(100);
  expect(texts(one)).toContain('Here it is, with a word more.');
});
test('the first list of drafts was still on its way when the server came back from a backup: it says nothing about what that has', async () => {
  let lists = 0, go = () => {}, late = () => {}, held = false;
  const first = new Promise<void>((done) => { go = done; }), second = new Promise<void>((done) => { late = done; });
  // Every answer is as old as its question. Those of the page as it was opened come only after it has asked anew.
  const fetch: Mail['world']['fetch'] = async (url, init) => {
    const list = held && String(url).endsWith('/api/drafts') && (init?.method ?? 'GET') === 'GET' ? ++lists : 0, answer = await it.server.fetch(url, init);
    if (list) await (list === 1 ? first : second);
    return answer;
  };
  let one = await it.open({ fetch });
  const id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  held = true;
  it.kill(one);
  one = it.page({ fetch });
  void one.mail.enter();
  await until(() => lists === 1);
  it.server.turn('restore');
  await until(() => lists === 2);
  go();
  await settle(100);
  late();
  await until(() => plans().length === 1);
  await settle(100);
  expect([texts(one), one.mail.drafts.list().find((x) => x.body.subject === 'Plan')?.mayHaveGone]).toEqual([['Here it is.'], expect.stringContaining('may have gone out')]);
});
test.each(['lacks', 'has'])('two more saves on another device, on a server from a backup that %s what was saved here last: only what it lacks is a draft of its own', async (what) => {
  let one = await it.open();
  const id = write(one), saved = async (tab: Tab, html: string) => { const { id: draft, revision } = plans()[0]!; tab.mail.drafts.write(draft, { html: `<div>${html}</div>` }); await until(() => plans().some((x) => x.id === draft && x.revision === revision + 1) && tab.mail.drafts.state(draft) === 'saved'); await settle(); };
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  if (what === 'lacks') it.server.turn('backup');
  await saved(one, 'Typed at home');
  if (what === 'has') it.server.turn('backup');
  it.kill(one);
  it.server.turn('restore');
  const far = it.page(elsewhere());
  void far.mail.enter();
  await until(() => texts(far).length === 1);
  await settle(100);
  await saved(far, 'Typed on the train');
  await saved(far, 'Typed on the train, and in the tunnel');
  one = await it.open();
  await until(() => one.mail.me?.server === '2' && !one.mail.drafts.unsent());
  await settle(200);
  const all = [...(what === 'lacks' ? ['Typed at home'] : []), 'Typed on the train, and in the tunnel'];
  expect([texts(one), plans().map((x) => x.html).sort()]).toEqual([all, all.map((x) => `<div>${x}</div>`)]);
});
test('thrown away in one page and taken back, while the other one goes on with it and saves it for the first time: no word is lost', async () => {
  let go = () => {};
  const line = new Promise<void>((done) => { go = done; }), one = await it.open({ fetch: async (url, init) => { if (init?.method === 'POST' && String(url).endsWith('/api/drafts')) await line; return it.server.fetch(url, init); } }), id = write(one);
  // Nothing has left yet when the second page opens.
  one.mail.drafts.notSoon(id);
  await settle();
  const two = await it.open();
  expect([texts(two), plans()]).toEqual([['Here it is.'], []]);
  one.mail.drafts.write(id, { html: '<div>Here it is, with a word more.</div>' });
  const back = two.mail.drafts.drop(id, 60_000);
  go();
  await until(() => plans().length === 1);
  await settle(100);
  expect(back()).toBe(true);
  await until(() => plans().length === 2);
  await settle(200);
  // Nobody can say which of the two were written later, so both are there.
  const both = ['Here it is, with a word more.', 'Here it is.'];
  expect([texts(one), texts(two), plans().map((x) => x.html).sort()]).toEqual([both, both, both.map((x) => `<div>${x}</div>`)]);
});
test('a second page that hears of the first save before the first page has written it down goes on showing the draft', async () => {
  const one = await it.open(), id = write(one);
  one.mail.drafts.notSoon(id);
  await settle();
  const two = await it.open(), { writing } = await it.store(two);
  void one.mail.drafts.save(id);
  await until(() => two.mail.drafts.byDraft(plans()[0]?.id ?? ''));
  // It began to read before that, and has the answer now.
  two.mail.drafts.look(writing);
  expect(texts(two)).toEqual(['Here it is.']);
});
test.each(['first', 'second'])('begun without a line and typed on in a second page: the newer words stay, also when the %s page is the later one to have a line again', async (late) => {
  let cut = false;
  const page = (name: string) => it.open({ fetch: async (url, init) => { if (cut && name === late) throw new TypeError('no line'); return it.server.fetch(url, init); } });
  const one = await page('first'), two = await page('second');
  cut = true;
  await it.offline();
  const id = write(one);
  await settle();
  await two.mail.catchUp();
  expect(texts(two)).toEqual(['Here it is.']);
  two.mail.drafts.write(id, { html: '<div>Here it is, with a word more.</div>' });
  await settle();
  it.server.turn('offline', false);
  await until(() => plans().length === 1);
  await settle(100);
  cut = false;
  await until(() => [one, two].every((x) => x.mail.line.up && !x.mail.drafts.unsent()));
  await settle(200);
  // The second page had seen the older words, so nobody needs them any more.
  const now = ['Here it is, with a word more.'];
  expect([texts(one), texts(two), plans().map((x) => x.html)]).toEqual([now, now, now.map((x) => `<div>${x}</div>`)]);
});
test('begun without a line, typed on in a second page and saved there, while the first page throws its older words away and takes them back: the newer ones stay', async () => {
  let cut = true, go = () => {};
  const line = new Promise<void>((done) => { go = done; });
  const one = await it.open({ fetch: async (url, init) => { if (!cut) await line; return it.server.fetch(url, init); } }), two = await it.open();
  await it.offline();
  const id = write(one);
  await settle();
  await two.mail.catchUp();
  cut = false;
  two.mail.drafts.write(id, { html: '<div>Here it is, with a word more.</div>' });
  await settle();
  const back = one.mail.drafts.drop(id, 60_000);
  it.server.turn('offline', false);
  await until(() => plans().length === 1);
  go();
  await until(() => one.mail.line.up);
  await settle(100);
  expect(back()).toBe(true);
  await until(() => !one.mail.drafts.unsent() && !two.mail.drafts.unsent());
  await settle(200);
  expect(plans().map((x) => x.html)).toContain('<div>Here it is, with a word more.</div>');
  expect([texts(one), texts(two)].every((x) => x.includes('Here it is, with a word more.'))).toBe(true);
});
test('begun without a line, typed on in a second page and saved there, and the server came back from a backup that has it before the first page has a line again: the newer words stay', async () => {
  let cut = false;
  const one = await it.open({ fetch: async (url, init) => { if (cut) throw new TypeError('no line'); return it.server.fetch(url, init); } }), two = await it.open();
  cut = true;
  it.server.turn('offline', true);
  const id = write(one);
  await settle();
  it.server.turn('offline', false);
  await two.mail.catchUp();
  two.mail.drafts.write(id, { html: '<div>Here it is, with a word more.</div>' });
  await until(() => plans().length === 1 && two.mail.drafts.state(id) === 'saved');
  await settle();
  it.server.turn('backup');
  it.server.turn('restore');
  await until(() => two.mail.me?.server === '2');
  cut = false;
  await until(() => one.mail.me?.server === '2' && !one.mail.drafts.unsent() && !two.mail.drafts.unsent());
  await settle(200);
  expect(plans().map((x) => x.html)).toContain('<div>Here it is, with a word more.</div>');
  expect([texts(one), texts(two)].every((x) => x.includes('Here it is, with a word more.'))).toBe(true);
});
test('typed without a line, while a phone saves over the same draft and a second page goes on with the copy that the server makes: the words of all three are there', async () => {
  let cut = false;
  const one = await it.open({ fetch: async (url, init) => { if (cut) throw new TypeError('no line'); return it.server.fetch(url, init); } }), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  const draft = plans()[0]!.id;
  one.mail.drafts.write(draft, { html: '<div>Here it is, once more.</div>' });
  await until(() => plans()[0]!.revision === 2 && !one.mail.drafts.unsent());
  await settle();
  const two = await it.open();
  cut = true;
  it.server.turn('offline', true);
  one.mail.drafts.write(draft, { html: '<div>Typed on the laptop</div>' });
  await settle();
  it.server.turn('offline', false);
  await until(() => two.mail.line.up);
  await two.mail.call('saveDraft', { at: { id: draft }, in: { html: '<div>Typed on the phone</div>', revision: 1 }, server: '1' });
  const copy = plans().find((x) => x.id !== draft)!.id;
  await until(() => two.mail.drafts.byDraft(copy));
  two.mail.drafts.write(copy, { html: '<div>Typed in the second page</div>' });
  two.mail.drafts.notSoon(copy);
  await until(async () => (await it.store(two)).writing.some((x) => x.body.html?.includes('second page')));
  cut = false;
  await until(() => one.mail.line.up);
  await settle(100);
  two.mail.drafts.saveAll();
  await until(() => !one.mail.drafts.unsent() && !two.mail.drafts.unsent());
  await settle(200);
  const all = ['Typed in the second page', 'Typed on the laptop', 'Typed on the phone'];
  expect([plans().map((x) => x.html).sort(), all.filter((x) => !texts(one).includes(x) || !texts(two).includes(x))]).toEqual([all.map((x) => `<div>${x}</div>`), []]);
});
test('the server came back from a backup in the very moment when a new page asks for the drafts: what the backup lacks goes there anew', async () => {
  const one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  it.kill(one);
  let back = false;
  const two = await it.open({ fetch: async (url, init) => { if (!back && String(url).endsWith('/api/drafts')) { back = true; it.server.turn('restore'); } return it.server.fetch(url, init); } });
  await until(() => two.mail.me?.server === '2' && plans().length === 1 && !two.mail.drafts.unsent());
  await settle(100);
  expect([texts(two), plans().map((x) => x.html)]).toEqual([['Here it is.'], ['<div>Here it is.</div>']]);
});
test('typed in two pages, and the server came back from a backup without this draft: both are there, also when one page has begun it anew before the other one knows', async () => {
  let held = false, go = () => {};
  const line = new Promise<void>((done) => { go = done; }), one = await it.open(), id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const two = await it.open({ fetch: async (url, init) => { const answer = await it.server.fetch(url, init); if (held && String(url).endsWith('/api/drafts')) await line; return answer; } }), draft = plans()[0]!.id;
  two.mail.drafts.write(draft, { html: '<div>Typed in the second page</div>' });
  two.mail.drafts.notSoon(draft);
  await until(async () => (await it.store(two)).writing.some((x) => x.body.html?.includes('second page')));
  held = true;
  it.server.turn('restore');
  await until(() => one.mail.me?.server === '2' && plans().length === 1);
  await until(() => !one.mail.drafts.unsent());
  one.mail.drafts.write(plans()[0]!.id, { html: '<div>Typed in the first page</div>' });
  one.mail.drafts.notSoon(plans()[0]!.id);
  await until(async () => (await it.store(two)).writing.some((x) => x.body.html?.includes('first page')));
  go();
  await until(() => two.mail.me?.server === '2');
  await settle(100);
  one.mail.drafts.saveAll();
  await until(() => !one.mail.drafts.unsent() && !two.mail.drafts.unsent());
  await settle(200);
  const both = ['Typed in the first page', 'Typed in the second page'];
  expect([texts(one).sort(), texts(two).sort(), plans().map((x) => x.html).sort()]).toEqual([both, both, both.map((x) => `<div>${x}</div>`)]);
});
test('typed on in a second page and thrown away there while both pages save it for the first time: taken back, its words are there', async () => {
  const sends: (() => void)[] = [], page = () => it.open({ fetch: async (url, init) => { if (init?.method === 'POST' && String(url).endsWith('/api/drafts')) await new Promise<void>((done) => sends.push(done)); return it.server.fetch(url, init); } });
  const one = await page(), id = write(one);
  one.mail.drafts.notSoon(id);
  await settle();
  const two = await page();
  void one.mail.drafts.save(id);
  await until(() => sends.length === 1);
  two.mail.drafts.write(id, { html: '<div>Here it is, with a word more.</div>' });
  void two.mail.drafts.save(id);
  await until(() => sends.length === 2);
  const back = two.mail.drafts.drop(id, 60_000);
  // The older words are there first, so both answers have those.
  sends[0]!();
  sends[1]!();
  await until(() => plans().length === 1);
  await settle(20);
  expect(back()).toBe(true);
  await until(() => !two.mail.drafts.unsent() && !one.mail.drafts.unsent());
  await settle(200);
  expect(texts(two)).toContain('Here it is, with a word more.');
  expect(plans().map((x) => x.html)).toContain('<div>Here it is, with a word more.</div>');
});
test('typed on in a second page that is closed, thrown away in the next one and taken back, while the first page saves its older words for the first time: no word is lost', async () => {
  const one = await it.open(), id = write(one);
  // Neither of the two has begun to save.
  one.mail.drafts.notSoon(id);
  await settle();
  let two = await it.open();
  two.mail.drafts.notSoon(id);
  two.mail.drafts.write(id, { html: '<div>Typed on the train</div>' });
  two.mail.drafts.notSoon(id);
  await until(async () => (await it.store(two)).writing.some((x) => x.body.html?.includes('train')));
  it.kill(two);
  // The next page has shown it before the server has answered anything.
  let go = () => {};
  const line = new Promise<void>((done) => { go = done; });
  two = it.page({ fetch: async (...args) => { await line; return it.server.fetch(...args); } });
  void two.mail.enter();
  await until(() => texts(two).length === 1);
  const now = two.mail.drafts.list().find((x) => x.body.html?.includes('train'))!, back = two.mail.drafts.drop(now.id, 60_000);
  void one.mail.drafts.save(id);
  await settle(200);
  go();
  await until(() => two.mail.phase === 'in' && two.mail.line.up);
  await settle(100);
  expect(back()).toBe(true);
  await until(() => plans().some((x) => x.html.includes('train')) && !two.mail.drafts.unsent());
  await settle(100);
  expect(texts(two)).toContain('Typed on the train');
});
test('a file that was taken out after the backup does not come back with it', async () => {
  const one = await it.open(), id = write(one), before = one.mail.me!.server;
  await until(() => one.mail.drafts.state(id) === 'saved');
  addFiles(one.mail.uploads, id, [file('plan.pdf')]);
  await until(() => plans()[0]!.files.length === 1 && one.mail.drafts.state(id) === 'saved');
  await settle();
  it.server.turn('backup');
  const { id: draft, revision } = plans()[0]!;
  one.mail.drafts.write(draft, { files: [] });
  await until(() => plans()[0]!.revision > revision && one.mail.drafts.state(draft) === 'saved');
  await settle();
  it.server.turn('restore');
  await until(() => one.mail.me && one.mail.me.server !== before && one.mail.line.up);
  await settle(200);
  expect([texts(one), plans().map((x) => x.files.length), one.mail.drafts.unsent()]).toEqual([['Here it is.'], [0], 0]);
});
test('thrown away, and taken back when the server has come back from a backup that has it as it is: the warning is there at once', async () => {
  const one = await it.open(), id = write(one), before = one.mail.me!.server;
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  it.server.turn('backup');
  const draft = plans()[0]!.id, back = one.mail.drafts.drop(draft, 60_000);
  it.server.turn('restore');
  await until(() => one.mail.me && one.mail.me.server !== before && one.mail.line.up);
  await settle(100);
  expect(back()).toBe(true);
  expect(one.mail.drafts.all.get(draft)).toMatchObject({ mayHaveGone: expect.stringContaining('may have gone out'), server: '2', unsaved: false });
  await settle(100);
  expect([texts(one), plans().length]).toEqual([['Here it is.'], 1]);
});
test('and also when it was changed since the backup, and changed back', async () => {
  const one = await it.open(), id = write(one), before = one.mail.me!.server, saved = async (html: string) => { const { id: draft, revision } = plans()[0]!; one.mail.drafts.write(draft, { html }); await until(() => plans()[0]!.revision === revision + 1 && one.mail.drafts.state(draft) === 'saved'); await settle(); };
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const { id: draft, html } = plans()[0]!;
  it.server.turn('backup');
  await saved('<div>Something else</div>');
  await saved(html);
  const back = one.mail.drafts.drop(draft, 60_000);
  it.server.turn('restore');
  await until(() => one.mail.me && one.mail.me.server !== before && one.mail.line.up);
  await settle(100);
  expect(back()).toBe(true);
  expect(one.mail.drafts.all.get(draft)).toMatchObject({ mayHaveGone: expect.stringContaining('may have gone out'), draft: { revision: 1 }, unsaved: false });
});
test.each([2, 3])('set back to one backup, and then to another one that was made before that too: what was saved in between is there beside revision %i of that', async (revision) => {
  const one = await it.open(), id = write(one), saved = async (tab: Tab, html: string) => { const { id: draft, revision } = plans()[0]!; tab.mail.drafts.write(draft, { html: `<div>${html}</div>` }); await until(() => plans().some((x) => x.id === draft && x.revision === revision + 1) && tab.mail.drafts.state(draft) === 'saved'); await settle(); };
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  it.server.turn('backup', 1);
  for (const n of [2, 3]) { await saved(one, `Revision ${n}`); it.server.turn('backup', n); }
  it.kill(one);
  it.server.turn('restore', 1);
  const far = it.page(elsewhere());
  void far.mail.enter();
  await until(() => texts(far).length === 1);
  await settle(100);
  await saved(far, 'Typed on the train');
  it.server.turn('restore', revision);
  await until(() => far.mail.me?.server === '3' && !far.mail.drafts.unsent() && plans().length === 2);
  await settle(100);
  expect(plans().map((x) => x.html).sort()).toEqual([`<div>Revision ${revision}</div>`, '<div>Typed on the train</div>']);
});
test.each(['deleted', 'sent'])('typed without a line, the page loaded anew, and the draft was %s on the phone meanwhile: the words are there as a draft of their own', async (how) => {
  let one = await it.open();
  const id = write(one);
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const draft = plans()[0]!.id, { revision } = plans()[0]!;
  await it.offline();
  one.mail.drafts.write(draft, { html: '<div>Typed on the train</div>' });
  one = await it.reload(one);
  expect(texts(one)).toEqual(['Typed on the train']);
  it.server.turn('offline', false);
  const headers = { authorization: 'Bearer stand-in', 'x-email-server': '1' };
  const { ok } = await it.server.fetch(`/api/drafts/${draft}${how === 'sent' ? '/send' : ''}`, how === 'sent' ? { method: 'POST', headers, body: JSON.stringify({ revision, key: crypto.randomUUID() }) } : { method: 'DELETE', headers });
  expect(ok).toBe(true);
  await until(() => plans().some((x) => x.html === '<div>Typed on the train</div>'));
  await settle();
  expect([texts(one), plans().length, plans()[0]!.id === draft]).toEqual([['Typed on the train'], 1, false]);
});
test('a disk that is full in the middle of a word: the letters that waited for room do not go over the later ones', async () => {
  const one = await it.open();
  await it.offline();
  const id = write(one, { html: '<div>o</div>' });
  await settle();
  // No room for the next write. When some was made the one after it is there already.
  const real = IDBObjectStore.prototype.put;
  let no = true;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'writing' && no) { no = false; throw new DOMException('no room', 'QuotaExceededError'); }
    return real.apply(this, args);
  });
  one.mail.drafts.write(id, { html: '<div>on</div>' });
  one.mail.drafts.write(id, { html: '<div>one</div>' });
  await until(() => !one.mail.drafts.pending().length);
  expect([no, (await it.store(one)).writing.filter((x) => x.body.subject === 'Plan').map((x) => x.body.html)]).toEqual([false, ['<div>one</div>']]);
});
test('words of a closed tab that the store still refuses are not replaced by its older ones when the list of drafts comes', async () => {
  const one = await it.open(), id = write(one, { html: '<div>First words</div>' });
  await until(() => one.mail.drafts.state(id) === 'saved');
  await settle();
  const room = full('writing');
  await it.offline();
  one.mail.drafts.write(id, { html: '<div>First words, and more</div>' });
  await until(() => one.mail.atRisk() === 1);
  one.mail.leaveWords();
  it.kill(one);
  const two = await it.open();
  await until(() => two.mail.atRisk() === 1);
  const [draft] = plans();
  // The server says how it knows the draft, and only then the words go there.
  two.mail.drafts.told(draft!);
  await settle();
  expect(texts(two)).toEqual(['First words, and more']);
  two.mail.leaveWords();
  expect(it.kept.get(WORDS)).toContain('First words, and more');
  room();
  await it.offline(false);
  await until(() => plans()[0]!.html === '<div>First words, and more</div>' && !it.kept.has(WORDS));
  expect(plans().length).toBe(1);
});
test('another tab writes in the same draft before the store takes the words of a closed one: both are kept', async () => {
  const one = await it.open(), four = await it.open(), id = write(one, { html: '<div>First words</div>' });
  await until(() => one.mail.drafts.state(id) === 'saved' && texts(four).length === 1);
  await settle();
  const draft = plans()[0]!.id;
  await it.offline();
  const room = full('writing');
  one.mail.drafts.write(draft, { html: '<div>From the closed one</div>' });
  await until(() => one.mail.atRisk() === 1);
  one.mail.leaveWords();
  it.kill(one);
  const two = await it.open(), copy = inside(two.mail).copy!, real = copy.keepWriting.bind(copy);
  await until(() => two.mail.atRisk() === 1);
  copy.keepWriting = async () => ({ is: 'not' });
  room();
  four.mail.drafts.write(draft, { html: '<div>From another one</div>' });
  await until(async () => (await it.store(four)).writing.some((x) => x.body.html === '<div>From another one</div>'));
  copy.keepWriting = real;
  const both = ['From another one', 'From the closed one'];
  await until(() => texts(two).length === 2);
  await settle();
  expect([texts(two), (await it.store(two)).writing.map((x) => x.body.html!.replace(/<[^>]+>/g, '')).filter((x) => both.includes(x)).sort()]).toEqual([both, both]);
  await it.offline(false);
  const lie = () => plans().map((x) => x.html.replace(/<[^>]+>/g, '')).sort();
  await until(() => both.every((x) => lie().includes(x)));
  await settle();
  expect(lie()).toEqual(both);
});
test('words of a closed tab do not go over what was saved in the same draft since: they are the other version', async () => {
  const one = await it.open(), two = await it.open(), id = write(one);
  await until(() => plans().length === 1 && texts(two).length === 1 && !one.mail.drafts.all.get(id)!.unsaved);
  await settle();
  const draft = plans()[0]!.id;
  inside(one.mail).copy!.keepWriting = () => new Promise(() => {});
  one.mail.drafts.write(draft, { html: '<div>From the one that is closed.</div>' });
  one.mail.leaveWords();
  it.kill(one);
  two.mail.drafts.write(draft, { html: '<div>From the one that stays.</div>' });
  await until(() => two.mail.drafts.state(draft) === 'saved');
  await settle();
  const three = await it.open();
  await until(() => plans().length === 2);
  await settle();
  const both = ['From the one that is closed.', 'From the one that stays.'];
  expect([texts(three), plans().map((x) => x.html.replace(/<[^>]+>/g, '')).sort(), it.kept.has(WORDS)]).toEqual([both, both, false]);
  expect(it.server.draftList().find((x) => x.id === draft)!.html).toBe('<div>From the one that stays.</div>');
});
test('drafts are asked for when somebody is in, and not in the moment before', async () => {
  it.signedIn();
  it.server.turn('offline', true);
  const { mail } = it.page();
  void mail.enter();
  await until(() => !mail.line.up);
  it.server.turn('offline', false);
  await until(() => mail.phase === 'in');
  await mail.draftsHere();
  await settle();
  expect(it.asked(/GET .*\/drafts/).length).toBe(1);
});
test('signed out by hand in another tab while words are on their way into the store: none of them is left on this device', async () => {
  const one = await it.open(), two = await it.open();
  inside(two.mail).copy!.keepWriting = () => new Promise(() => {});
  write(two);
  // The other tab has cleaned up already, and this one hears of it only now.
  it.kept.set('deft-email:leaving', 'true');
  two.mail.leave('ended');
  expect([two.mail.out.why, it.kept.has(WORDS)]).toEqual(['by-hand', false]);
  one.mail.leave('by-hand');
});
test('words that were left when the page was put away do not come back over what was written after them, with a line and without one', async () => {
  for (const line of [true, false]) {
    let one = await it.open();
    if (!line) await it.offline();
    const id = write(one, { html: '<div>A</div>' });
    one.mail.leaveWords();
    expect(it.kept.has(WORDS)).toBe(true);
    // The store has them, and the page lives on.
    await until(() => !it.kept.has(WORDS));
    // Once more, and this time the page can not take them away.
    one.mail.drafts.write(id, { html: '<div>A b</div>' });
    one.mail.leaveWords();
    const older = it.kept.get(WORDS)!;
    one.mail.drafts.write(id, { html: '<div>A b, and more.</div>' });
    await settle();
    expect(it.kept.has(WORDS)).toBe(false);
    it.kept.set(WORDS, older);
    it.kill(one);
    one = await it.open();
    await settle();
    expect([line, texts(one)]).toEqual([line, ['A b, and more.']]);
    it.close(); it = new Browser();
  }
});
test('words that the store refuses are left however often the page is put away, and go as soon as the store has them', async () => {
  let one = await it.open();
  await it.offline();
  let room = full('writing');
  const id = write(one);
  await until(() => one.mail.atRisk() === 1);
  one.mail.leaveWords();
  one.mail.leaveWords();
  room();
  // It comes back, and there is room again.
  await until(() => one.mail.atRisk() === 0);
  expect(it.kept.has(WORDS)).toBe(false);
  room = full('writing');
  one.mail.drafts.write(id, { html: '<div>Written later.</div>' });
  await until(() => one.mail.atRisk() === 1);
  one.mail.leaveWords();
  one.mail.leaveWords();
  it.kill(one);
  room();
  one = await it.open();
  await settle();
  expect(texts(one)).toEqual(['Written later.']);
});
test('of two drafts that were left only the one that the store does not have stays', async () => {
  const one = await it.open(), copy = inside(one.mail).copy!, real = copy.keepWriting.bind(copy);
  await it.offline();
  write(one, { subject: 'Kept' });
  const id = write(one), go = new Promise(() => {});
  await until(async () => (await it.store(one)).writing.filter((x) => x.unsaved).length === 2);
  copy.keepWriting = ((...given: Parameters<typeof real>) => (given[0].id === id ? go : real(...given))) as typeof real;
  one.mail.drafts.write(one.mail.drafts.list().find((x) => x.body.subject === 'Kept')!.id, { html: '<div>Taken.</div>' });
  one.mail.drafts.write(id, { html: '<div>Not taken.</div>' });
  one.mail.leaveWords();
  const left = () => (Object.values(JSON.parse(it.kept.get(WORDS) ?? '{}')) as { all: { body: { html: string } }[] }[]).flatMap((x) => x.all.map((y) => y.body.html));
  expect(left().sort()).toEqual(['<div>Not taken.</div>', '<div>Taken.</div>']);
  await until(() => left().length === 1);
  expect(left()).toEqual(['<div>Not taken.</div>']);
});
test('in the moment in which the session is gone another tab can see that this device is locked', async () => {
  const one = await it.open(), gone = it.kept.delete.bind(it.kept);
  let locked: boolean | null = null;
  it.kept.delete = (key) => { if (key === SESSION) locked = it.kept.has(LOCKED); return gone(key); };
  it.server.turn('signOutAll', 'ended');
  await until(() => one.mail.phase === 'signed-out');
  expect([locked, one.mail.out.why]).toEqual([true, 'ended']);
});
test('signing out with a second tab open leaves nothing on this device, whichever of the two hears of it first', async () => {
  const one = await it.open(), two = await it.open(), real = it.server.fetch, { who } = inside(one.mail).copy!;
  await until(async () => (await Copy.open(who, it.indexedDB)).read(it.clock).then((kept) => kept.rows.length > 0));
  // The other tab hears of the end before this one has its answer.
  it.server.fetch = async (url, init) => { const answer = await real(url, init); if (/auth\/out$/.test(String(url))) await until(() => two.mail.phase === 'signed-out'); return answer; };
  await one.mail.signOut();
  expect([one.mail.phase, one.mail.out.why, one.mail.out.locked, two.mail.phase, two.mail.out.locked]).toEqual(['signed-out', 'by-hand', null, 'signed-out', null]);
  const left = await (await Copy.open(who, it.indexedDB)).read(it.clock);
  expect([left.me, left.rows, left.writing]).toEqual([null, [], []]);
});
