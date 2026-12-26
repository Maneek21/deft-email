/** What an assistant is told of a thread: how it stands with mail that has not gone, what came while it was reading, and that one that reads without end holds up nobody else. */
import { randomUUID as uuid } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { Assistant } from '../../test/help/agent.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { STATE } from '../../shared/sending.ts';
import { threads } from '../content/apart.ts';
import type { FakeMailbox } from '../providers/fake/index.ts';
import { ROOM } from './give.ts';

let one: Rig, maya: Page, box: FakeMailbox, mailbox: string, agent: Assistant;
const ANA = { name: 'Ana Reed', email: 'ana@northwind.example' }, MINUTE = 60_000;
beforeEach(async () => { one = await rig(); maya = await one.signIn('u_maya'); ({ box, id: mailbox } = one.connect('u_maya', 'maya@studio.example')); agent = new Assistant(one.running.url, one.agent('u_maya', ['read', 'file', 'draft'], [mailbox]).key); });
afterEach(async () => { await one.stop(); });
const threadOf = (subject: string) => one.store.mail(mailbox).list({ list: 'all', limit: 50 }).find((row) => row.subject === subject)!.id;
const comes = async (more: Parameters<FakeMailbox['deliver']>[0], n: number, thread: string) => { box.deliver({ from: ANA, ...more }); one.deps.inside.emit('check', mailbox); await until(() => one.store.mail(mailbox).messages(thread).length === n, 'the mail did not come'); };

test('an answer that waits for its hour, or for the undo, is not shown as one that was sent, and has no name that opens nothing', async () => {
  box.deliver({ from: ANA, subject: 'Thursday', text: 'Does it work?' });
  await one.live(mailbox);
  const thread = threadOf('Thursday'), read = async () => (await agent.must('read_thread', { thread })).mails_newest_first, [{ mail, sending }] = await read();
  expect([typeof mail, sending]).toEqual(['string', null]);
  const { body: draft } = await maya.ask('newDraft', { in: { mode: 'reply', mailbox, key: uuid(), answers: mail, html: '<div>It does.</div>' } });
  await maya.request('addFile', { params: { id: draft.id }, body: 'the plan', headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'plan.txt' } });
  const at = one.now() + 9 * 60 * MINUTE, revision = (await maya.ask('drafts')).body.drafts[0].revision, { body: out } = await maya.ask('send', { params: { id: draft.id }, in: { revision, key: uuid(), at } });
  const [ours, theirs] = await read();
  expect(ours).toMatchObject({ mail: null, mine: true, place: 'on its way', sending: `Goes out later: ${new Date(at).toISOString()}`, from_the_mail: { text: 'It does.', files: [{ name: 'plan.txt', file: null }] } });
  expect(theirs).toMatchObject({ mail, sending: null, place: 'inbox' });
  // Every name that is given works.
  const names = JSON.stringify([ours, theirs]).match(/"(?:mail|file)":"[^"]+"/g)!;
  expect(names).toEqual([`"mail":"${mail}"`]);
  // Without an hour of its own it can still be taken back for some seconds.
  await maya.ask('hour', { params: { id: out.id }, in: {} });
  expect((await read())[0]).toMatchObject({ mail: null, sending: STATE.held.row, place: 'on its way' });
  // It has gone, and its copy lies in Sent.
  one.clock.ahead += MINUTE; one.deps.inside.emit('outgoing', mailbox);
  await until(async () => (await read())[0].mail !== null, 'the copy did not come', 15_000);
  const [gone] = await read();
  expect(gone).toMatchObject({ mine: true, sending: null, place: 'sent', from_the_mail: { files: [{ name: 'plan.txt', file: expect.any(String) }] } });
  expect((await agent.must('read_file', { mail: gone.mail, file: gone.from_the_mail.files[0].file })).from_the_mail.text).toBe('the plan');
}, 30_000);

describe('mail that comes between two parts of a long thread', () => {
  test('is new at the next look, and stays where it is when the thread is filed by what was read', async () => {
    box.deliver({ from: ANA, subject: 'Long', text: 'x'.repeat(ROOM + 100) });
    await one.live(mailbox);
    const thread = threadOf('Long'), [root] = box.mails(), first = await agent.must('read_thread', { thread });
    await comes({ subject: 'Re: Long', text: 'In between', answers: [root!.messageId!] }, 2, thread);
    const second = await agent.must('read_thread', { thread, cursor: first.more });
    expect([second.more, second.mails_newest_first.map((it: any) => it.from_the_mail.text.length), second.version]).toEqual([null, [100], first.version]);
    // It was in no part.
    await agent.must('file_threads', { threads: [{ thread, version: second.version }], do: 'archive' });
    expect(one.store.mail(mailbox).messages(thread).map((it) => it.place).sort()).toEqual(['archive', 'inbox']);
    const next = await agent.must('read_thread', { thread });
    expect(next.mails_newest_first.map((it: any) => [it.from_the_mail.text.slice(0, 10), it.new])).toEqual([['In between', true], ['xxxxxxxxxx', false]]);
  });
  test('keeps its thread in its group, until the assistant has read it. An answer of the person does not', async () => {
    box.deliver({ from: ANA, subject: 'Short', text: 'x' });
    await one.live(mailbox);
    const thread = threadOf('Short'), [root] = box.mails(), { version } = await agent.must('read_thread', { thread }), group = async (version: number) => (await agent.must('file_threads', { threads: [{ thread, version }], do: 'group', group: 'rest' })).threads[0], row = () => one.store.mail(mailbox).row(thread)!;
    await comes({ subject: 'Re: Short', text: 'Please call me today?', answers: [root!.messageId!] }, 2, thread);
    const before = row().group;
    expect(await group(version)).toEqual({ thread, done: false, why_not: 'New mail has come in this thread since. Look at it first, then choose the group.' });
    expect([row().group, one.store.db.prepare('SELECT count(*) FROM groups').pluck().get()]).toEqual([before, 0]);
    expect(await group((await agent.must('read_thread', { thread })).version)).toMatchObject({ done: true });
    expect(row().group).toBe('rest');
  });
  test('a part that is read late takes back nothing that was read whole since', async () => {
    box.deliver({ from: ANA, subject: 'Long', text: 'x'.repeat(ROOM + 100) });
    await one.live(mailbox);
    const thread = threadOf('Long'), [root] = box.mails(), first = await agent.must('read_thread', { thread });
    await comes({ subject: 'Re: Long', text: 'In between', answers: [root!.messageId!] }, 2, thread);
    await agent.must('read_thread', { thread });
    await agent.must('read_thread', { thread, cursor: first.more });
    expect((await agent.must('read_thread', { thread })).mails_newest_first.map((it: any) => it.new)).toEqual([false, false]);
  });
});

describe('heavy mail', () => {
  /** Every look at a mail waits until it is let go. */
  const heavy = () => {
    const work = threads.own.do.bind(threads.own) as (...all: unknown[]) => Promise<never>, waits: { html: string; go(): void }[] = [], all = { waits, n: 0 };
    onTestFinished(() => { vi.restoreAllMocks(); });
    vi.spyOn(threads.own, 'do').mockImplementation(async (...given: unknown[]) => { if (given[0] === 'seen') { all.n++; await new Promise<void>((go) => { waits.push({ html: String((given[1] as unknown[])[0]), go }); }); } return work(...given); });
    return all;
  };
  test('of a key one reading question goes at a time, so another assistant is next in line', async () => {
    for (let i = 0; i < 6; i++) box.deliver({ from: ANA, subject: `Heavy ${i}`, text: `words ${i}` });
    await one.live(mailbox);
    const line = heavy(), other = new Assistant(one.running.url, one.agent('u_maya', ['read'], [mailbox]).key), ids = Array.from({ length: 6 }, (_, i) => threadOf(`Heavy ${i}`));
    // It asks for everything at once, in a list and in five threads.
    const greedy = [agent.must('list_threads'), ...ids.slice(0, 5).map((thread) => agent.must('read_thread', { thread }))];
    await until(() => line.waits.length === 1, 'nothing is looked at');
    const quick = other.must('read_thread', { thread: ids[5]! });
    await until(() => line.waits.length === 2, 'the other one is not looked at');
    expect(line.waits.map((it) => it.html.includes('words 5'))).toContain(true);
    await new Promise((go) => setTimeout(go, 100));
    expect(line.waits).toHaveLength(2);
    line.waits.find((it) => it.html.includes('words 5'))!.go();
    line.waits.at(-1)!.go();
    expect((await quick).mails_newest_first[0].from_the_mail.text).toBe('words 5');
    const go = setInterval(() => line.waits.forEach((it) => it.go()), 5);
    onTestFinished(() => clearInterval(go));
    await Promise.all(greedy);
  });
  test('saved replies are looked through one after the other, and in the same line as what else this key reads', async () => {
    box.deliver({ from: ANA, subject: 'Heavy', text: 'words' });
    await one.live(mailbox);
    for (let i = 0; i < 5; i++) expect((await maya.ask('newReply', { in: { key: uuid(), name: `Reply ${i}`, mailbox: null, html: `<div>reply ${i}</div>` } })).status).toBe(200);
    const line = heavy(), other = new Assistant(one.running.url, one.agent('u_maya', ['read'], [mailbox]).key), greedy = [agent.must('saved_replies'), agent.must('read_thread', { thread: threadOf('Heavy') })];
    await until(() => line.waits.length === 1, 'nothing is looked at');
    const quick = other.must('read_thread', { thread: threadOf('Heavy') });
    await until(() => line.waits.length === 2, 'the other one is not looked at');
    await new Promise((go) => setTimeout(go, 100));
    expect(line.waits.map((it) => /reply \d/.test(it.html))).toEqual([true, false]);
    line.waits[1]!.go();
    await quick;
    const go = setInterval(() => line.waits.forEach((it) => it.go()), 5);
    onTestFinished(() => clearInterval(go));
    expect((await greedy[0]).replies.map((it: any) => it.text)).toEqual(Array.from({ length: 5 }, (_, i) => `reply ${i}`));
    await Promise.all(greedy);
  });
  test('a mail that was looked through is not looked through again, and one that takes too long is left alone for a while', async () => {
    box.deliver({ from: ANA, subject: 'Once', html: '<p>Read me</p>' }); box.deliver({ from: ANA, subject: 'Never', html: '<p>This never ends</p>' });
    await one.live(mailbox);
    const work = threads.own.do.bind(threads.own) as (...all: unknown[]) => Promise<never>, jobs: string[] = [];
    onTestFinished(() => { vi.restoreAllMocks(); });
    vi.spyOn(threads.own, 'do').mockImplementation(async (...given: unknown[]) => { if (given[0] === 'seen') { const html = String((given[1] as unknown[])[0]); jobs.push(html); if (html.includes('never ends')) throw new Error('stopped'); } return work(...given); });
    const words = async (subject: string) => { const [it] = (await agent.must('read_thread', { thread: threadOf(subject) })).mails_newest_first; return [it.from_the_mail.text, it.not_here]; };
    for (let i = 0; i < 3; i++) expect(await words('Once')).toEqual(['Read me', null]);
    // What was read whole serves the lists too.
    await agent.must('search', { query: 'subject:Once' });
    expect(jobs).toHaveLength(1);
    for (let i = 0; i < 3; i++) expect((await words('Never'))[1]).toMatch(/could not be looked through/);
    expect(jobs).toHaveLength(2);
    one.clock.ahead += 11 * MINUTE;
    await words('Never');
    expect(jobs).toHaveLength(3);
  });
});
