/** Nothing gets lost: mail that moves while everything is compared, what a person did to a mail that is not here, threads that change while they are read. */
import { afterEach, describe, expect, test } from 'vitest';
import { rig, until, type Rig } from '../../test/help/server.ts';
import { newMail } from '../../test/help/store.ts';
import { readForStore } from '../content/kept.ts';
import type { FakeMail, FakeOptions } from '../providers/fake/index.ts';
import type { MailProvider, RemoteChange, RemoteMessage } from '../providers/provider.ts';
import { wholeThread } from '../threads/index.ts';
import { keepNames } from './file.ts';
import { PAUSE } from './keep.ts';

PAUSE.ms = 20;
const MINUTE = 60_000, HOUR = 60 * MINUTE;
let one: Rig;
afterEach(async () => { await one.stop(); });
const begin = async (style: FakeOptions['style'], more: Partial<FakeOptions> = {}) => {
  one = await rig();
  const maya = await one.signIn('u_maya'), { box, id } = one.connect('u_maya', 'maya@studio.example', { style, ...more }), file = () => one.store.mail(id);
  const row = (subject: string) => file().list({ list: 'all', limit: 200 }).find((it) => it.subject === subject)!;
  return {
    maya, box, id, file, row, at: (messageId: string) => box.mails().find((mail) => mail.messageId === messageId)!, mail: (messageId: string) => file().byMessageId(messageId)[0],
    act: async (subject: string, what: object) => { const it = row(subject), { status, body } = await maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: it.id, seen: it.version }], ...what } }); expect(status, JSON.stringify(body)).toBe(200); return body; },
  };
};
type It = Awaited<ReturnType<typeof begin>>;
const bend = (it: It, how: (real: MailProvider) => Partial<MailProvider>) => { const open = it.box.open.bind(it.box); it.box.open = () => { const real = open(); return { ...real, ...how(real) }; }; };
const wishes = () => one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number;
const same = ({ box, file }: It) => JSON.stringify(box.mails().map((mail) => [mail.ref, mail.place]).sort()) === JSON.stringify(file().refs().map((ref) => [ref, file().byRef(ref)!.remotePlace]).sort());
const headOnly = (mail: RemoteMessage): RemoteMessage => { const raw = Buffer.from(mail.raw!); return { ...mail, raw: null, headers: raw.subarray(0, raw.indexOf('\r\n\r\n') + 4) }; };
const filling = (it: It) => { one.store.emptyMailbox(it.id); one.deps.inside.emit('mailbox', it.id); };

describe('while everything is compared', () => {
  /** `during` runs once, when the first missing mail is fetched. */
  const comparing = async (it: It, during: () => void) => { let done = false; const { get } = one.deps.providers.of(it.id), provider = one.deps.providers.of(it.id); provider.get = async (refs, signal) => { if (!done) { done = true; during(); } return get(refs, signal); }; it.box.loseState(); one.deps.inside.emit('check', it.id); await until(() => done && it.file().state('compare') === it.file().state('compared') && same(it), 'the two did not become alike').catch((error) => { throw new Error(`${String(error)} ${JSON.stringify([done, it.file().state('compare'), it.file().state('compared'), it.box.mails().map((mail) => [mail.ref, mail.place]), it.file().refs(), one.lines.slice(3)])}`); }); };

  test('a mail that went away and comes back to the same place stays', async () => {
    const it = await begin('folders');
    for (const subject of ['Stays', 'Other']) it.box.deliver({ subject, messageId: `${subject}@x.example` });
    await one.live(it.id);
    const { id } = it.mail('Stays@x.example')!, dropped: string[] = [], file = it.file(), drop = file.drop.bind(file);
    await it.act('Stays', { do: 'group', group: 'needs' });
    file.drop = (refs) => { dropped.push(...refs.filter((ref) => file.byRef(ref)?.id === id)); return drop(refs); };
    it.box.elsewhere(it.at('Stays@x.example').ref, { place: 'archive' });
    it.box.deliver({ subject: 'Came meanwhile' });
    await comparing(it, () => { it.box.elsewhere(it.at('Stays@x.example').ref, { place: 'inbox' }); });
    expect([dropped, it.mail('Stays@x.example')?.id, it.row('Stays').group]).toEqual([[], id, 'needs']);
  });
  test.each(['nothing of it', 'only its head'])('the text of a mail that the provider could not give for a moment comes later, and is not asked for again and again: %s came', async (what) => {
    const it = await begin('folders'), ref = it.box.deliver({ subject: 'Sick', messageId: 'sick@x.example', text: 'the thimble' });
    let sick = true, asked = 0, looks = 0;
    bend(it, (real) => ({
      page: async (...all) => { const page = await real.page(...all); return { ...page, messages: page.messages.map(headOnly) }; },
      get: async (refs, signal, later) => {
        if (refs.includes(ref)) asked++;
        if (!sick || !refs.includes(ref)) return real.get(refs, signal, later);
        if (what !== 'nothing of it') return (await real.get(refs, signal, later)).map((mail) => ({ ...headOnly(mail), notNow: { text: 'Not now.', fix: 'Later.' } }));
        later?.add(ref);
        return [];
      },
      changes: async (...all) => { looks++; return real.changes(...all); },
    }));
    await one.live(it.id);
    await until(() => asked === 1, 'nobody asked for its text');
    for (const began = looks; looks < began + 4;) { one.deps.inside.emit('check', it.id); await new Promise((done) => setTimeout(done, 30)); }
    expect([asked, it.mail('sick@x.example')?.whole]).toEqual([1, false]);
    sick = false;
    one.clock.ahead += 61 * MINUTE;
    one.deps.inside.emit('check', it.id);
    await until(() => it.mail('sick@x.example')?.whole, 'its text did not come');
  });
  test('the text of older mail comes also when hundreds of newer ones are too long to be read', async () => {
    const it = await begin('folders');
    for (let i = 0; i < 520; i++) it.box.deliver({ subject: `Long ${i}`, messageId: `long${i}@x.example`, at: Date.now() - i * 1000 });
    it.box.deliver({ subject: 'Old and short', messageId: 'short@x.example', text: 'the thimble', at: Date.now() - 48 * HOUR });
    const head = (mail: RemoteMessage) => { const raw = Buffer.from(mail.raw!); return raw.includes('Subject: Long') || filled < 521 ? { ...mail, raw: null, headers: raw.subarray(0, raw.indexOf('\r\n\r\n') + 4) } : mail; };
    let filled = 0;
    bend(it, (real) => ({
      page: async (cursor, limit, signal) => { const page = await real.page(cursor, limit, signal), messages = page.messages.map(head); filled += messages.length; return { ...page, messages }; },
      get: async (refs, signal) => (await real.get(refs, signal)).map(head),
    }));
    await one.live(it.id);
    await until(() => it.mail('short@x.example')?.whole, 'its text did not come');
  });
  test('a mail that moves is not new', async () => {
    const it = await begin('folders');
    it.box.deliver({ subject: 'Moves', messageId: 'Moves@x.example', place: 'archive' });
    await one.live(it.id);
    // The provider names what is gone in one answer and what is new in the next one.
    const provider = one.deps.providers.of(it.id), { changes } = provider;
    let later: Awaited<ReturnType<typeof changes>> | null = null;
    provider.changes = async (state, signal) => { if (later) { const next = later; later = null; return next; } const next = await changes(state, signal), gone = next.changes.filter((one_) => one_.is === 'gone'); if (!gone.length || gone.length === next.changes.length) return next; later = { ...next, changes: next.changes.filter((one_) => one_.is !== 'gone') }; return { ...next, state: state!, changes: gone, more: true }; };
    const events = await it.maya.listen(one.deps.events.newest()), { id } = it.mail('Moves@x.example')!;
    it.box.deliver({ subject: 'Came meanwhile', at: Date.now() - 48 * HOUR });
    await comparing(it, () => { it.box.elsewhere(it.at('Moves@x.example').ref, { place: 'inbox' }); });
    await new Promise((done) => setTimeout(done, 50));
    expect(it.mail('Moves@x.example')!.id).toBe(id);
    expect(events.heard.flatMap(({ event }) => (event.is === 'threads' ? event.arrived : []))).toEqual([]);
    await events.stop();
  });
  test('a mail that moves while everything is listed stays the same mail, also when nothing else was missing', async () => {
    const it = await begin('folders'), days = (n: number) => Date.now() - n * 24 * HOUR;
    it.box.deliver({ subject: 'Moves', messageId: 'Moves@x.example', place: 'archive' });
    it.box.deliver({ subject: 'Other', messageId: 'Other@x.example', at: days(3) });
    await one.live(it.id);
    const { id, thread } = it.mail('Moves@x.example')!, provider = one.deps.providers.of(it.id), events = await it.maya.listen(one.deps.events.newest());
    // The inbox is listed first, and the mail comes there right after that.
    provider.all = async function* () {
      yield it.box.mails('inbox');
      it.box.elsewhere(it.at('Moves@x.example').ref, { place: 'inbox' });
      yield it.box.mails('archive');
    };
    it.box.loseState();
    one.deps.inside.emit('check', it.id);
    await until(() => (it.file().state<number>('compared') ?? 0) > 0 && it.mail('Moves@x.example')?.remotePlace === 'inbox', 'it was not found at its new place');
    expect(it.mail('Moves@x.example')!.id).toBe(id);
    expect(events.heard.flatMap(({ event }) => (event.is === 'threads' ? [...event.arrived, ...event.gone] : []))).not.toContain(thread);
    await events.stop();
  });
  test('a provider that loses the thread at every question is read less and less often', async () => {
    const it = await begin('labels');
    it.box.deliver({ subject: 'Here' });
    let all = 0;
    bend(it, (real) => ({ changes: async (state, signal) => { if (state !== null) it.box.loseState(); return real.changes(state, signal); }, all: (signal) => { all++; return real.all(signal); } }));
    one.deps.inside.emit('mailbox', it.id);
    const asking = setInterval(() => one.deps.inside.emit('check', it.id), 5);
    await until(() => all > 1);
    await new Promise((done) => setTimeout(done, 700));
    expect(all).toBeLessThan(9);
    // What a person does is told all the same.
    await it.act('Here', { do: 'star', star: true });
    await until(() => it.box.mails()[0]!.starred, 'the star waited');
    clearInterval(asking);
  });
});

describe('a thread is given out with all the mail its number counts', () => {
  const read = async (meanwhile: (it: It, n: number) => void) => {
    const it = await begin('folders');
    it.box.deliver({ subject: 'Plan', messageId: 'a@x.example' });
    await one.live(it.id);
    const { id } = it.row('Plan'), file = it.file();
    let n = 0;
    const { message } = file, person = one.deps.auth.person(one.person('u_maya'))!;
    // Each time its first mail is read, something happens to the thread.
    file.message = (name) => { const found = message.call(file, name); if (found?.messageId === 'a@x.example') meanwhile(it, ++n); return found; };
    const thread = (await wholeThread(one.deps, person, id))!;
    file.message = message;
    return { thread, now: file.row(id)!, n };
  };
  const put = (it: It, n: number) => { const mail = newMail({ ref: `more/${n}`, messageId: `more${n}@x.example`, answers: ['a@x.example'], text: `${n}` }); it.file().put([{ ...mail, read: readForStore(mail.remote) }]); };
  test('mail that comes while it is read is in it', async () => {
    const { thread, now, n } = await read((it, n_) => { if (n_ === 1) put(it, n_); });
    expect([thread.messages.length, thread.count, thread.version === now.version, n]).toEqual([2, 2, true, 2]);
  });
  test('when it never stands still the number says that there is more', async () => {
    const { thread, now, n } = await read(put);
    expect([n, thread.count > thread.messages.length || thread.version < now.version, thread.version < now.version]).toEqual([3, true, true]);
  });
  test('a long one is not asked for all at once', async () => {
    const it = await begin('folders');
    for (let i = 0; i < 30; i++) it.box.deliver({ subject: 'Plan', messageId: `m${i}@x.example`, answers: i ? ['m0@x.example'] : [], at: Date.now() - (40 - i) * 1000 });
    await one.live(it.id);
    it.file().db.prepare('UPDATE messages SET whole = 0').run();
    const provider = one.deps.providers.of(it.id), { get } = provider;
    let now = 0, most = 0;
    provider.get = async (refs, signal) => { most = Math.max(most, ++now); await new Promise((done) => setTimeout(done, 5)); try { return await get(refs, signal); } finally { now--; } };
    expect((await it.maya.ask('thread', { params: { id: it.row('Plan').id } })).body.messages.length).toBe(30);
    expect(most).toBe(8);
  });
});

describe('what a person did', () => {
  test('goes to another copy only when that is the same mail. Otherwise it waits under its name', async () => {
    const it = await begin('folders'), base = { messageId: 'twin@x.example', subject: 'Twins', at: 7000 };
    await one.live(it.id);
    const file = it.file(), mail = (ref: string, text: string) => newMail({ ...base, ref, text });
    file.put([mail('1', 'the first'), mail('2', 'the second'), mail('3', 'the second')]);
    const [first, second, third] = ['1', '2', '3'].map((ref) => file.byRef(ref)!.id), wish = (name: string) => one.store.db.prepare("INSERT INTO wishes (mailbox, message, change, at, next_at) VALUES (?, ?, '{\"starred\":true}', 1, 9e15)").run(it.id, name);
    wish(second!); wish(third!); file.refresh([file.byRef('2')!.thread]);
    keepNames(one.deps, file, ['2', '3'], () => file.drop(['2', '3']));
    // The first one has the same headers and other words.
    expect(one.store.db.prepare('SELECT message FROM wishes ORDER BY id').pluck().all()).toEqual([second, third]);
    expect(file.byRef('1')!.id).toBe(first);
    file.put([mail('4', 'the second')], { filling: true });
    expect([second, third]).toContain(file.byRef('4')!.id);
  });
  test('is told while the mailbox is filled only about the mail it was meant for', async () => {
    const it = await begin('folders'), base: FakeMail = { messageId: 'twin@x.example', subject: 'Twins', at: Date.now() - HOUR };
    it.box.deliver({ ...base, text: 'the first' });
    it.box.deliver({ ...base, text: 'the second' });
    for (let i = 0; i < 200; i++) it.box.deliver({ subject: `Old ${i}`, at: Date.now() - (300 + i) * HOUR });
    await one.live(it.id);
    // Of both only the head is here, as with large mail.
    const file = it.file(), [, second] = file.byMessageId('twin@x.example'), refOf = new Map(it.box.mails().map((mail) => [mail.ref, Buffer.from(mail.raw).includes(Buffer.from('the second').toString('base64').slice(0, 10))]));
    await it.act('Twins', { do: 'read', read: true });
    await until(() => wishes() === 0);
    const told: string[] = [];
    bend(it, (real) => ({
      page: async (cursor, limit, signal) => { const page = await real.page(cursor, limit, signal); return { ...page, messages: page.messages.map((mail) => (refOf.has(mail.ref) && mail.ref === second!.ref ? { ...mail, raw: null, headers: Buffer.from(Buffer.from(mail.raw!).toString('latin1').split('\r\n\r\n')[0]! + '\r\n\r\n') } : mail)) }; },
      apply: async (refs, change, signal) => { told.push(...refs.map((ref) => `${ref} ${it.file().state<{ over: boolean }>('fill')?.over === true ? 'filled' : 'filling'}`)); return real.apply(refs, change, signal); },
    }));
    it.box.behaviour.slowMs = 25;
    one.store.db.prepare("INSERT INTO wishes (mailbox, message, change, at, next_at) VALUES (?, ?, '{\"starred\":true}', 1, 1)").run(it.id, second!.id);
    it.file().refresh([second!.thread]);
    filling(it);
    await until(() => wishes() === 0, 'it was never told', 15_000);
    expect(told).toEqual([`${second!.ref} filled`]);
    it.box.behaviour.slowMs = 0;
  });
  test.each([['comes when it is asked for', 1], ['is not to be had for a while', 4], ['never comes', Infinity]] as const)('waits until it is known which of two mails with the same head it was meant for, also when all is here but their texts, whose text %s', async (_, times) => {
    const it = await begin('folders'), base: FakeMail = { messageId: 'twin@x.example', subject: 'Twins', at: Date.now() - HOUR };
    it.box.deliver({ ...base, text: 'the first' });
    it.box.deliver({ ...base, text: 'the second one' });
    await one.live(it.id);
    const [first, second] = it.file().byMessageId('twin@x.example').map(({ id, ref }) => ({ id, ref })), wants = Buffer.from(it.box.mails().find((mail) => mail.ref === first!.ref)!.raw), told: { ref: string; place: unknown }[] = [];
    let asked = 0;
    bend(it, (real) => ({
      // The heads only, and the other one first.
      page: async (cursor, limit, signal) => { const page = await real.page(cursor, limit, signal); return { ...page, messages: page.messages.map(headOnly).sort((a, b) => Number(b.ref === second!.ref) - Number(a.ref === second!.ref)) }; },
      get: async (refs, signal, later) => {
        const mails = await real.get(refs, signal);
        if (++asked >= times) return mails;
        if (times === Infinity) return mails.map(headOnly);
        for (const ref of refs) later?.add(ref);
        return [];
      },
      apply: async (refs, change, signal) => { told.push(...refs.map((ref) => ({ ref, place: change.place }))); return real.apply(refs, change, signal); },
    }));
    const events = await it.maya.listen(one.deps.events.newest());
    one.store.db.prepare("INSERT INTO wishes (mailbox, message, change, at, next_at) VALUES (?, ?, '{\"place\":\"bin\"}', 1, 1)").run(it.id, first!.id);
    it.file().refresh([it.file().message(first!.id)!.thread]);
    filling(it);
    await until(() => wishes() === 0, 'it waits for good');
    const binned = it.box.mails('bin').map((mail) => Buffer.from(mail.raw).equals(wants)), refusals = () => events.heard.flatMap(({ event }) => (event.is === 'refused' ? [event.text] : []));
    if (times === Infinity) {
      await until(() => refusals().length === 1, 'nobody was told');
      expect([told, binned, refusals()[0]]).toEqual([[], [], 'Your mail provider did not do what you did with “Twins”. There is another mail with the same head, and nobody can say which of the two you meant.']);
      expect(it.file().byMessageId('twin@x.example').map((mail) => mail.place)).toEqual(['inbox', 'inbox']);
    } else {
      expect([told, binned]).toEqual([[{ ref: first!.ref, place: 'bin' }], [true]]);
      await until(() => it.file().message(first!.id)?.place === 'bin' && it.file().byRef(second!.ref)?.place === 'inbox' && it.file().state('compare') === it.file().state('compared'), 'it is not shown as it is');
    }
    await events.stop();
  });
  test.each(['folders', 'labels'] as const)('to a copy, while it had the name of another mail that was not here yet, is done to that copy, and what is older to the other (%s)', async (style) => {
    const it = await begin(style), name = 'twin@x.example';
    it.box.deliver({ subject: 'Twins', messageId: name, place: 'sent', at: Date.now() - 900 * HOUR });
    // The copy will be the last one on the second page, and the mail itself the first on the third.
    for (let i = 0; i < 149; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (1 + i) * HOUR });
    await one.live(it.id);
    // Something rests on the mail in Sent, so its name is kept for it.
    await it.act('Twins', { do: 'read', read: false });
    await until(() => wishes() === 0);
    const how = (all: { ref: string; unread: boolean; starred: boolean }[]) => all.map(({ ref, unread, starred }) => ({ ref, unread, starred })).sort((a, b) => (a.ref < b.ref ? -1 : 1)), here = () => how(it.file().byMessageId(name)), there = () => how(it.box.mails().filter((mail) => mail.messageId === name));
    const older = it.mail(name)!.id, sent = it.mail(name)!.ref, seen: ReturnType<typeof here>[] = [];
    let pages = 0, copy = '';
    bend(it, (real) => ({
      page: async (cursor, limit, signal) => {
        pages++;
        if (pages === 2) copy = it.box.copy(sent, 'inbox');
        if (pages === 3) { seen.push(here()); await it.act('Twins', { do: 'star', star: true }); seen.push(here()); }
        return real.page(cursor, limit, signal);
      },
    }));
    one.store.db.prepare("INSERT INTO wishes (mailbox, message, change, at, next_at) VALUES (?, ?, '{\"unread\":false}', 1, 1)").run(it.id, older);
    filling(it);
    await until(() => pages > 2 && it.file().state<{ over: boolean }>('fill')?.over === true && wishes() === 0, 'it was not filled', 15_000);
    // The person sees what they do at once. What is older is shown too until the other one is here: mostly it is the same mail at another place.
    expect(seen).toEqual([[{ ref: copy, unread: false, starred: false }], [{ ref: copy, unread: false, starred: true }]]);
    const end = how([{ ref: copy, unread: true, starred: true }, { ref: sent, unread: false, starred: false }]);
    await until(() => JSON.stringify(here()) === JSON.stringify(end)).catch(() => {});
    expect([here(), there()]).toEqual([end, end]);
    // Taken back, it is taken back where it was done.
    const [press] = one.store.db.prepare("SELECT id FROM actions WHERE what ->> 'do' = 'star'").pluck().all() as string[];
    expect((await it.maya.ask('undo', { params: { id: press! } })).status).toBe(200);
    await until(() => there().every((mail) => !mail.starred), 'it was not taken back');
  });
  test('waits for a mail that moves while it is looked for, and is given up only when a whole look has not found it', async () => {
    const it = await begin('folders');
    it.box.deliver({ subject: 'Runs', messageId: 'runs@x.example' });
    await one.live(it.id);
    const provider = one.deps.providers.of(it.id), apply = provider.apply.bind(provider);
    let runs = 0;
    // Each time it is to be told, somebody has just moved the mail again.
    provider.apply = async (refs, change, signal) => { if (runs < 4) it.box.elsewhere(it.at('runs@x.example').ref, { place: runs++ % 2 ? 'inbox' : 'archive' }); return apply(refs, change, signal); };
    await it.act('Runs', { do: 'star', star: true });
    await until(() => wishes() === 0);
    expect([runs, it.at('runs@x.example').starred]).toEqual([4, true]);
    // One that is truly gone.
    const gone = it.at('runs@x.example').ref;
    await it.act('Runs', { do: 'read', read: true });
    it.box.removeElsewhere(gone);
    await until(() => wishes() === 0 && !it.file().refs().length, 'it was never given up');
  });
  test('waits for a mail that the provider can not give for a while after the mailbox was filled again', async () => {
    const it = await begin('labels');
    it.box.deliver({ subject: 'Sick', messageId: 'sick@x.example' });
    it.box.deliver({ subject: 'Other' });
    await one.live(it.id);
    const { id, ref, thread } = it.mail('sick@x.example')!, noted = () => { try { return it.file().db.prepare('SELECT count(*) FROM core_later').pluck().get(); } catch { return 0; /* The new file has nothing in it yet. */ } }, check = () => { one.deps.inside.emit('check', it.id); };
    let sick = true, looks = 0;
    bend(it, (real) => ({
      page: async (...all) => { const page = await real.page(...all); return sick ? { ...page, messages: page.messages.filter((mail) => mail.ref !== ref), later: [ref] } : page; },
      get: async (refs, signal, later) => { if (sick && refs.includes(ref)) later?.add(ref); return real.get(refs.filter((other) => !sick || other !== ref), signal, later); },
      changes: async (...all) => { looks++; return real.changes(...all); },
    }));
    for (const change of [{ starred: true }, { place: 'archive' }]) one.store.db.prepare('INSERT INTO wishes (mailbox, message, change, at, next_at) VALUES (?, ?, ?, 1, 1)').run(it.id, id, JSON.stringify(change));
    it.file().refresh([thread]);
    filling(it);
    await until(() => noted() === 1 && it.file().state<{ over: boolean }>('fill')?.over, 'it was not filled');
    for (const began = looks; looks < began + 4;) { check(); await new Promise((done) => setTimeout(done, 30)); }
    expect([wishes(), it.at('sick@x.example').starred]).toEqual([2, false]);
    // Nobody asks again and again meanwhile.
    const before = looks;
    await new Promise((done) => setTimeout(done, 15 * PAUSE.ms));
    expect(looks - before).toBeLessThan(4);
    sick = false;
    await until(() => { one.clock.ahead += MINUTE; check(); return wishes() === 0 && it.at('sick@x.example').starred && it.at('sick@x.example').place === 'archive' && it.mail('sick@x.example')?.starred; }, 'it was never told');
  });
  test('waits also when the provider does not know its place any more, while there is mail that it can not give: that can be the very one', async () => {
    const it = await begin('folders'), sick = it.box.deliver({ subject: 'Sick' }), ref = it.box.deliver({ subject: 'Other', messageId: 'other@x.example' }), check = () => { one.deps.inside.emit('check', it.id); };
    let away = true, looks = 0;
    bend(it, (real) => ({
      page: async (...all) => { const page = await real.page(...all); return { ...page, messages: page.messages.filter((mail) => mail.ref !== sick), later: [sick] }; },
      get: async (refs, signal, later) => { if (refs.includes(sick)) later?.add(sick); return real.get(refs.filter((other) => other !== sick && (!away || other !== ref)), signal, later); },
      apply: async (refs, change, signal) => (away ? refs.map((other) => ({ ref: other, newRef: null, ok: false, text: 'It is not there.' })) : real.apply(refs, change, signal)),
      changes: async (...all) => { looks++; return real.changes(...all); },
    }));
    await one.live(it.id);
    await it.act('Other', { do: 'star', star: true });
    for (const began = looks; looks < began + 5;) { check(); await new Promise((done) => setTimeout(done, 30)); }
    expect([wishes(), it.at('other@x.example').starred]).toEqual([1, false]);
    away = false;
    await until(() => { one.clock.ahead += MINUTE; check(); return wishes() === 0; }, 'it was never told');
    expect(it.at('other@x.example').starred).toBe(true);
  });
  test('is not done to another mail with the same head while the one that was meant can not be given', async () => {
    const it = await begin('folders'), base: FakeMail = { messageId: 'twin@x.example', subject: 'Twins', at: Date.now() - HOUR };
    it.box.deliver({ ...base, text: 'the first' });
    it.box.deliver({ ...base, text: 'the second one' });
    await one.live(it.id);
    const [first, second] = it.file().byMessageId('twin@x.example').map(({ id, ref }) => ({ id, ref })), told: string[] = [], check = () => { one.deps.inside.emit('check', it.id); };
    const wants = Buffer.from(it.box.mails().find((mail) => mail.ref === first!.ref)!.raw), binned = () => it.box.mails('bin').map((mail) => Buffer.from(mail.raw).equals(wants));
    let sick = true, looks = 0;
    bend(it, (real) => ({
      // Of the other one only the head comes at first.
      page: async (...all) => { const page = await real.page(...all), messages = page.messages.map(headOnly); return sick ? { ...page, messages: messages.filter((mail) => mail.ref !== first!.ref), later: [first!.ref] } : { ...page, messages }; },
      get: async (refs, signal, later) => { if (sick && refs.includes(first!.ref)) later?.add(first!.ref); return real.get(refs.filter((ref) => !sick || ref !== first!.ref), signal, later); },
      changes: async (...all) => { looks++; return real.changes(...all); },
      apply: async (refs, change, signal) => { told.push(...refs); return real.apply(refs, change, signal); },
    }));
    one.store.db.prepare("INSERT INTO wishes (mailbox, message, change, at, next_at) VALUES (?, ?, '{\"place\":\"bin\"}', 1, 1)").run(it.id, first!.id);
    it.file().refresh([it.file().message(first!.id)!.thread]);
    filling(it);
    await until(() => { try { return it.file().state<{ over: boolean }>('fill')?.over; } catch { return false; /* The new file has nothing in it yet. */ } }, 'it was not filled');
    for (const began = looks; looks < began + 4;) { check(); await new Promise((done) => setTimeout(done, 30)); }
    expect([told, binned(), wishes(), it.file().byRef(second!.ref)?.place]).toEqual([[], [], 1, 'inbox']);
    sick = false;
    await until(() => { one.clock.ahead += MINUTE; check(); return wishes() === 0; }, 'it was never told');
    expect([told, binned()]).toEqual([[first!.ref], [true]]);
  });
  test('and was refused is found in the answer of its press, also when the thread is another one by now', async () => {
    const it = await begin('folders');
    it.box.deliver({ subject: 'What Bob says', from: { name: 'Bob', email: 'bob@northwind.example' }, messageId: 'c@x.example', answers: ['b@x.example'], at: Date.now() - HOUR });
    it.box.deliver({ subject: 'Plan', messageId: 'a@x.example', at: Date.now() - 3 * HOUR });
    await one.live(it.id);
    await it.act('Plan', { do: 'group', group: 'needs' });
    const provider = one.deps.providers.of(it.id), row = it.row('What Bob says'), press = { id: crypto.randomUUID(), threads: [{ id: row.id, seen: row.version }], do: 'move', to: 'archive' };
    let say = () => {};
    const asked = new Promise<void>((done) => { say = done; });
    provider.apply = async (refs) => { await asked; return refs.map((ref) => ({ ref, newRef: null, ok: false, text: 'This mail is locked.' })); };
    await it.maya.ask('act', { in: press });
    // The mail between the two comes, and they are one thread.
    it.file().put([newMail({ ref: 'b', messageId: 'b@x.example', answers: ['a@x.example'], to: [{ name: 'Bob', email: 'bob@northwind.example' }], subject: 'For Bob' })]);
    expect(it.mail('c@x.example')!.thread).toBe(it.mail('a@x.example')!.thread);
    say();
    await until(() => wishes() === 0);
    expect(JSON.parse(one.store.db.prepare('SELECT answer FROM actions WHERE id = ?').pluck().get(press.id) as string).threads).toEqual([{ id: it.mail('a@x.example')!.thread, ok: false, text: 'This mail is locked.' }]);
  });
});

describe('a mail that sleeps', () => {
  test('and is not here, because the mailbox is filled, wakes when it comes', async () => {
    const it = await begin('folders');
    it.box.deliver({ subject: 'Sleeps', messageId: 'sleeps@x.example', place: 'archive', at: Date.now() - 400 * HOUR });
    for (let i = 0; i < 120; i++) it.box.deliver({ subject: `Newer ${i}`, at: Date.now() - (i + 1) * HOUR });
    await one.live(it.id);
    await it.act('Sleeps', { do: 'snooze', until: one.now() + HOUR });
    it.box.behaviour.slowMs = 40;
    filling(it);
    await until(() => it.file().refs().length > 0);
    one.clock.ahead += 2 * HOUR;
    one.deps.inside.emit('check', it.id);
    await new Promise((done) => setTimeout(done, 60));
    expect([it.mail('sleeps@x.example'), one.store.db.prepare('SELECT back_at FROM snoozes').pluck().get(), wishes()]).toEqual([undefined, null, 0]);
    it.box.behaviour.slowMs = 0;
    await until(() => it.mail('sleeps@x.example')?.place === 'inbox' && it.at('sleeps@x.example').place === 'inbox', 'it did not wake');
  });
  test.each(['bin', 'spam'] as const)('and lies in the %s when it comes in with a filling stays there when its hour comes', async (place) => {
    const it = await begin('folders'), at = () => it.mail('sleeps@x.example');
    it.box.deliver({ subject: 'Sleeps', messageId: 'sleeps@x.example' });
    await one.live(it.id);
    await it.act('Sleeps', { do: 'snooze', until: one.now() + HOUR });
    // Nobody looks while somebody throws it away in another program.
    await one.restart(() => { it.box.elsewhere(it.at('sleeps@x.example').ref, { place }); });
    one.store.emptyMailbox(it.id);
    await one.live(it.id);
    one.clock.ahead += 2 * HOUR;
    one.deps.inside.emit('check', it.id);
    await until(() => at()?.place === place, 'it still sleeps, or it is somewhere else');
    await new Promise((done) => setTimeout(done, 100));
    expect([it.at('sleeps@x.example').place, at()!.place, wishes(), one.store.db.prepare('SELECT count(*) FROM snoozes').pluck().get()]).toEqual([place, place, 0, 0]);
  });
  test.each(['at once', 'only when it is asked for once more'])('and is thrown away in another program does not come back. The provider says how it stands %s', async (when) => {
    const it = await begin('labels'), at = () => it.mail('sleeps@x.example')!, sleeps = () => one.store.db.prepare('SELECT count(*) FROM snoozes WHERE back_at IS NULL').pluck().get();
    it.box.deliver({ subject: 'Sleeps', messageId: 'sleeps@x.example' });
    await one.live(it.id);
    await it.act('Sleeps', { do: 'snooze', until: one.now() + 50 * HOUR });
    await until(() => wishes() === 0, 'the provider was not told');
    const { ref } = at(), provider = one.deps.providers.of(it.id), changes = provider.changes.bind(provider);
    if (when !== 'at once') provider.changes = async (state, signal) => { const next = await changes(state, signal), named = next.changes.some((change) => change.is === 'changed' && change.ref === ref); return named ? { ...next, changes: next.changes.filter((change) => change.is === 'new' || change.ref !== ref), later: [ref] } : next; };
    it.box.elsewhere(ref, { place: 'bin' });
    one.deps.inside.emit('check', it.id);
    await until(() => at().remotePlace === 'bin', 'the new place did not come');
    await until(() => sleeps() === 0, 'it still sleeps');
    one.clock.ahead += 60 * HOUR;
    one.deps.inside.emit('check', it.id);
    await new Promise((done) => setTimeout(done, 100));
    expect([at().place, it.at('sleeps@x.example').place, wishes()]).toEqual(['bin', 'bin', 0]);
  });
  test('and is put into the inbox in another program is awake', async () => {
    const it = await begin('folders');
    it.box.deliver({ subject: 'Sleeps', messageId: 'sleeps@x.example', place: 'archive' });
    await one.live(it.id);
    await it.act('Sleeps', { do: 'snooze', until: one.now() + 50 * HOUR });
    it.box.elsewhere(it.at('sleeps@x.example').ref, { place: 'inbox' });
    await until(() => it.row('Sleeps').places.join() === 'inbox', 'it sleeps on');
    expect(it.row('Sleeps').snoozedUntil).toBeNull();
  });
});

describe('a round', () => {
  test('that breaks after the look is no good one: it comes round less and less often, the person is told, and new mail comes in', async () => {
    const it = await begin('folders');
    let broken = true, asked = 0;
    it.box.deliver({ subject: 'Text comes later', messageId: 'later@x.example' });
    bend(it, (real) => ({
      page: async (cursor, limit, signal) => { const page = await real.page(cursor, limit, signal); return { ...page, messages: page.messages.map(headOnly) }; },
      get: async (refs, signal) => { if (broken) { asked++; throw Object.assign(new Error('no'), { code: 'refused', text: 'Your mail server refused this.', fix: 'Try again.' }); } return real.get(refs, signal); },
    }));
    one.deps.inside.emit('mailbox', it.id);
    const health = () => one.store.mailbox(it.id)!.health;
    await until(() => health().state === 'trouble', 'nobody was told');
    expect(health()).toMatchObject({ text: 'Your mail server refused this.', fix: 'Try again.' });
    const before = asked;
    await new Promise((done) => setTimeout(done, 400));
    // At a pause that stays the same it would be asked twenty times.
    expect(asked - before).toBeLessThan(5);
    it.box.deliver({ subject: 'New', messageId: 'new@x.example' });
    await until(() => it.mail('new@x.example'), 'new mail did not come in');
    broken = false;
    one.deps.inside.emit('check', it.id);
    await until(() => it.mail('later@x.example')!.whole && health().state === 'live', 'it did not go on');
  });

  test('is not rung for by a wish for a mail that is not at its place while the mailbox fills', async () => {
    const it = await begin('folders');
    for (let i = 0; i < 1200; i++) it.box.deliver({ subject: `Mail ${i}`, messageId: `m${i}@x.example`, at: Date.now() - i * 60_000 });
    await one.live(it.id);
    // It is filled anew. The newest is here at once, and the provider does not find it at its place now.
    let pages = 0, looks = 0, open = () => {};
    const newest = it.at('m0@x.example').ref, first = new Promise<void>((done) => { open = done; });
    bend(it, (real) => ({
      page: async (cursor, limit, signal) => { if (++pages === 2) await first; return real.page(cursor, limit, signal); },
      changes: (state, signal) => { looks++; return real.changes(state, signal); },
      apply: async (refs) => refs.map((ref) => ({ ref, newRef: null, ok: false, text: 'It is not there.' })),
      get: async (refs, signal) => (await real.get(refs, signal)).filter((mail) => mail.ref !== newest),
    }));
    filling(it);
    await until(() => it.mail('m0@x.example') && pages === 2);
    await it.act('Mail 0', { do: 'star', star: true });
    const before = looks;
    open();
    await until(() => it.file().state<{ over: boolean }>('fill')?.over, 'it did not fill');
    expect(pages).toBeGreaterThan(10);
    expect([looks - before, wishes()]).toEqual([expect.toSatisfy((n: number) => n <= 3), 1]);
  });

  test('fetches the text of a mail once more when it went away and came back with its head only', async () => {
    const it = await begin('labels');
    const ref = it.box.deliver({ subject: 'Comes back', messageId: 'back@x.example' });
    bend(it, (real) => ({ page: async (cursor, limit, signal) => { const page = await real.page(cursor, limit, signal); return { ...page, messages: page.messages.map(headOnly) }; } }));
    one.deps.inside.emit('mailbox', it.id);
    await until(() => it.mail('back@x.example')?.whole, 'its text did not come');
    const provider = one.deps.providers.of(it.id), { changes } = provider, mail = await provider.get([ref], new AbortController().signal);
    const said: RemoteChange[] = [{ is: 'gone', ref }, { is: 'new', message: headOnly(mail[0]!) }];
    provider.changes = async (state, signal) => { const next = await changes(state, signal), one_ = said.shift(); return one_ ? { ...next, changes: [one_], more: said.length > 0 } : next; };
    one.deps.inside.emit('check', it.id);
    await until(() => !said.length && it.mail('back@x.example')?.whole, 'its text did not come once more');
  });

  test.each(['a person moves it', 'the provider tells of a move'] as const)('tells the pages when a second copy goes because both are one mail (%s)', async (how) => {
    const it = await begin('folders');
    it.box.deliver({ subject: 'Twice', messageId: 'twice@x.example', place: 'archive' });
    await one.live(it.id);
    const { ref, thread } = it.mail('twice@x.example')!, copy = it.box.copy(ref, how === 'a person moves it' ? 'bin' : 'archive');
    await until(() => it.file().refs().length === 2);
    const provider = one.deps.providers.of(it.id), { changes } = provider, [mail] = await provider.get([copy], new AbortController().signal);
    // After a cut line the copy that lies there already is found, and taken for the one of the move.
    provider.apply = async (refs) => { for (const one_ of refs) if (one_ === ref) it.box.removeElsewhere(ref); return refs.map((one_) => ({ ref: one_, newRef: one_ === ref ? copy : null, ok: true, text: null })); };
    // Nothing that comes after it tells them.
    let told = how === 'a person moves it';
    provider.changes = async (state, signal) => {
      if (told) return new Promise((_, fail) => { signal.addEventListener('abort', () => fail(signal.reason as Error)); });
      told = true;
      return { ...await changes(state, signal), changes: [{ is: 'gone', ref }, { is: 'new', message: mail! }] };
    };
    const events = await it.maya.listen(one.deps.events.newest());
    if (told) await it.act('Twice', { do: 'move', to: 'bin' }); else one.deps.inside.emit('check', it.id);
    await until(() => it.file().refs().length === 1);
    await until(() => events.heard.some(({ event }) => event.is === 'threads' && event.rows.some((row) => row.id === thread && row.count === 1 && row.version === it.file().row(thread)!.version)), 'the pages were not told');
    await events.stop();
  });
});

describe('an undo', () => {
  test.each([['archived', { do: 'move', to: 'archive' }, 'inbox'], ['put into the inbox', { do: 'move', to: 'inbox' }, 'inbox'], ['put into a folder', { do: 'label', label: 'Work', on: true }, 'inbox'], ['put into the inbox out of the archive', { do: 'move', to: 'inbox' }, 'archive']] as const)('of a mail that slept and was %s does not bring its sleep back when somebody has put it into the bin since', async (_, what, place) => {
    const it = await begin('folders'), HOURS = 3 * HOUR;
    it.box.options.labels.push({ ref: 'Work', name: 'Work', color: null });
    it.box.deliver({ subject: 'Slept', messageId: 'slept@x.example', place });
    await one.live(it.id);
    await it.act('Slept', { do: 'snooze', until: one.now() + HOURS });
    const action = crypto.randomUUID(), at = () => it.at('slept@x.example'), { thread } = it.mail('slept@x.example')!;
    const done = await it.maya.ask('act', { in: { id: action, threads: [{ id: thread, seen: one.now() }], ...what, ...('label' in what ? { label: one.store.labels(it.id)[0]!.id } : {}) } });
    expect(done.body.threads).toMatchObject([{ ok: true }]);
    await until(() => !wishes());
    it.box.elsewhere(at().ref, { place: 'bin' });
    await until(() => it.mail('slept@x.example')?.place === 'bin');
    const { body } = await it.maya.ask('undo', { params: { id: action } });
    expect(body.threads).toMatchObject([{ ok: false, text: 'Somebody has changed this since, so that stays as it is now.' }]);
    expect([it.mail('slept@x.example')!.place, body.rows[0].places, body.rows[0].snoozedUntil]).toEqual(['bin', ['bin'], null]);
    one.clock.ahead += 2 * HOURS;
    one.deps.inside.emit('check', it.id);
    await until(() => !wishes());
    expect([at().place, it.mail('slept@x.example')!.place]).toEqual(['bin', 'bin']);
  });
});
