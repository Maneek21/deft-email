/** A mailbox file stays like the mailbox at its provider, whatever the line does. Against both kinds of made-up mailbox. */
import { closeSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';
import type { FakeOptions } from '../providers/fake/index.ts';
import type { MailProvider, RemoteChange } from '../providers/provider.ts';
import { rig, until, type Rig } from '../../test/help/server.ts';
import { PAUSE } from './keep.ts';

PAUSE.ms = 20;
let one: Rig;
afterEach(async () => { await one.stop(); });
const begin = async (style: FakeOptions['style']) => {
  one = await rig();
  const maya = await one.signIn('u_maya'), { box, id } = one.connect('u_maya', 'maya@studio.example', { style });
  const file = () => one.store.mail(id), subjects = (list: string) => file().list({ list, limit: 200 }).map((row) => row.subject);
  return { maya, box, id, file, subjects, refOf: (subject: string) => box.mails().find((mail) => Buffer.from(mail.raw).toString('latin1').includes(`Subject: ${subject}\r\n`))!.ref };
};
const same = ({ box, file }: Awaited<ReturnType<typeof begin>>) => {
  const there = box.mails().map(({ ref, place, unread, starred }) => ({ ref, place, unread, starred })), here = file().refs().map((ref) => file().byRef(ref)!).map(({ ref, remotePlace: place, unread, starred }) => ({ ref, place, unread, starred })), by = (a: { ref: string }, b: { ref: string }) => (a.ref < b.ref ? -1 : 1);
  return JSON.stringify(there.sort(by)) === JSON.stringify(here.sort(by));
};
/** The provider with one of its answers replaced. */
const bend = (it: Awaited<ReturnType<typeof begin>>, how: (real: MailProvider) => Partial<MailProvider>) => { const open = it.box.open.bind(it.box); it.box.open = () => { const real = open(); return { ...real, ...how(real) }; }; };

describe.each(['labels', 'folders'] as const)('a mailbox with %s', (style) => {
  test('is filled from the newest, says how far it is, and is live after that', async () => {
    const it = await begin(style);
    for (let i = 0; i < 260; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (300 - i) * 60_000, place: i % 3 ? 'inbox' : 'archive' });
    const events = await it.maya.listen(one.deps.events.newest());
    await one.live(it.id);
    expect(same(it)).toBe(true);
    const told: string[] = [];
    for (let next = await events.next(); next; next = await events.next()) { if (next.event.is !== 'mailbox') continue; const { health } = next.event.mailbox; told.push(health.state === 'filling' ? `${health.done} of ${health.total}` : health.state); if (health.state === 'live') break; }
    // Fifty threads fill the first screen, so the first page has fifty mails.
    // Before the first page the page hears what the provider can do.
    expect(told).toEqual(['0 of null', '50 of 260', '150 of 260', '250 of 260', 'live']);
    await events.stop();
  });

  test('new mail comes by itself, is told as arrived once, and a mail moved in another program is not new', async () => {
    const it = await begin(style);
    it.box.deliver({ subject: 'First', messageId: 'first@x.example' });
    await one.live(it.id);
    const events = await it.maya.listen(one.deps.events.newest()), next = async () => { for (;;) { const { event } = (await events.next())!; if (event.is === 'threads') return event; } };
    it.box.deliver({ subject: 'Re: First', messageId: 'second@x.example', answers: ['first@x.example'] });
    const came = await next();
    expect(came).toMatchObject({ rows: [{ subject: 'First', count: 2, unread: true }], gone: [], arrived: [came.rows[0]!.id] });
    it.box.elsewhere(it.refOf('Re: First'), { place: 'archive', unread: false });
    expect(await next()).toMatchObject({ rows: [{ id: came.rows[0]!.id, count: 2 }], gone: [], arrived: [] });
    it.box.elsewhere(it.refOf('Re: First'), { place: 'inbox', unread: true });
    expect(await next()).toMatchObject({ rows: [{ id: came.rows[0]!.id, count: 2 }], arrived: [] });
    expect(same(it)).toBe(true);
    await events.stop();
  });

  test('a mail that went away and came back to its place between two looks stays, also when the provider says both', async () => {
    const it = await begin(style), away = (subject: string) => { for (const place of ['archive', 'inbox'] as const) it.box.elsewhere(it.refOf(subject), { place }); };
    let both = false;
    bend(it, (real) => ({ changes: async (state, signal) => {
      const next = await real.changes(state, signal);
      return both ? { ...next, changes: next.changes.flatMap((change): RemoteChange[] => {
        if (change.is !== 'new') return [change];
        const { ref, place, labels, unread, starred } = change.message;
        return [change, { is: 'changed', ref, place, labels, unread: !unread, starred: !starred }, { is: 'gone', ref }, change,
          { is: 'new', message: { ...change.message, ref: `${ref}-passed` } }, { is: 'gone', ref: `${ref}-passed` }];
      }) } : next;
    } }));
    it.box.deliver({ subject: 'Known' });
    await one.live(it.id);
    it.box.elsewhere(it.refOf('Known'), { starred: true });
    away('Known');
    it.box.deliver({ subject: 'New' });
    away('New');
    await until(() => same(it) && it.file().refs().length === 2, 'the two did not become alike');
    both = true;
    it.box.deliver({ subject: 'Both' });
    await until(() => same(it) && it.file().refs().length === 3, 'the two did not become alike');
    expect(it.subjects('inbox').sort()).toEqual(['Both', 'Known', 'New']);
  });

  test('what a person does shows at once, and is told to the provider in order, also over a line that breaks', async () => {
    const it = await begin(style);
    for (const subject of ['A', 'B', 'C']) it.box.deliver({ subject });
    await one.live(it.id);
    it.box.behaviour.cut.push('after', 'before', 'after');
    const act = async (subject: string, what: object) => { const row = it.file().list({ list: 'all', limit: 10 }).find((mail) => mail.subject === subject)!; const done = await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row.id, seen: row.version }], ...what } }); expect(done.status).toBe(200); return done.body; };
    await act('A', { do: 'star', star: true });
    await act('A', { do: 'move', to: 'archive' });
    await act('B', { do: 'read', read: true });
    const undone = await act('C', { do: 'move', to: 'bin' });
    expect(it.subjects('inbox')).toEqual(['B']);
    expect((await it.maya.ask('undo', { params: { id: undone.id } })).body.rows).toMatchObject([{ subject: 'C', places: ['inbox'] }]);
    await until(() => (one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0 && same(it), 'the two did not become alike');
    const now = (subject: string) => { const { place, unread, starred } = it.box.mails().find((mail) => mail.ref === it.refOf(subject))!; return { place, unread, starred }; };
    expect([now('A'), now('B'), now('C')]).toEqual([{ place: 'archive', unread: true, starred: true }, { place: 'inbox', unread: false, starred: false }, { place: 'inbox', unread: true, starred: false }]);
    expect(it.file().refs().length).toBe(3);
  });

  test('nothing jumps back while the provider has not heard it', async () => {
    const it = await begin(style);
    it.box.deliver({ subject: 'Mine' });
    await one.live(it.id);
    it.box.behaviour.cut.push(...Array.from({ length: 4 }, () => 'before' as const));
    const [row] = it.file().list({ list: 'inbox', limit: 1 });
    await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row!.id, seen: row!.version }], do: 'move', to: 'archive' } });
    // Somebody stars it in another program meanwhile. The archive stays, the star comes.
    it.box.elsewhere(it.refOf('Mine'), { starred: true });
    const seen = new Set<string>();
    await until(() => { seen.add(String(it.file().row(row!.id)!.places)); return same(it) && it.file().row(row!.id)!.starred; }, 'the two did not become alike', 20_000);
    expect([...seen]).toEqual(['archive']);
  });

  test('after a gap that nobody can fill everything is compared, and the same mail keeps its name', async () => {
    const it = await begin(style);
    for (const subject of ['Stays', 'Goes', 'Changes']) it.box.deliver({ subject });
    await one.live(it.id);
    const name = it.file().list({ list: 'inbox', limit: 10 }).find((row) => row.subject === 'Stays')!.id, message = it.file().messages(name)[0]!.id;
    it.box.behaviour.signedOut = true;
    it.box.removeElsewhere(it.refOf('Goes'));
    it.box.elsewhere(it.refOf('Changes'), { unread: false });
    it.box.deliver({ subject: 'Came in the gap' });
    it.box.resetFolder('inbox');
    await until(() => one.store.mailbox(it.id)!.health.state === 'signed-out');
    it.box.behaviour.signedOut = false;
    expect((await it.maya.ask('checkNow', { params: { id: it.id } })).status).toBe(200);
    await until(() => same(it), 'the two did not become alike');
    expect(it.subjects('inbox').sort()).toEqual(['Came in the gap', 'Changes', 'Stays']);
    expect(it.file().messages(name).map((one_) => one_.id)).toEqual([message]);
  });

  test('a mail that was marked as deleted only while everything was listed stays, when its mark goes before all is compared', async () => {
    const it = await begin(style);
    let marked: string | null = null, listed = 0;
    bend(it, (real) => ({
      async *all(signal) { for await (const some of real.all(signal)) yield some.filter((one_) => one_.ref !== marked); listed++; },
      // The mark goes while what is missing here is fetched.
      get: async (refs, signal) => { if (marked) { it.box.elsewhere(marked, { starred: true }); marked = null; } return real.get(refs, signal); },
    }));
    for (const subject of ['Stays', 'Marked']) it.box.deliver({ subject });
    await one.live(it.id);
    marked = it.refOf('Marked');
    it.box.loseState();
    it.box.deliver({ subject: 'Came in the gap' });
    await until(() => listed === 1 && it.file().state('compare') === it.file().state('compared') && it.subjects('inbox').includes('Came in the gap'), 'nothing was compared');
    expect(it.subjects('inbox').sort()).toEqual(['Came in the gap', 'Marked', 'Stays']);
    expect(same(it)).toBe(true);
  });
});

describe.each(['labels', 'folders'] as const)('trouble in a mailbox with %s', (style) => {
  const seen = (it: Awaited<ReturnType<typeof begin>>, subject: string) => { const row = it.file().list({ list: 'all', limit: 200 }).find((one_) => one_.subject === subject)!; return { id: row.id, seen: row.version }; };
  const act = async (it: Awaited<ReturnType<typeof begin>>, subject: string, what: object) => { const done = await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [seen(it, subject)], ...what } }); expect(done.status, JSON.stringify(done.body)).toBe(200); return done.body; };

  test('what the provider refuses goes back and says so, and the rest is done', async () => {
    const it = await begin(style);
    for (const subject of ['Fine', 'Locked', 'Also fine']) it.box.deliver({ subject });
    bend(it, (real) => ({ apply: async (refs, change, signal) => { const no = it.refOf('Locked'), some = await real.apply(refs.filter((ref) => ref !== no), change, signal); return [...some, ...(refs.includes(no) ? [{ ref: no, newRef: null, ok: false, text: 'This mail is locked.' }] : [])]; } }));
    await one.live(it.id);
    const events = await it.maya.listen(one.deps.events.newest()), id = crypto.randomUUID(), threads = ['Fine', 'Locked', 'Also fine'].map((subject) => seen(it, subject));
    const first = await it.maya.ask('act', { in: { id, threads, do: 'move', to: 'archive' } });
    expect(first.body.rows.map((row: { places: string[] }) => row.places)).toEqual([['archive'], ['archive'], ['archive']]);
    await until(() => it.subjects('inbox').includes('Locked'));
    expect([it.subjects('inbox'), it.subjects('archive').sort()]).toEqual([['Locked'], ['Also fine', 'Fine']]);
    // The page hears which press it was and why, in the words of the provider. The mailbox itself is well.
    const heard: string[] = [];
    for (;;) {
      const { event } = (await events.next())!;
      if (event.is === 'threads') heard.push(...event.rows.map((row) => `${row.subject}: ${row.places}`));
      if (event.is !== 'refused') continue;
      expect(event).toEqual({ is: 'refused', mailbox: it.id, action: id, threads: [threads[1]!.id], text: 'Your mail provider did not do what you did with “Locked”. This mail is locked.', fix: expect.stringMatching(/\w/) });
      break;
    }
    const last = (await events.next())!.event;
    if (last.is === 'threads') heard.push(...last.rows.map((row) => `${row.subject}: ${row.places}`));
    expect(heard.filter((line) => line.startsWith('Locked'))).toEqual(['Locked: archive', 'Locked: inbox']);
    await events.stop();
    expect(one.store.mailbox(it.id)!.health.state).toBe('live');
    // The same press once more tells what became of it.
    const again = await it.maya.ask('act', { in: { id, threads, do: 'move', to: 'archive' } });
    expect(again.body.threads.map((thread: { ok: boolean; text: string }) => [thread.ok, thread.text])).toEqual([[true, null], [false, 'This mail is locked.'], [true, null]]);
    expect(again.body.rows[1].places).toEqual(['inbox']);
    await until(() => same(it));
  });

  test('a call that never works holds up nothing else, and counts as a no in the end', async () => {
    const it = await begin(style);
    for (const subject of ['Poison', 'Good']) it.box.deliver({ subject });
    bend(it, (real) => ({ apply: async (refs, change, signal) => { if (refs.includes(it.refOf('Poison'))) throw new Error('cannot read this'); return real.apply(refs, change, signal); } }));
    await one.live(it.id);
    await act(it, 'Poison', { do: 'star', star: true });
    await act(it, 'Good', { do: 'move', to: 'archive' });
    it.box.deliver({ subject: 'New meanwhile' });
    await until(() => it.box.mails('archive').length === 1 && it.subjects('inbox').includes('New meanwhile'), 'the others were held up');
    await until(() => (one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0 && same(it), 'it never gave up', 15_000);
    expect(it.file().row(seen(it, 'Poison').id)!.starred).toBe(false);
  });

  test('a mail that somebody moved at the same moment is found again, and what the person did here is done', async () => {
    const it = await begin(style);
    it.box.deliver({ subject: 'Both' });
    await one.live(it.id);
    it.box.elsewhere(it.refOf('Both'), { place: 'spam' });
    await act(it, 'Both', { do: 'star', star: true });
    await until(() => same(it) && it.box.mails()[0]!.starred, 'the star was lost');
    expect(it.box.mails().map((mail) => [mail.place, mail.starred])).toEqual([['spam', true]]);
    expect(it.file().refs().length).toBe(1);
  });

  test.runIf(style === 'folders')('what a person did waits when a look breaks off between the going and the coming of a moved mail', async () => {
    const it = await begin(style);
    it.box.deliver({ subject: 'Between' });
    let half = false, broken = 0;
    // The provider says that the mail is gone from one place, and the line breaks before it says where it is now.
    bend(it, (real) => ({ changes: async (state, signal) => {
      if (broken === 1) { broken = 2; throw new Error('the line was cut'); }
      const next = await real.changes(state, signal), gone = next.changes.filter((change) => change.is === 'gone'), news = next.changes.filter((change) => change.is !== 'gone');
      if (half && gone.length + news.length) { half = false; broken = 1; return { changes: gone, state: state!, more: true, lost: false }; }
      return next;
    }, apply: async (refs, change, signal) => { if (broken === 1 || half) throw new Error('the line was cut'); return real.apply(refs, change, signal); } }));
    await one.live(it.id);
    half = true;
    // Pressed first, so that it waits when the look begins.
    expect((await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [seen(it, 'Between')], do: 'move', to: 'archive' } })).status).toBe(200);
    it.box.elsewhere(it.refOf('Between'), { place: 'spam' });
    await until(() => broken === 2 && (one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0 && it.box.mails()[0]!.place === 'archive', 'what the person did was forgotten');
    await until(() => same(it));
    expect(it.subjects('archive')).toEqual(['Between']);
  });

  test.runIf(style === 'folders')('what a person did to the new self of a mail, while its old self was still here, is done', async () => {
    const it = await begin(style);
    it.box.deliver({ subject: 'Two selves', messageId: 'two@x.example' });
    let hold: (() => void) | null = null, held = false, once = true;
    // The provider names the new place first, and takes its time to say that the old one is empty.
    bend(it, (real) => ({ changes: async (state, signal) => {
      if (held) { held = false; await new Promise<void>((done) => { hold = done; }); return real.changes(state, signal); }
      const next = await real.changes(state, signal), gone = next.changes.filter((change) => change.is === 'gone');
      if (!gone.length || !once) return next;
      held = true; once = false;
      return { ...next, state: state!, changes: next.changes.filter((change) => change.is === 'new'), more: true };
    } }));
    await one.live(it.id);
    it.box.elsewhere(it.refOf('Two selves'), { place: 'archive' });
    await until(() => hold && it.file().byMessageId('two@x.example').length === 2);
    await act(it, 'Two selves', { do: 'star', star: true });
    await act(it, 'Two selves', { do: 'move', to: 'inbox' });
    hold!();
    await until(() => (one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0 && same(it), 'the two did not become alike');
    expect(it.box.mails().map((mail) => [mail.place, mail.starred])).toEqual([['inbox', true]]);
    expect(it.file().refs().length).toBe(1);
  });

  test('a damaged file is thrown away and filled again, and what people did stays', async () => {
    const it = await begin(style);
    for (let i = 0; i < 120; i++) it.box.deliver({ subject: `Mail ${i}`, text: 'word '.repeat(300) + i, at: Date.now() - (200 - i) * 60_000 });
    await one.live(it.id);
    await act(it, 'Mail 5', { do: 'snooze', until: Date.now() + 86_400_000 });
    await act(it, 'Mail 6', { do: 'group', group: 'needs' });
    // The provider does not hear this one before the file breaks.
    it.box.behaviour.cut.push(...Array.from({ length: 6 }, () => 'before' as const));
    await act(it, 'Mail 7', { do: 'move', to: 'archive' });
    const path = it.file().db.name;
    await one.restart(() => { const bytes = readFileSync(path); for (let at = 3 * 4096; at < bytes.length; at += 4096) bytes.fill(0xa5, at + 100, at + 1000); writeFileSync(path, bytes); });
    await until(() => one.lines.some((line) => line.includes('damaged') || line.includes('could not be read')), 'nobody noticed');
    await until(() => one.store.mailbox(it.id)!.health.state === 'live' && same(it), 'it was not filled again');
    expect(it.file().list({ list: 'snoozed', limit: 5 }).map((row) => row.subject)).toEqual(['Mail 5']);
    expect(it.file().list({ list: 'inbox', group: 'needs', limit: 5 }).map((row) => row.subject)).toEqual(['Mail 6']);
    expect(it.box.mails('archive').length).toBe(1);
    expect(it.subjects('archive')).toEqual(['Mail 7']);
  });

  test.each(['the sync', 'a page'] as const)('a file that breaks while the server runs is noticed by %s', async (first) => {
    const it = await begin(style);
    for (let i = 0; i < 300; i++) it.box.deliver({ subject: `Mail ${i}`, text: 'word '.repeat(400) + i, at: Date.now() - (400 - i) * 60_000 });
    await one.live(it.id);
    await act(it, 'Mail 250', { do: 'group', group: 'needs' });
    await until(() => (one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0);
    const { db } = it.file();
    db.pragma('wal_checkpoint(TRUNCATE)');
    const bytes = readFileSync(db.name), disk = openSync(db.name, 'r+');
    for (let at = 2 * 4096; at < bytes.length; at += 4096) writeSync(disk, Buffer.alloc(500, 0xa5), 0, 500, at + 50);
    closeSync(disk);
    db.pragma('shrink_memory');
    if (first === 'a page') expect((await it.maya.ask('threads', { in: { where: 'inbox' } })).status).toBe(200);
    else { it.box.deliver({ subject: 'Comes in' }); one.deps.inside.emit('check', it.id); }
    await until(() => one.lines.some((line) => line.includes('was damaged')), 'nobody noticed');
    await until(() => one.store.mailbox(it.id)!.health.state === 'live' && same(it), 'it was not filled again');
    expect(it.file().list({ list: 'inbox', group: 'needs', limit: 5 }).map((row) => row.subject)).toEqual(['Mail 250']);
  });

  test('when it is asked to slow down it waits longer each time, and says so when that takes long', async () => {
    const it = await begin(style), at: number[] = [];
    it.box.deliver({ subject: 'Slow' });
    bend(it, (real) => ({ changes: async (state, signal) => { at.push(performance.now()); return real.changes(state, signal); } }));
    it.box.behaviour.slowDown.push(30, 30, 30, 30);
    // The first is answered to `check`, the others to `check` again.
    await one.live(it.id);
    expect(it.box.calls.check).toBe(5);
    it.box.behaviour.slowDown.push(10 * 60_000);
    one.deps.inside.emit('check', it.id);
    await until(() => one.store.mailbox(it.id)!.health.state === 'trouble');
    expect(one.store.mailbox(it.id)!.health).toMatchObject({ text: 'Your mail provider asks us to slow down.', retryAt: expect.any(Number) });
  });
});

test('mail that names nothing it answers comes to its thread by its subject, when somebody in it is the same', async () => {
  const it = await begin('folders'), DAY = 86_400_000, at = Date.now() - 20 * DAY, ines = { name: 'Ines Duarte', email: 'ines@northwind.example' }, sam = { name: 'Sam Okafor', email: 'sam@okafor.example' };
  // Filled backwards: the answers are here before the mail they answer.
  it.box.deliver({ subject: 'Printing plates', from: ines, at });
  it.box.deliver({ subject: 'AW: Printing plates', from: ines, at: at + 2 * DAY });
  it.box.deliver({ subject: 'Re: Printing plates', from: ines, at: at + DAY });
  it.box.deliver({ subject: 'Re: Printing plates', from: sam, at: at + DAY });
  it.box.deliver({ subject: 'Printing plates', from: ines, at: at + 3 * DAY });
  it.box.deliver({ subject: 'Fwd: Printing plates', from: ines, at: at + 4 * DAY });
  await one.live(it.id);
  const threads = () => it.file().list({ list: 'inbox', limit: 20 }).map((row) => [row.count, row.people.map((person) => person.name).join()]).sort();
  expect(threads()).toEqual([[1, 'Ines Duarte'], [1, 'Ines Duarte'], [1, 'Sam Okafor'], [3, 'Ines Duarte']]);
  // And forwards, as new mail.
  it.box.deliver({ subject: 'RE: printing plates', from: ines });
  await until(() => it.file().refs().length === 7);
  expect(threads()).toContainEqual([2, 'Ines Duarte']);
  const before = threads();
  // The same again when the file is filled anew.
  one.store.emptyMailbox(it.id);
  await one.live(it.id);
  await until(() => it.file().refs().length === 7);
  expect(threads()).toEqual(before);
});

test('it goes on where it was after the server was stopped in the middle, and only for people who are let in', async () => {
  const it = await begin('folders');
  for (let i = 0; i < 300; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (300 - i) * 60_000 });
  it.box.behaviour.slowMs = 20;
  one.deps.inside.emit('mailbox', it.id);
  await until(() => it.file().refs().length >= 40);
  await one.restart(() => { it.box.behaviour.slowMs = 0; });
  await until(() => one.store.mailbox(it.id)!.health.state === 'live');
  expect(same(it)).toBe(true);
  expect(it.box.calls.page).toBeLessThanOrEqual(5);
  one.deft.remove('u_maya');
  one.clock.ahead += 10 * 60_000;
  await one.page(it.maya.session).ask('me');
  const calls = JSON.stringify(it.box.calls);
  it.box.deliver({ subject: 'For nobody' });
  await new Promise((done) => setTimeout(done, 100));
  expect(JSON.stringify(it.box.calls)).toBe(calls);
});

test('a change and what the pages are told about it are one step: both happen, or neither', async () => {
  const it = await begin('labels'), { events, store } = one.deps, say = events.say.bind(events);
  it.box.deliver({ subject: 'Before' });
  await one.live(it.id);
  const rows = () => store.db.prepare("SELECT count(*) FROM events WHERE event LIKE '%\"is\":\"threads\"%'").pluck().get() as number, before = rows();
  let broken = 0;
  events.say = (event, to) => { say(event, to); if (event.is === 'threads' && broken < 2) { broken++; throw new Error('stopped in the middle'); } };
  it.box.deliver({ subject: 'After' });
  await until(() => broken > 0);
  expect([it.subjects('inbox'), rows()]).toEqual([['Before'], before]);
  await until(() => it.subjects('inbox').length === 2);
  expect([rows(), broken]).toEqual([before + 1, 2]);
  // The same for what a person does.
  broken = 0;
  const [row] = it.file().list({ list: 'inbox', limit: 1 }), press = { id: crypto.randomUUID(), threads: [{ id: row!.id, seen: row!.version }], do: 'move', to: 'archive' };
  broken = 1;
  expect((await it.maya.ask('act', { in: press })).status).toBe(500);
  expect([it.subjects('inbox').length, store.db.prepare('SELECT count(*) FROM actions').pluck().get(), store.db.prepare('SELECT count(*) FROM wishes').pluck().get()]).toEqual([2, 0, 0]);
  expect((await it.maya.ask('act', { in: press })).body.rows[0].places).toEqual(['archive']);
});

test('new mail comes in while a large mailbox still fills, and what a person does then stays', async () => {
  const it = await begin('folders');
  for (let i = 0; i < 800; i++) it.box.deliver({ subject: `Old ${i}`, at: Date.now() - (2000 - i) * 3_600_000 });
  it.box.behaviour.slowMs = 25;
  one.deps.inside.emit('mailbox', it.id);
  await until(() => it.file().refs().length >= 50);
  it.box.deliver({ subject: 'Just now' });
  await until(() => it.subjects('inbox')[0] === 'Just now', 'the new mail waited');
  expect(one.store.mailbox(it.id)!.health.state).toBe('filling');
  const row = it.file().list({ list: 'inbox', limit: 1 })[0]!;
  await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row.id, seen: row.version }], do: 'move', to: 'archive' } });
  await until(() => it.box.mails('archive').length === 1, 'the provider was not told while it filled');
  expect(one.store.mailbox(it.id)!.health.state).toBe('filling');
  it.box.behaviour.slowMs = 0;
  await until(() => one.store.mailbox(it.id)!.health.state === 'live' && same(it));
});

test('nothing is asked of the provider while Deft does not say yes, and it goes on by itself after that', async () => {
  const it = await begin('labels');
  it.box.deliver({ subject: 'First' });
  await one.live(it.id);
  one.deft.behaviour.status = 503;
  one.clock.ahead += 6 * 60_000;
  const calls = JSON.stringify(it.box.calls);
  it.box.deliver({ subject: 'Second' });
  one.deps.inside.emit('check', it.id);
  await new Promise((done) => setTimeout(done, 200));
  expect([JSON.stringify(it.box.calls), it.subjects('inbox')]).toEqual([calls, ['First']]);
  one.deft.behaviour.status = null;
  one.clock.ahead += 60_000;
  one.deps.inside.emit('check', it.id);
  await until(() => it.subjects('inbox').length === 2);
});

test('mail that was read by older rules gets its group and its people once more', async () => {
  const it = await begin('labels');
  it.box.deliver({ subject: 'Old rules', text: 'Hi Maya, which one do you want?' });
  await one.live(it.id);
  const [row] = it.file().list({ list: 'inbox', limit: 1 }), { db } = it.file();
  expect(row!.group).toBe('needs');
  // As a file looks that was filled before.
  db.exec("DELETE FROM core_signs; UPDATE threads SET guess = NULL");
  it.file().refresh([row!.id]);
  it.file().setState('signs', 0);
  expect([it.file().row(row!.id)!.group, db.prepare('SELECT sum(got) FROM core_people').pluck().get()]).toEqual(['rest', 0]);
  one.deps.inside.emit('check', it.id);
  await until(() => it.file().row(row!.id)!.group === 'needs' && db.prepare('SELECT sum(got) FROM core_people').pluck().get() === 1);
});

test('a label the provider names on a mail and does not list is asked for once, over the open line, and not with every mail', async () => {
  const it = await begin('labels');
  await one.live(it.id);
  const signIns = it.box.calls.check!, asked = () => it.box.calls.labels ?? 0;
  for (let i = 0; i < 3; i++) { it.box.deliver({ subject: `Hidden ${i}`, labels: ['hidden'] }); await until(() => it.subjects('inbox').length === i + 1); }
  await until(() => asked() === 1);
  // The list is another one because of a second label. The first is still nobody's, and is not asked for again.
  it.box.options.labels.push({ ref: 'plans', name: 'Plans', color: null });
  it.box.deliver({ subject: 'Planned', labels: ['plans', 'hidden'] });
  await until(() => one.store.labels(it.id).length === 1 && asked() === 2);
  it.box.deliver({ subject: 'Hidden again', labels: ['hidden'] });
  await until(() => it.subjects('inbox').length === 5);
  await new Promise((done) => setTimeout(done, 50));
  expect([asked(), it.box.calls.check]).toEqual([2, signIns]);
});

describe('what a careful reader found', () => {
  type It = Awaited<ReturnType<typeof begin>>;
  const press = async (it: It, subject: string, what: object) => { const row = it.file().list({ list: 'all', limit: 200 }).concat(it.file().list({ list: 'bin', limit: 50 }), it.file().list({ list: 'spam', limit: 50 })).find((one_) => one_.subject === subject)!, { status, body } = await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row.id, seen: row.version }], ...what } }); expect(status, JSON.stringify(body)).toBe(200); return body; };
  const quiet = () => (one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0;

  test('one mailbox whose file cannot be opened does not end the server, or hold it up', async () => {
    const it = await begin('labels'), good = one.connect('u_maya', 'good@studio.example');
    await one.live(good.id);
    const real = one.store.mail;
    let calls = 0;
    one.store.mail = (mailbox) => { if (mailbox !== it.id) return real(mailbox); calls++; throw Object.assign(new Error('unable to open'), { code: 'SQLITE_CANTOPEN' }); };
    one.deps.inside.emit('mailbox', it.id);
    await new Promise((done) => setTimeout(done, 500));
    expect(calls).toBeGreaterThan(3);
    expect(calls).toBeLessThan(200);
    good.box.deliver({ subject: 'Goes on' });
    await until(async () => (await it.maya.ask('threads', { in: { where: 'inbox', mailbox: good.id } })).body.threads.length === 1);
    one.store.mail = real;
    it.box.deliver({ subject: 'Back again' });
    one.deps.inside.emit('check', it.id);
    await until(() => it.subjects('inbox').length === 1, 'it did not come back');
  });

  test('after a power cut the file may be some steps behind, and what people did meanwhile is put into it', async () => {
    const it = await begin('labels');
    for (const subject of ['Sleeps', 'Grouped', 'Archived']) it.box.deliver({ subject });
    await one.live(it.id);
    await press(it, 'Sleeps', { do: 'snooze', until: Date.now() + 86_400_000 });
    const grouped = await press(it, 'Grouped', { do: 'group', group: 'needs' }), { db } = it.file(), path = db.name;
    db.pragma('wal_checkpoint(TRUNCATE)');
    const older = readFileSync(path);
    await press(it, 'Sleeps', { do: 'move', to: 'inbox' });
    await it.maya.ask('undo', { params: { id: grouped.id } });
    await press(it, 'Archived', { do: 'move', to: 'archive' });
    await until(quiet);
    await one.restart(() => { writeFileSync(path, older); for (const end of ['-wal', '-shm']) rmSync(path + end, { force: true }); });
    await until(() => it.file().list({ list: 'snoozed', limit: 5 }).length === 0 && it.subjects('archive').length === 1, 'the file stayed behind');
    expect([it.subjects('inbox').sort(), it.file().list({ list: 'inbox', limit: 5 }).map((row) => row.group)]).toEqual([['Grouped', 'Sleeps'], ['rest', 'rest']]);
    await until(() => same(it));
  });

  test('a mail somebody took out of the bin stays out of it when the file is filled again', async () => {
    const it = await begin('folders');
    await one.live(it.id);
    await it.maya.ask('block', { params: { id: it.id }, in: { email: 'rick@growfast.example', on: true } });
    it.box.deliver({ subject: 'Rescued', from: { name: 'Rick', email: 'rick@growfast.example' } });
    await until(() => it.subjects('bin').length === 1 && quiet());
    await press(it, 'Rescued', { do: 'move', to: 'inbox' });
    await until(() => quiet() && same(it));
    one.store.emptyMailbox(it.id);
    await one.live(it.id);
    await until(() => it.file().refs().length === 1);
    expect([it.subjects('inbox'), it.box.mails()[0]!.place]).toEqual([['Rescued'], 'inbox']);
  });

  test.each(['labels', 'folders'] as const)('an undo while the mailbox is filled again waits for the mail, with %s', async (style) => {
    const it = await begin(style);
    it.box.deliver({ subject: 'Binned', at: Date.now() - 50 * 86_400_000 });
    for (let i = 0; i < 300; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (400 - i) * 60_000 });
    await one.live(it.id);
    const row = it.file().row(it.file().byRef(it.refOf('Binned'))!.thread)!, { body } = await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row.id, seen: row.version }], do: 'move', to: 'bin' } });
    await until(() => quiet() && it.box.mails('bin').length === 1);
    it.box.behaviour.slowMs = 40;
    one.store.emptyMailbox(it.id);
    one.deps.inside.emit('mailbox', it.id);
    await until(() => it.file().refs().length >= 50);
    expect(it.file().refs().length).toBeLessThan(301);
    expect((await it.maya.ask('undo', { params: { id: body.id } })).status).toBe(200);
    it.box.behaviour.slowMs = 0;
    await until(() => one.store.mailbox(it.id)!.health.state === 'live' && quiet() && it.box.mails('bin').length === 0, 'the undo was forgotten');
    expect([it.file().row(row.id)!.places, same(it)]).toEqual([['inbox'], true]);
  });

  test.each(['is moved on in the middle of a look', 'is found when the file is filled again', 'has only its second name when the file is filled again'] as const)('what was done to a mail that stood here twice is done when one of the two is gone and the other %s', async (how) => {
    const it = await begin('folders'), first = it.box.deliver({ subject: 'Twice', messageId: 'twice@x.example', unread: true, place: how.startsWith('has') ? 'sent' : 'inbox' });
    let away = false, halves = false;
    bend(it, (real) => ({
      apply: async (...asked) => { if (away) throw new Error('the line is away'); return real.apply(...asked); },
      // The old place is told first, and the new one with the rest of the same look.
      changes: async (state, signal) => {
        const next = await real.changes(state, signal), gone = next.changes.filter((change) => change.is === 'gone');
        if (!halves || !gone.length || next.lost) return next;
        halves = false;
        return { ...next, changes: gone, state: state!, more: true };
      },
    }));
    await one.live(it.id);
    const refs = (...all: string[]) => until(() => it.file().refs().sort().join() === [...all].sort().join(), `not here: ${all}`), again = () => { one.store.emptyMailbox(it.id); one.deps.inside.emit('mailbox', it.id); };
    away = true;
    await press(it, 'Twice', { do: 'star', star: true });
    const second = it.box.copy(first, 'archive');
    await refs(first, second);
    await press(it, 'Twice', { do: 'read', read: true });
    await press(it, 'Twice', { do: 'move', to: 'spam' });
    it.box.removeElsewhere(first);
    if (how.startsWith('has')) { again(); await refs(second); } else {
      await refs(second);
      if (how.startsWith('is moved')) { halves = true; await refs(it.box.elsewhere(second, { place: 'bin' })); expect(halves).toBe(false); } else { again(); await refs(second); }
    }
    expect(it.file().byRef(it.file().refs()[0]!)!.id.endsWith('~2')).toBe(how.startsWith('has'));
    // What is done after that comes last.
    await press(it, 'Twice', { do: 'move', to: 'inbox' });
    away = false;
    await until(quiet);
    await until(() => same(it));
    expect(it.box.mails()).toMatchObject([{ unread: false, starred: true, place: 'inbox' }]);
  });

  test('what was done to a mail that is gone is not done to another one that only has the same headers', async () => {
    const it = await begin('folders'), mail = { subject: 'Same', messageId: 'same@x.example', at: Date.now() - 60_000 }, first = it.box.deliver({ ...mail, text: 'One text.' });
    let away = false;
    bend(it, (real) => ({ apply: async (...asked) => { if (away) throw new Error('the line is away'); return real.apply(...asked); } }));
    await one.live(it.id);
    away = true;
    await press(it, 'Same', { do: 'star', star: true });
    const second = it.box.deliver({ ...mail, text: 'Another text.' });
    await until(() => it.file().refs().length === 2);
    it.box.removeElsewhere(first);
    one.store.emptyMailbox(it.id);
    one.deps.inside.emit('mailbox', it.id);
    await until(() => it.file().refs().join() === second);
    away = false;
    await until(quiet);
    expect(it.box.mails()).toMatchObject([{ ref: second, starred: false }]);
  });

  test('a mail keeps its folder while only a mark of it is changed, also when the folder is missing in the list for a moment', async () => {
    const it = await begin('folders');
    bend(it, () => ({ apply: async () => { throw new Error('the line is away'); } }));
    it.box.options.labels.push({ ref: 'f/plans', name: 'Plans', color: null });
    it.box.elsewhere(it.box.deliver({ subject: 'Lies there' }), { addLabels: ['f/plans'] });
    await one.live(it.id);
    const mail = () => it.file().byRef(it.refOf('Lies there'))!, { labels } = mail();
    expect(labels.length).toBe(1);
    it.box.options.labels.length = 0;
    it.file().setLabels([], 'folder');
    await press(it, 'Lies there', { do: 'star', star: true });
    // Something else comes, and what still waits is laid over all of it.
    it.box.deliver({ subject: 'New' });
    await until(() => it.subjects('inbox').includes('New'));
    expect(mail()).toMatchObject({ starred: true, labels });
    // Whoever puts it somewhere else takes it out of the folder.
    await press(it, 'Lies there', { do: 'move', to: 'bin' });
    it.box.deliver({ subject: 'Newer' });
    await until(() => it.subjects('inbox').includes('Newer'));
    expect(mail()).toMatchObject({ remotePlace: 'bin', labels: [] });
  });

  test('while a mailbox fills, a mail that somebody else moved is looked for before a change is given up', async () => {
    const it = await begin('folders');
    for (let i = 0; i < 400; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (500 - i) * 60_000 });
    let away = false;
    bend(it, (real) => ({ page: async (...asked) => { if (away) throw new Error('the line is away'); return real.page(...asked); }, changes: async (...asked) => { if (away) throw new Error('the line is away'); return real.changes(...asked); }, apply: async (...asked) => { if (away) throw new Error('the line is away'); return real.apply(...asked); } }));
    it.box.behaviour.slowMs = 15;
    one.deps.inside.emit('mailbox', it.id);
    await until(() => it.file().refs().length >= 50);
    away = true;
    await press(it, 'Mail 399', { do: 'move', to: 'archive' });
    it.box.elsewhere(it.refOf('Mail 399'), { place: 'spam' });
    await new Promise((done) => setTimeout(done, 60));
    away = false;
    await until(() => one.store.mailbox(it.id)!.health.state === 'live' && quiet() && same(it), 'it did not settle', 20_000);
    expect(it.box.mails().find((mail) => mail.ref === it.refOf('Mail 399'))!.place).toBe('archive');
  });

  test('what is added while the provider says who it is stays', async () => {
    const it = await begin('folders');
    let go: (() => void) | null = null, once = true;
    bend(it, (real) => ({ check: async (signal) => { const answer = structuredClone(await real.check(signal)); if (once) { once = false; await new Promise<void>((done) => { go = done; }); } return answer; } }));
    one.deps.inside.emit('mailbox', it.id);
    await until(() => go);
    expect((await it.maya.ask('addSendAs', { params: { id: it.id }, in: { address: { name: 'Studio', email: 'hello@studio.example' } } })).status).toBe(200);
    const label = (await it.maya.ask('makeLabel', { params: { id: it.id }, in: { name: 'New one', color: null } })).body;
    go!();
    await until(() => one.store.mailbox(it.id)!.health.state === 'live');
    expect([one.store.mailbox(it.id)!.sendAs.map((address) => address.email), one.store.labels(it.id).map((it_) => it_.id)]).toEqual([['maya@studio.example', 'hello@studio.example'], [label.id]]);
  });

  test('a snooze that is pressed while a look is on its way stays', async () => {
    const it = await begin('labels');
    it.box.deliver({ subject: 'Later', place: 'archive' });
    await one.live(it.id);
    let go: (() => void) | null = null, hold = true;
    bend(it, (real) => ({ changes: async (state, signal) => { const answer = await real.changes(state, signal); if (hold && answer.changes.length) { hold = false; await new Promise<void>((done) => { go = done; }); } return answer; } }));
    one.deps.inside.emit('mailbox', it.id);
    await until(() => one.store.mailbox(it.id)!.health.state === 'live');
    it.box.elsewhere(it.refOf('Later'), { unread: false });
    await until(() => go);
    await press(it, 'Later', { do: 'move', to: 'inbox' });
    await press(it, 'Later', { do: 'snooze', until: Date.now() + 86_400_000 });
    go!();
    await until(() => quiet() && same(it));
    expect(it.file().list({ list: 'snoozed', limit: 5 }).map((row) => row.subject)).toEqual(['Later']);
  });

  test('a long comparison lets what people do and what is new go first', async () => {
    const it = await begin('folders');
    for (let i = 0; i < 700; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (800 - i) * 60_000 });
    it.box.deliver({ subject: 'Not touched', place: 'archive' });
    await one.live(it.id);
    let fetched = 0;
    bend(it, (real) => ({ get: async (refs, signal) => { await new Promise((done) => setTimeout(done, 40)); fetched += refs.length; return real.get(refs, signal); } }));
    one.deps.inside.emit('mailbox', it.id);
    await until(() => one.store.mailbox(it.id)!.health.state === 'live');
    it.box.resetFolder('inbox');
    one.deps.inside.emit('check', it.id);
    await until(() => fetched > 20);
    await press(it, 'Not touched', { do: 'star', star: true });
    it.box.deliver({ subject: 'Brand new' });
    await until(() => it.box.mails('archive')[0]!.starred && it.subjects('inbox').includes('Brand new'), 'they waited for the comparison');
    expect(fetched).toBeLessThan(700);
    expect(it.file().refs().length).toBeGreaterThanOrEqual(702);
    await until(() => same(it), 'the two did not become alike', 20_000);
    expect(it.file().refs().length).toBe(702);
  });
});
