/** An assistant at work, through its address and against the whole server: what it can do, and that nothing leaves before the person sends it. */
import { randomUUID as uuid } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Assistant } from '../../test/help/agent.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeMailbox } from '../providers/fake/index.ts';

let one: Rig, maya: Page, box: FakeMailbox, mailbox: string;
const ana = { name: 'Ana Reed', email: 'ana@northwind.example' }, MAYA = 'maya@studio.example';
beforeEach(async () => { one = await rig(); maya = await one.signIn('u_maya'); ({ box, id: mailbox } = one.connect('u_maya', MAYA)); });
afterEach(async () => { await one.stop(); });

const made = async (may: string[], mailboxes = [mailbox], name = 'Claude Code') => { const { status, body } = await maya.ask('newAgent', { in: { name, mailboxes, may } }); expect(status, JSON.stringify(body)).toBe(200); return new Assistant(one.running.url, body.key); };
const deliver = (more: Parameters<FakeMailbox['deliver']>[0]) => box.deliver({ from: ana, to: [{ name: 'Maya Lindqvist', email: MAYA }], ...more });

test('it finds a mail, files it, writes a draft and asks for it to be sent. The person changes it and sends it, and it goes once', async () => {
  deliver({ subject: 'Can we move Thursday to 14:00?', text: 'Hello Maya,\n\nthe printer comes at eleven now. Would 14:00 work instead?\n\nAna' });
  deliver({ subject: 'Five papers for winter', from: { name: 'The Weekly Sheet', email: 'news@weeklysheet.example' }, text: 'Read them online.', at: Date.now() - 86_400_000 });
  await one.live(mailbox);
  const agent = await made(['read', 'file', 'draft']);
  expect(await agent.tools()).toEqual(['mailboxes', 'list_threads', 'search', 'read_thread', 'read_file', 'file_threads', 'undo', 'write_draft', 'change_draft', 'add_file', 'saved_replies', 'ask_to_send']);

  const all = await agent.must('mailboxes');
  expect(all).toMatchObject({ person: { name: 'Maya Lindqvist' }, mailboxes: [{ mailbox, email: MAYA, you_may: ['read', 'file', 'draft'], trouble: null }] });
  const inbox = await agent.must('list_threads', { where: 'inbox' });
  expect(inbox.threads.map((row: any) => row.from_the_mail.subject)).toEqual(['Can we move Thursday to 14:00?', 'Five papers for winter']);
  expect(inbox.threads[0]).toMatchObject({ group: 'needs', from_the_mail: { people: ['Ana Reed <ana@northwind.example>'], begins: expect.stringContaining('the printer comes at eleven') } });

  // It files the letter, and takes that back.
  const letter = (await agent.must('search', { query: 'papers from:weeklysheet' })).threads[0];
  const filed = await agent.must('file_threads', { threads: [{ thread: letter.thread, version: letter.version }], do: 'archive' });
  expect(filed.threads).toEqual([{ thread: letter.thread, done: true, why_not: null }]);
  expect((await agent.must('list_threads')).total).toBe(1);
  await agent.must('undo', { action: filed.action });
  expect((await agent.must('list_threads')).total).toBe(2);

  // It reads and answers.
  const wanted = inbox.threads[0].thread, thread = await agent.must('read_thread', { thread: wanted }), mail = thread.mails_newest_first[0];
  expect(mail).toMatchObject({ new: true, mine: false, left_out: [], from_the_mail: { from: 'Ana Reed <ana@northwind.example>', text: 'Hello Maya,\n\nthe printer comes at eleven now. Would 14:00 work instead?\n\nAna' } });
  const key = uuid(), draft = await agent.must('write_draft', { key, kind: 'reply', mailbox, mail: mail.mail, text: 'Hello Ana,\n\n14:00 works.\n\nMaya' });
  expect(draft).toMatchObject({ thread: wanted, text: 'Hello Ana,\n\n14:00 works.\n\nMaya', changed_by_person: false, from_the_mail: { subject: 'Re: Can we move Thursday to 14:00?', to: ['Ana Reed <ana@northwind.example>'] } });
  const better = await agent.must('change_draft', { draft: draft.draft, revision: draft.revision, text: 'Hello Ana,\n\n14:00 works for me.\n\nMaya' });
  const withFile = await agent.must('add_file', { draft: draft.draft, name: 'agenda.txt', text: 'One: the cover' });
  expect(withFile.from_the_mail.files).toMatchObject([{ name: 'agenda.txt', type: 'text/plain', size: 14 }]);
  expect(withFile.revision).toBeGreaterThan(better.revision);
  expect(await agent.must('ask_to_send', { draft: draft.draft, note: 'Says yes to Thursday.' })).toMatchObject({ asked_to_send: true });
  expect(box.went).toHaveLength(0);

  // The person sees it among what needs them, reads it, changes it and sends it.
  const [row] = (await maya.ask('threads', { in: { where: 'inbox', group: 'needs' } })).body.threads;
  expect(row).toMatchObject({ id: wanted, draft: draft.draft, asks: { by: 'Claude Code', note: 'Says yes to Thursday.' } });
  const [mine] = (await maya.ask('drafts')).body.drafts;
  expect(mine).toMatchObject({ id: draft.draft, writtenBy: 'Claude Code', askedToSend: { by: 'Claude Code' }, edited: false });
  const saved = await maya.ask('saveDraft', { params: { id: mine.id }, in: { revision: mine.revision, html: `${mine.html}<div>See you then</div>` } });
  // From here on it is hers: the assistant sees it by its key, and changes it no more.
  expect(await agent.must('write_draft', { key, kind: 'reply', mailbox, mail: mail.mail, text: 'something else' })).toMatchObject({ draft: draft.draft, changed_by_person: true, text: expect.stringContaining('See you then') });
  const after = await agent.does('change_draft', { draft: draft.draft, revision: saved.body.draft.revision, text: 'mine again' });
  expect([after.ok, after.text]).toEqual([false, 'The person has changed this draft, so an agent can not change it any more. Write a new draft.']);
  expect((await agent.does('ask_to_send', { draft: draft.draft, note: 'please' })).ok).toBe(false);
  await maya.ask('settings', { in: { undoSeconds: 5 } });
  expect((await maya.ask('send', { params: { id: mine.id }, in: { revision: saved.body.draft.revision, key: uuid() } })).status).toBe(200);
  one.clock.ahead += 6_000;
  one.deps.inside.emit('outgoing', mailbox);
  await until(() => box.went.length, 'it did not go', 15_000);
  await new Promise((done) => setTimeout(done, 200));
  expect(box.went).toHaveLength(1);
  const words = Buffer.from(box.went[0]!.wire).toString();
  expect([/14:00 works for me/.test(words), /See you then/.test(words), /agenda\.txt/.test(words)]).toEqual([true, true, true]);
  // What it asked is over, and its key gives no draft any more.
  expect((await maya.ask('threads', { in: { where: 'inbox' } })).body.threads.some((other: any) => other.asks)).toBe(false);
  expect((await agent.does('write_draft', { key, kind: 'reply', mailbox, mail: mail.mail, text: 'x' })).text).toBe('This has gone out already. Look in Sent.');
}, 30_000);
test('several answers at once are one: also while Deft has to be asked again the next one sees what the first one wrote', async () => {
  deliver({ subject: 'Thursday', text: 'Does it work?' });
  await one.live(mailbox);
  const agent = await made(['read', 'draft']), [{ thread }] = (await agent.must('list_threads')).threads, mail = (await agent.must('read_thread', { thread })).mails_newest_first[0].mail;
  const there = async () => (await maya.ask('drafts')).body.drafts as any[], write = (kind: string) => agent.does('write_draft', { key: uuid(), kind, mailbox, mail, text: kind, ...(kind === 'forward' ? { to: ['ana@northwind.example'] } : {}) });
  // The yes of Deft is older than five minutes, so each of them would wait for the next one.
  one.clock.ahead += 6 * 60_000;
  const all = await Promise.all([write('reply'), write('reply_all'), write('forward')]);
  expect(all.map((it) => it.ok)).toEqual([true, false, false]);
  expect(all[1]!.text).toContain(all[0]!.value.draft);
  expect(await there()).toHaveLength(1);
  const { draft, revision } = all[0]!.value, change = (text: string) => agent.does('change_draft', { draft, revision, text });
  one.clock.ahead += 6 * 60_000;
  const [first, second] = await Promise.all([change('One'), change('Two')]);
  expect([first!.ok, second!.text]).toEqual([true, expect.stringContaining('This draft is at revision')]);
  expect((await there()).map((it) => it.html)).toEqual(['<div>One</div>']);
});
test('a mail that is passed on does not take the place of an answer that the person has begun', async () => {
  deliver({ subject: 'Thursday', text: 'Does it work?' });
  await one.live(mailbox);
  const agent = await made(['read', 'draft']), [{ thread }] = (await agent.must('list_threads')).threads, mail = (await agent.must('read_thread', { thread })).mails_newest_first[0].mail, { body: hers } = await maya.ask('newDraft', { in: { mode: 'reply', mailbox, key: uuid(), answers: mail, html: '<div>Mine</div>' } });
  expect((await agent.does('write_draft', { key: uuid(), kind: 'forward', mailbox, mail, to: ['ana@northwind.example'], text: 'x' })).text).toContain('There is an answer in this thread already that is not yours.');
  expect((await maya.ask('threads', { in: { where: 'inbox' } })).body.threads[0].draft).toBe(hers.id);
});
test('a message that is made to keep the server busy does not', async () => {
  await one.live(mailbox);
  const agent = await made(['draft']), blank = ' '.repeat(190_000), began = performance.now(), key = uuid();
  const { draft, revision } = await agent.must('write_draft', { key, kind: 'new', mailbox, to: ['ana@northwind.example'], subject: 'x', text: `${blank}x` });
  expect((await agent.does('add_file', { draft, name: 'a.bin', base64: `${' '.repeat(4_000_000)}!` })).text).toContain('This is not base64.');
  expect((await agent.must('add_file', { draft, name: 'a.txt', base64: ' aGVs\nbG8= ' })).from_the_mail.files).toMatchObject([{ name: 'a.txt', size: 5 }]);
  await agent.must('change_draft', { draft, revision: revision + 1, text: `${blank}y` });
  expect(performance.now() - began).toBeLessThan(5000);
});
