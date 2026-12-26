/** What must not surprise anybody: a password that was refused, a mail that can not be had or not be stored, a thread that is another one now. Through the whole server. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { FORM } from '../content/index.ts';
import type { FakeOptions } from '../providers/fake/index.ts';
import type { MailProvider } from '../providers/provider.ts';
import { plainName } from '../store/names.ts';
import { LOOK, PAUSE } from './keep.ts';

const HOUR = 60 * 60_000, rest = (ms = 120) => new Promise((done) => { setTimeout(done, ms); });
let one: Rig, maya: Page;
beforeEach(async () => { PAUSE.ms = 20; one = await rig(); maya = await one.signIn('u_maya'); });
afterEach(async () => { await one.stop(); });

function mailbox(style: FakeOptions['style'] = 'folders') {
  const { box, id } = one.connect('u_maya', 'maya@studio.example', { style }), file = () => one.store.mail(id);
  /** The provider with some of its answers replaced. */
  const bend = (how: (real: MailProvider) => Partial<MailProvider>) => { const open = box.open.bind(box); box.open = () => { const real = open(); return { ...real, ...how(real) }; }; };
  const row = (subject: string) => file().list({ list: 'all', limit: 200 }).find((it) => it.subject === subject);
  const thread = async (id_: string, page = maya) => (await page.ask('thread', { params: { id: id_ } })).body;
  const act = (id_: string, what: object, page = maya) => page.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: id_, seen: one.now() }], ...what } });
  const shown = async () => (await maya.ask('me')).body.mailboxes.find((it: { id: string }) => it.id === id);
  return { box, id, file, bend, row, thread, act, shown, health: () => one.store.mailbox(id)!.health.state, total: () => Object.values(box.calls).reduce((sum, n) => sum + n, 0) };
}

describe('a password that was refused', () => {
  test('is tried again by nothing: no ring, no clock, no restart, no press of anything else. Only by "check now"', async () => {
    const it = mailbox();
    it.box.deliver({ subject: 'Here', text: 'word '.repeat(40_000) });
    await one.live(it.id);
    const { id } = it.row('Here')!, message = it.file().messages(id)[0]!.id;
    await maya.ask('newDraft', { in: { mode: 'new', mailbox: it.id, to: [{ name: '', email: 'ines@northwind.example' }], subject: 'Later', html: '<p>Hi</p>', key: crypto.randomUUID() } });
    it.box.behaviour.signedOut = true;
    it.box.deliver({ subject: 'Rings' });
    await until(() => it.health() === 'signed-out');
    await rest();
    const before = it.total();
    // The provider rings, a person does something, wants the bytes of a mail and a label, an hour goes by, and Deft lets the person in once more.
    it.box.deliver({ subject: 'Rings again' });
    expect((await it.act(id, { do: 'star', star: true })).status).toBe(200);
    const source = (await maya.ask('source', { params: { id: message } })).body.save, answer = await fetch(one.running.url + source);
    expect([answer.status, (await answer.json() as { error: { code: string } }).error.code]).toEqual([409, 'mailbox-signed-out']);
    expect((await maya.ask('makeLabel', { params: { id: it.id }, in: { name: 'New', color: null } })).body.error.code).toBe('signed-out');
    one.clock.ahead += 2 * HOUR;
    for (const say of ['check', 'wishes', 'outgoing'] as const) one.deps.inside.emit(say, it.id);
    await one.signIn('u_maya', maya);
    await rest();
    expect([it.total(), it.health()]).toEqual([before, 'signed-out']);
    await one.restart();
    await rest();
    expect([it.total(), it.health()]).toEqual([before, 'signed-out']);
    // A person asks for it: one try, and quiet again.
    maya = one.page(maya.session); maya.server = one.store.server();
    await maya.ask('checkNow', { params: { id: it.id } });
    await until(() => it.total() > before);
    await rest();
    expect([it.total(), it.health()]).toEqual([before + 1, 'signed-out']);
    it.box.behaviour.signedOut = false;
    await maya.ask('checkNow', { params: { id: it.id } });
    await until(() => it.health() === 'live' && it.row('Rings again') && it.box.mails().some((mail) => mail.starred), 'it did not go on');
  });

  test('a new sign-in goes on where it was', async () => {
    const it = mailbox();
    await one.live(it.id);
    it.box.behaviour.signedOut = true;
    it.box.deliver({ subject: 'Waits' });
    await until(() => it.health() === 'signed-out');
    it.box.behaviour.signedOut = false;
    expect((await maya.ask('reconnect', { params: { id: it.id }, in: { kind: 'password', email: 'maya@studio.example', password: 'new' } })).status).toBe(200);
    await until(() => it.row('Waits') && it.health() === 'live');
  });

  test('only by the server that sends: mail goes on coming in, the page is told, and nothing knocks there by itself', async () => {
    const it = mailbox();
    it.box.behaviour.sendingOut = true;
    it.box.options.labels.push({ ref: 'work', name: 'Work', color: null });
    const events = await maya.listen(one.deps.events.newest());
    await one.live(it.id);
    expect(await it.shown()).toMatchObject({ health: { state: 'live' }, cannotSend: { text: 'The server for outgoing mail did not take this password.', fix: expect.stringMatching(/\w/) } });
    expect(one.store.labels(it.id).map((label) => label.name)).toEqual(['Work']);
    for (;;) { const { event } = (await events.next())!; if (event.is === 'mailbox' && event.mailbox.cannotSend) break; }
    await events.stop();
    const tries = () => (it.box.calls.check ?? 0) + (it.box.calls.send ?? 0), before = tries();
    it.box.deliver({ subject: 'Comes all the same' });
    await until(() => it.row('Comes all the same'));
    one.clock.ahead += 3 * HOUR;
    one.deps.inside.emit('check', it.id);
    const draft = async () => (await maya.ask('newDraft', { in: { mode: 'new', mailbox: it.id, to: [{ name: '', email: 'ines@northwind.example' }], subject: 'Out', html: '<p>Hi</p>', key: crypto.randomUUID() } })).body, send = (what: { id: string; revision: number }, at?: number) => maya.ask('send', { params: { id: what.id }, in: { revision: what.revision, key: crypto.randomUUID(), ...(at ? { at } : {}) } });
    // One that goes by the clock does not knock, and is a draft again with the words of the server.
    const later = await draft();
    expect((await send(later, one.now() + HOUR)).body.state).toBe('scheduled');
    one.clock.ahead += 2 * HOUR;
    one.deps.inside.emit('outgoing', it.id);
    const drafts = async () => (await maya.ask('drafts')).body.drafts.map((it_: { id: string }) => it_.id);
    await until(async () => (await drafts()).includes(later.id));
    expect([tries(), (await maya.ask('outgoing')).body.outgoing[0].text]).toEqual([before, 'The server for outgoing mail did not take this password.']);
    // A press of a person tries it once.
    const now = await draft();
    await send(now);
    one.clock.ahead += 20_000;
    one.deps.inside.emit('outgoing', it.id);
    await until(async () => (await drafts()).includes(now.id));
    expect(tries()).toBe(before + 1);
    it.box.behaviour.sendingOut = false;
    await maya.ask('checkNow', { params: { id: it.id } });
    await until(async () => (await it.shown()).cannotSend === null);
  });
});

describe('a mail whose text can not be had', () => {
  const KEPT = 'Your mail provider does not hand over the text of this mail. Look at it on the site of your mail provider.';
  test('opens with its head, says so beside it, and is answered without words of ours in place of its own', async () => {
    const it = mailbox();
    it.box.behaviour.keepsBack = { words: 'Subject: Locked away' };
    it.box.deliver({ subject: 'Locked away', messageId: 'locked@x.example', text: 'Nobody sees this.', from: { name: 'Ines', email: 'ines@northwind.example' } });
    await one.live(it.id);
    const { id } = it.row('Locked away')!, thread = await it.thread(id), [message] = thread.messages;
    expect(message).toMatchObject({ from: { email: 'ines@northwind.example' }, html: '', text: '', missing: KEPT });
    // It is as whole as it will ever be, so the page may keep it.
    expect(thread.version).toBe(it.file().row(id)!.version);
    expect((await maya.ask('threadsById', { in: { ids: [id] } })).body.threads[0].messages[0].missing).toBe(KEPT);
    expect((await maya.ask('message', { params: { id: message.id } })).body.missing).toBe(KEPT);
    const write = async (mode: string, more: object = {}) => (await maya.ask('newDraft', { in: { mode, mailbox: it.id, thread: id, answers: message.id, to: [{ name: '', email: 'ines@northwind.example' }], html: '<p>Thank you.</p>', files: [], key: crypto.randomUUID(), ...more } })).body;
    const send = (draft: { id: string; revision: number }) => maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID() } });
    expect((await send(await write('forward'))).body.error).toMatchObject({ code: 'no-text', fix: expect.stringMatching(/\w/) });
    expect((await send(await write('reply'))).status).toBe(200);
    one.clock.ahead += 20_000;
    one.deps.inside.emit('outgoing', it.id);
    const [went] = await until(() => it.box.went.length === 1 && it.box.went), wire = Buffer.from(went!.wire).toString();
    expect(wire).toMatch(/^In-Reply-To: <locked@x\.example>\r$/m);
    expect(wire).not.toMatch(/wrote:|hand over|not here/);
    // Nor does a search find our words.
    expect((await maya.ask('search', { in: { q: 'provider hand over' } })).body.hits).toEqual([]);
  });

  test('of which only the marks are known is never taken for another one, and gets its head when that comes', async () => {
    const it = mailbox();
    it.box.behaviour.keepsBack = { words: 'Subject: Dark', marks: true };
    const refs = ['Dark one', 'Dark two'].map((subject, i) => it.box.deliver({ subject, messageId: `dark${i}@x.example`, unread: i === 0 }));
    await one.live(it.id);
    const mails = refs.map((ref) => it.file().byRef(ref)!);
    expect([mails.map((mail) => [mail.subject, mail.unread]), new Set(mails.map((mail) => mail.id)).size, new Set(mails.map((mail) => mail.thread)).size]).toEqual([[['', true], ['', false]], 2, 2]);
    expect(mails.map((mail) => plainName(mail.id))).toEqual(mails.map((mail) => mail.id));
    expect((await it.thread(mails[0]!.thread)).messages[0].missing).toBe(KEPT);
    // Something was done to the second one, so it keeps the name that rests on.
    await it.act(mails[1]!.thread, { do: 'snooze', until: one.now() + HOUR });
    it.box.behaviour.keepsBack = null;
    for (const mail of mails) await it.thread(mail.thread);
    const now = refs.map((ref) => it.file().byRef(ref)!);
    expect(now.map((mail) => [mail.subject, mail.whole])).toEqual([['Dark one', true], ['Dark two', true]]);
    expect([now[0]!.id === mails[0]!.id, now[1]!.id === mails[1]!.id, String(it.file().row(now[1]!.thread)!.places)]).toEqual([false, true, 'snoozed']);
    // The same mail in the other mailbox file, filled once more, has the same name.
    expect(it.file().refs().length).toBe(2);
  });

  test('because Deft is away: the others are shown, and it says which one is missing and that it is worth another look', async () => {
    const it = mailbox(), big = 'long '.repeat(20);
    it.box.deliver({ subject: 'Trip', messageId: 'trip1@x.example', text: 'The first.', at: one.now() - 60_000 });
    it.box.deliver({ subject: 'Re: Trip', messageId: 'trip2@x.example', answers: ['trip1@x.example'], text: big });
    // The second one comes with its head only for as long as this is so.
    it.box.behaviour.keepsBack = { words: 'Subject: Re: Trip' };
    await one.live(it.id);
    it.box.behaviour.keepsBack = null;
    const { id } = it.row('Trip')!;
    one.clock.ahead += 6 * 60_000;
    await one.deft.unreachable();
    const thread = await it.thread(id);
    expect(thread.messages).toMatchObject([{ text: 'The first.', missing: null }, { text: '', html: '', missing: expect.stringMatching(/^Deft can not be reached/) }]);
    expect(thread.version).toBeLessThan(it.file().row(id)!.version);
    await one.deft.reachable();
    one.clock.ahead += 60_000;
    expect((await it.thread(id)).messages[1]).toMatchObject({ text: big.trim(), missing: null });
  });

  test('of several asked for at once a large one comes with its head, and whoever opens it asks for it alone', async () => {
    const it = mailbox(), asked: number[] = [], large = 'Subject: Large';
    it.bend((real) => ({ page: async (...given) => { const page = await real.page(...given); return { ...page, messages: page.messages.map((mail) => small(mail)) }; },
      get: async (refs, signal) => { asked.push(refs.length); const all = await real.get(refs, signal); return refs.length === 1 ? all : all.map((mail) => small(mail)); } }));
    const small = <T extends { raw: Uint8Array | null; headers: Uint8Array | null; size: number }>(mail: T): T => { const text = Buffer.from(mail.raw!).toString('latin1'); return text.includes(large) ? { ...mail, raw: null, headers: Buffer.from(text.split('\r\n\r\n')[0]! + '\r\n\r\n', 'latin1'), size: 40 * 1024 * 1024 } : mail; };
    for (const subject of ['Large film', 'Small', 'Smaller']) it.box.deliver({ subject, text: `Words of ${subject}` });
    await one.live(it.id);
    const ref = it.box.mails().find((mail) => Buffer.from(mail.raw).toString('latin1').includes(large))!.ref;
    expect([it.file().byRef(ref)!.whole, asked]).toEqual([false, []]);
    expect((await it.thread(it.row('Large film')!.id)).messages[0]).toMatchObject({ text: 'Words of Large film', missing: null });
    expect(asked).toEqual([1]);
  });
});

describe('a mail that can not be stored', () => {
  /** The store throws for this one mail, for as long as it is told to. */
  const poison = (it: ReturnType<typeof mailbox>, subject: string, how: () => Error | null) => {
    const file = it.file(), put = file.put.bind(file);
    file.put = (mails, options) => { const error = mails.some((mail) => mail.read.subject === subject) ? how() : null; if (error) throw error; return put(mails, options); };
  };
  const lines = () => one.lines.filter((line) => line.includes('could not be taken in'));

  test('is left out after the second try, and the mailbox goes on. It is tried again once a day, and by every new reader', async () => {
    const it = mailbox();
    await one.live(it.id);
    let bad = true, tries = 0;
    poison(it, 'Bad', () => { tries++; return bad ? new Error('a fault of this mail') : null; });
    for (const subject of ['Good', 'Bad', 'Better']) it.box.deliver({ subject });
    await until(() => it.row('Good') && it.row('Better') && lines().length === 1, 'the others were held up');
    expect([it.row('Bad'), it.health(), lines()[0]!.includes('Bad')]).toEqual([undefined, 'live', false]);
    it.box.deliver({ subject: 'After it' });
    await until(() => it.row('After it'));
    const before = tries;
    one.clock.ahead += 23 * HOUR;
    one.deps.inside.emit('check', it.id);
    await rest();
    expect(tries).toBe(before);
    one.clock.ahead += 2 * HOUR;
    one.deps.inside.emit('check', it.id);
    await until(() => lines().length === 2, 'it was not tried again after a day');
    // A new version of the reader may do better.
    bad = false;
    it.file().db.prepare('UPDATE core_left SET form = ?').run(FORM - 1);
    one.deps.inside.emit('check', it.id);
    await until(() => it.row('Bad'), 'it was not tried again');
    expect(it.file().db.prepare('SELECT count(*) FROM core_left').pluck().get()).toBe(0);
  });

  test('because the disk is full is no fault of the mail: nothing is left out, and all of it comes when there is room', async () => {
    const it = mailbox();
    await one.live(it.id);
    let full = true;
    poison(it, 'Any', () => (full ? Object.assign(new Error('full'), { code: 'SQLITE_FULL' }) : null));
    it.box.deliver({ subject: 'Any' });
    await until(() => it.health() === 'trouble');
    expect([lines(), it.file().db.prepare('SELECT count(*) FROM core_left').pluck().get()]).toEqual([[], 0]);
    full = false;
    await until(() => it.row('Any') && it.health() === 'live');
  });
});

describe('two threads that are one now', () => {
  test('a page that still names the old one goes on: it opens, a draft is saved, an action and an undo work', async () => {
    const it = mailbox(), at = Date.now() - HOUR;
    it.box.deliver({ subject: 'First', messageId: 'm1@x.example', at });
    it.box.deliver({ subject: 'Third', messageId: 'm3@x.example', answers: ['m2@x.example'], at: at + 2000 });
    await one.live(it.id);
    const ids = [it.row('First')!.id, it.row('Third')!.id], draft = (await maya.ask('newDraft', { in: { mode: 'reply', mailbox: it.id, thread: ids[1], answers: it.file().messages(ids[1]!)[0]!.id, html: '<p>One</p>', key: crypto.randomUUID() } })).body;
    const other = (await maya.ask('newDraft', { in: { mode: 'reply', mailbox: it.id, thread: ids[0], answers: it.file().messages(ids[0]!)[0]!.id, html: '<p>One</p>', key: crypto.randomUUID() } })).body;
    // The one between them shows that they belong together.
    it.box.deliver({ subject: 'Second', messageId: 'm2@x.example', answers: ['m1@x.example'], at: at + 1000 });
    await until(() => it.file().refs().length === 3 && ids.filter((id) => it.file().hasThread(id)).length === 1);
    const [now, old] = it.file().hasThread(ids[0]!) ? ids : ids.toReversed(), mine = [draft, other].find((one_) => one_.thread === old)!;
    expect(await it.thread(old!)).toMatchObject({ id: now, count: 3 });
    expect((await maya.ask('saveDraft', { params: { id: mine.id }, in: { ...mine, html: '<p>Two</p>' } })).body.draft).toMatchObject({ thread: now, html: '<p>Two</p>' });
    const done = await it.act(old!, { do: 'move', to: 'archive' });
    expect(done.body).toMatchObject({ threads: [{ id: now, ok: true }], rows: [{ id: now, places: ['archive'] }] });
    expect((await maya.ask('undo', { params: { id: done.body.id } })).body.rows[0].places).toEqual(['inbox']);
    expect((await maya.ask('threadsById', { in: { ids: [old, now] } })).body.threads.map((it_: { id: string }) => it_.id)).toEqual([now]);
    expect((await maya.ask('notes', { params: { id: old! } })).status).toBe(200);
    // Nobody else learns from it that there is such a thread.
    const jonas = await one.signIn('u_jonas');
    expect((await jonas.ask('thread', { params: { id: old! } })).body.error.code).toBe('not-found');
  });
});

test('how many true copies there are stands on the mail that is shown for them', async () => {
  const it = mailbox(), ref = it.box.deliver({ subject: 'Twice' });
  it.box.copy(ref, 'archive');
  it.box.deliver({ subject: 'Once' });
  await one.live(it.id);
  expect((await it.thread(it.row('Twice')!.id)).messages.map((mail: { copies: number }) => mail.copies)).toEqual([2]);
  expect((await it.thread(it.row('Once')!.id)).messages.map((mail: { copies: number }) => mail.copies)).toEqual([1]);
});

test('an agent that only files gets no rows and no words back', async () => {
  const it = mailbox();
  it.box.deliver({ subject: 'Secret plan', text: 'Between us.' });
  await one.live(it.id);
  const { id } = it.row('Secret plan')!, agent = one.inside(one.agent('u_maya', ['file'], [it.id]).key), both = one.inside(one.agent('u_maya', ['file', 'read'], [it.id]).key);
  agent.server = both.server = maya.server;
  const done = await it.act(id, { do: 'move', to: 'archive' }, agent), undone = await agent.ask('undo', { params: { id: done.body.id } });
  expect([done.body, undone.body]).toEqual([{ id: done.body.id, threads: [{ id, ok: true, text: null }], rows: [], undoUntil: expect.any(Number) }, { id: done.body.id, threads: [{ id, ok: true, text: null }], rows: [], undoUntil: null }]);
  expect((await it.act(id, { do: 'star', star: true }, both)).body.rows).toMatchObject([{ subject: 'Secret plan' }]);
});

test('the page hears when the search at the provider is over, and finds then what came', async () => {
  const it = mailbox();
  for (let i = 0; i < 400; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (500 - i) * 60_000 });
  it.box.deliver({ subject: 'Old contract', at: Date.now() - 900 * 24 * HOUR });
  it.box.behaviour.slowMs = 30;
  one.deps.inside.emit('mailbox', it.id);
  await until(() => it.file().refs().length >= 50);
  const events = await maya.listen(one.deps.events.newest());
  expect((await maya.ask('search', { in: { q: 'contract' } })).body).toMatchObject({ hits: [], more: 'asking-provider' });
  for (;;) { const { event } = (await events.next())!; if (event.is === 'searched') { expect(event.mailbox).toBe(it.id); break; } }
  expect((await maya.ask('search', { in: { q: 'contract' } })).body).toMatchObject({ hits: [{ thread: { subject: 'Old contract' } }], more: 'no' });
  await events.stop();
});

test('a mail that is moved and copied in the same round is here twice', async () => {
  const it = mailbox('folders'), first = it.box.deliver({ subject: 'Twice', messageId: 'twice@x.example' });
  await one.live(it.id);
  // One answer tells of both: the mail under its new ref, and a true copy of it.
  const moved = it.box.elsewhere(first, { place: 'bin' }), copy = it.box.copy(moved, 'archive');
  await until(() => [moved, copy].every((ref) => it.file().byRef(ref)), 'one of the two is not here');
  expect(it.file().refs().sort()).toEqual([moved, copy].sort());
});

test('a mail that goes away and comes back to its old ref in the same round stays', async () => {
  const it = mailbox('folders'), ref = it.box.deliver({ subject: 'There and back', messageId: 'back@x.example' });
  await one.live(it.id);
  const { id } = it.file().byRef(ref)!;
  // In one answer: under another ref, gone from there, and at its old one again.
  expect(it.box.elsewhere(it.box.elsewhere(it.box.elsewhere(ref, { unread: false }), { place: 'bin' }), { place: 'inbox' })).toBe(ref);
  await until(() => it.file().byRef(ref)?.unread !== true, 'nothing was heard of it');
  await rest();
  expect(it.file().byRef(ref)).toMatchObject({ id, place: 'inbox', unread: false });
});

test('"check now" that is pressed while a round runs counts for the next one', async () => {
  const it = mailbox('folders');
  await one.live(it.id);
  one.clock.ahead += 2 * 60_000;
  // A round is on its way, and waits for the provider.
  it.box.behaviour.slowMs = 150;
  const looks = it.box.calls.changes ?? 0;
  one.deps.inside.emit('check', it.id);
  await until(() => (it.box.calls.changes ?? 0) > looks);
  it.box.options.labels.push({ ref: 'f/new', name: 'New', color: null });
  await maya.ask('checkNow', { params: { id: it.id } });
  it.box.behaviour.slowMs = 0;
  await until(() => it.file().labels().some((label) => label.name === 'New'), 'the press was forgotten', 3000);
});

test('new mail of a provider that calls nobody comes by itself, within half a minute', async () => {
  expect(LOOK.ms).toBeLessThanOrEqual(25_000);
  const before = LOOK.ms;
  LOOK.ms = 60;
  try {
    const it = mailbox();
    it.bend(() => ({ watch: undefined }));
    it.box.deliver({ subject: 'Here' });
    await one.live(it.id);
    it.box.deliver({ subject: 'By itself' });
    await until(() => it.row('By itself'), 'nobody looked', 3000);
  } finally { LOOK.ms = before; }
});
