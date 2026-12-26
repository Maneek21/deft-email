/** Lists, threads and what a person does to them, through the whole server. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { PAUSE } from '../sync/keep.ts';

PAUSE.ms = 20;
let one: Rig, maya: Page, box: ReturnType<Rig['connect']>;
beforeAll(async () => { one = await rig(); maya = await one.signIn('u_maya'); box = one.connect('u_maya', 'maya@studio.example', { style: 'folders' }); await one.live(box.id); });
afterAll(async () => { await one.stop(); });
const file = () => one.store.mail(box.id);
/** Mail as it comes from outside, with the thread it lands in. */
async function arrive(mail: Parameters<typeof box.box.deliver>[0]) {
  const ref = box.box.deliver(mail);
  return until(() => file().byRef(ref)?.thread, 'the mail did not come');
}
const list = async (where: string, more: object = {}) => (await maya.ask('threads', { in: { where, ...more } })).body;
const act = (threads: { id: string; seen: number }[], what: object, id: string = crypto.randomUUID()) => maya.ask('act', { in: { id, threads, ...what } });
const seen = (id: string) => ({ id, seen: file().row(id)!.version });

test('a list has its rows, its numbers and pages that do not overlap', async () => {
  for (let i = 0; i < 5; i++) await arrive({ subject: `List ${i}`, at: Date.now() - (10 - i) * 1000 });
  const first = await list('inbox', { limit: 3 }), second = await list('inbox', { limit: 3, cursor: first.cursor });
  expect([...first.threads, ...second.threads].map((row: { subject: string }) => row.subject)).toEqual([4, 3, 2, 1, 0].map((i) => `List ${i}`));
  expect([first.total, first.groups.rest, second.cursor]).toEqual([5, { count: 5, unread: 5 }, null]);
  expect((await list('archive')).groups).toBeNull();
});

test('a thread has its messages, cleaned, the oldest first', async () => {
  const id = await arrive({ subject: 'Samples', messageId: 'a@x.example', html: '<p onclick="x()">Hello <b>Maya</b></p>', at: Date.now() - 5000 });
  await arrive({ subject: 'Re: Samples', messageId: 'b@x.example', answers: ['a@x.example'], text: 'And one more.' });
  const { body } = await maya.ask('thread', { params: { id } });
  expect(body).toMatchObject({ id, count: 2, subject: 'Samples', messages: [{ html: '<div><p>Hello <b>Maya</b></p></div>', text: 'Hello Maya' }, { text: 'And one more.' }] });
  const many = await maya.ask('threadsById', { in: { ids: [id, `${box.id}.tnowhere`] } });
  expect(many.body.threads).toEqual([body]);
});

test('an action works on the mail that was there when the person looked', async () => {
  const id = await arrive({ subject: 'Plan', messageId: 'p1@x.example' }), before = seen(id);
  await arrive({ subject: 'Re: Plan', messageId: 'p2@x.example', answers: ['p1@x.example'] });
  const { body } = await act([before], { do: 'move', to: 'archive' });
  expect(body.rows[0].places.sort()).toEqual(['archive', 'inbox']);
  expect(file().messages(id).map((mail) => mail.place)).toEqual(['archive', 'inbox']);
});

test('the same press twice does nothing twice, and undo puts back only what was changed', async () => {
  const id = await arrive({ subject: 'Once' }), press = crypto.randomUUID(), at = seen(id);
  const first = await act([at, { id: `${box.id}.tnowhere`, seen: 1 }], { do: 'move', to: 'bin' }, press);
  expect(first.body.threads).toEqual([{ id, ok: true, text: null }, { id: `${box.id}.tnowhere`, ok: false, text: 'It is not here any more.' }]);
  await act([seen(id)], { do: 'star', star: true });
  await act([at], { do: 'move', to: 'bin' }, press);
  expect(one.store.db.prepare('SELECT count(*) FROM action_messages WHERE action = ?').pluck().get(press)).toBe(1);
  const undone = await maya.ask('undo', { params: { id: press } });
  expect(undone.body.rows[0]).toMatchObject({ places: ['inbox'], starred: true });
  expect((await maya.ask('undo', { params: { id: press } })).body.rows[0].places).toEqual(['inbox']);
  one.clock.ahead += 2 * 60 * 60_000;
  await act([seen(id)], { do: 'move', to: 'archive' }, '00000000-0000-4000-8000-000000000001');
  one.clock.ahead += 2 * 60 * 60_000;
  expect((await maya.ask('undo', { params: { id: '00000000-0000-4000-8000-000000000001' } })).body.error.code).toBe('too-late');
});

test('our own mail stays in Sent when a thread is archived, goes to the bin with it, and comes back', async () => {
  const id = await arrive({ subject: 'Ours', messageId: 'o1@x.example' });
  await arrive({ subject: 'Re: Ours', messageId: 'o2@x.example', answers: ['o1@x.example'], place: 'sent' });
  const places = () => file().messages(id).map((mail) => mail.place);
  await act([seen(id)], { do: 'move', to: 'archive' });
  expect(places()).toEqual(['archive', 'sent']);
  const { body } = await act([seen(id)], { do: 'move', to: 'bin' });
  expect(places()).toEqual(['bin', 'bin']);
  await maya.ask('undo', { params: { id: body.id } });
  expect(places()).toEqual(['archive', 'sent']);
  await until(() => box.box.mails().filter((mail) => Buffer.from(mail.raw).toString().includes('Subject: Ours') || Buffer.from(mail.raw).toString().includes('Subject: Re: Ours')).map((mail) => mail.place).sort().join() === 'archive,sent', 'the provider was not told');
});

test('snoozing hides a thread until its minute, and the provider hears nothing of it', async () => {
  const id = await arrive({ subject: 'Later', at: Date.now() - 60_000 }), other = await arrive({ subject: 'Newer' }), until_ = one.now() + 60 * 60_000, calls = box.box.calls.apply ?? 0;
  const { body } = await act([seen(id)], { do: 'snooze', until: until_ });
  expect(body.rows[0]).toMatchObject({ places: ['snoozed'], snoozedUntil: until_ });
  expect((await list('snoozed')).threads.map((row: { id: string }) => row.id)).toEqual([id]);
  expect((await list('inbox')).threads.map((row: { id: string }) => row.id)).not.toContain(id);
  one.clock.ahead += 59 * 60_000;
  one.deps.inside.emit('check', box.id);
  await new Promise((done) => setTimeout(done, 100));
  expect(file().row(id)!.places).toEqual(['snoozed']);
  one.clock.ahead += 60_000;
  one.deps.inside.emit('check', box.id);
  await until(() => String(file().row(id)!.places) === 'inbox', 'it did not wake up');
  // It stands above what came after it.
  const [first] = (await list('inbox')).threads;
  expect([first.id, first.snoozedUntil]).toEqual([id, null]);
  expect(file().row(id)!.at).toBeGreaterThan(file().row(other)!.at);
  expect(box.box.calls.apply ?? 0).toBe(calls);
});

test('a snooze wakes by itself in its own second, after a restart, and when the mail server is away', async () => {
  const id = await arrive({ subject: 'Soon' }), next = await arrive({ subject: 'After the restart' });
  await act([seen(id)], { do: 'snooze', until: one.now() + 300 });
  box.box.behaviour.signedOut = true;
  one.deps.inside.emit('check', box.id);
  await until(() => one.store.mailbox(box.id)!.health.state === 'signed-out');
  await until(() => String(file().row(id)!.places) === 'inbox', 'it did not wake up', 2000);
  await act([seen(next)], { do: 'snooze', until: one.now() + 60_000 });
  await one.restart(() => { one.clock.ahead += 2 * 60_000; });
  maya = one.page(maya.session); maya.server = one.store.server();
  await until(() => String(file().row(next)!.places) === 'inbox', 'it did not wake up after the restart');
  box.box.behaviour.signedOut = false;
  expect((await maya.ask('checkNow', { params: { id: box.id } })).status).toBe(200);
  await until(() => one.store.mailbox(box.id)!.health.state === 'live');
});

test('an answer wakes a thread, archiving it elsewhere ends its sleep, and an undo brings the sleep back', async () => {
  const id = await arrive({ subject: 'Talk', messageId: 't1@x.example' }), end = one.now() + 86_400_000;
  await act([seen(id)], { do: 'snooze', until: end });
  await arrive({ subject: 'Re: Talk', messageId: 't2@x.example', answers: ['t1@x.example'] });
  await until(() => String(file().row(id)!.places) === 'inbox', 'the answer did not wake it');
  expect(file().row(id)!.snoozedUntil).toBeNull();

  await act([seen(id)], { do: 'snooze', until: end });
  const moved = await act([seen(id)], { do: 'move', to: 'archive' });
  expect(moved.body.rows[0]).toMatchObject({ places: ['archive'], snoozedUntil: null });
  expect((await maya.ask('undo', { params: { id: moved.body.id } })).body.rows[0]).toMatchObject({ places: ['snoozed'], snoozedUntil: end });
  await until(() => one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() === 0);
  for (const mail of box.box.mails('inbox').filter((mail) => /^t[12]@/.test(mail.messageId ?? ''))) box.box.elsewhere(mail.ref, { place: 'archive' });
  await until(() => String(file().row(id)!.places) === 'archive', 'the other program was not heard');
  expect(one.store.db.prepare('SELECT count(*) FROM snoozes WHERE thread = ? AND back_at IS NULL').pluck().get(id)).toBe(0);

  // From the archive it sleeps too, and comes back to the inbox, at the provider as well.
  expect((await act([seen(id)], { do: 'snooze', until: one.now() + 200 })).body.rows[0].places).toEqual(['snoozed']);
  await until(() => String(file().row(id)!.places) === 'inbox' && box.box.mails('inbox').filter((mail) => /^t[12]@/.test(mail.messageId ?? '')).length === 2, 'it did not come back to the inbox');
});

test('a folder holds a thread instead of the inbox, and an undo finds the way back from everywhere', async () => {
  box.box.options.labels.push({ ref: 'f/work', name: 'Work', color: null }, { ref: 'f/home', name: 'Home', color: null });
  one.clock.ahead += 2 * 60_000;
  await maya.ask('checkNow', { params: { id: box.id } });
  const label = await until(() => file().labels().find((label_) => label_.name === 'Work')?.id), home = file().labels().find((label_) => label_.name === 'Home')!.id;
  const id = await arrive({ subject: 'Into a folder' }), row = () => { const { places, labels } = file().row(id)!; return [places, labels]; };
  const there = async () => { await until(() => one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() === 0); return until(() => { const mail = box.box.mails().find((mail_) => mail_.ref === file().messages(id)[0]!.ref); return mail && [mail.place, mail.labels]; }); };
  const on = await act([seen(id)], { do: 'label', label, on: true });
  expect(row()).toEqual([['archive'], [label]]);
  expect(await there()).toEqual(['archive', ['f/work']]);
  expect((await list('all', { label })).total).toBe(1);
  await maya.ask('undo', { params: { id: on.body.id } });
  expect([row(), await there()]).toEqual([[['inbox'], []], ['inbox', []]]);
  await act([seen(id)], { do: 'label', label, on: true });
  const over = await act([seen(id)], { do: 'label', label: home, on: true });
  expect(row()).toEqual([['archive'], [home]]);
  await maya.ask('undo', { params: { id: over.body.id } });
  expect([row(), await there()]).toEqual([[['archive'], [label]], ['archive', ['f/work']]]);
  const binned = await act([seen(id)], { do: 'move', to: 'bin' });
  expect([row(), await there()]).toEqual([[['bin'], []], ['bin', []]]);
  await maya.ask('undo', { params: { id: binned.body.id } });
  expect([row(), await there()]).toEqual([[['archive'], [label]], ['archive', ['f/work']]]);
  await act([seen(id)], { do: 'label', label, on: false });
  expect([row(), await there()]).toEqual([[['inbox'], []], ['inbox', []]]);
});

test('labels lie on a thread and leave it where it is, and one of another mailbox is refused for this thread only', async () => {
  const gmail = one.connect('u_maya', 'maya@labels.example', { style: 'labels', labels: [{ ref: 'L1', name: 'Clients', color: '#aa0000' }] });
  gmail.box.deliver({ subject: 'Labelled', messageId: 'l1@x.example' });
  gmail.box.deliver({ subject: 'Re: Labelled', messageId: 'l2@x.example', answers: ['l1@x.example'], place: 'sent' });
  await one.live(gmail.id);
  const there = one.store.mail(gmail.id), [row] = there.list({ list: 'inbox', limit: 1 }), label = there.labels()[0]!.id, ours = await arrive({ subject: 'Ours too' });
  const { body } = await act([{ id: row!.id, seen: row!.version }, seen(ours)], { do: 'label', label, on: true });
  expect(body.threads).toEqual([{ id: row!.id, ok: true, text: null }, { id: ours, ok: false, text: 'This label belongs to another mailbox.' }]);
  expect(there.row(row!.id)).toMatchObject({ labels: [label], places: expect.arrayContaining(['inbox', 'sent']) });
  await until(() => gmail.box.mails().every((mail) => String(mail.labels) === 'L1'));
  await maya.ask('undo', { params: { id: body.id } });
  await until(() => gmail.box.mails().every((mail) => mail.labels.length === 0));
  expect(there.row(row!.id)!.labels).toEqual([]);
});

test('a person’s own group wins over the rules until the other side writes, and an undo gives the word back to the server', async () => {
  const id = await arrive({ subject: 'Which one?', messageId: 'g1@x.example', text: 'Hi Maya, which one do you want?' });
  expect(file().row(id)).toMatchObject({ group: 'needs', why: 'Ines asks you a question' });
  const { body } = await act([seen(id)], { do: 'group', group: 'rest' });
  expect(body.rows[0]).toMatchObject({ group: 'rest', why: null });
  expect((await maya.ask('undo', { params: { id: body.id } })).body.rows[0]).toMatchObject({ group: 'needs', why: 'Ines asks you a question' });
  await act([seen(id)], { do: 'group', group: 'rest' });
  await arrive({ subject: 'Re: Which one?', messageId: 'g2@x.example', answers: ['g1@x.example'], text: 'Maya? Which one is it?' });
  await until(() => file().row(id)!.count === 2);
  expect(file().row(id)).toMatchObject({ group: 'needs', why: 'Ines asks you a question' });
  expect((await act([seen(id)], { do: 'group', group: 'waiting' })).body.rows[0]).toMatchObject({ group: 'waiting', why: 'You are waiting for an answer' });
});

test('a person who chose the group before a newer mail came gets it: the press may have waited for the network', async () => {
  const id = await arrive({ subject: 'Which paper?', messageId: 'h1@x.example', text: 'Hi Maya, which paper do you want?' }), before = seen(id);
  await arrive({ subject: 'Re: Which paper?', messageId: 'h2@x.example', answers: ['h1@x.example'], text: 'Maya? Which one is it?' });
  await until(() => file().row(id)!.count === 2);
  const { body } = await act([before], { do: 'group', group: 'rest' });
  expect(body.threads).toEqual([{ id, ok: true, text: null }]);
  expect(body.rows[0]).toMatchObject({ group: 'rest' });
});

test('somebody who can open the mailbox takes a thread, and nobody else', async () => {
  const id = await arrive({ subject: 'Who does it' });
  await one.signIn('u_jonas');
  expect((await act([seen(id)], { do: 'own', person: 'u_jonas' })).body).toMatchObject({ threads: [{ ok: false, text: 'This person can not open this mailbox. Share it with them first.' }], rows: [{ owner: null }] });
  one.share(box.id, 'u_jonas', 'reply');
  const taken = await act([seen(id)], { do: 'own', person: 'u_jonas' });
  expect(taken.body.rows[0].owner).toBe('u_jonas');
  expect((await act([seen(id)], { do: 'own', person: 'u_maya' })).body.rows[0].owner).toBe('u_maya');
  expect((await act([seen(id)], { do: 'own', person: null })).body.rows[0].owner).toBeNull();
  expect((await maya.ask('undo', { params: { id: taken.body.id } })).body.rows[0].owner).toBeNull();
  expect((await act([seen(id)], { do: 'own', person: 'u_nobody' })).status).toBe(404);
  expect((await act([seen(id)], { do: 'own', person: 'u_priya' })).status).toBe(404);
});

test('five hundred threads at once, and all of them come back', async () => {
  for (let i = 0; i < 500; i++) box.box.deliver({ subject: `Heap ${i}`, at: Date.now() - 1000 * i });
  await until(() => file().list({ list: 'inbox', limit: 1000 }).filter((row) => row.subject.startsWith('Heap')).length === 500);
  const rows = file().list({ list: 'inbox', limit: 1000 }).filter((row) => row.subject.startsWith('Heap')), before = file().counts('inbox'), at = performance.now();
  const { status, body } = await act(rows.map((row) => ({ id: row.id, seen: row.version })), { do: 'move', to: 'archive' }), took = performance.now() - at;
  expect([status, body.threads.length, body.rows.every((row: { places: string[] }) => String(row.places) === 'archive')]).toEqual([200, 500, true]);
  expect(took).toBeLessThan(3000);
  await until(() => box.box.mails('archive').filter((mail) => Buffer.from(mail.raw).toString().includes('Subject: Heap')).length === 500);
  await maya.ask('undo', { params: { id: body.id } });
  await until(() => box.box.mails('inbox').filter((mail) => Buffer.from(mail.raw).toString().includes('Subject: Heap')).length === 500);
  expect(file().counts('inbox')).toEqual(before);
});

test('true copies are one mail in the thread, and everything that is done is done to all of them', async () => {
  const id = await arrive({ subject: 'Twice', messageId: 'copy@x.example' }), ref = box.box.mails().find((mail) => mail.messageId === 'copy@x.example')!.ref;
  box.box.copy(ref, 'archive');
  await until(() => file().row(id)!.count === 2);
  const { body } = await maya.ask('thread', { params: { id } });
  expect([body.count, body.messages.length, body.messages[0].place, body.places.sort()]).toEqual([2, 1, 'inbox', ['archive', 'inbox']]);
  await act([seen(id)], { do: 'read', read: true });
  await until(() => box.box.mails().filter((mail) => mail.messageId === 'copy@x.example').every((mail) => !mail.unread));
});

test('a blocked sender is known by the mail itself, also when it carries the Message-ID of another one', async () => {
  const { box: there, id } = one.connect('u_maya', 'maya@blocks.example', { style: 'folders' });
  there.deliver({ subject: 'The real one', messageId: 'taken@x.example', from: { name: 'Bea', email: 'bea@x.example' } });
  await one.live(id);
  await maya.ask('block', { params: { id }, in: { email: 'rick@growfast.example', on: true } });
  there.deliver({ subject: 'Not the real one', messageId: 'taken@x.example', from: { name: 'Rick', email: 'rick@growfast.example' } });
  await until(() => there.mails('bin').some((mail) => Buffer.from(mail.raw).toString().includes('Not the real one')), 'it lies in the inbox');
  expect(there.mails('inbox').length).toBe(1);
});

test('mail from a blocked address goes to the bin without a word, and what was here stays', async () => {
  const before = await arrive({ subject: 'Before the block', from: { name: 'Rick', email: 'Rick@growfast.example' } });
  expect((await maya.ask('block', { params: { id: box.id }, in: { email: 'rick@GROWFAST.example', on: true } })).body).toEqual({ blocked: ['rick@growfast.example'] });
  const events = await maya.listen(one.deps.events.newest()), after = await arrive({ subject: 'After the block', from: { name: 'Rick', email: 'rick@growfast.example' } });
  await until(() => String(box.box.mails('bin').map((mail) => Buffer.from(mail.raw).toString().includes('After the block')).filter(Boolean)) === 'true', 'the provider was not told');
  expect([file().row(before)!.places, file().row(after)!.places]).toEqual([['inbox'], ['bin']]);
  for (;;) { const { event } = (await events.next())!; if (event.is === 'threads') { expect(event).toMatchObject({ arrived: [], rows: [{ places: ['bin'] }] }); break; } }
  await events.stop();
  expect((await maya.ask('block', { params: { id: box.id }, in: { email: 'rick@growfast.example', on: false } })).body).toEqual({ blocked: [] });
  expect(file().row(await arrive({ subject: 'Let in again', from: { name: 'Rick', email: 'rick@growfast.example' } }))!.places).toEqual(['inbox']);
  expect((await maya.ask('block', { params: { id: box.id }, in: { email: 'maya@studio.example', on: true } })).body.error.code).toBe('own-address');
});

test('an old answer once more shows nothing of a mailbox the person can not open any more', async () => {
  const id = await arrive({ subject: 'Secret' }), jonas = await one.signIn('u_jonas'), theirs = one.connect('u_jonas', 'jonas@studio.example');
  theirs.box.deliver({ subject: 'His own' });
  await one.live(theirs.id);
  one.share(box.id, 'u_jonas', 'reply');
  const press = crypto.randomUUID(), [own] = one.store.mail(theirs.id).list({ list: 'inbox', limit: 1 });
  expect((await jonas.ask('act', { in: { id: press, threads: [seen(id)], do: 'star', star: true } })).body.rows.length).toBe(1);
  one.store.db.prepare('DELETE FROM access WHERE mailbox = ?').run(box.id);
  const again = await jonas.ask('act', { in: { id: press, threads: [{ id: own!.id, seen: own!.version }], do: 'star', star: true } });
  expect([again.status, again.body.rows]).toEqual([200, []]);
});

test('an undo takes back what its own action did, and nothing that was done beside it', async () => {
  const { box: there, id: mailbox } = one.connect('u_maya', 'maya@undo.example', { style: 'labels', labels: ['A', 'B'].map((ref) => ({ ref, name: ref, color: null })) });
  there.deliver({ subject: 'Undone' });
  await one.live(mailbox);
  const [row] = one.store.mail(mailbox).list({ list: 'inbox', limit: 1 }), label = one.store.labels(mailbox).find((it) => it.name === 'A')!.id, now = () => { const [mail] = there.mails(); return [mail!.place, [...mail!.labels].sort()]; };
  const press = async (what: object) => (await act([{ id: row!.id, seen: Date.now() }], what)).body.id as string, quiet = () => until(() => one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() === 0);
  const archived = await press({ do: 'move', to: 'archive' });
  await quiet();
  there.elsewhere(there.mails()[0]!.ref, { addLabels: ['B'] });
  await until(() => one.store.mail(mailbox).row(row!.id)!.labels.length === 1);
  await maya.ask('undo', { params: { id: archived } });
  await quiet();
  expect(now()).toEqual(['inbox', ['B']]);
  const labelled = await press({ do: 'label', label, on: true });
  await press({ do: 'move', to: 'archive' });
  await maya.ask('undo', { params: { id: labelled } });
  await quiet();
  expect(now()).toEqual(['archive', ['B']]);
});
