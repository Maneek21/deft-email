/** What a person chose holds until the other side has moved, and an undo turns around only what still stands as the action left it. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeMail, FakeOptions } from '../providers/fake/index.ts';
import { PAUSE } from '../sync/keep.ts';

PAUSE.ms = 20;
const HOUR = 3_600_000, ines = { name: 'Ines Duarte', email: 'ines@northwind.example' }, me = { name: 'Maya', email: 'maya@studio.example' };
let one: Rig, maya: Page, id: string, box: ReturnType<Rig['connect']>['box'], count = 0;
const begin = async (style: FakeOptions['style'], more: Partial<FakeOptions> = {}) => { ({ box, id } = one.connect('u_maya', me.email, { style, ...more })); };
beforeEach(async () => { one = await rig(); maya = await one.signIn('u_maya'); });
afterEach(async () => { await one.stop(); });
const file = () => one.store.mail(id), row = (subject: string) => file().list({ list: 'all', limit: 50 }).find((it) => it.subject === subject)!;
const act = async (subject: string, what: object) => { const it = row(subject), { status, body } = await maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: it.id, seen: it.version }], ...what } }); expect(status, JSON.stringify(body)).toBe(200); return body as { id: string }; };
const undo = async (action: { id: string }) => (await maya.ask('undo', { params: { id: action.id } })).body as { threads: { ok: boolean; text: string | null }[]; rows: { places: string[] }[] };
const quiet = () => until(() => one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() === 0, 'the provider was not told');
/** One more mail of the talk "Plan". */
const more = async (mail: FakeMail) => { const messageId = `m${++count}@x.example`; box.deliver({ subject: 'Re: Plan', messageId, answers: ['plan@x.example'], text: 'Fine.', ...mail }); await until(() => file().byMessageId(messageId).length, 'it did not come'); };
let plan = '';
const group = () => file().row(plan)!.group;

describe('a group that a person chose', () => {
  beforeEach(async () => {
    await begin('folders');
    box.deliver({ subject: 'Plan', messageId: 'plan@x.example', from: ines, text: 'Hi Maya, which one do you want?', at: Date.now() - HOUR });
    await one.live(id);
    plan = row('Plan').id;
    expect(group()).toBe('needs');
  });
  const robot = { headers: { 'Auto-Submitted': 'auto-replied' } };

  test.each(['waiting', 'rest'] as const)('"%s" ends when a person on the other side writes, once, and then the rules read what came after the choice', async (chosen) => {
    await act('Plan', { do: 'group', group: chosen });
    await more({ from: ines, ...robot });
    await more({ from: ines, place: 'spam' });
    await more({ from: ines, place: 'bin' });
    await more({ place: 'sent', from: me, to: [ines], text: 'I will look.' });
    expect(group()).toBe(chosen);
    // Newer means that it came later, whatever its date says.
    await more({ from: ines, text: 'Thank you, all is settled.', at: Date.now() - 100 * HOUR });
    expect(group()).toBe('rest');
    await more({ from: ines, text: 'Hi Maya, one more thing: is Friday all right?' });
    expect(group()).toBe('needs');
    // Chosen once more it holds again.
    await act('Re: Plan', { do: 'group', group: chosen });
    expect(group()).toBe(chosen);
  });
  test('"needs you" ends with our own answer, and not with theirs', async () => {
    await act('Plan', { do: 'group', group: 'needs' });
    await more({ from: ines, text: 'All is settled, thank you.' });
    expect(group()).toBe('needs');
    await more({ place: 'sent', from: me, to: [ines], text: 'I took the grey one.' });
    expect(group()).toBe('rest');
  });
  test('a blocked sender ends nothing, and neither does fetching the mail again. What has ended stays ended', async () => {
    await act('Plan', { do: 'group', group: 'waiting' });
    await maya.ask('block', { params: { id }, in: { email: ines.email, on: true } });
    await more({ from: ines });
    await more({ from: ines, place: 'archive' });
    expect(group()).toBe('waiting');
    one.store.emptyMailbox(id);
    await one.live(id);
    expect(group()).toBe('waiting');
    await maya.ask('block', { params: { id }, in: { email: ines.email, on: false } });
    await more({ from: ines, text: 'Thank you, all is settled.', at: Date.now() + 1000 });
    expect(group()).toBe('rest');
    one.store.emptyMailbox(id);
    await one.live(id);
    expect(group()).toBe('rest');
  });
});

test('an invitation that was answered asks for nothing, and does again when the answer is taken back or refused', async () => {
  await begin('folders', { sendAs: [me, { name: 'Sam', email: 'sam@b.example' }] });
  const at = Date.now() + 24 * HOUR, day = new Date(at).toISOString().replace(/[-:]|\.\d+/g, '');
  const raw = readFileSync(join(import.meta.dirname, '../content/test/mails/invite-request.eml'), 'utf8').replace(/^DTSTART.*$/m, `DTSTART:${day}`).replace(/^DTEND.*$/m, `DTEND:${day}`);
  box.deliver({ raw: Buffer.from(raw) });
  await one.live(id);
  const [first] = file().list({ list: 'inbox', limit: 1 }), message = file().messages(first!.id)[0]!.id, now = () => file().row(first!.id)!.group;
  expect(now()).toBe('needs');
  const answer = async () => (await maya.ask('answerInvite', { params: { id: message }, in: { key: crypto.randomUUID(), answer: 'yes' } })).body;
  const out = await answer();
  expect(now()).toBe('rest');
  await maya.ask('takeBack', { params: { id: out.id } });
  expect(now()).toBe('needs');
  const second = await answer();
  box.behaviour.people[second.people[0].email] = 'refused';
  one.clock.ahead += 11_000;
  one.deps.inside.emit('outgoing', id);
  await until(() => one.store.db.prepare('SELECT state FROM outgoing WHERE id = ?').pluck().get(second.id) === 'refused');
  expect(now()).toBe('needs');
});

test('a thread stands under "scheduled" as long as one of its mails is scheduled', async () => {
  await begin('folders');
  box.deliver({ subject: 'Plan', messageId: 'plan@x.example', from: ines });
  await one.live(id);
  const { id: thread } = row('Plan'), answers = file().messages(thread)[0]!.id, scheduled = async () => (await maya.ask('threads', { in: { where: 'scheduled' } })).body.total;
  const send = async (more: object = {}) => { const draft = (await maya.ask('newDraft', { in: { mode: 'reply', mailbox: id, thread, answers, html: '<p>Yes.</p>', key: crypto.randomUUID() } })).body; return (await maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID(), ...more } })).body; };
  await send({ at: one.now() + 5 * HOUR });
  expect(await scheduled()).toBe(1);
  await send();
  expect(await scheduled()).toBe(1);
});

describe.each(['folders', 'labels'] as const)('an undo in a mailbox with %s', (style) => {
  beforeEach(async () => {
    await begin(style, { labels: [{ ref: 'work', name: 'Work', color: null }] });
    box.deliver({ subject: 'Plan', messageId: 'plan@x.example', from: ines });
    await one.live(id);
  });
  const mail = () => box.mails().find((it) => it.messageId === 'plan@x.example')!;
  test('leaves what somebody changed since, and says so for that thread', async () => {
    const archived = await act('Plan', { do: 'move', to: 'archive' }), read = await act('Plan', { do: 'read', read: true });
    await quiet();
    box.elsewhere(mail().ref, { place: 'spam' });
    await until(() => file().byMessageId('plan@x.example')[0]!.remotePlace === 'spam');
    const { threads } = await undo(archived);
    expect(threads).toEqual([{ id: expect.any(String), ok: false, text: 'Somebody has changed this since, so that stays as it is now.' }]);
    await quiet();
    expect(mail().place).toBe('spam');
    // The same answer once more, and what nobody touched is turned around.
    expect((await undo(archived)).threads[0]!.ok).toBe(false);
    expect((await undo(read)).threads[0]!.ok).toBe(true);
    await quiet();
    expect(mail().unread).toBe(true);
  });
  test('of a sleep, an owner and a group that are others by now changes nothing', async () => {
    one.share(id, 'u_jonas', 'manage');
    await one.signIn('u_jonas');
    const slept = await act('Plan', { do: 'snooze', until: one.now() + HOUR });
    await act('Plan', { do: 'snooze', until: one.now() + 2 * HOUR });
    const taken = await act('Plan', { do: 'own', person: 'u_maya' });
    await act('Plan', { do: 'own', person: 'u_jonas' });
    const chosen = await act('Plan', { do: 'group', group: 'needs' });
    await act('Plan', { do: 'group', group: 'waiting' });
    for (const one_ of [slept, taken, chosen]) expect((await undo(one_)).threads[0]!.ok).toBe(false);
    const now = row('Plan');
    expect([now.snoozedUntil! > one.now() + 1.5 * HOUR, now.owner, now.group]).toEqual([true, 'u_jonas', 'waiting']);
  });
  test('of a label waits for the mail while the mailbox is filled again', async () => {
    const label = file().labels()[0]!.id, put = await act('Plan', { do: 'label', label, on: true });
    await quiet();
    const off = await act('Plan', { do: 'label', label, on: false });
    await quiet();
    expect(mail().labels).toEqual([]);
    box.behaviour.slowMs = 150;
    one.store.emptyMailbox(id);
    one.deps.inside.emit('mailbox', id);
    await undo(off);
    expect(file().refs()).toEqual([]);
    box.behaviour.slowMs = 0;
    await until(() => String(mail().labels) === 'work', 'the undo was forgotten');
    void put;
  });
});
test('a thread that is not here is only gone when the mailbox is not being filled', async () => {
  await begin('folders');
  box.deliver({ subject: 'Plan', messageId: 'plan@x.example' });
  box.deliver({ subject: 'Other', messageId: 'other@x.example' });
  await one.live(id);
  const other = row('Other'), says = async (missing: string) => (await maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: other.id, seen: Date.now() }, { id: missing, seen: 1 }], do: 'star', star: true } })).body.threads.find((it: { ok: boolean }) => !it.ok).text;
  expect(await says(`${id}.tnone`)).toBe('It is not here any more.');
  file().setState('fill', { cursor: 'x', done: 1, over: false });
  expect(await says(`${id}.tnone`)).toBe('It is still being fetched. Do it again in a few minutes.');
  // A mailbox of somebody else looks the same as one that does not exist.
  await one.signIn('u_jonas');
  const theirs = one.connect('u_jonas', 'jonas@studio.example').id;
  expect([await says(`${theirs}.tnone`), await says('mnobody.tnone')]).toEqual(['It is not here any more.', 'It is not here any more.']);
});

test('mail that leaves the bin for a folder asks for something again, and so does what the provider did not do', async () => {
  await begin('folders', { labels: [{ ref: 'work', name: 'Work', color: null }] });
  box.deliver({ subject: 'Plan', messageId: 'plan@x.example', from: ines, text: 'Hi Maya, which one do you want?' });
  await one.live(id);
  const { id: thread } = row('Plan'), now = () => file().row(thread)!, press = async (what: object) => { expect((await maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: thread, seen: now().version }], ...what } })).status).toBe(200); };
  await press({ do: 'move', to: 'bin' });
  expect(now().group).toBe('rest');
  await press({ do: 'label', label: file().labels()[0]!.id, on: true });
  expect([now().places, now().group]).toEqual([['archive'], 'needs']);
  await quiet();
  const provider = one.deps.providers.of(id);
  let say = () => {};
  const said = new Promise<void>((done) => { say = done; });
  provider.apply = async (refs) => { await said; return refs.map((ref) => ({ ref, newRef: null, ok: false, text: 'This mail is locked.' })); };
  await press({ do: 'move', to: 'bin' });
  expect(now().group).toBe('rest');
  say();
  await until(() => String(now().places) === 'archive');
  expect(now().group).toBe('needs');
});
