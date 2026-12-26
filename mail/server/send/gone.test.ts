/** From the moment in which an answer has gone its thread needs the person no longer, also before the copy lies in Sent. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ThreadRow } from '../../shared/types.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { PAUSE } from '../sync/keep.ts';

const HOUR = 3_600_000, INES = { name: 'Ines Duarte', email: 'ines@northwind.example' };
let one: Rig, maya: Page, box: ReturnType<Rig['connect']>, look: (() => void) | null;
const soon = PAUSE.ms;
beforeEach(async () => {
  PAUSE.ms = 20;
  one = await rig();
  maya = await one.signIn('u_maya');
  box = one.connect('u_maya', 'maya@studio.example', { now: one.now });
  box.box.deliver({ from: INES, to: [{ name: 'Maya Lindqvist', email: 'maya@studio.example' }], subject: 'Plan', text: 'Hi Maya, can you send me the plan today?', messageId: 'plan@made-up.example', at: one.now() - HOUR });
  await one.live(box.id);
  expect(await row()).toMatchObject({ group: 'needs', why: 'Ines asks you a question' });
});
afterEach(async () => { look?.(); await one.stop(); PAUSE.ms = soon; });

const row = async (): Promise<ThreadRow> => (await maya.ask('threads', { in: { where: 'all' } })).body.threads.find((it: ThreadRow) => it.subject === 'Plan');
const state = () => one.store.db.prepare('SELECT state FROM outgoing ORDER BY made_at DESC').pluck().get();
/** The provider answers nobody who looks for what is new, until the test lets it. */
const hold = () => { const provider = one.deps.providers.of(box.id), changes = provider.changes.bind(provider), wait = new Promise<void>((go) => { look = go; }); provider.changes = async (...asked) => { await wait; return changes(...asked); }; };
async function answer(html: string) {
  const { id: thread } = await row(), { messages } = (await maya.ask('thread', { params: { id: thread } })).body;
  const draft = (await maya.ask('newDraft', { in: { key: randomUUID(), mode: 'reply', mailbox: box.id, thread, answers: messages.at(-1).id, to: [INES], subject: 'Re: Plan', html } })).body;
  return (await maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID() } })).body;
}
const goes = () => { one.clock.ahead += 60_000; one.deps.inside.emit('outgoing', box.id); };
const copy = () => box.box.mails('sent').length === 1 && one.store.mail(box.id).refs().length === 2;

test.each([['Here it is.', { group: 'rest', why: null }], ['Here it is. Does Thursday suit you?', { group: 'waiting', why: 'You asked Ines a question' }]])('it leaves the group while the copy is still on its way, and stands there when that has come: %s', async (words, then) => {
  hold();
  await answer(`<p>${words}</p>`);
  expect(await row()).toMatchObject({ group: 'needs', sending: 'held' });
  const { heard, stop } = await maya.listen((await maya.ask('me')).body.event);
  goes();
  await until(() => state() === 'accepted');
  expect([await row(), one.store.mail(box.id).refs().length]).toMatchObject([then, 1]);
  // Every page hears both in the same moment.
  await until(() => heard.some(({ event }) => event.is === 'threads' && event.rows.some((it) => it.group === then.group)), 'the pages do not hear it');
  look!();
  await until(copy, 'the copy did not come');
  expect(await row()).toMatchObject({ ...then, sending: null });
  expect(heard.flatMap(({ event }) => (event.is === 'threads' ? event.rows.map((it) => it.group) : [])).lastIndexOf('needs')).toBeLessThan(heard.findIndex(({ event }) => event.is === 'outgoing' && event.outgoing.state === 'accepted'));
  await stop();
});

test('what a person moved there by hand is over with it as well, and what they move there afterwards stays', async () => {
  const move = async (group = 'needs') => { const { id, version } = await row(); expect((await maya.ask('act', { in: { id: randomUUID(), threads: [{ id, seen: version }], do: 'group', group } })).status).toBe(200); };
  await move('rest'); await move();
  expect(await row()).toMatchObject({ group: 'needs', why: 'You moved it here' });
  hold();
  await answer('<p>Here it is.</p>');
  goes();
  await until(() => state() === 'accepted');
  expect(await row()).toMatchObject({ group: 'rest' });
  one.clock.ahead += 5000;
  await move();
  look!();
  await until(copy, 'the copy did not come');
  expect(await row()).toMatchObject({ group: 'needs', why: 'You moved it here' });
});

test('it stays there when the mail did not go, and while nobody can say whether it went', async () => {
  hold();
  box.box.behaviour.people[INES.email] = 'refused';
  const { draft } = await answer('<p>Here it is.</p>');
  goes();
  await until(() => state() === 'refused');
  expect(await row()).toMatchObject({ group: 'needs', sending: 'refused' });
  Object.assign(box.box.behaviour, { noSentCopy: true, cannotSearchSent: true }).people[INES.email] = 'unsure';
  const { revision } = (await maya.ask('drafts')).body.drafts[0], { id } = (await maya.ask('send', { params: { id: draft }, in: { revision, key: randomUUID() } })).body;
  goes();
  await until(() => state() === 'unsure');
  expect(await row()).toMatchObject({ group: 'needs', sending: 'unsure' });
  // The person says that it went.
  expect((await maya.ask('settle', { params: { id }, in: { say: 'it-went', key: randomUUID() } })).status).toBe(200);
  expect(await row()).toMatchObject({ group: 'rest', sending: null });
});

test('somebody who has written since then still waits', async () => {
  await answer('<p>Here it is.</p>');
  goes();
  await until(copy, 'the copy did not come');
  expect(await row()).toMatchObject({ group: 'rest' });
  hold();
  await answer('<p>And the drawing.</p>');
  one.clock.ahead += 1000;
  box.box.deliver({ from: INES, to: [{ name: 'Maya Lindqvist', email: 'maya@studio.example' }], subject: 'Re: Plan', text: 'Hi Maya, can you send me the drawing too?', messageId: 'more@made-up.example', answers: ['plan@made-up.example'], at: one.now() });
  look!();
  await until(() => one.store.mail(box.id).refs().length === 3);
  expect(await row()).toMatchObject({ group: 'needs' });
  hold();
  goes();
  await until(() => state() === 'accepted');
  expect(await row()).toMatchObject({ group: 'rest' });
  one.clock.ahead += 1000;
  look!();
  box.box.deliver({ from: INES, to: [{ name: 'Maya Lindqvist', email: 'maya@studio.example' }], subject: 'Re: Plan', text: 'Can you call me?', messageId: 'call@made-up.example', answers: ['plan@made-up.example'], at: one.now() });
  await until(async () => (await row()).group === 'needs', 'her question is not seen');
});
