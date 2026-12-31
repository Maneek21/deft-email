/** The whole data layer against the stand-in: what a person sees and what reaches the server. */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Copy, nameOf } from './copy.ts';
import { Mail, type Say } from './mail.ts';
import { found } from './reading.ts';
import type { Query } from './rows.ts';
import { StandIn, type Options } from './stand-in/server.ts';
import { start as begin } from './start.ts';
import { stop as stopWaiting } from './stopping.ts';
import { tryAgainFor, type Card } from '../deft/drafts.ts';
import { notesOf, waitingNotes } from '../deft/notes.ts';

const store = () => { const all = new Map<string, string>(); return { getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, value: string) => void all.set(key, value), removeItem: (key: string) => void all.delete(key), clear: () => all.clear(), key: () => null, get length() { return all.size; } } as Storage; };
const NEEDS: Query = { where: 'inbox', group: 'needs' }, REST: Query = { where: 'inbox', group: 'rest' }, ARCHIVE: Query = { where: 'archive' };
const DAY = 86_400_000;

let server: StandIn, storage: Storage, indexedDB: IDBFactory, clock: number, online: boolean, open: Mail[], said: Say[];
const until = (what: () => unknown) => vi.waitFor(() => { if (!what()) throw new Error(`not yet: ${what}`); }, { timeout: 3000, interval: 2 });
function page(): Mail {
  const mail = new Mail({ fetch: (...args) => server.fetch(...args), storage, indexedDB, now: () => clock, online: () => online, hurry: true });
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

beforeEach(() => { clock = new Date(2026, 11, 8, 10, 24).getTime(); storage = store(); indexedDB = new IDBFactory(); open = []; said = []; online = true; make(); });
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

test('an offer of a rule that comes before the page can ask is kept for it', async () => {
  const mail = await start();
  await read(mail);
  for (const [n, id] of ['cloudinv', 'more-1', 'more-2'].entries()) {
    if (n) server.turn('mailFrom', id, 'cloudbarn', `Your invoice, ${n}`, undefined, { group: 'needs' });
    await until(() => mail.book.row(id));
    mail.act([id], { do: 'move', to: 'archive' });
    await until(() => !mail.waiting.length);
  }
  await until(() => mail.offered);
  expect(mail.offered).toEqual([{ mailbox: 'accounts', from: { name: 'Cloudbarn', email: expect.stringContaining('@') }, then: { place: 'out' } }, expect.any(String)]);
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
  const url = new URL(await mail.signIn());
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
  const url = new URL(await mail.signIn());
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
  // It goes in this moment, while nobody here knows yet that the session has ended.
  void mail.call('checkNow', { at: { id: mail.me!.mailboxes[0]!.id } }).catch(() => {});
  await until(() => mail.phase === 'signed-out' && late.held);
  await signInAgain(mail);
  late.go();
  await settle(mail);
  expect(mail.phase).toBe('in');
});

test('what waited in the old session is not sent by it with the next one', async () => {
  const mail = await start();
  await read(mail);
  const { copy } = mail as unknown as { copy: Copy }, real = copy.claim.bind(copy);
  let go = () => {}, asked = false;
  // The disk is slow, and the session ends meanwhile.
  copy.claim = async (...args) => { asked = true; await new Promise<void>((done) => { go = done; }); return real(...args); };
  mail.act(['po'], { do: 'move', to: 'archive' });
  await until(() => asked);
  server.turn('signOutAll', 'ended');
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
  const url = new URL(await mail.signIn());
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
  expect(said.at(-1)).toMatchObject({ needs: { for: 'files', thread: 'proof', ask: { name: 'keepFile', in: { message: 'proof-3', file: 'f-proof' } } } });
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

test('while Deft is away the server takes nothing: that is said once, everything waits, and goes on by itself', async () => {
  const mail = await start();
  await read(mail);
  const real = server.fetch;
  let tries = 0;
  server.fetch = async (url, init) => (init?.method && init.method !== 'GET' ? (tries++, Response.json({ error: { code: 'deft-away', text: 'Deft can not be reached right now.', fix: 'Try the rest again in a moment.' } }, { status: 503 })) : real(url, init));
  const draft = mail.drafts.write(null, { mode: 'new', mailbox: 'ines', to: [{ name: '', email: 'bea@northwind.example' }], subject: 'Hello', html: '<p>Words</p>' });
  mail.act(['po'], { do: 'move', to: 'archive' });
  await until(() => tries > 12);
  expect(mail.waiting).toHaveLength(1);
  expect(mail.drafts.state(draft)).toBe('here');
  expect(said.map((one) => one.text)).toEqual(['Deft can not be reached right now.']);
  server.fetch = real;
  await until(() => !mail.waiting.length && !mail.deftAway);
  void mail.drafts.save(draft);
  await until(() => mail.drafts.state(mail.drafts.all.now(draft)) === 'saved');
  expect(said).toHaveLength(1);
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

test('a note says how the mailbox was when it was written, also when it goes much later, and it says meanwhile who will read it', async () => {
  const mail = await start();
  await read(mail);
  expect(mail.mailbox(mail.book.row('proof')!.mailbox)).toMatchObject({ id: 'ines', shared: false });
  server.offline = true;
  await until(() => { void mail.call('me').catch(() => {}); return !mail.line.up; });
  void mail.later({ name: 'addNote', at: { id: 'proof' }, in: { key: crypto.randomUUID(), text: 'He always pays late.', mentions: [], shared: false } }, 'proof');
  expect(waitingNotes(mail, 'proof')).toEqual([{ text: 'He always pays late.', shared: false }]);
  server.turn('shareWith', 'ines', 'jonas', 'read');
  // Also over a reload.
  const next = await reload(mail);
  expect(waitingNotes(next, 'proof')).toEqual([{ text: 'He always pays late.', shared: false }]);
  server.offline = false;
  await until(() => !next.waiting.length);
  expect(server.heard.filter((one) => /notes$/.test(one.line) && one.line.startsWith('POST')).map((one) => (one.body as { shared: boolean }).shared).at(-1)).toBe(false);
  await next.beside('proof');
  expect(next.notes.get('proof')).toMatchObject([{ text: 'He always pays late.', own: true }]);
});

test('a note that the server refuses comes back with all its words, also after a reload, before what was begun in its place', async () => {
  const mail = await start(), add = (one: Mail, text: string) => void one.later({ name: 'addNote', at: { id: 'proof' }, in: { key: crypto.randomUUID(), text, mentions: [], shared: false } }, 'proof'), words = 'He always pays late.\nAsk for half of it first.';
  await read(mail);
  server.offline = true;
  await until(() => { void mail.call('me').catch(() => {}); return !mail.line.up; });
  add(mail, words);
  const next = await reload(mail);
  expect([waitingNotes(next, 'proof').length, next.begun().size]).toEqual([1, 0]);
  next.begun().set('proof', 'And something new.');
  server.refuseNext = { text: 'You may not write notes here any more.', fix: null };
  server.offline = false;
  await until(() => !next.waiting.length);
  expect([next.begun().get('proof'), said.map((one) => one.text), waitingNotes(next, 'proof')]).toEqual([`${words}\nAnd something new.`, ['You may not write notes here any more.'], []]);
  // The next person never sees them.
  next.keeper.keep({ session: 'another', until: clock + DAY, who: null, name: '' });
  expect(next.begun().size).toBe(0);
});

test('a note that was saved before the list of notes came, or after that list failed, stays on the page', async () => {
  const mail = await start(), { fetch } = server, texts = () => notesOf(mail, 'proof').map((one) => one.text), add = (text: string) => mail.later({ name: 'addNote', at: { id: 'proof' }, in: { key: crypto.randomUUID(), text, mentions: [], shared: false } }, 'proof');
  await read(mail);
  await add('Before.');
  expect([texts(), waitingNotes(mail, 'proof')]).toEqual([['Before.'], []]);
  // The list can not be had.
  server.fetch = async (url, init) => (/\/notes$/.test(String(url)) && init?.method === 'GET' ? new Response('{}', { status: 500 }) : fetch(url, init));
  await mail.beside('proof');
  await add('After it failed.');
  expect([texts(), mail.notes.has('proof')]).toEqual([['Before.', 'After it failed.'], false]);
  server.fetch = fetch;
  await mail.beside('proof');
  expect([texts(), mail.notes.get('proof')!.length]).toEqual([['Before.', 'After it failed.'], 2]);
});

test('trying again while Deft is away does not make it certain that nothing was saved, and what never helps leads to the card', async () => {
  const mail = await start(), wish = { name: 'makeTask' as const, at: { id: 'proof' }, in: { key: crypto.randomUUID(), title: 'Ask the mill', text: '', project: 'studio', who: null, due: null } }, card = { kind: 'task' as const, kept: { key: wish.in.key, title: 'Ask the mill', who: '', due: '', project: 'studio', text: '', quote: false, found: [] } };
  await read(mail);
  server.loseDeft = 'not made';
  expect(await mail.make(wish, 'proof', card)).toEqual({ is: 'open' });
  server.deftAway = true;
  expect(await tryAgainFor(mail, mail.unsure[0]!)).toEqual({ is: 'open' });
  expect([mail.unsure.length, mail.unsure[0]!.open!.anew, mail.unsure[0]!.what]).toMatchObject([1, undefined, { card }]);
  // The server does not know this mail any more. That says nothing about Deft, and asking again will not either.
  server.deftAway = false;
  const { fetch } = server;
  server.fetch = async (url, init) => (/task$/.test(String(url)) ? Response.json({ error: { code: 'not-found', text: 'This is not here.', fix: null } }, { status: 404 }) : fetch(url, init));
  expect(await tryAgainFor(mail, mail.unsure[0]!)).toEqual({ is: 'open' });
  expect(mail.unsure[0]!.open).toMatchObject({ anew: true });
  server.fetch = fetch;
  expect(await tryAgainFor(mail, mail.unsure[0]!)).toMatchObject({ is: 'made', link: { title: 'Ask the mill' } });
  expect(mail.unsure).toEqual([]);
});

test('when Deft has taken a permission back, the page knows it from the refusal on', async () => {
  make({ asks: true });
  const mail = await start();
  await read(mail);
  await until(() => mail.deft);
  mail.deft = { ...mail.deft!, filesAsk: false, eventsAsk: false };
  expect(await mail.make({ name: 'makeEvent', at: { id: 'proof' }, in: { key: crypto.randomUUID(), title: 'Review', start: 1, end: 2, place: '' } }, 'proof')).toEqual({ is: 'not' });
  expect([mail.deft.eventsAsk, mail.deft.filesAsk]).toEqual([true, false]);
});

test('what Deft may not show any more is not kept for a thread that is opened again later', async () => {
  const mail = await start();
  await read(mail);
  await task(mail, 'Ask the mill');
  await mail.beside('proof'); await mail.beside('home');
  mail.current = 'home';
  expect([mail.links.get('proof')!.length, mail.panels.has('proof')]).toEqual([1, true]);
  server.tell({ is: 'look-again', thread: 'proof' });
  await until(() => !mail.links.has('proof'));
  expect([mail.panels.has('proof'), mail.links.has('home')]).toEqual([false, true]);
});

test('one more permission: whatever Deft says, the person stays signed in and nothing of theirs is lost', async () => {
  let mail = await start();
  await read(mail);
  const session = storage.getItem('deft-email:session'), heard: (string | null)[] = [], place = (search: string) => ({ search, clean: () => {}, go: () => {}, said: (one: { text: string }) => heard.push(one.text) });
  const back = async (change: (query: URLSearchParams) => void) => {
    const query = new URL(await mail.signIn('files')).searchParams;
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

test('one more permission that comes back after a sign-out signs nobody in, and says that they are signed out', async () => {
  const OUT = 'You are signed out, so this permission was not kept.', wasIn = () => JSON.parse(storage.getItem('deft-email:session') ?? 'null');
  /** At Deft for a permission, while something happens in another page. Then the page comes back with what Deft gave. */
  const back = async (meanwhile: (other: Mail) => Promise<unknown>, more: { heard?: string[]; late?: boolean } = {}) => {
    storage = store(); indexedDB = new IDBFactory(); make();
    const mail = await start(), other = await start();
    await read(mail); await read(other);
    const { searchParams } = new URL(await mail.signIn('files'));
    await settle(mail); open = open.filter((one) => one !== mail); stop(mail);
    if (!more.late) await meanwhile(other);
    const next = page(), { fetch } = server, finish = () => server.heard.filter((one) => /auth\/finish$/.test(one.line)).length, before = finish();
    // The answer of the server to the code is under way when the person signs out in the other page.
    if (more.late) server.fetch = async (url, init) => { const answer = await fetch(url, init); if (/auth\/finish$/.test(String(url))) { server.fetch = fetch; await meanwhile(other); } return answer; };
    await begin(next, { search: `?${searchParams}`, clean: () => {}, go: () => {}, said: (one) => more.heard?.push(one.text) });
    return { next, asked: finish() - before };
  };
  // By hand: nothing is asked of the server any more.
  const byHand = await back((other) => other.signOut());
  expect([byHand.next.phase, byHand.next.out, byHand.asked, wasIn()]).toMatchObject(['signed-out', { why: 'by-hand', locked: null, problem: { text: OUT } }, 0, null]);
  // In that moment. The new session is thrown away with the old one.
  const late = await back((other) => other.signOut(), { late: true });
  expect([late.next.phase, late.next.out.problem?.text, late.asked, wasIn()]).toEqual(['signed-out', OUT, 1, null]);
  // And when somebody has signed in anew since, they stay in and are told of it.
  const signedIn = async () => { const mail = page(); await mail.enter(); const { searchParams } = new URL(await mail.signIn()); expect(await mail.finish(searchParams.get('code')!, searchParams.get('state')!)).toBe(true); };
  const heard: string[] = [], anew = await back(async (other) => { await other.signOut(); await signedIn(); }, { heard });
  await until(() => anew.next.phase === 'in' && anew.next.me);
  expect([heard, anew.asked]).toEqual([['This permission was asked for before the last sign-out, so it was not kept.'], 0]);
  // Also when that sign-in had run out by itself, which only the server knows.
  const told: string[] = [], over = await back(async (other) => { server.turn('signOutAll', 'ended'); await until(() => other.phase === 'signed-out'); await signedIn(); }, { heard: told });
  await until(() => over.next.phase === 'in' && over.next.me);
  expect([told, over.asked]).toEqual([heard, 1]);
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
  const url = new URL(await mail.signIn()), code = url.searchParams.get('code')!, state = url.searchParams.get('state')!;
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

// ── More than one page of the same person ───────────────────────
test('two pages have the same thing waiting: it goes out once, and both hear of it', async () => {
  const one = await start();
  await read(one);
  server.turn('offline', true);
  await until(() => !one.line.up);
  const made = one.make({ name: 'makeTask', at: { id: 'proof' }, in: { key: crypto.randomUUID(), title: 'Once', text: '', project: 'studio', who: null, due: null } }, 'proof');
  one.act(['po'], { do: 'move', to: 'archive' });
  await settle(one);
  const two = page();
  void two.enter();
  await until(() => two.waiting.length === 2);
  server.heard.length = 0;
  server.turn('offline', false);
  await until(() => !one.waiting.length && !two.waiting.length);
  await settle(one);
  expect([posts().length, server.heard.filter((it) => /\/task$/.test(it.line)).length]).toEqual([1, 1]);
  // Whoever pressed is not told that it did not happen, when the other page saw to it.
  expect(['made', 'elsewhere']).toContain((await made).is);
  await one.beside('proof'); await two.beside('proof');
  expect([one, two].map((it) => it.links.get('proof')!.map((link) => link.title))).toEqual([['Once'], ['Once']]);
});

test('what is stopped in one page never leaves from another', async () => {
  const one = await start();
  await read(one);
  server.turn('offline', true);
  await until(() => !one.line.up);
  const answered = one.later({ name: 'answerInvite', at: { id: 'walk-1' }, in: { key: crypto.randomUUID(), answer: 'yes' } }, 'walk'), away = one.act(['po'], { do: 'move', to: 'archive' })!;
  await settle(one);
  const two = page();
  void two.enter();
  await until(() => two.waiting.length === 2);
  expect(await stopWaiting(one, one.waitingFor('walk', 'answerInvite')[0])).toBe(true);
  away.undo();
  expect(await answered).toBeNull();
  await settle(one);
  server.heard.length = 0;
  server.turn('offline', false);
  await until(() => two.line.up && !two.waiting.length && !one.waiting.length);
  await settle(two);
  expect(server.heard.filter((it) => /invite|actions/.test(it.line))).toEqual([]);
  expect(ids(two, NEEDS)).toContain('po');
});

test('an action whose answer was lost is taken back at the server, after it', async () => {
  const mail = await start(), { fetch } = server, heard: string[] = [];
  await read(mail);
  // It is done there, and the line is cut before the answer.
  let cut = false;
  server.fetch = async (...args) => {
    const line = String(args[0]), answer = cut ? null : await fetch.call(server, ...args);
    if (/actions/.test(line) && !cut) { cut = true; heard.push('done'); }
    if (cut) throw new TypeError('no line');
    return answer!;
  };
  const away = mail.act(['po'], { do: 'move', to: 'archive' })!;
  await until(() => cut && !mail.line.up);
  away.undo();
  await until(() => ids(mail, NEEDS).includes('po'));
  await settle(mail);
  server.fetch = async (...args) => { if (/actions/.test(String(args[0]))) heard.push(/undo/.test(String(args[0])) ? 'back' : 'again'); return fetch.call(server, ...args); };
  await until(() => mail.line.up && !mail.waiting.length);
  await settle(mail);
  expect(heard).toEqual(['done', 'again', 'back']);
  expect([mail.book.base.get('po')!.places.includes('inbox'), ids(mail, NEEDS).includes('po')]).toEqual([true, true]);
});

test('what another page has just sent can not be stopped here any more, and an action of it is taken back at the server', async () => {
  const one = await start(), two = await start();
  await read(one); await read(two);
  server.turn('offline', true);
  await until(() => !one.line.up);
  void one.later({ name: 'answerInvite', at: { id: 'walk-1' }, in: { key: crypto.randomUUID(), answer: 'yes' } }, 'walk');
  const act = one.act(['po'], { do: 'move', to: 'archive' })!, [answer, move] = one.waiting;
  await settle(one);
  // The other page has both of them in its hands at this moment.
  const { copy } = two as unknown as { copy: Copy };
  expect(await copy.claim(answer!.n, 'two', clock, true)).toMatchObject({ left: true });
  await copy.claim(move!.n, 'two', clock);
  expect(await stopWaiting(one, answer)).toBe(false);
  act.undo();
  await until(() => one.waiting.some((it) => it.what.is === 'undo'));
  // It is left alone as long as the other page can be at it, and taken over when that one was closed in the middle.
  server.turn('offline', false);
  await until(() => one.line.up);
  await settle(one);
  expect(server.heard.filter((it) => /invite/.test(it.line))).toEqual([]);
  clock += 60_000;
  await until(() => server.heard.some((it) => /invite/.test(it.line)));
});

test('a browser that keeps nothing sends what waits all the same, once', async () => {
  const mail = new Mail({ fetch: (...args) => server.fetch(...args), storage, indexedDB: null, now: () => clock, online: () => true, hurry: true });
  open.push(mail);
  mail.keeper.keep({ session: 'stand-in', until: clock + DAY, who: null, name: '' });
  void mail.enter();
  mail.look([NEEDS, REST]);
  await until(() => mail.phase === 'in' && mail.me);
  await read(mail);
  mail.act(['po'], { do: 'move', to: 'archive' });
  await until(() => !mail.waiting.length);
  expect(posts()).toHaveLength(1);
});

// ── What nobody can say ─────────────────────────────────────────
const wish = (title: string) => ({ name: 'makeTask' as const, at: { id: 'proof' }, in: { key: crypto.randomUUID(), title, text: '', project: 'studio', who: null, due: null } });
test('when nobody knows whether it was made, it is kept and said so, also after a reload, until it is found or tried again', async () => {
  let mail = await start();
  await read(mail);
  server.loseDeft = 'not made';
  const ask = wish('Ask the mill');
  expect(await mail.make(ask, 'proof')).toEqual({ is: 'open' });
  expect([mail.waiting, mail.unsureFor('proof').map((one) => one.open)]).toEqual([[], [{ text: 'Nobody can say whether this is in Deft already.', fix: 'Look there. If it is missing, make it anew.' }]]);
  // Nobody is told that it was not saved.
  expect(said).toEqual([]);
  mail = await reload(mail);
  expect(mail.unsureFor('proof')).toHaveLength(1);
  // The same wish goes with the same key: what is there already is not made twice.
  const again = await tryAgainFor(mail, mail.unsureFor('proof')[0]!), asked = server.heard.filter((one) => /\/task$/.test(one.line)).map((one) => (one.body as { key: string }).key);
  expect(again).toMatchObject({ is: 'made', link: { title: 'Ask the mill', key: ask.in.key } });
  expect([mail.unsure, asked]).toEqual([[], [ask.in.key, ask.in.key]]);
  await settle(mail);
  expect((await reload(mail)).unsure).toEqual([]);
});

test('one that is found is known by its key: nothing else with the same title is taken for it', async () => {
  const mail = await start(), tell = (link: object) => (server as unknown as { tell: (event: object) => void }).tell({ is: 'link', link });
  await read(mail);
  // The stream has told of it before the answer was lost.
  server.loseDeft = 'made';
  expect(await mail.make(wish('Ask the mill'), 'proof')).toMatchObject({ is: 'made', link: { title: 'Ask the mill' } });
  const lost = wish('Ask the mill');
  server.loseDeft = 'not made';
  await mail.make(lost, 'proof');
  await mail.beside('proof');
  expect([mail.unsureFor('proof').length, mail.links.get('proof')!.length]).toEqual([1, 1]);
  // The server finds it later. Somebody has given it another title by then.
  tell({ ...mail.links.get('proof')![0], id: 'task-later', key: lost.in.key, title: 'Call the mill' });
  await until(() => !mail.unsure.length);
  expect(mail.links.get('proof')!.map((one) => one.title)).toEqual(['Call the mill', 'Ask the mill']);
});

test('a file that is saved once more says that the person has looked, and has a key of its own', async () => {
  const mail = await start(), key = crypto.randomUUID();
  await read(mail);
  server.loseDeft = 'not made';
  expect((await mail.make({ name: 'keepFile', at: { id: 'proof' }, in: { key, message: 'proof-3', file: 'f-proof' } }, 'proof')).is).toBe('open');
  // Pressed twice before that part of the page had come: it is saved once.
  const line = mail.unsureFor('proof')[0]!;
  expect(await Promise.all([tryAgainFor(mail, line), tryAgainFor(mail, line)])).toMatchObject([{ is: 'made', link: { from: { message: 'proof-3', file: 'f-proof' } } }, { is: 'elsewhere' }]);
  const asked = server.heard.filter((one) => /\/file$/.test(one.line)).map((one) => one.body as { key: string; sure?: boolean });
  expect([asked.length, asked[0]!.sure, asked[1]!.sure, asked[1]!.key === key]).toEqual([2, undefined, true, false]);
});

test('a server that never gave a clear answer leaves it open, and a clear no of Deft does not', async () => {
  const mail = await start();
  await read(mail);
  const real = server.fetch;
  let answers = [502];
  server.fetch = async (url, init) => (String(url).endsWith('/task') ? Response.json({ error: { code: answers[0] === 409 ? 'deft-said-no' : 'broken', text: 'No.', fix: null } }, { status: answers.length > 1 ? answers.shift()! : answers[0]! }) : real(url, init));
  expect((await mail.make(wish('One'), 'proof')).is).toBe('open');
  expect(said).toEqual([]);
  answers = [502, 409];
  expect((await mail.make(wish('Two'), 'proof')).is).toBe('not');
  expect(said.map((one) => one.text)).toEqual(['No.']);
});

/** A press with its card, so that it can be opened again. The answers of the server come from here, one after the other. */
const withCard = (title: string, more: object = {}): [ReturnType<typeof wish>, string, Card] => { const ask = wish(title); return [ask, 'proof', { kind: 'task', kept: { key: ask.in.key, title, who: '', due: '', project: 'studio', text: '', quote: false, found: [], ...more } }]; };
const no = (code: string, status: number) => Response.json({ error: { code, text: 'No.', fix: null } }, { status });
test('without a permission nobody looks whether an earlier press has made it: that stays open, and the permission is offered', async () => {
  const mail = await start(), real = server.fetch, answers = [no('broken', 502), no('needs-events', 403)];
  await read(mail);
  await until(() => mail.deft);
  server.fetch = async (url, init) => (String(url).endsWith('/event') ? answers.shift()! : real(url, init));
  const kept = { key: crypto.randomUUID(), title: 'Proof', start: '', end: '', place: '' };
  expect(await mail.make({ name: 'makeEvent', at: { id: 'proof' }, in: { key: kept.key, title: 'Proof', start: 1, end: 2, place: '' } }, 'proof', { kind: 'event', kept })).toEqual({ is: 'open' });
  expect(mail.unsure[0]!.open).toMatchObject({ text: 'Email gave no clear answer, so nobody knows whether this was saved in Deft.' });
  expect([mail.unsure[0]!.open!.no, mail.unsure[0]!.open!.anew, mail.deft!.eventsAsk]).toEqual([undefined, undefined, true]);
  expect(said).toMatchObject([{ text: 'No.', needs: { for: 'events', thread: 'proof', ask: { in: { key: kept.key } } } }]);
  // News of it makes nobody ask as long as the permission is missing: that would only be asked for again.
  const line = mail.unsure[0];
  found(mail, [{ key: kept.key }] as Parameters<typeof found>[1]);
  await new Promise((go) => setTimeout(go, 60));
  expect([mail.unsure.length, mail.unsure[0] === line, mail.waiting.length, said.length]).toEqual([1, true, 0, 1]);
  // The first press is refused in the same way, and that is certain.
  answers.push(no('needs-events', 403));
  expect(await mail.make({ name: 'makeEvent', at: { id: 'proof' }, in: { key: crypto.randomUUID(), title: 'Two', start: 1, end: 2, place: '' } }, 'proof', { kind: 'event', kept: { ...kept, title: 'Two' } })).toEqual({ is: 'not' });
  expect([mail.unsure.at(-1)!.open!.no, said.at(-1)]).toMatchObject([true, { text: '“Two” was not saved in Deft. No.', needs: { for: 'events' } }]);
});

test('a certain no has made nothing, so what the stream has brought came from another window, and what was typed here stays', async () => {
  const mail = await start(), real = server.fetch;
  await read(mail);
  server.fetch = async (url, init) => { if (!/\/task$/.test(String(url))) return real(url, init); const { key } = JSON.parse(String(init!.body)) as { key: string }; await real(url, init); await until(() => mail.came.some((one) => one.link?.key === key)); return no('deft-said-no', 409); };
  for (const tried of [false, true]) {
    said.length = 0; mail.unsure = [];
    expect(await mail.make(...withCard('Ask the mill'), tried)).toEqual({ is: 'not' });
    expect([mail.unsure.map((one) => [one.open, one.tried]), mail.waiting, said.length]).toEqual([[[{ text: 'One from another window is there already. What you typed here can be missing in it.', fix: 'Open it again to save this one as well.', no: true }, undefined]], [], 1]);
  }
});

test('one that was made anew and is refused says that nobody knows of the first one, also after a reload', async () => {
  let mail = await start();
  const real = server.fetch;
  await read(mail);
  server.fetch = async (url, init) => (/\/task$/.test(String(url)) ? no('deft-said-no', 409) : real(url, init));
  expect(await mail.make(...withCard('Ask the mill', { instead: crypto.randomUUID() }))).toEqual({ is: 'open' });
  expect(said.at(-1)!.text).toBe('The new “Ask the mill” was not saved in Deft. No.');
  await settle(mail);
  mail = await reload(mail);
  expect(mail.unsureFor('proof').map((one) => one.open)).toEqual([{ text: 'Email can not ask Deft for the first one any more.', fix: 'Look there. If it is missing, make it anew.', anew: true, again: 'No.' }]);
});

test('when the first one turns up, only that the new one was refused is left to say, also after a reload', async () => {
  let mail = await start(), first = wish('Ask the mill');
  const real = server.fetch, tell = (link: object) => (server as unknown as { tell: (event: object) => void }).tell({ is: 'link', link });
  await read(mail);
  expect(await mail.make(wish('Another one'), 'proof')).toMatchObject({ is: 'made' });
  const another = mail.links.get('proof')![0]!;
  server.fetch = async (url, init) => (/\/task$/.test(String(url)) ? no('deft-said-no', 409) : real(url, init));
  const refused = () => mail.make(...withCard('Ask the paper mill', { instead: first.in.key, first: first.in.title }));
  // It was there already.
  tell({ ...another, id: 'task-first', key: first.in.key, title: first.in.title });
  await until(() => mail.came.some((one) => one.link?.id === 'task-first'));
  expect(await refused()).toEqual({ is: 'not' });
  expect(mail.unsureFor('proof').map((one) => one.open)).toEqual([{ text: 'No.', fix: null, no: true }]);
  // It turns up later.
  mail.settled(mail.unsureFor('proof')[0]!);
  first = wish('Ask the mill');
  expect(await refused()).toEqual({ is: 'open' });
  tell({ ...another, id: 'task-later', key: first.in.key, title: first.in.title });
  await until(() => mail.unsureFor('proof')[0]!.open!.no);
  await settle(mail);
  mail = await reload(mail);
  expect(mail.unsureFor('proof').map((one) => one.open)).toEqual([{ text: 'No.', fix: null, no: true }]);
});

test('one that went out when the line was gone already is said to be not known, also when nobody waits for its answer any more', async () => {
  let mail = await start();
  const real = server.fetch;
  await read(mail);
  server.turn('offline', true);
  void mail.make(...withCard('Ask the mill'));
  await until(() => mail.waiting[0]?.tried);
  // The page goes before the line is back, so the one after it hears the answer.
  mail = await reload(mail);
  expect(mail.waiting).toMatchObject([{ tried: true }]);
  said = [];
  server.fetch = async (url, init) => (/\/task$/.test(String(url)) ? no('not-now', 409) : real(url, init));
  server.turn('offline', false);
  await until(() => mail.unsure.length);
  expect(said).toEqual([{ text: 'Nobody knows whether “Ask the mill” was saved in Deft.', fix: 'It stands above the mail, with what you can do.' }]);
  expect(mail.unsure[0]!.open).toMatchObject({ anew: true });
});

test('when its thread is joined with another one while it is on its way, what was typed stands there', async () => {
  const mail = await start(), real = server.fetch;
  await read(mail);
  mail.current = 'proof';
  await mail.open('proof');
  let go = () => {}, asked = false;
  const held = new Promise<void>((done) => { go = done; });
  server.fetch = async (url, init) => { if (!/\/task$/.test(String(url))) return real(url, init); asked = true; await held; return no('deft-said-no', 409); };
  const made = mail.make(...withCard('Ask the mill'));
  await until(() => asked);
  server.turn('join', 'lead', 'proof');
  await mail.open('proof');
  await until(() => { const what = mail.waiting[0]?.what; return what?.is === 'ask' && what.thread === 'lead'; });
  go();
  expect(await made).toEqual({ is: 'not' });
  expect([mail.unsureFor('lead').length, mail.unsureFor('proof').length]).toEqual([1, 0]);
});

test('after a restore the lines go on, and what waited for Deft is not known, not undone', async () => {
  const mail = await start(), told: { lost: string }[] = [];
  mail.onRestored = (one) => told.push(one);
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  const made = mail.make(wish('Ask the mill'), 'proof');
  mail.act(['po'], { do: 'move', to: 'archive' });
  await settle(mail);
  server.turn('restore');
  // Something is pressed for the server as it is now, while everything is read again.
  let next: ReturnType<Mail['make']> | undefined;
  mail.onRestored = (one) => { told.push(one); next = mail.make(wish('A new one'), 'proof'); };
  server.turn('offline', false);
  await until(() => told.length);
  expect(told[0]!.lost).toBe('1 change you made was not done. Nobody knows whether 1 thing for Deft was saved: look beside its thread. ');
  expect(await made).toEqual({ is: 'open' });
  expect(await next).toMatchObject({ is: 'made', link: { title: 'A new one' } });
  expect(mail.unsureFor('proof').map((one) => one.what.is === 'ask' && 'title' in one.what.ask.in && one.what.ask.in.title)).toEqual(['Ask the mill']);
  // Tried again it goes to the server as it is now.
  expect((await tryAgainFor(mail, mail.unsure[0]!)).is).toBe('made');
});

// ── Beside a thread ─────────────────────────────────────────────
test('a thread that was opened without a line gets its panel, notes and links when the line is back', async () => {
  const mail = await start();
  await read(mail);
  await until(() => (mail as unknown as { copy: Copy }).copy.texts.size > 30);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  await mail.open('proof');
  await mail.beside('proof');
  expect([mail.panels.has('proof'), mail.notes.has('proof'), mail.links.has('proof')]).toEqual([false, false, false]);
  server.turn('offline', false);
  await until(() => mail.panels.has('proof') && mail.notes.has('proof') && mail.links.has('proof'));
});

test('mail that comes while its thread is read ahead is read ahead too, and the device has it without a line', async () => {
  const mail = await start(), { fetch } = server, late: (() => void)[] = [], texts = () => (mail as unknown as { copy: Copy }).copy.texts;
  /** The answer is made at once and comes late. */
  server.fetch = async (...args) => { const answer = await fetch.call(server, ...args); if (String(args[0]).endsWith('/threads/read')) await new Promise<void>((go) => late.push(go)); return answer; };
  await read(mail);
  await until(() => late.length === 1);
  const before = mail.book.base.get('ravi')!.version;
  server.turn('arriveOn', 'ravi', 'Thank you, that is fine.');
  await until(() => mail.book.base.get('ravi')!.version > before);
  server.fetch = fetch;
  late.forEach((go) => go());
  await until(() => texts().get('ravi') === mail.book.base.get('ravi')!.version);
  server.offline = true;
  const next = await reload(mail);
  await next.open('ravi');
  expect(JSON.stringify(next.threads.get('ravi')!.messages.at(-1))).toContain('Thank you, that is fine.');
});

test('an answer does not take away what came in since it was asked, and an older answer does not come over a newer one', async () => {
  const mail = await start();
  await read(mail);
  await mail.beside('proof');
  const real = server.fetch, go: (() => void)[] = [];
  /** The answer is made at once and comes late. */
  server.fetch = async (url, init) => { const answer = await real(url, init); if (/\/(links|notes)$/.test(String(url)) && (init?.method ?? 'GET') === 'GET') await new Promise<void>((next) => go.push(next)); return answer; };
  const late = mail.beside('proof');
  await until(() => go.length === 2);
  await mail.make(wish('Meanwhile'), 'proof');
  await mail.later({ name: 'addNote', at: { id: 'proof' }, in: { key: crypto.randomUUID(), text: 'Meanwhile too.', mentions: [] } }, 'proof');
  const newer = mail.beside('proof');
  await until(() => go.length === 4);
  go.slice(2).forEach((next) => next());
  await newer;
  go.slice(0, 2).forEach((next) => next());
  await late;
  expect([mail.links.get('proof')!.map((one) => one.title), mail.notes.get('proof')!.at(-1)!.text]).toEqual([['Meanwhile'], 'Meanwhile too.']);
  // The same when the answer itself is older than what came in.
  const last = mail.beside('proof');
  await until(() => go.length === 6);
  await mail.make(wish('And one more'), 'proof');
  go.forEach((next) => next());
  await last;
  expect(mail.links.get('proof')!.map((one) => one.title)).toEqual(['And one more', 'Meanwhile']);
});

test('somebody else’s thing: the page hears only that there is something, and asks', async () => {
  const mail = await start();
  await read(mail);
  await mail.open('proof'); await mail.beside('proof');
  server.heard.length = 0;
  (server as unknown as { tell: (event: object) => void }).tell({ is: 'look-again', thread: 'home' });
  await settle(mail);
  expect(server.heard.filter((one) => /links|panel|notes/.test(one.line))).toEqual([]);
  (server as unknown as { tell: (event: object) => void }).tell({ is: 'look-again', thread: 'proof' });
  await until(() => server.heard.some((one) => /proof\/links/.test(one.line)) && server.heard.some((one) => /proof\/panel/.test(one.line)));
});

test('a mailbox that is taken away leaves nothing on the page or on the device, also not the thread that is open', async () => {
  const mail = await start(), gone: [string, boolean][] = [];
  mail.onGone = (box, told) => gone.push([box.id, told]);
  await read(mail);
  await until(() => (mail as unknown as { copy: Copy }).copy.texts.size > 30);
  const box = mail.book.row('po')!.mailbox, mine = [...mail.book.base.values()].filter((row) => row.mailbox === box).map((row) => row.id);
  expect(mine.length).toBeGreaterThan(1);
  await mail.open('po'); await mail.beside('po'); await mail.beside('proof');
  (server as unknown as { tell: (event: object) => void }).tell({ is: 'mailbox-gone', id: box });
  await until(() => gone.length);
  expect(gone).toEqual([[box, true]]);
  for (const id of mine) expect([mail.threads.has(id), mail.notes.has(id), mail.links.has(id), mail.panels.has(id), mail.book.row(id)], id).toEqual([false, false, false, false, undefined]);
  expect([mail.current, mail.mailbox(box), mail.panels.has('proof')]).toEqual([null, undefined, true]);
  await settle(mail);
  const kept = await (mail as unknown as { copy: Copy }).copy.read(clock);
  expect([kept.rows.some((row) => row.mailbox === box), kept.me!.mailboxes.some((one) => one.id === box)]).toEqual([false, false]);
});

test('the lines break before the browser says that it has no network: then it is the device, and not the server', async () => {
  const mail = await start();
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  const { since } = mail.line;
  expect(mail.line.why).toBe('server');
  mail.network(false);
  expect(mail.line).toEqual({ up: false, since, why: 'device' });
  server.turn('offline', false);
  mail.network(true);
  await until(() => mail.line.up);
});

test('the server is away and the device loses its line for a moment too: as soon as it is back, it is the server again', async () => {
  const mail = await start();
  await read(mail);
  server.turn('offline', true);
  await until(() => !mail.line.up);
  const { since } = mail.line, lose = () => { online = false; mail.network(false); expect(mail.line).toEqual({ up: false, since, why: 'device' }); online = true; };
  // Asked anew, it does not answer.
  lose();
  mail.network(true);
  await until(() => mail.line.why === 'server');
  // It was away for longer than a line takes to break: nobody has to wait for the answer that does not come.
  clock += 6000;
  lose();
  mail.network(true);
  expect(mail.line).toEqual({ up: false, since, why: 'server' });
  server.turn('offline', false);
  mail.network(true);
  await until(() => mail.line.up);
});

test('an answer that was on its way when a mailbox was taken away does not bring it back', async () => {
  const mail = await start(), { fetch } = server, box = 'ines';
  await read(mail);
  const ids = [...mail.book.base.values()].filter((row) => row.mailbox === box).map((row) => row.id);
  expect(ids.length).toBeGreaterThan(1);
  // Written by the server before, and heard after.
  const late: (() => void)[] = [];
  server.fetch = async (...args) => { const answer = await fetch.call(server, ...args); if (!String(args[0]).includes('/events')) await new Promise<void>((go) => late.push(go)); return answer; };
  void mail.open(ids[0]!); void mail.load({ where: 'inbox' }, false); mail.network(true);
  await until(() => late.length >= 2);
  (server as unknown as { tell: (event: object) => void }).tell({ is: 'mailbox-gone', id: box });
  await until(() => !mail.mailbox(box));
  server.fetch = fetch;
  late.forEach((go) => go());
  await settle(mail);
  expect([mail.mailbox(box), ids.filter((id) => mail.threads.has(id) || mail.book.row(id))]).toEqual([undefined, []]);
});

test('a mailbox that is not in what the server says of this person any more goes from the page, also when nobody told of it', async () => {
  const mail = await start(), gone: string[] = [];
  mail.onGone = (box) => gone.push(box.id);
  await read(mail);
  const all = server as unknown as { boxes: { id: string }[] };
  all.boxes = all.boxes.filter((one) => one.id !== 'hello');
  mail.network(true);
  await until(() => gone.length);
  expect([gone, mail.mailbox('hello'), [...mail.book.base.values()].filter((row) => row.mailbox === 'hello').length]).toEqual([['hello'], undefined, 0]);
});

test('a mailbox that somebody shares comes with its threads and labels at once', async () => {
  const mail = await start(), all = server as unknown as { boxes: { id: string }[]; tell: (event: object) => void; box: (id: string) => object };
  await read(mail);
  mail.disconnected('hello');
  expect(mail.mailbox('hello')).toBeUndefined();
  server.heard.length = 0;
  all.tell({ is: 'mailbox', mailbox: all.box('hello') });
  await until(() => mail.mailbox('hello') && [...mail.book.base.values()].some((row) => row.mailbox === 'hello'));
});

test('somebody who may only read is told so, and nothing is sent', async () => {
  const mail = await start();
  await read(mail);
  const box = mail.book.row('po')!.mailbox;
  mail.connected({ ...mail.mailbox(box)!, may: 'read' });
  expect(mail.act(['po'], { do: 'move', to: 'archive' })).toBeNull();
  expect(said.map((one) => one.text)).toEqual(['You may only read this mailbox.']);
  // That it was read is not worth a word.
  expect(mail.act(['po'], { do: 'read', read: true })).toBeNull();
  expect([said.length, posts().length]).toEqual([1, 0]);
});

test('two pages are on their way to Deft at once, and each comes back with its own answer', async () => {
  const one = await start(), two = await start();
  await read(one); await read(two);
  const [a, b] = [new URL(await one.signIn('files')).searchParams, new URL(await two.signIn('events')).searchParams];
  one.keeper.leaveAt(a.get('state')!, clock, 'files'); two.keeper.leaveAt(b.get('state')!, clock, 'events');
  const name = one.kept()!.name;
  expect(name).not.toBe('');
  expect(await one.finish(a.get('code')!, a.get('state')!)).toBe(true);
  // The copy on this device is still theirs, before the server has said who they are.
  expect(one.kept()).toMatchObject({ name, who: { person: one.me!.person.id } });
  expect(await two.finish(b.get('code')!, b.get('state')!)).toBe(true);
  expect([two.keeper.backAt(b.get('state')!, clock), one.keeper.backAt(a.get('state')!, clock), one.keeper.backAt(a.get('state')!, clock)]).toEqual(['events', 'files', null]);
  // Signing out takes away where they were, and the way back in that a page was on.
  const c = new URL(await two.signIn('files')).searchParams;
  two.keeper.leaveAt(c.get('state')!, clock, 'files');
  await one.signOut();
  expect([two.keeper.backAt(c.get('state')!, clock), two.asked(c.get('state')!)]).toEqual([null, false]);
});

test('stand-in clock emits whole milliseconds even when time advances by a fraction', async () => {
  const headers = { authorization: 'Bearer stand-in', 'x-email-server': '1', 'content-type': 'application/json' };
  clock += 0.37;
  const actBody = JSON.stringify({ id: crypto.randomUUID(), threads: [{ id: 'proof', seen: 10 }], do: 'star', star: true });
  const actFirst = await server.fetch('/api/actions', { method: 'POST', headers, body: actBody });
  clock = Math.floor(clock) + 1000;
  const actSecond = await server.fetch('/api/actions', { method: 'POST', headers, body: actBody });
  expect([actFirst.status, actSecond.status]).toEqual([200, 200]);
  const act1 = await actFirst.json() as { undoUntil: number }, act2 = await actSecond.json() as { undoUntil: number };
  expect([Number.isInteger(act1.undoUntil), act2.undoUntil]).toEqual([true, act1.undoUntil]);

  clock += 0.63;
  const inviteBody = JSON.stringify({ key: crypto.randomUUID(), answer: 'yes' });
  const inviteFirst = await server.fetch('/api/messages/walk-1/invite', { method: 'POST', headers, body: inviteBody });
  clock = Math.floor(clock) + 1000;
  const inviteSecond = await server.fetch('/api/messages/walk-1/invite', { method: 'POST', headers, body: inviteBody });
  expect([inviteFirst.status, inviteSecond.status]).toEqual([200, 200]);
  const out1 = await inviteFirst.json() as { goesAt: number }, out2 = await inviteSecond.json() as { goesAt: number };
  expect([Number.isInteger(out1.goesAt), out2.goesAt]).toEqual([true, out1.goesAt]);
});
