/** A window that Deft opens for one person: `/for#<person>.<workspace>`. Whoever else is signed in to Email in this browser is not shown, not named and not signed out. */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Copy } from './copy.ts';
import { startFor } from './for.ts';
import { keepNames, takeNames, type For } from './names.ts';
import { LOCKED, SESSION, type Session } from './session.ts';
import { Browser, settle, texts, until, write, type Tab } from './stand-in/browser.ts';

let it: Browser, at: { pathname: string; hash: string }, tabStore: Map<string, string>;
beforeEach(() => {
  slow = null;
  it = new Browser(); at = { pathname: '/', hash: '' }; tabStore = new Map();
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => tabStore.get(key) ?? null, setItem: (key: string, value: string) => void tabStore.set(key, value), removeItem: (key: string) => void tabStore.delete(key) });
  vi.stubGlobal('location', at);
  vi.stubGlobal('history', { replaceState: (_: unknown, __: string, to: string) => { Object.assign(at, { pathname: to, hash: '' }); } });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); it.close(); });

const kept = () => JSON.parse(it.kept.get(SESSION) ?? 'null') as Session | null, asked = (what = /./) => it.server.heard.filter((one) => what.test(one.line)).length;
let slow: Promise<void> | null = null;
type Window = Tab & { went: string[]; /** So often it was said that the sign-in of somebody else is over here. */ others: () => number; done: Promise<void> };
/** One load of the page in this tab, at this address. */
function load(path = '/', search = ''): Window {
  const [pathname = '/', hash = ''] = path.split('#');
  Object.assign(at, { pathname, hash: hash && `#${hash}` });
  let others = 0;
  const tab = it.page(), went: string[] = [], names = takeNames(), place = { search, clean: () => { at.pathname = '/for'; }, go: (url: string) => void went.push(url), other: async () => { others++; await slow; } };
  if (!names) throw new Error('there are no names in this tab');
  return { ...tab, went, others: () => others, done: startFor(tab.mail, names, place) };
}
/** Deft sends the browser back. */
const back = (from: Window, change: Record<string, string | null> = {}) => { const { searchParams } = new URL(from.went.at(-1)!); for (const [name, value] of Object.entries(change)) if (value === null) searchParams.delete(name); else searchParams.set(name, value); it.kill(from); return load('/signed-in', `?${searchParams}`); };
async function signedIn(person: string, close = true): Promise<Tab> {
  it.server.turn('signInAs', person);
  const tab = it.page(), { searchParams } = new URL(await tab.mail.signIn());
  await tab.mail.finish(searchParams.get('code')!, searchParams.get('state')!);
  void tab.mail.enter();
  await until(() => tab.mail.phase === 'in' && kept()?.who?.person === person);
  if (close) { await settle(); it.kill(tab); }
  return tab;
}
const is = (tab: Window, what: string) => until(() => tab.mail.gate?.is === what), isIn = (tab: Tab, person = 'ines') => until(() => tab.mail.phase === 'in' && tab.mail.me?.person.id === person);
const MINE = '/for#ines.saltmarsh';

test('the names go from the address at once, which stays that of such a window, and stay in this tab, whatever is opened in it', () => {
  const read = (path: string) => { const [pathname, hash] = path.split('#'); Object.assign(at, { pathname, hash: hash ? `#${hash}` : '' }); return [takeNames(), at.pathname + at.hash]; };
  const it = { person: 'a-1', workspace: 'w_2', back: false };
  expect(read('/')).toEqual([null, '/']);
  expect(read('/for')).toEqual([null, '/for']);
  expect(read('/for#a-1.w_2')).toEqual([it, '/for']);
  expect(read('/for')).toEqual([it, '/for']);
  expect(read('/')).toEqual([it, '/']);
  expect(read('/t/x#a.b')).toEqual([it, '/t/x#a.b']);
  expect(read('/for#a-1.w_2.back')).toEqual([{ ...it, back: true }, '/for']);
  // What Deft would never write fits nobody.
  expect(read('/for#a-1')).toEqual([{ ...it, workspace: '' }, '/for']);
  keepNames(null);
  expect(read('/')).toEqual([null, '/']);
  tabStore.set('deft-email:for', '{');
  expect(read('/')[0]).toBeNull();
});

test('the same person in the same workspace: the ordinary inbox, and from then on an ordinary window', async () => {
  await signedIn('ines');
  for (const path of [MINE, `${MINE}.back`]) {
    const tab = load(path);
    await isIn(tab); await tab.done;
    expect([tab.went, tab.mail.gate, tabStore.size, tab.others()]).toEqual([[], null, 0, 0]);
    it.kill(tab);
  }
});

test('nobody is signed in: straight on to Deft, and back into the inbox', async () => {
  const tab = load(MINE);
  await until(() => tab.went.length);
  expect([tab.mail.gate!.is, tab.mail.phase]).toEqual(['going', 'asking']);
  const next = back(tab);
  await isIn(next); await next.done;
  expect([kept()!.who, tabStore.size, next.mail.gate]).toEqual([expect.objectContaining({ person: 'ines', workspace: 'saltmarsh' }), 0, null]);
});

test('for the frame: the sign-in is written down once, with the name, when the server has said whose it is, and nothing of the mail is fetched', async () => {
  const tab = load(`${MINE}.back`), wrote: (Session | null)[] = [], set = it.kept.set.bind(it.kept);
  await until(() => tab.went.length);
  it.kept.set = (key, value) => { if (key === SESSION) wrote.push(JSON.parse(value) as Session); return set(key, value); };
  const before = asked(), wait = it.hold(/^GET \/api\/me/), next = back(tab);
  await until(() => wait.held);
  await settle();
  expect([wrote, kept()]).toEqual([[], null]);
  wait.go();
  await is(next, 'done');
  expect(wrote).toEqual([expect.objectContaining({ name: 'Ines Marlow', who: { deft: 'https://deft.example', workspace: 'saltmarsh', person: 'ines' } })]);
  expect([it.server.heard.slice(before).map((one) => one.line), next.mail.phase, tabStore.size]).toEqual([['POST /api/auth/finish', 'GET /api/me'], 'asking', 0]);
});

/** Tomás is signed in, and has something here that is not with the server. */
async function tomas() {
  const theirs = await signedIn('tomas', false);
  await it.offline();
  write(theirs);
  await settle();
  it.kill(theirs);
  await it.offline(false);
  it.kept.set(LOCKED, JSON.stringify({ who: { deft: 'https://deft.example', person: 'jonas', workspace: 'saltmarsh' }, name: 'Jonas Weber', unsent: 3 }));
  const { session } = kept()!, before = [it.kept.get(SESSION), it.kept.get(LOCKED)], open = vi.spyOn(Copy, 'open'), { fetch } = it.server;
  let theirsAsked = 0;
  it.server.fetch = (url, init) => { if (new Headers(init?.headers).get('authorization') === `Bearer ${session}`) theirsAsked++; return fetch(url, init); };
  return {
    /** Nothing of anybody was read, asked or named, and the sign-in and the lock are as they were. */
    untouched: (tab: Window) => {
      expect([tab.mail.phase, tab.mail.me, tab.mail.book.base.size, tab.mail.drafts.list().length, open.mock.calls.length, theirsAsked]).toEqual(['asking', null, 0, 0, 0, 0]);
      expect([it.kept.get(SESSION), it.kept.get(LOCKED)]).toEqual(before);
      expect(JSON.stringify([tab.mail.gate, tab.mail.out, [...tabStore]])).not.toMatch(/Tom|Jonas|tomas/);
    },
    session,
  };
}

test('somebody else is signed in: straight on to Deft. After a no, a reload, an answer nobody asked for and one that is too late it is "Sign in to Email", and never their inbox', async () => {
  const { untouched } = await tomas(), first = load(MINE);
  await until(() => first.went.length);
  untouched(first);
  it.server.turn('signInAs', 'ines');
  const no = back(first, { code: null, error: 'access_denied' });
  await is(no, 'again');
  untouched(no);
  expect(no.mail.gate!.said!.text).toBe('Deft did not sign you in.');
  it.kill(no);
  const again = load();
  await is(again, 'again');
  untouched(again);
  expect([again.mail.gate!.said!.text, again.went]).toEqual(['Deft did not sign you in.', []]);
  it.kill(again);
  const unasked = load('/signed-in', '?code=code-9&state=state-9');
  await is(unasked, 'again');
  untouched(unasked);
  expect(unasked.mail.gate!.said!.text).toBe('This sign-in was not begun here, or it took too long.');
  // "Try again" goes to Deft once more. The answer comes after an hour.
  unasked.mail.gate!.again!();
  await until(() => unasked.went.length);
  untouched(unasked);
  it.clock += 61 * 60_000;
  const late = back(unasked);
  await is(late, 'again');
  untouched(late);
  // Back by the button of the browser, and without a word.
  it.kill(late);
  const bare = load('/signed-in');
  await is(bare, 'again');
  untouched(bare);
  // And a yes signs in the person of the address.
  bare.mail.gate!.again!();
  await until(() => bare.went.length);
  const yes = back(bare);
  await isIn(yes); await yes.done;
  expect(kept()!.who!.person).toBe('ines');
  it.kill(yes);
  // What the other one had written is still theirs.
  const theirs = await signedIn('tomas', false);
  await until(() => theirs.mail.drafts.list().some((one) => one.body.subject === 'Plan'));
});

test('once this person has signed in, the sign-in of somebody else that was kept here is over, also at the server. What they were just typing in another window is still theirs', async () => {
  const theirs = await signedIn('tomas', false), { session } = kept()!;
  it.server.turn('signInAs', 'ines');
  const tab = load(MINE), alive = () => (it.server as unknown as { sessions: Map<string, unknown> }).sessions.has(session);
  theirs.mail.field(() => { write(theirs, { html: '<div>Typed just now.</div>' }); });
  await until(() => tab.went.length);
  expect([alive(), tab.others()]).toEqual([true, 0]);
  const next = back(tab);
  await isIn(next); await next.done;
  await until(() => !alive());
  expect([next.others(), theirs.mail.phase, kept()!.who!.person]).toEqual([1, 'signed-out', 'ines']);
  it.kill(next); it.kill(theirs);
  const again = await signedIn('tomas', false);
  await until(() => texts(again).includes('Typed just now.'));
});

test('for the frame, it says that this window can be closed only when the sign-in before and its notices are over', async () => {
  it.kill(await signedIn('tomas', false));
  const { session } = kept()!, alive = () => (it.server as unknown as { sessions: Map<string, unknown> }).sessions.has(session);
  it.server.turn('signInAs', 'ines');
  const tab = load(`${MINE}.back`);
  await until(() => tab.went.length);
  let go = () => {};
  slow = new Promise((done) => { go = done; });
  const before = asked(/^GET \/api\/me/), next = back(tab);
  await until(() => next.others() && !alive());
  await settle();
  // Whose the new one is was asked, and nothing else.
  expect([next.mail.gate?.is, kept()!.who!.person, asked(/^GET \/api\/me/) - before]).toEqual([undefined, 'ines', 1]);
  go();
  await is(next, 'done');
});

test('a browser that keeps nothing for this window: it says so, and nobody goes to Deft and comes back as somebody else', async () => {
  const at = load(MINE);
  await until(() => at.went.length);
  it.kill(at);
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); }, removeItem: () => {} });
  const tab = load(MINE);
  await is(tab, 'again');
  expect([tab.mail.gate!.said!.text, tab.went]).toEqual(['This browser keeps nothing for Email, so a sign-in would not hold.', []]);
  // Loaded once more, it is for the same person, and not the inbox of whoever is signed in here.
  expect(takeNames()).toEqual({ person: 'ines', workspace: 'saltmarsh', back: false });
});

test('Deft names somebody else than the address: nothing is written down, the new session ends, and the old one goes on', async () => {
  const { untouched, session } = await tomas(), first = load(`${MINE}.back`);
  await until(() => first.went.length);
  // Tomás is signed in at Deft too.
  const wrong = back(first);
  await is(wrong, 'again');
  untouched(wrong);
  expect(wrong.mail.gate!.said!.text).toBe('You are signed in to Deft as somebody else here.');
  await until(() => asked(/^POST \/api\/auth\/out/));
  await settle();
  const sessions = [...(it.server as unknown as { sessions: Map<string, unknown> }).sessions.keys()];
  expect([sessions.includes(session), sessions.filter((one) => one !== 'stand-in'), wrong.others()]).toEqual([true, [session], 0]);
  it.kill(wrong);
  // It stays with "for the frame" over all of this.
  it.server.turn('signInAs', 'ines');
  const again = load();
  await is(again, 'again');
  again.mail.gate!.again!();
  await until(() => again.went.length);
  await is(back(again), 'done');
});

test('the server does not say who it is: nothing is written down', async () => {
  const { untouched } = await tomas(), first = load(MINE);
  await until(() => first.went.length);
  it.server.turn('signInAs', 'ines');
  it.lose(/^GET \/api\/me/);
  const none = back(first);
  await is(none, 'again');
  untouched(none);
  expect(none.mail.gate!.said).toEqual({ text: 'Email could not be reached.', fix: 'Check your connection.' });
});

test('a sign-in of which nobody knows yet whose it is stays when it is somebody else\'s', async () => {
  it.server.turn('signInAs', 'tomas');
  const other = it.page(), { searchParams } = new URL(await other.mail.signIn());
  await other.mail.finish(searchParams.get('code')!, searchParams.get('state')!);
  it.kill(other);
  const before = kept(), tab = load(MINE);
  expect(before!.who).toBeNull();
  await until(() => tab.went.length);
  // The answer of the server was heard, so its number is known now. Nothing else of it is another one.
  expect([kept(), tab.mail.phase]).toEqual([{ ...before, server: '1' }, 'asking']);
});

test('Email can not be reached on the way to Deft: it says so, and is tried again with a press', async () => {
  await it.offline();
  const tab = load(MINE);
  await is(tab, 'again');
  expect([tab.mail.gate!.said, tab.went]).toEqual([{ text: 'Email could not be reached.', fix: 'Check your connection.' }, []]);
  it.server.turn('offline', false);
  tab.mail.gate!.again!();
  await until(() => tab.went.length);
});

test('the mail is on the screen and the server has not answered yet: the names are gone by then, so that the way to Deft for one more permission is an ordinary one', async () => {
  await signedIn('ines');
  const wait = it.hold(/^GET \/api\/me/), tab = load(MINE);
  await until(() => wait.held && tab.mail.phase === 'in');
  expect([tabStore.size, tab.mail.gate]).toEqual([0, null]);
  wait.go();
  await tab.done;
  expect(tab.mail.phase).toBe('in');
});

test('that person is signed in, nothing of their mail is here, and Email is not reached: it says so, and opens by itself', async () => {
  await signedIn('ines');
  it.indexedDB = new IDBFactory();
  await it.offline();
  const tab = load(MINE);
  await until(() => tab.mail.out.problem);
  expect([tab.mail.gate, tab.mail.phase, tab.mail.out.problem!.text]).toEqual([null, 'asking', 'Email could not be reached.']);
  it.server.turn('offline', false);
  await isIn(tab);
});

test('signed out by hand while the window is still opening: that is what it says, and nobody goes to Deft', async () => {
  await signedIn('ines');
  const wait = it.hold(/^GET \/api\/me/), tab = load(MINE);
  await until(() => wait.held && tab.mail.phase === 'in');
  await tab.mail.signOut();
  await tab.done;
  expect([tab.mail.phase, tab.mail.out.why, tab.mail.gate, tab.went, tabStore.size]).toEqual(['signed-out', 'by-hand', null, [], 0]);
  wait.go();
});

test('a sign-in of that person that has ended goes on to Deft, and one that Deft refuses says so', async () => {
  await signedIn('ines');
  it.server.turn('signOutAll', 'ended');
  const ended = load(MINE);
  await until(() => ended.went.length);
  it.kill(ended);
  await signedIn('ines');
  it.server.turn('signOutAll', 'refused');
  const refused = load(MINE);
  await is(refused, 'again');
  expect([refused.went, refused.mail.gate!.said!.text]).toEqual([[], 'You cannot use Email here any more.']);
});

test('signed in meanwhile in another tab: "Try again" opens the inbox', async () => {
  tabStore.set('deft-email:for', JSON.stringify({ person: 'ines', workspace: 'saltmarsh', back: false, went: true, why: null } satisfies For));
  const tab = load();
  await is(tab, 'again');
  await signedIn('ines');
  tab.mail.gate!.again!();
  await isIn(tab);
  expect(tab.went).toEqual([]);
});
