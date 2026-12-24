/** A mailbox file stays like the mailbox at its provider, whatever the line does. Against both kinds of made-up mailbox. */
import { afterEach, describe, expect, test } from 'vitest';
import type { FakeOptions } from '../providers/fake/index.ts';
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

describe.each(['labels', 'folders'] as const)('a mailbox with %s', (style) => {
  test('is filled from the newest, says how far it is, and is live after that', async () => {
    const it = await begin(style);
    for (let i = 0; i < 260; i++) it.box.deliver({ subject: `Mail ${i}`, at: Date.now() - (300 - i) * 60_000, place: i % 3 ? 'inbox' : 'archive' });
    const events = await it.maya.listen(one.deps.events.newest());
    await one.live(it.id);
    expect(same(it)).toBe(true);
    const told: string[] = [];
    for (let next = await events.next(); next; next = await events.next()) { if (next.event.is !== 'mailbox') continue; const { health } = next.event.mailbox; told.push(health.state === 'filling' ? `${health.done} of ${health.total}` : health.state); if (health.state === 'live') break; }
    expect(told).toEqual(['40 of 260', '140 of 260', '240 of 260', 'live']);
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
