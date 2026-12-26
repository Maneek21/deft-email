/** Email in a frame of Deft: who may speak, whose mail is shown, and how a sign-in out of another tab comes in. */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Copy } from './copy.ts';
import { PACE, startInFrame, type Around } from './framed.ts';
import { noting } from '../deft/notes.ts';
import { noteBack } from './out.ts';
import type { Mail } from './mail.ts';
import { LOCKED, SESSION, type Session } from './session.ts';
import { Browser, settle, texts, until, write, type Tab } from './stand-in/browser.ts';

const DEFT = 'https://deft.example';
const INES = { person: 'ines', workspace: 'saltmarsh' }, TOMAS = { person: 'tomas', workspace: 'saltmarsh' }, now = (who = INES, more = {}) => ({ is: 'deft', v: 1, say: 'now', ...who, look: 'light', shown: true, ...more });
let it: Browser;
beforeEach(() => { it = new Browser(); });
afterEach(() => { vi.restoreAllMocks(); it.close(); });

type Deft = { answers: object | null; visible: boolean; /** So often the notices of the person were ended. */ silent: number; heard: { to: string; words: unknown }[]; looks: boolean[]; say: (data: unknown, origin?: string, source?: unknown) => void; fire: (what: string, event?: unknown) => void; said: () => string[]; place: Around };
/** The page of Deft around the frame, and the browser. Nothing but what a test does happens by itself: the clock stands still where `pace` says nothing else. */
function around({ answers = now() as object | null, ...more }: Partial<Around> & { answers?: object | null } = {}) {
  const heard: { to: string; words: unknown }[] = [], listeners = new Map<string, Set<(event: unknown) => void>>(), looks: boolean[] = [];
  const top = { postMessage: (words: { say: string }, to: string) => { heard.push({ to, words }); if (words.say === 'ready' && deft.answers) say(deft.answers); } }, still = 1e9;
  const say = (data: unknown, origin = DEFT, source: unknown = top) => queueMicrotask(() => fire('message', { data, origin, source })), fire = (what: string, event: unknown = {}) => listeners.get(what)?.forEach((one) => one(event));
  const self = { addEventListener: (what: string, one: (event: unknown) => void) => { if (!listeners.has(what)) listeners.set(what, new Set()); listeners.get(what)!.add(one); }, removeEventListener: (what: string, one: (event: unknown) => void) => void listeners.get(what)?.delete(one) };
  const deft: Deft = { answers, visible: true, silent: 0, heard, looks, say, fire, said: () => heard.map(({ words }) => (words as { say: string }).say), place: { deft: DEFT, apart: false, windows: { self, top } as unknown as Around['windows'], lookLike: (dark: boolean) => void looks.push(dark), visible: (): boolean => deft.visible, silent: async () => { deft.silent++; }, ...more, pace: { ask: 5, patience: 60, every: still, atMost: still, back: still, ...more.pace } } };
  return deft;
}
const open = (deft = around()): { deft: typeof deft; mail: Mail; tab: Tab } => { const tab = it.page(); startInFrame(tab.mail, deft.place); return { deft, tab, mail: tab.mail }; };
const kept = () => JSON.parse(it.kept.get(SESSION) ?? 'null') as Session | null;
const asked = (what = /./) => it.server.heard.filter((one) => what.test(one.line)).length;
/** Somebody signs in at Email's own address, in another tab. */
async function signIn(person = 'ines'): Promise<Tab> {
  it.server.turn('signInAs', person);
  const tab = it.page(), { searchParams } = new URL(await tab.mail.signIn());
  expect(await tab.mail.finish(searchParams.get('code')!, searchParams.get('state')!)).toBe(true);
  void tab.mail.enter();
  await until(() => tab.mail.phase === 'in' && kept()?.who?.person === person);
  return tab;
}
const isIn = (mail: Mail, person = 'ines') => until(() => mail.phase === 'in' && mail.me?.person.id === person);
const nothing = (mail: Mail) => expect([mail.phase === 'in', mail.me, mail.book.base.size, mail.drafts.list().length, mail.session]).toEqual([false, null, 0, 0, null]);

test('it says that it is ready to the page of Deft alone, and opens the mail of the person that Deft names', async () => {
  await signIn();
  const { deft, mail } = open();
  await isIn(mail);
  expect(deft.heard).toEqual([{ to: DEFT, words: { is: 'deft-app', v: 1, say: 'ready' } }]);
});

test('nothing is shown or asked before Deft answers. It says so in the end, and an answer after that still counts', async () => {
  await signIn();
  const { deft, mail } = open(around({ answers: null })), before = asked(), phases = new Set<string>();
  mail.subscribe(() => phases.add(mail.phase));
  await until(() => mail.gate?.is === 'said');
  expect([mail.gate!.said!.text, [...phases], asked() - before, deft.heard.length > 3]).toEqual(['Deft does not answer.', ['asking'], 0, true]);
  deft.say(now());
  await isIn(mail);
});

test('what comes from another address or another window, or has another shape, changes nothing', async () => {
  await signIn();
  const { deft, mail } = open(around({ answers: null })), { say, ...less } = now();
  const wrong: unknown[] = [null, 'now', 1, [], ['deft', 1, 'now'], {}, new Map(Object.entries(now())), { ...less, say: 'who' }, less, { ...now(), v: 2 }, { ...now(), v: '1' }, { ...now(), is: 'deft-app' }, { ...now(), more: 1 }, { ...now(), look: 'blue' }, { ...now(), shown: 'true' }, { ...now(), person: null }, { ...now(), person: '' }, { ...now(), person: 'a/b' }, { ...now(), person: 'a'.repeat(201) }, { ...now(), workspace: 7 }, { ...now(), workspace: undefined }, { is: 'deft', v: 1, say: 'out', person: 'ines' }, { app: 'deft-email', v: 1, is: 'now', ...INES }];
  const all = () => {
    for (const one of wrong) deft.say(one);
    for (const one of [now(TOMAS), now(INES, { look: 'dark' }), { is: 'deft', v: 1, say: 'out' }]) { deft.say(one, 'https://other.example'); deft.say(one, 'null'); deft.say(one, `${DEFT}.other.example`); deft.say(one, DEFT, {}); deft.say(one, DEFT, null); }
  };
  all();
  await settle();
  nothing(mail);
  expect([deft.looks, say]).toEqual([[], 'now']);
  deft.say(now());
  await isIn(mail);
  all();
  await settle();
  expect([mail.phase, mail.me!.person.id, deft.looks, deft.said().includes('gone'), kept()?.who?.person]).toEqual(['in', 'ines', [false], false, 'ines']);
});

test('with nobody signed in it shows the way to sign in, and goes on with the sign-in out of another tab: when the browser tells of it, when the person is back, when Deft shows it again, and by the clock', async () => {
  for (const how of ['storage', 'focus', 'visibilitychange', 'shown', 'clock']) {
    it = new Browser();
    const { deft, mail } = open(around({ pace: how === 'clock' ? { every: 5 } : {} }));
    await until(() => mail.gate?.is === 'sign-in');
    expect(mail.gate!.names).toMatchObject(INES);
    expect(asked()).toBe(0);
    if (how === 'shown') deft.say(now(INES, { shown: false }));
    const own = await signIn();
    await settle();
    if (how !== 'clock') { nothing(mail); if (how === 'shown') deft.say(now()); else deft.fire(how); }
    await isIn(mail);
    expect([how, own.mail.phase, mail.gate]).toEqual([how, 'in', null]);
    it.close();
  }
});

test('the sign-in of somebody else: nothing of theirs is read, asked or named, and it stays as it is. The person who signs in then sees their own', async () => {
  const theirs = await signIn('tomas');
  await it.kill(theirs);
  it.kept.set(LOCKED, JSON.stringify({ who: { deft: DEFT, ...INES }, name: 'Ines Marlow', unsent: 2 }));
  const before = [kept(), it.kept.get(LOCKED)], heard = asked(), read = vi.spyOn(Copy, 'open'), { deft, mail } = open();
  await until(() => mail.gate?.is === 'sign-in');
  for (const one of ['storage', 'focus', 'visibilitychange']) deft.fire(one);
  await settle();
  nothing(mail);
  expect([read.mock.calls.length, asked() - heard, [kept(), it.kept.get(LOCKED)], JSON.stringify([mail.gate, mail.out])]).toEqual([0, 0, before, expect.not.stringMatching(/Tom|Ines /)]);
  await signIn('ines');
  deft.fire('storage');
  await isIn(mail);
});

test('a sign-in of which nobody knows yet whose it is: the server is asked once, and when it is somebody else\'s it stays', async () => {
  it.server.turn('signInAs', 'tomas');
  const other = it.page(), { searchParams } = new URL(await other.mail.signIn());
  await other.mail.finish(searchParams.get('code')!, searchParams.get('state')!);
  it.kill(other);
  expect(kept()!.who).toBeNull();
  const { session } = kept()!, { deft, mail } = open(), seen = new Set<string>();
  mail.subscribe(() => { if (mail.me) seen.add(mail.me.person.id); });
  await until(() => mail.gate?.is === 'sign-in');
  for (let i = 0; i < 3; i++) { deft.fire('focus'); await settle(5); }
  nothing(mail);
  expect([asked(/^GET \/api\/me/), kept()!.session, it.kept.has(LOCKED) && it.kept.get(LOCKED) !== 'null', [...seen]]).toEqual([1, session, false, []]);
});

test('when Deft names another person, the mail is gone at once, and the sign-in of the first one stays', async () => {
  await signIn();
  const { deft, mail } = open(), phases: string[] = [];
  await isIn(mail);
  await until(() => mail.phase === 'in');
  mail.subscribe(() => phases.push(mail.phase));
  deft.say(now(TOMAS));
  await until(() => mail.gate?.is === 'sign-in');
  nothing(mail);
  expect([phases.includes('in'), kept()?.who?.person]).toEqual([false, 'ines']);
  deft.say(now({ person: 'ines', workspace: 'other' }));
  await settle();
  nothing(mail);
  deft.say(now());
  await isIn(mail);
});

test('words that nobody had yet when Deft names another person are there again for the one who wrote them', async () => {
  it.kill(await signIn());
  const { deft, mail, tab } = open();
  await isIn(mail);
  await it.offline();
  mail.field(() => { write(tab, { html: '<div>Typed just now.</div>' }); });
  deft.say(now(TOMAS));
  await until(() => mail.gate?.is === 'sign-in');
  nothing(mail);
  deft.say(now());
  await until(() => texts(tab).includes('Typed just now.'));
});

test('a session that ran out locks what was written, and the same person has it again after a sign-in', async () => {
  await signIn().then((tab) => it.kill(tab));
  const { deft, mail, tab } = open();
  await isIn(mail);
  await it.offline();
  write(tab);
  await settle();
  it.server.turn('signOutAll', 'ended');
  it.server.turn('offline', false);
  await until(() => mail.gate?.is === 'sign-in');
  nothing(mail);
  expect([kept(), JSON.parse(it.kept.get(LOCKED)!)]).toEqual([null, expect.objectContaining({ name: 'Ines Marlow', unsent: 1 })]);
  it.kill(await signIn());
  deft.fire('storage');
  await isIn(mail);
  await until(() => texts(tab).length === 1);
});

test('"out" ends it like a session that ran out: first the session is forgotten, then Deft hears of it, and the server is told by a request that outlives the page', async () => {
  const own = await signIn();
  let quiet = () => {};
  const silent = () => new Promise<void>((done) => { quiet = done; }), { deft, mail, tab } = open(around({ silent })), gone: (string | null)[] = [], real = it.server.fetch, told: (RequestInit | undefined)[] = [];
  await isIn(mail);
  await it.offline();
  write(tab);
  await it.offline(false);
  it.server.fetch = (url, init) => { if (/auth\/out/.test(String(url))) told.push(init); return real(url, init); };
  const say = deft.place.windows.top.postMessage as (words: unknown, to: unknown) => void;
  deft.place.windows.top.postMessage = ((words: { say: string }, to: string) => { if (words.say === 'gone') gone.push(it.kept.get(SESSION) ?? null); say(words, to); }) as Window['postMessage'];
  // The words are not with the server when it ends.
  const late = it.hold(/^(POST|PATCH) \/api\/drafts/);
  tab.mail.drafts.write(null, { mode: 'new', mailbox: 'ines', subject: 'Plan', html: '<div>Last words.</div>' });
  deft.say({ is: 'deft', v: 1, say: 'out' });
  await until(() => mail.gate?.is === 'said');
  nothing(mail);
  // Their notices on this device end first: with that word Deft takes the page away.
  await settle();
  expect(gone).toEqual([]);
  quiet();
  await until(() => gone.length);
  expect([gone, mail.gate!.said!.text, JSON.parse(it.kept.get(LOCKED)!).name]).toEqual([[null], 'You are signed out of Deft.', 'Ines Marlow']);
  expect([told.length, told[0]!.keepalive]).toEqual([1, true]);
  late.go();
  // The other window of the same person is locked with it.
  await until(() => own.mail.phase === 'signed-out');
  expect(own.mail.out.why).toBe('ended');
  // Until Deft names somebody again nothing opens, whatever happens here.
  it.kill(await signIn());
  for (const one of ['storage', 'focus']) deft.fire(one);
  await settle();
  nothing(mail);
  deft.say(now());
  await isIn(mail);
  await until(() => texts(tab).includes('Last words.'));
});

test('right after a sign-in for the frame, before the server has said anything here, "out" ends it at once: the number of the server is kept with it', async () => {
  it.kill(await signIn());
  const { session, server } = kept()!;
  expect(server).toBeTruthy();
  it.indexedDB = new IDBFactory();
  const wait = it.hold(/^GET \/api\/me/), { deft } = open();
  await until(() => wait.held);
  deft.say({ is: 'deft', v: 1, say: 'out' });
  await until(() => deft.said().includes('gone'));
  await until(() => !(it.server as unknown as { sessions: Map<string, unknown> }).sessions.has(session));
  expect(wait.held).toBe(1);
  wait.go();
});

test('a session that was written down without the number of the server gets it with the next answer', async () => {
  it.kill(await signIn());
  const { server, ...less } = kept()!;
  it.kept.set(SESSION, JSON.stringify(less));
  await it.open();
  await until(() => Boolean(kept()!.server));
  expect(kept()).toMatchObject({ session: less.session, who: less.who, server });
});

test('the server ends a session of which not even that is known: Deft, which takes the page away then, hears of the end after that', async () => {
  const own = await signIn(), { session, server: _, ...less } = kept()!;
  it.kill(own);
  it.kept.set(SESSION, JSON.stringify({ session, ...less }));
  // Nothing of the mail is here, as right after a sign-in for the frame.
  it.indexedDB = new IDBFactory();
  const wait = it.hold(/^GET \/api\/me/), { deft, mail } = open();
  await until(() => wait.held);
  deft.say({ is: 'deft', v: 1, say: 'out' });
  await until(() => mail.gate?.is === 'said');
  await settle();
  nothing(mail);
  expect([kept(), deft.said().includes('gone')]).toEqual([null, false]);
  wait.go();
  await until(() => deft.said().includes('gone'));
  const answer = await it.server.fetch('/api/me', { headers: { authorization: `Bearer ${session}` } });
  expect(answer.status).toBe(401);
});

test('signed out of Email by hand and in again: until the server answers the frame says that it opens, and has no sign-in of its own', async () => {
  it.kill(await signIn());
  const { deft, mail } = open(), phases = new Set<string>();
  await isIn(mail);
  await mail.signOut();
  await until(() => mail.gate?.is === 'sign-in');
  const own = it.page(), { searchParams } = new URL(await own.mail.signIn());
  await own.mail.finish(searchParams.get('code')!, searchParams.get('state')!);
  it.kill(own);
  const wait = it.hold(/^GET \/api\/me/);
  mail.subscribe(() => { if (!mail.gate) phases.add(mail.phase); });
  deft.fire('storage');
  await until(() => wait.held);
  expect([...phases]).toEqual(['asking']);
  wait.go();
  await isIn(mail);
  expect([...phases]).toEqual(['asking', 'in']);
});

test('once Deft has answered it is asked no more, also when it says "out" right after that', async () => {
  const { deft, mail } = open(around({ pace: { ask: 30 } }));
  await until(() => mail.gate?.is === 'sign-in');
  deft.say({ is: 'deft', v: 1, say: 'out' });
  await settle(80);
  expect([deft.said(), mail.gate!.said!.text]).toEqual([['ready', 'gone'], 'You are signed out of Deft.']);
});

test('notes that were being typed when "out" came are there again for the one who typed them, until they go on with them, and for nobody else', async () => {
  const own = await signIn(), { deft, mail } = open(), ASK = 'Ask Bea about', BOTH = `${ASK}\nThe other window`;
  await isIn(mail);
  noting(mail, 'proof', ASK);
  // Two windows, with words of their own for the same thread.
  noting(own.mail, 'proof', 'The other window'); noting(own.mail, 'flat', 'Two');
  // Its last words make the page draw itself anew, and that asks for the notes.
  own.mail.field(() => { write(own); }); own.mail.subscribe(() => { own.mail.begun(); });
  deft.say({ is: 'deft', v: 1, say: 'out' });
  await until(() => mail.gate?.is === 'said' && own.mail.phase === 'signed-out');
  expect([...mail.begun()]).toEqual([]);
  it.kill(own);
  const other = await signIn('tomas');
  expect([...other.mail.begun()]).toEqual([]);
  it.kill(other);
  const back = await signIn();
  expect(Object.fromEntries(back.mail.begun())).toEqual({ proof: BOTH, flat: 'Two' });
  // One is said, and the window is closed before the other one was seen. It does not come back from a second window, which had it too.
  const second = await it.open();
  expect(second.mail.begun().size).toBe(2);
  noting(back.mail, 'proof', '');
  second.mail.hide();
  it.kill(back); it.kill(second);
  const next = await it.open();
  expect([...next.mail.begun()]).toEqual([['flat', 'Two']]);
  // Changed in a window that is closed: the change stays, also when a window that shows it as it was goes later.
  const changed = await it.open();
  noting(changed.mail, 'flat', 'Three'); it.kill(changed);
  next.mail.hide(); it.kill(next);
  const after = await it.open();
  expect([...after.mail.begun()]).toEqual([['flat', 'Three']]);
  // Changed and changed back, or said and not taken by the server: it reads as before, and is still theirs.
  noting(after.mail, 'flat', 'Three!'); noting(after.mail, 'flat', 'Three');
  after.mail.hide(); it.kill(after);
  const third = await it.open();
  expect([...third.mail.begun()]).toEqual([['flat', 'Three']]);
  const refused = (tab: Tab, text: string) => noteBack(tab.mail, { what: { is: 'ask', thread: 'flat', ask: { name: 'addNote', in: { text } } } } as never);
  noting(third.mail, 'flat', ''); refused(third, 'Three');
  third.mail.hide(); it.kill(third);
  const fourth = await it.open();
  expect([...fourth.mail.begun()]).toEqual([['flat', 'Three']]);
  // One that waited since before comes back beside it.
  refused(fourth, 'One');
  fourth.mail.hide(); it.kill(fourth);
  const last = await it.open();
  expect([...last.mail.begun()]).toEqual([['flat', 'One\nThree']]);
  // Whoever signs out by hand leaves nothing.
  await last.mail.signOut();
  it.kill(last);
  expect([[...(await signIn()).mail.begun()], [...it.kept].filter(([key, value]) => /notes/.test(key) && value !== 'null')]).toEqual([[], []]);
});

test('a note is still theirs when another person signs in of whom nobody knows at first who it is', async () => {
  const own = await signIn();
  noting(own.mail, 'proof', 'Ask Bea about');
  it.server.turn('signInAs', 'tomas');
  const other = it.page(), { searchParams } = new URL(await other.mail.signIn());
  await other.mail.finish(searchParams.get('code')!, searchParams.get('state')!);
  await until(() => !own.mail.session);
  void other.mail.enter();
  await until(() => other.mail.phase === 'in' && own.mail.phase === 'signed-out');
  expect([...other.mail.begun()]).toEqual([]);
  it.kill(own); it.kill(other);
  expect([...(await signIn()).mail.begun()]).toEqual([['proof', 'Ask Bea about']]);
});

test('"out" as the first word of Deft: it is asked no more, and that stays what the page says', async () => {
  const { deft, mail } = open(around({ answers: null }));
  deft.say({ is: 'deft', v: 1, say: 'out' });
  await until(() => deft.said().includes('gone'));
  await settle(100);
  expect([deft.said().at(-1), mail.gate!.said!.text]).toEqual(['gone', 'You are signed out of Deft.']);
});

test('"out" leaves the sign-in of somebody else alone', async () => {
  it.kill(await signIn('tomas'));
  const { deft, mail } = open(), before = kept(), heard = asked();
  await until(() => mail.gate?.is === 'sign-in');
  deft.say({ is: 'deft', v: 1, say: 'out' });
  await until(() => deft.said().includes('gone'));
  await settle();
  expect([kept(), asked() - heard, deft.silent]).toEqual([before, 0, 0]);
});

test('the person is back from the other tab and there is still nothing: the way out, "Look again", and the sign-in that comes after all', async () => {
  const { deft, mail } = open(around({ pace: { back: 20 } }));
  await until(() => mail.gate?.is === 'sign-in');
  // Without a press on the link nobody was away.
  deft.fire('focus');
  await settle(60);
  expect(mail.gate!.is).toBe('sign-in');
  mail.gate!.pressed!();
  await settle(60);
  expect(mail.gate!.is).toBe('sign-in');
  // They only looked in and are away again.
  deft.fire('visibilitychange'); deft.visible = false;
  await settle(60);
  expect(mail.gate!.is).toBe('sign-in');
  deft.visible = true; deft.fire('visibilitychange');
  await until(() => mail.gate?.is === 'apart');
  expect(mail.gate!.names).toMatchObject(INES);
  deft.fire('focus');
  await settle();
  expect(mail.gate!.is).toBe('apart');
  mail.gate!.again!();
  await until(() => mail.gate?.is === 'sign-in');
  mail.gate!.pressed!();
  deft.say(now(INES, { shown: false })); deft.say(now());
  await until(() => mail.gate?.is === 'apart');
  await signIn();
  deft.fire('storage');
  await isIn(mail);
});

test('the clock ends after its time, and begins again with a press', async () => {
  const { mail } = open(around({ pace: { every: 5, atMost: 30 } }));
  await until(() => mail.gate?.is === 'sign-in');
  await settle(80);
  await signIn();
  await settle(60);
  nothing(mail);
  mail.gate!.pressed!();
  await isIn(mail);
  expect(PACE).toMatchObject({ patience: 10_000, every: 2000, atMost: 600_000, back: 5000 });
});

test('on another site than Deft it says that it needs its own window, and nothing else', async () => {
  await signIn();
  const before = asked(), { deft, mail } = open(around({ apart: true }));
  await settle();
  deft.say(now());
  await settle();
  nothing(mail);
  // It is said more than once: Deft may begin to listen late.
  expect([[...new Set(deft.said())], deft.said().length > 1, asked() - before, mail.gate!.said!.text]).toEqual([['own'], true, 0, 'Email opens in its own window.']);
});

test('it has the colours of Deft, and knows when Deft shows it', async () => {
  await signIn();
  const { deft, mail } = open(), seen = vi.spyOn(mail, 'seen');
  await isIn(mail);
  deft.say(now(INES, { look: 'dark' }));
  deft.say(now(INES, { look: 'dark', shown: false }));
  deft.say(now(INES, { look: 'dark', shown: false }));
  deft.say(now());
  await until(() => deft.looks.length === 5);
  expect([deft.looks, seen.mock.calls, mail.phase]).toEqual([[false, true, true, true, false], [[false], [true]], 'in']);
});

test('somebody Deft does not let in any more is told so', async () => {
  await signIn().then((tab) => it.kill(tab));
  const { mail } = open();
  await isIn(mail);
  it.server.turn('signOutAll', 'refused');
  await until(() => mail.gate?.is === 'sign-in');
  expect(mail.gate!.said!.text).toBe('You cannot use Email here any more.');
});
