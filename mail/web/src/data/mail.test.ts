/** The whole data layer against the stand-in: what a person sees and what reaches the server. */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Copy, nameOf } from './copy.ts';
import { Mail, type Say } from './mail.ts';
import type { Query } from './rows.ts';
import { StandIn, type Options } from './stand-in/server.ts';
import { start as begin } from './start.ts';

const store = () => { const all = new Map<string, string>(); return { getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => void all.set(key, value), removeItem: (key: string) => void all.delete(key), clear: () => all.clear(), key: () => null, get length() { return all.size; } } as Storage; };
const NEEDS: Query = { where: 'inbox', group: 'needs' }, REST: Query = { where: 'inbox', group: 'rest' }, ARCHIVE: Query = { where: 'archive' };
const DAY = 86_400_000;

let server: StandIn, storage: Storage, indexedDB: IDBFactory, clock: number, open: Mail[], said: Say[];
const until = (what: () => unknown) => vi.waitFor(() => { if (!what()) throw new Error(`not yet: ${what}`); }, { timeout: 3000, interval: 2 });
function page(): Mail {
  const mail = new Mail({ fetch: (...args) => server.fetch(...args), storage, indexedDB, now: () => clock, online: () => true, hurry: true });
  mail.onSay = (one) => said.push(one);
  open.push(mail);
  return mail;
}
async function start(signed = true): Promise<Mail> {
  const mail = page();
  if (signed) mail.keeper.keep({ session: 'stand-in', until: clock + 90 * DAY, who: null, name: '' });
  void mail.enter();
  mail.look([NEEDS, REST]);
  await until(() => mail.phase === 'in' && mail.me);
  mail.look([NEEDS, REST]);
  return mail;
}
/** The page is closed and opened again. */
async function reload(mail: Mail): Promise<Mail> {
  await settle(mail);
  open = open.filter((one) => one !== mail);
  stop(mail);
  const next = page();
  void next.enter();
  await until(() => next.phase !== 'starting');
  next.look([NEEDS, REST]);
  return next;
}
const stop = (mail: Mail) => { const inside = mail as unknown as { life: number; stream: { stop: () => void } | null }; inside.life++; inside.stream?.stop(); mail.phase = 'signed-out'; };
const settle = async (_: Mail) => { await new Promise((go) => setTimeout(go, 30)); };
const read = (mail: Mail) => until(() => mail.book.list(NEEDS).read && mail.book.list(REST).read);
const ids = (mail: Mail, q: Query) => mail.book.rows(q).map((one) => one.id);
const posts = () => server.heard.filter((one) => /^POST \/api\/actions/.test(one.line));
const make = (options: Options = {}) => { server = new StandIn({ now: () => clock, ...options }); };

beforeEach(() => { clock = new Date(2026, 11, 8, 10, 24).getTime(); storage = store(); indexedDB = new IDBFactory(); open = []; said = []; make(); });
afterEach(() => { open.forEach(stop); });

test('shows the three groups with their numbers, and keeps them in the copy', async () => {
  const mail = await start();
  await read(mail);
  expect(ids(mail, NEEDS)).toEqual(['proof', 'po', 'lead', 'walk', 'home', 'ravi', 'labels'].sort((a, b) => ids(mail, NEEDS).indexOf(a) - ids(mail, NEEDS).indexOf(b)));
  expect(mail.book.total(NEEDS).count).toBe(7);
  await until(() => (mail as unknown as { copy: Copy }).copy.texts.size > 30);
  // The next time the list is there before the server has answered.
  server.offline = true;
  const next = await reload(mail);
  expect(ids(next, NEEDS)).toHaveLength(7);
  await next.open('home');
  expect(next.threads.get('home')!.messages).toHaveLength(12);
});

test('a press shows at once, carries the server number, and stays after a reload', async () => {
  const mail = await start();
  await read(mail);
  mail.act(['proof'], { do: 'move', to: 'archive' });
  expect(ids(mail, NEEDS)).not.toContain('proof');
  await until(() => !mail.waiting.length);
  expect(posts()).toHaveLength(1);
  expect(posts()[0]!.server).toBe('1');
  expect(ids(await reload(mail), NEEDS)).not.toContain('proof');
});

test('offline presses wait in order, survive a reload, and go out when the line is back', async () => {
  let mail = await start();
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  mail.act(['proof'], { do: 'star', star: true });
  mail.act(['proof', 'po'], { do: 'move', to: 'archive' });
  mail.act(['home'], { do: 'snooze', until: clock + DAY });
  mail = await reload(mail);
  expect(mail.waiting).toHaveLength(3);
  expect(ids(mail, NEEDS)).not.toContain('home');
  expect(mail.book.row('proof')).toMatchObject({ starred: true, places: ['archive'] });
  server.heard.length = 0;
  server.turn('offline', false);
  await until(() => !mail.waiting.length);
  expect(posts().map((one) => (one.body as { do: string }).do)).toEqual(['star', 'move', 'snooze']);
  await until(() => mail.line.up);
  mail.look([ARCHIVE]);
  await until(() => ids(mail, ARCHIVE).includes('po'));
});

test('a refusal puts it back and says why', async () => {
  const mail = await start();
  await read(mail);
  server.refuseNext = { text: 'Accounts is read only.', fix: 'Ask Tomás.' };
  mail.act(['po'], { do: 'move', to: 'archive' });
  expect(ids(mail, NEEDS)).not.toContain('po');
  await until(() => said.length);
  expect(ids(mail, NEEDS)).toContain('po');
  expect(said[0]).toMatchObject({ text: 'Accounts is read only.', fix: 'Ask Tomás.' });
  expect(said[0]!.not).toHaveLength(1);
});

test('undo: before it left nothing is sent, after it left the server takes it back', async () => {
  const mail = await start();
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  mail.act(['ravi'], { do: 'star', star: true });
  await settle(mail);
  mail.act(['proof'], { do: 'move', to: 'bin' })!.undo();
  expect(mail.waiting).toHaveLength(1);
  expect(ids(mail, NEEDS)).toContain('proof');
  server.turn('offline', false);
  await until(() => !mail.waiting.length);
  const { undo } = mail.act(['proof'], { do: 'move', to: 'bin' })!;
  await until(() => !mail.waiting.length);
  expect(ids(mail, NEEDS)).not.toContain('proof');
  undo();
  expect(ids(mail, NEEDS)).toContain('proof');
  await until(() => !mail.waiting.length);
  expect(mail.book.row('proof')!.places).toContain('inbox');
});

test('new mail comes over the stream, and after a cut line nothing is missing', async () => {
  const mail = await start(), arrived: string[] = [];
  mail.onArrived = (rows) => arrived.push(...rows.map((one) => one.id));
  await read(mail);
  await settle(mail);
  server.turn('arrive');
  await until(() => ids(mail, NEEDS).includes('new1'));
  expect(mail.book.total(NEEDS).count).toBe(8);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  server.turn('arrive');
  server.turn('offline', false);
  await until(() => ids(mail, REST).includes('new2'));
  expect(arrived).toEqual(['new1', 'new2']);
});

test('mail that comes while an archive waits stays in the inbox', async () => {
  const mail = await start();
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  clock += 60_000;
  mail.act(['ravi'], { do: 'move', to: 'archive' });
  clock += 60_000;
  server.turn('arriveOn', 'ravi', 'One more thing: may I sign the drawings?');
  expect(ids(mail, NEEDS)).not.toContain('ravi');
  server.turn('offline', false);
  await until(() => !mail.waiting.length && mail.book.row('ravi')!.places.includes('archive'));
  expect(ids(mail, NEEDS)).toContain('ravi');
});

test('an ended session locks the copy; the same person gets unsent writing and presses back', async () => {
  const mail = await start();
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  mail.act(['po'], { do: 'move', to: 'archive' });
  const draft = mail.drafts.write(null, { mode: 'new', mailbox: 'ines', html: '<p>Not saved yet</p>' });
  await settle(mail);
  server.turn('signOutAll', 'ended');
  server.turn('offline', false);
  await until(() => mail.phase === 'signed-out');
  expect(mail.out).toMatchObject({ why: 'ended', locked: { name: 'Ines Marlow', unsent: 2 } });
  expect(mail.book.base.size + mail.threads.size + mail.drafts.all.size + mail.waiting.length).toBe(0);
  expect(mail.kept()).toBeNull();
  // The same person, a new session.
  const url = new URL(await mail.signIn('page'));
  expect(await mail.finish(url.searchParams.get('code')!, url.searchParams.get('state')!)).toBe(true);
  server.heard.length = 0;
  void mail.enter();
  mail.look([NEEDS, REST]);
  await until(() => mail.phase === 'in' && !mail.waiting.length && !mail.drafts.unsent());
  expect(posts().map((one) => one.server)).toEqual(['1']);
  expect(mail.drafts.all.get(draft)!.draft!.html).toBe('<p>Not saved yet</p>');
});

/** Holds back the answers to these requests until `go` is called. The server has worked on them at once. */
function hold(what: RegExp) {
  const real = server.fetch;
  let go = () => {}, held = 0;
  const wait = new Promise<void>((done) => { go = done; });
  server.fetch = async (url, init) => { const answer = await real(url, init); if (what.test(`${init?.method ?? 'GET'} ${String(url)}`)) { held++; await wait; } return answer; };
  return { go: () => { server.fetch = real; go(); }, get held() { return held; } };
}
async function signInAgain(mail: Mail) {
  const url = new URL(await mail.signIn('page'));
  expect(await mail.finish(url.searchParams.get('code')!, url.searchParams.get('state')!)).toBe(true);
  void mail.enter();
  mail.look([NEEDS, REST]);
  await until(() => mail.phase === 'in' && mail.me);
}

test('a late answer to the old session does not end the new one', async () => {
  const mail = await start();
  await read(mail);
  await settle(mail);
  const late = hold(/checkNow|\/check$/);
  server.turn('signOutAll', 'ended');
  void mail.check([mail.me!.mailboxes[0]!]).catch(() => {});
  await until(() => mail.phase === 'signed-out' && late.held);
  await signInAgain(mail);
  late.go();
  await settle(mail);
  expect(mail.phase).toBe('in');
});

test('what waited in the old session is not sent by it with the next one', async () => {
  const mail = await start();
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  const { copy } = mail as unknown as { copy: Copy }, real = copy.stillWaiting.bind(copy);
  let go = () => {}, asked = false;
  // The disk is slow, and the session ends meanwhile.
  copy.stillWaiting = async (n) => { asked = true; await new Promise<void>((done) => { go = done; }); return real(n).then(() => true); };
  mail.act(['po'], { do: 'move', to: 'archive' });
  await until(() => asked);
  server.turn('signOutAll', 'ended');
  server.turn('offline', false);
  await until(() => mail.phase === 'signed-out');
  server.heard.length = 0;
  await signInAgain(mail);
  go();
  await until(() => !mail.waiting.length);
  await settle(mail);
  expect(posts()).toHaveLength(1);
});

test('a list of drafts that was asked for before a save does not take the saved one away, nor bring a dropped one back', async () => {
  const mail = await start();
  await read(mail);
  await until(() => mail.drafts.list().length === 1);
  const [old] = mail.drafts.list(), late = hold(/^GET \/api\/drafts$/);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  server.turn('offline', false);
  // The server lost the thread of the events, so the page reads everything again.
  void (mail as unknown as { again: (all: boolean) => Promise<void> }).again(true);
  await until(() => late.held);
  const id = mail.drafts.write(null, { mode: 'new', mailbox: 'ines', html: '<p>New</p>' });
  await mail.drafts.save(id);
  mail.drafts.drop(old!.id);
  late.go();
  await settle(mail);
  expect(mail.drafts.list().map((one) => one.body.html)).toEqual(['<p>New</p>']);
});

test('another person never sees the locked copy', async () => {
  const mail = await start();
  await read(mail);
  await settle(mail);
  server.turn('signOutAll', 'ended');
  await until(() => mail.phase === 'signed-out');
  server.turn('signInAs', 'tomas');
  const url = new URL(await mail.signIn('page'));
  await mail.finish(url.searchParams.get('code')!, url.searchParams.get('state')!);
  server.offline = true;
  void mail.enter();
  await settle(mail);
  expect(mail.phase).not.toBe('in');
  expect(mail.book.base.size).toBe(0);
  server.offline = false;
  await until(() => mail.phase === 'in');
  expect(mail.me!.person.name).toBe('Tomás Rey');
  expect((await indexedDB.databases()).map((one) => one.name)).toHaveLength(2);
});

test('a refusal by Deft and a sign-out by hand leave nothing on this device', async () => {
  for (const way of ['refused', 'by-hand']) {
    make(); indexedDB = new IDBFactory(); storage = store();
    const mail = await start();
    await read(mail);
    await settle(mail);
    expect(await indexedDB.databases()).toHaveLength(1);
    if (way === 'refused') server.turn('signOutAll', 'refused'); else await mail.signOut();
    await until(() => mail.phase === 'signed-out');
    await settle(mail);
    expect(mail.out).toMatchObject({ why: way, locked: null });
    expect(await indexedDB.databases()).toHaveLength(0);
    expect(mail.keeper.locked()).toBeNull();
    expect(mail.kept()).toBeNull();
    stop(mail);
  }
});

test('signing out in one page leaves nothing for the other one either', async () => {
  const one = await start(), two = await reload(await start());
  await read(one); await read(two);
  await settle(one);
  await one.signOut();
  await until(() => two.phase === 'signed-out');
  await settle(two);
  expect(two.out).toMatchObject({ why: 'by-hand', locked: null });
  expect(one.keeper.locked()).toBeNull();
  expect(await indexedDB.databases()).toHaveLength(0);
});

test('a restored server: waiting work is dropped and said, writing is kept as a new draft that warns', async () => {
  const mail = await start(), told: { lost: string; kept: number }[] = [];
  mail.onRestored = (one) => told.push(one);
  await read(mail);
  mail.act(['ravi'], { do: 'star', star: true });
  await until(() => !mail.waiting.length && mail.book.row('ravi')!.starred);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  mail.act(['po'], { do: 'move', to: 'archive' });
  const draft = mail.drafts.write(null, { mode: 'new', mailbox: 'ines', to: [{ name: '', email: 'wren@maplerownursery.example' }], subject: 'Trees', html: '<p>How many?</p>' });
  void mail.send(draft);
  await settle(mail);
  server.turn('restore');
  server.heard.length = 0;
  server.turn('offline', false);
  await until(() => told.length && mail.book.list(NEEDS).read && !mail.drafts.unsent());
  expect(told).toMatchObject([{ lost: '1 message that waited to be sent did not go, and 1 change you made was not done. ', kept: 1 }]);
  expect(ids(mail, NEEDS)).toContain('po');
  // An older server has lower versions. They are taken all the same.
  expect(mail.book.row('ravi')!.starred).toBe(false);
  expect(server.heard.some((one) => /\/send$/.test(one.line))).toBe(false);
  const kept = mail.drafts.list().find((one) => one.body.subject === 'Trees')!;
  expect(kept.mayHaveGone).toMatch(/may have gone out already/);
  expect(kept.draft).not.toBeNull();
  // What was pressed before the restore was not sent any more, or with its old number, so the server did not do it.
  const numbers = server.heard.filter((one) => /^POST \/api\/(drafts|actions)/.test(one.line));
  expect(numbers.map((one) => one.server).join('')).toMatch(/^1*2+$/);
  expect(posts().some((one) => one.server === '2')).toBe(false);
});

test('writing that was on its way when the server was restored is saved on the new one', async () => {
  const mail = await start(), told: { kept: number }[] = [];
  mail.onRestored = (one) => told.push(one);
  await read(mail);
  await settle(mail);
  const late = hold(/^POST \/api\/drafts$/), draft = mail.drafts.write(null, { mode: 'new', mailbox: 'ines', html: '<p>On its way</p>' });
  void mail.drafts.save(draft).catch(() => {});
  await until(() => late.held);
  server.turn('restore');
  await until(() => told.length);
  late.go();
  await until(() => !mail.drafts.unsent());
  expect((await mail.call('drafts')).drafts.map((one) => one.html)).toContain('<p>On its way</p>');
});

test('after a very long time away, old presses for a restored server are dropped too', async () => {
  const mail = await start(), told: { lost: string; kept: number }[] = [];
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  mail.act(['po'], { do: 'move', to: 'archive' });
  await settle(mail);
  stop(mail);
  clock += 40 * DAY;
  server.turn('restore');
  server.turn('offline', false);
  const next = page();
  next.onRestored = (one) => told.push(one);
  void next.enter();
  next.look([NEEDS, REST]);
  await until(() => told.length);
  expect(told[0]!.lost).toBe('1 change you made was not done. ');
  expect(next.waiting).toHaveLength(0);
  await until(() => next.book.total(NEEDS).count === 7);
});

test('a restore that is cut in the middle is done again', async () => {
  const mail = await start(), told: { lost: string }[] = [];
  mail.onRestored = (one) => told.push(one);
  await read(mail);
  await settle(mail);
  server.turn('restore');
  const real = server.fetch;
  let cuts = 2;
  server.fetch = async (url, init) => { if (String(url) === '/api/drafts' && cuts-- > 0) throw new TypeError('cut'); return real(url, init); };
  await until(() => told.length);
  expect(cuts).toBeLessThan(1);
  await until(() => mail.me!.server === '2' && ids(mail, NEEDS).length === 7);
  // The stream runs again too.
  server.turn('arrive');
  await until(() => ids(mail, NEEDS).includes('new1'));
});

test('what was asked before a restore does not come into the new lists', async () => {
  make({ rows: 400 });
  const mail = await start();
  await read(mail);
  await settle(mail);
  const real = server.fetch;
  let let_go = () => {};
  const held = new Promise<void>((go) => { let_go = go; });
  server.fetch = async (url, init) => { const answer = await real(url, init); if (/cursor=/.test(String(url))) await held; return answer; };
  const more = mail.load(REST, true);
  await settle(mail);
  server.turn('restore');
  await until(() => mail.me!.server === '2' && mail.book.list(REST).read && ids(mail, REST).length === 50);
  let_go();
  await more;
  await settle(mail);
  expect(ids(mail, REST)).toHaveLength(50);
  expect(ids(mail, REST)[0]).toBe('gutter');
  mail.act(['po'], { do: 'move', to: 'archive' });
  await until(() => !mail.waiting.length);
});

test('a permission that is missing in Deft is named', async () => {
  const mail = await start();
  await read(mail);
  const real = server.fetch;
  server.fetch = async (url, init) => (String(url).endsWith('/file') ? Response.json({ error: { code: 'needs-files', text: 'Deft must first allow Email to save files.', fix: null } }, { status: 403 }) : real(url, init));
  expect(await mail.later({ name: 'keepFile', at: { id: 'proof' }, in: { key: crypto.randomUUID(), message: 'proof-3', file: 'f-proof' } }, 'proof')).toBeNull();
  expect(said.at(-1)).toMatchObject({ needs: 'files' });
  expect(mail.phase).toBe('in');
});

test('a server that answers but cannot do it does not hold up the rest for ever', async () => {
  const mail = await start();
  await read(mail);
  const real = server.fetch;
  server.fetch = async (url, init) => (String(url).endsWith('/task') ? Response.json({ error: { code: 'deft-away', text: 'Deft does not answer.', fix: 'Try again later.' } }, { status: 502 }) : real(url, init));
  void mail.later({ name: 'makeTask', at: { id: 'proof' }, in: { key: crypto.randomUUID(), title: 'x', text: '', project: 'studio', who: null, due: null } }, 'proof');
  mail.act(['po'], { do: 'move', to: 'archive' });
  await until(() => !mail.waiting.length);
  expect(mail.line.up).toBe(true);
  expect(said.map((one) => one.text)).toEqual(['Deft does not answer.']);
  expect(posts()).toHaveLength(1);
});

const task = (mail: Mail, title: string) => mail.later({ name: 'makeTask', at: { id: 'proof' }, in: { key: crypto.randomUUID(), title, text: '', project: 'studio', who: null, due: null } }, 'proof');
test('while Deft is slow, mail goes on in its own order, and what is for Deft keeps its order too', async () => {
  const mail = await start();
  await read(mail);
  const slow = hold(/\/task$/), first = task(mail, 'First'), second = task(mail, 'Second');
  mail.act(['po'], { do: 'move', to: 'archive' });
  const away = mail.act(['home'], { do: 'star', star: true })!;
  await until(() => posts().length === 2 && slow.held === 1);
  expect(mail.waiting.map((one) => one.what.is)).toEqual(['ask', 'ask']);
  // It has gone out, though older things still wait: undo must tell the server.
  await until(() => mail.book.base.get('home')!.starred);
  away.undo();
  await until(() => server.heard.some((one) => /\/undo$/.test(one.line)));
  slow.go();
  expect([(await first)!.title, (await second)!.title]).toEqual(['First', 'Second']);
});

test('an undo while the action is on its way is told to the server, also behind something for Deft', async () => {
  const mail = await start();
  await read(mail);
  const deft = hold(/\/task$/), done = task(mail, 'First');
  await until(() => deft.held === 1);
  const real = server.fetch;
  let go = () => {};
  const wait = new Promise<void>((next) => { go = next; });
  server.fetch = async (url, init) => { const answer = await real(url, init); if (/\/api\/actions$/.test(String(url))) await wait; return answer; };
  const away = mail.act(['po'], { do: 'move', to: 'archive' })!;
  await until(() => posts().length === 1);
  away.undo();
  go(); deft.go();
  await until(() => !mail.waiting.length);
  await done;
  expect(server.heard.filter((one) => /\/undo$/.test(one.line))).toHaveLength(1);
  expect(mail.book.row('po')!.places).toContain('inbox');
});

test('how a thing stands is brought up to date wherever it is shown, and it keeps its place', async () => {
  const mail = await start();
  await read(mail);
  await task(mail, 'First'); await task(mail, 'Second');
  await mail.beside('proof');
  const [second, first] = mail.links.get('proof')!;
  expect([second!.title, first!.title]).toEqual(['Second', 'First']);
  server.turn('stands', first!.id, 'Done');
  await until(() => mail.links.get('proof')![1]!.status === 'Done');
  expect(mail.panels.get('proof')!.tasks.find((one) => one.id === first!.id)!.status).toBe('Done');
  expect(mail.links.get('proof')!.map((one) => one.title)).toEqual(['Second', 'First']);
});

test('one more permission: whatever Deft says, the person stays signed in and nothing of theirs is lost', async () => {
  let mail = await start();
  await read(mail);
  const session = storage.getItem('deft-email:session'), heard: (string | null)[] = [], place = (search: string) => ({ search, clean: () => {}, go: () => {}, said: (one: { text: string }) => heard.push(one.text) });
  const back = async (change: (query: URLSearchParams) => void) => {
    const query = new URL(await mail.signIn('page', 'files')).searchParams;
    change(query);
    await settle(mail); open = open.filter((one) => one !== mail); stop(mail);
    mail = page();
    await begin(mail, place(`?${query}`));
    await until(() => mail.phase === 'in' && mail.me);
  };
  await back((query) => { query.delete('code'); query.set('error', 'access_denied'); });
  expect([heard, JSON.parse(storage.getItem('deft-email:session')!).session]).toEqual([['Deft did not give the permission.'], JSON.parse(session!).session]);
  // Somebody else is signed in at Deft: the server says so.
  await back((query) => query.set('code', 'not-this-one'));
  expect(heard.at(-1)).toBe('This sign-in is over.');
  await back(() => {});
  expect(heard).toHaveLength(2);
  expect(mail.unsent()).toBe(0);
});

test('a restore is also noticed when nothing waits, after a reload', async () => {
  const mail = await start();
  await read(mail);
  await settle(mail);
  server.turn('restore');
  const next = await reload(mail);
  await read(next);
  await until(() => next.me!.server === '2' && ids(next, NEEDS).length === 7);
});

test('after 30 days without the server the copy shows nothing, but unsent writing stays', async () => {
  const mail = await start();
  await read(mail);
  await until(() => (mail as unknown as { copy: Copy }).copy.texts.size > 5);
  server.offline = true;
  await until(() => { void mail.call('me').catch(() => {}); return !mail.line.up; });
  mail.drafts.write(null, { mode: 'new', mailbox: 'ines', html: '<p>Kept</p>' });
  clock += 31 * DAY;
  const next = page();
  await settle(mail);
  stop(mail);
  void next.enter();
  await until(() => next.tooOld);
  expect(next.phase).toBe('starting');
  expect(next.book.base.size).toBe(0);
  expect(next.drafts.unsent()).toBe(1);
  server.offline = false;
  await until(() => next.phase === 'in');
  expect(next.tooOld).toBe(false);
});

test('the copy holds the inbox and opened threads of 30 days, never more than 1,000', async () => {
  make({ rows: 1800 });
  const mail = await start();
  await read(mail);
  while (mail.book.list(REST).cursor) await mail.load(REST, true);
  await mail.open('arch1');
  const { copy } = mail as unknown as { copy: Copy };
  await until(() => mail.threads.has('arch1'));
  await copy.trim(clock);
  const kept = await copy.read(clock);
  expect(kept.rows.length).toBe(1000);
  expect(kept.rows.some((one) => one.id === 'arch1')).toBe(true);
  expect(kept.rows.filter((one) => one.id !== 'arch1').every((one) => one.places.includes('inbox') && one.at > clock - 30 * DAY)).toBe(true);
});

test('copies are apart for each Deft address, workspace and person', () => {
  const who = { deft: 'https://a.example', workspace: 'w', person: 'p' };
  expect(new Set([who, { ...who, deft: 'https://b.example' }, { ...who, workspace: 'x' }, { ...who, person: 'q' }, { ...who, workspace: 'w","p', person: '' }].map(nameOf)).size).toBe(5);
});

test('a code is taken only by the browser that asked for it', async () => {
  const mail = page();
  await mail.enter();
  expect(mail.phase).toBe('signed-out');
  const url = new URL(await mail.signIn('page')), code = url.searchParams.get('code')!, state = url.searchParams.get('state')!;
  expect(await mail.finish(code, 'another')).toBe(false);
  storage.removeItem('deft-email:asked');
  expect(await mail.finish(code, state)).toBe(false);
});

test('a draft changed in two places is kept twice, and is not sent by itself', async () => {
  const mail = await start();
  await until(() => mail.drafts.list().length === 1);
  const [mine] = mail.drafts.list();
  mail.drafts.write(mine!.id, { html: '<p>Mine</p>' });
  server.turn('changeDraft', mine!.draft!.id, '<p>From my phone</p>');
  expect(await mail.send(mine!.id)).toBeNull();
  await until(() => mail.drafts.list().length === 2);
  expect(mail.drafts.list().map((one) => one.body.html).sort()).toEqual(['<p>From my phone</p>', '<p>Mine</p>']);
  expect(said.map((one) => one.text)).toContain('Not sent. This draft was also changed somewhere else.');
  expect(server.heard.some((one) => /\/send$/.test(one.line))).toBe(false);
});

test('pressed offline, a send says when it was pressed and what the person saw', async () => {
  const mail = await start();
  await read(mail);
  const draft = mail.drafts.write(null, { mode: 'reply', mailbox: 'ines', thread: 'ravi', to: [{ name: 'Ravi', email: 'ravi@anandillustration.example' }], html: '<p>Yes.</p>' });
  await until(() => !mail.drafts.unsent());
  server.turn('offline', true);
  await until(() => !mail.line.up);
  const pressed = clock, out = mail.send(draft);
  clock += 5000;
  server.turn('offline', false);
  expect((await out)!.state).toBe('held');
  const sent = server.heard.find((one) => /\/send$/.test(one.line))!;
  expect(sent.body).toMatchObject({ pressedAt: pressed, seen: 11 });
  await until(() => !mail.drafts.all.has(draft));
});
