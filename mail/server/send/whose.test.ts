/** Who answers out of a shared mailbox has the thread from the moment in which the mail has truly gone, when nobody had it. */
import { fork } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeOptions } from '../providers/fake/index.ts';
import { PAUSE } from '../sync/keep.ts';
import type { Birth } from './test/killed.ts';

PAUSE.ms = 20;
let one: Rig;
afterEach(async () => { await one.stop(); });
const AMARA = { name: 'Amara Oduya', email: 'amara@brightwell.example' };

async function begin(style: FakeOptions['style'] = 'folders') {
  one = await rig();
  const maya = await one.signIn('u_maya'), jonas = await one.signIn('u_jonas'), { box, id } = one.connect('u_maya', 'hello@studio.example', { style });
  one.share(id, 'u_jonas', 'reply');
  box.deliver({ from: AMARA, subject: 'Which paper?', messageId: 'a@x.example', text: 'Which paper?', at: Date.now() - 60_000 });
  await one.live(id);
  const thread = one.store.mail(id).list({ list: 'inbox', limit: 1 })[0]!.id, answers = one.store.mail(id).messages(thread)[0]!.id;
  const draft = async (page: Page, more: object = {}) => { const { status, body } = await page.ask('newDraft', { in: { mode: 'reply', mailbox: id, thread, answers, to: [AMARA], subject: 'Re: Which paper?', html: '<p>The grey one.</p>', key: crypto.randomUUID(), ...more } }); if (status !== 200) throw new Error(JSON.stringify(body)); return body as { id: string; revision: number }; };
  const send = async (page: Page, what: { id: string; revision: number }, more: object = {}) => (await page.ask('send', { params: { id: what.id }, in: { revision: what.revision, key: crypto.randomUUID(), ...more } })).body as { id: string; state: string };
  const it = {
    maya, jonas, box, id, thread, draft, send,
    /** The undo time is over. */
    go: () => { one.clock.ahead += 11_000; one.deps.inside.emit('outgoing', id); },
    state: (out: string) => one.store.db.prepare('SELECT state FROM outgoing WHERE id = ?').pluck().get(out) as string,
    becomes: (out: string, state: string) => until(() => it.state(out) === state, `it did not become ${state}`),
    owner: () => one.store.mail(id).row(thread)!.owner,
    give: (page: Page, person: string | null) => page.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: thread, seen: one.store.mail(id).row(thread)!.version }], do: 'own', person } }),
  };
  return it;
}
const quiet = () => new Promise((done) => { setTimeout(done, 80); });

describe.each(['folders', 'labels'] as const)('a mailbox with %s', (style) => {
  test('not at the press and not when it is taken back, but when the mail has gone. Both pages see it then', async () => {
    const it = await begin(style), first = await it.send(it.jonas, await it.draft(it.jonas));
    expect([first.state, it.owner()]).toEqual(['held', null]);
    const back = (await it.jonas.ask('takeBack', { params: { id: first.id } })).body.draft;
    it.go(); await quiet();
    expect([it.box.went.length, it.owner()]).toEqual([0, null]);
    const second = await it.send(it.jonas, back);
    it.go(); await it.becomes(second.id, 'accepted');
    expect(it.owner()).toBe('u_jonas');
    for (const page of [it.maya, it.jonas]) expect((await page.ask('thread', { params: { id: it.thread } })).body.owner).toBe('u_jonas');
    // The copy in Sent comes later, and changes nothing.
    await until(() => one.store.mail(it.id).row(it.thread)!.count === 2);
    expect(it.owner()).toBe('u_jonas');
  });

  test('two who answer in the same minute: whose mail goes first has it, and the other one’s changes nothing', async () => {
    const it = await begin(style), hers = await it.send(it.maya, await it.draft(it.maya)), his = await it.send(it.jonas, await it.draft(it.jonas));
    it.go(); await it.becomes(hers.id, 'accepted'); await it.becomes(his.id, 'accepted');
    const order = it.box.went.map((mail) => mail.operation), first = order[0] === hers.id ? 'u_maya' : 'u_jonas';
    expect([order.length, it.owner()]).toEqual([2, first]);
  });
});

test('refused by the provider it is nobody’s, and one that nobody is sure about is too, until somebody says that it went', async () => {
  const it = await begin();
  it.box.behaviour.people[AMARA.email] = 'refused';
  const no = await it.send(it.jonas, await it.draft(it.jonas));
  it.go(); await it.becomes(no.id, 'refused');
  expect(it.owner()).toBeNull();
  it.box.behaviour.people = {}; it.box.behaviour.loseSendAnswer = true; it.box.behaviour.cannotSearchSent = true; it.box.behaviour.noSentCopy = true;
  const draft = (await it.jonas.ask('drafts')).body.drafts[0], lost = await it.send(it.jonas, draft);
  it.go(); await it.becomes(lost.id, 'unsure');
  expect(it.owner()).toBeNull();
  // Whoever says so: the answer is that of the one who wrote it.
  expect((await it.maya.ask('settle', { params: { id: lost.id }, in: { key: crypto.randomUUID(), say: 'it-went' } })).status).toBe(200);
  expect(it.owner()).toBe('u_jonas');
});

test('one that went to some and not to others has gone too, and one that is found in Sent as well', async () => {
  // This provider files the copy in Sent by itself.
  const it = await begin('labels');
  it.box.behaviour.people['x@y.example'] = 'refused';
  const partly = await it.send(it.jonas, await it.draft(it.jonas, { cc: [{ name: '', email: 'x@y.example' }] }));
  it.go(); await it.becomes(partly.id, 'partly');
  expect(it.owner()).toBe('u_jonas');
  await it.give(it.maya, null);
  // What the person says of the others is no new answer.
  await it.jonas.ask('settle', { params: { id: partly.id }, in: { key: crypto.randomUUID(), say: 'it-went' } });
  expect(it.owner()).toBeNull();
  it.box.behaviour.loseSendAnswer = true;
  const lost = await it.send(it.maya, await it.draft(it.maya));
  it.go(); await it.becomes(lost.id, 'accepted');
  expect(it.owner()).toBe('u_maya');
});

test('never when somebody has it already, and not in a mailbox of one’s own, for a new mail, for one that is passed on, or for an answer to an invitation', async () => {
  const it = await begin(), gone = async (page: Page, more: object) => { const out = await it.send(page, await it.draft(page, more)); it.go(); await it.becomes(out.id, 'accepted'); };
  await gone(it.jonas, { mode: 'forward', to: [{ name: '', email: 'printer@press.example' }] });
  await gone(it.jonas, { mode: 'new', thread: null, answers: null });
  expect(one.store.db.prepare('SELECT count(*) FROM owners').pluck().get()).toBe(0);
  await it.give(it.maya, 'u_maya');
  await gone(it.jonas, { mode: 'all' });
  expect(it.owner()).toBe('u_maya');
  await it.give(it.maya, null);
  await it.maya.ask('setAccess', { params: { id: it.id }, in: { people: [], from: (await it.maya.ask('access', { params: { id: it.id } })).body.list } });
  await gone(it.maya, {});
  expect(it.owner()).toBeNull();
});

test('what an assistant has prepared makes the thread theirs who press Send, when it has gone', async () => {
  const it = await begin(), agent = one.inside(one.agent('u_jonas', ['read', 'file', 'draft'], []).key, it.jonas.server);
  one.store.db.prepare('INSERT INTO agent_mailboxes SELECT id, ? FROM agents').run(it.id);
  const draft = await it.draft(agent);
  await quiet();
  expect(it.owner()).toBeNull();
  const out = await it.send(it.jonas, draft);
  expect(it.owner()).toBeNull();
  it.go(); await it.becomes(out.id, 'accepted');
  expect(it.owner()).toBe('u_jonas');
});

test('the server is killed right after the mail went, before anything that follows: it is theirs all the same', async () => {
  const it = await begin(), { maya, jonas } = it, out = await it.send(jonas, await it.draft(jonas));
  let signal: string | null = null;
  await one.restart(async () => {
    const child = fork(join(import.meta.dirname, 'test/killed.ts'), [], { execArgv: [], env: { ...process.env, KILLED_BIRTH: JSON.stringify({ config: one.config, ahead: one.clock.ahead + 60_000, box: { email: 'hello@studio.example', style: 'folders' } } satisfies Birth) }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    signal = await new Promise((done) => { child.once('exit', (_, by) => done(by)); });
  });
  expect([signal, it.state(out.id)]).toEqual(['SIGKILL', 'accepted']);
  for (const page of [maya, jonas]) { const now = one.page(page.session); expect((await now.ask('thread', { params: { id: it.thread } })).body.owner).toBe('u_jonas'); expect((await now.ask('threads', { in: { where: 'mine' } })).body.total).toBe(page === jonas ? 1 : 0); }
});
