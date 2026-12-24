/** Lists, threads and what a person does to them, through the whole server. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';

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

test('what is not built yet says so and changes nothing', async () => {
  const id = await arrive({ subject: 'Later' }), answer = await act([seen(id)], { do: 'snooze', until: Date.now() + 1000 });
  expect([answer.status, answer.body.error.code]).toEqual([501, 'not-built']);
  expect(one.store.db.prepare('SELECT count(*) FROM actions WHERE what LIKE ?').pluck().get('%snooze%')).toBe(0);
});
