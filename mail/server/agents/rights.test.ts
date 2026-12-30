/** What an assistant may not do is refused, whatever it asks for, and nothing has happened: a key for each set of rights, and every tool with each of them. */
import { randomUUID as uuid } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { api, type Api } from '../../shared/api.ts';
import { Assistant } from '../../test/help/agent.ts';
import { rig, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeMailbox } from '../providers/fake/index.ts';
import { TOOLS } from './tools.ts';

type Right = 'read' | 'file' | 'draft';
const SETS: Right[][] = [['read'], ['file'], ['draft'], ['read', 'file'], ['read', 'draft'], ['file', 'draft'], ['read', 'file', 'draft']];
let one: Rig, maya: Page, jonas: Page, boxes: FakeMailbox[], mine: string, other: string, his: string;
const TABLES = ['drafts', 'draft_files', 'actions', 'action_messages', 'wishes', 'snoozes', 'groups', 'owners', 'notes', 'links', 'reminders', 'outgoing', 'blocked', 'replies', 'access', 'agents', 'agent_mailboxes', 'mailboxes', 'sessions'];
/** Everything that somebody did, and where every mail lies. The clock of a key and what is written down of reading are none of it. */
const world = () => JSON.stringify([TABLES.map((table) => one.store.db.prepare(`SELECT * FROM ${table}`).all().map((row) => ({ ...row as object, used_at: 0, health: 0 }))), boxes.map((box) => [box.mails().map(({ raw: _, ...mail }) => mail), box.went.length])]);
const threadIn = (mailbox: string) => one.store.mail(mailbox).list({ list: 'all', limit: 1 })[0]!;
const mailIn = (mailbox: string) => one.store.mail(mailbox).messages(threadIn(mailbox).id)[0]!;
const made = (may: Right[], mailboxes = [mine]) => new Assistant(one.running.url, one.agent('u_maya', may, mailboxes).key);
let hers: { id: string; revision: number }, action: string;

beforeAll(async () => {
  one = await rig(); maya = await one.signIn('u_maya'); jonas = await one.signIn('u_jonas');
  const all = [['u_maya', 'maya@studio.example'], ['u_maya', 'hello@studio.example'], ['u_jonas', 'jonas@studio.example']].map(([who, email]) => one.connect(who!, email!));
  boxes = all.map(({ box }) => box); [mine, other, his] = all.map(({ id }) => id) as [string, string, string];
  const raw = (id: string) => Buffer.from(`From: Ana <ana@northwind.example>\r\nTo: maya@studio.example\r\nSubject: For ${id}\r\nMessage-ID: <${id}@northwind.example>\r\nDate: ${new Date().toUTCString()}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=z\r\n\r\n--z\r\nContent-Type: text/plain\r\n\r\nsecret words\r\n--z\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename=a.txt\r\n\r\nsecret file\r\n--z--\r\n`);
  for (const { box, id } of all) { box.deliver({ raw: raw(id) }); await one.live(id); }
  const { body } = await maya.ask('newDraft', { in: { mode: 'new', mailbox: mine, key: uuid(), html: '<div>private</div>', to: [{ name: '', email: 'x@y.example' }] } });
  hers = body;
  action = uuid();
  await maya.ask('act', { in: { id: action, threads: [{ id: threadIn(mine).id, seen: threadIn(mine).version }], do: 'star', star: true } });
  await maya.ask('newReply', { in: { key: uuid(), name: 'Thanks', html: '<div>Thank you, <b>{first name}</b></div>', mailbox: null } });
}, 30_000);
afterAll(async () => { await one.stop(); });

/** What each tool is asked for in a mailbox. */
const asks = (mailbox: string): Record<string, Record<string, unknown>> => {
  const { id: thread, version } = threadIn(mailbox), mail = mailIn(mailbox);
  return {
    mailboxes: {}, list_threads: { mailbox }, search: { query: 'secret', mailbox }, read_thread: { thread }, read_file: { mail: mail.id, file: mail.files[0]!.id }, file_threads: { threads: [{ thread, version }], do: 'archive' }, undo: { action },
    write_draft: { key: uuid(), kind: 'reply', mailbox, mail: mail.id, text: 'Hello' }, change_draft: { draft: hers.id, revision: hers.revision, text: 'changed' }, add_file: { draft: hers.id, name: 'x.txt', text: 'x' }, saved_replies: {}, ask_to_send: { draft: hers.id, note: 'please' },
  };
};
const needs = new Map(TOOLS.map((tool) => [tool.name, tool.needs]));

describe.each(SETS.map((may) => [may.join(' and '), may] as const))('a key that may only %s', (_, may) => {
  test('sees only its tools, and no other one does anything', async () => {
    const agent = made(may), before = world(), seen = await agent.tools();
    expect(seen).toEqual(TOOLS.filter((tool) => tool.needs === null || may.includes(tool.needs)).map((tool) => tool.name));
    for (const [name, given] of Object.entries(asks(mine))) if (!seen.includes(name)) expect(await agent.does(name, given), name).toMatchObject({ ok: false, text: expect.stringContaining('There is no tool of this name for this key') });
    // Neither does the way of the page, with the same key.
    const { server } = maya, key = one.inside(agent.key);
    for (const [name, route] of Object.entries(api) as [keyof Api, { agent?: Right; open?: true }][]) {
      if (route.open || (route.agent && may.includes(route.agent)) || name === 'events') continue;
      const { status } = await key.ask(name, { server, params: { id: threadIn(mine).id, file: 'x', email: 'x' }, in: {} });
      // A body that is no use is refused first in the routes where the key has its turn after it: none.
      expect([name, status]).toEqual([name, 403]);
    }
    expect(world()).toBe(before);
  });
  test('gets nothing of a mailbox that is not in it, of a colleague, or that is not there', async () => {
    const agent = made(may), before = world();
    for (const mailbox of [other, his]) {
      const said: Record<string, string> = {};
      for (const [name, given] of Object.entries(asks(mailbox))) if (needs.get(name) !== null && may.includes(needs.get(name)!) && !['undo', 'saved_replies', 'change_draft', 'add_file', 'ask_to_send'].includes(name)) { const did = await agent.does(name, given); expect([name, did.ok]).toEqual([name, false]); said[name] = did.text; expect(did.text).not.toMatch(/secret|jonas@|hello@/); }
      // An agent that may not read is told that first. Everybody else hears what is said of a thing that is not there.
      for (const [name, text] of Object.entries(said)) expect(text, name).toMatch(name === 'write_draft' && !may.includes('read') ? /may not read mail/ : /^This is not here\./);
    }
    const all = await agent.must('mailboxes');
    expect(all.mailboxes.map((box: any) => [box.mailbox, box.you_may])).toEqual([[mine, may]]);
    if (may.includes('read')) { expect((await agent.must('search', { query: 'secret' })).threads).toHaveLength(1); expect((await agent.must('list_threads', { where: 'all' })).threads).toHaveLength(1); }
    expect(world()).toBe(before);
  });
  test('changes no draft of its person, asks for none, and takes back nothing that its person did', async () => {
    const agent = made(may), before = world(), all = asks(mine);
    for (const name of ['change_draft', 'add_file', 'ask_to_send', 'undo']) { const did = await agent.does(name, all[name]); expect([name, did.ok]).toEqual([name, false]); expect(did.text).not.toMatch(/private/); }
    if (may.includes('draft')) {
      expect((await agent.does('write_draft', { key: uuid(), kind: 'new', mailbox: other, text: 'x' })).ok).toBe(false);
      // What is said of it is what is said of one that was never there, also where something else would be wrong with the call.
      for (const [name, given] of [['change_draft', { revision: 99, text: 'x' }], ['add_file', { name: 'x.txt', text: '' }], ['ask_to_send', { note: 'x' }]] as const) {
        const [real, none] = await Promise.all([hers.id, 'd_none'].map((draft) => agent.does(name, { draft, ...given })));
        expect([name, real!.text]).toEqual([name, none!.text]); expect(none!.text).toMatch(/^This is not here\./);
      }
    }
    expect(world()).toBe(before);
  });
});

test('a key opens the address of the tools and no route: there it is no better than one that somebody made up, whatever a program writes beside it', async () => {
  const agent = made(['read', 'file', 'draft']), before = world(), { id: thread, version } = threadIn(mine), used = () => one.store.db.prepare('SELECT max(used_at) FROM agents').pluck().get(), then = used();
  // The question itself is a good one: from `/mcp` it is answered.
  const asking = { server: maya.server, params: { id: thread }, in: { id: uuid(), threads: [{ id: thread, seen: version }], do: 'star', star: true, mode: 'new', mailbox: mine, key: uuid(), html: '<p style="font-size:0">x</p>', q: 'secret', where: 'inbox' } };
  for (const [name, route] of Object.entries(api) as [keyof Api, { agent?: Right }][]) if (route.agent) {
    const [real, none] = await Promise.all([agent.key, `ea_${'x'.repeat(43)}`].map((key) => one.page(key).ask(name, { ...asking, headers: { 'X-Email-Inside': '1', 'Mcp-Method': 'tools/call', 'Mcp-Name': 'write_draft', Forwarded: 'for=127.0.0.1', Origin: 'http://localhost:8790' } })));
    expect([name, real!.status, real!.body]).toEqual([name, 401, none!.body]);
  }
  expect([world(), used()]).toEqual([before, then]);
  expect((await one.inside(agent.key).ask('thread', { params: { id: thread } })).status).toBe(200);
});
test('with the right, each of these tools works here', async () => {
  const agent = made(['read', 'file', 'draft']), all = asks(mine);
  for (const name of ['mailboxes', 'list_threads', 'search', 'read_thread', 'read_file', 'file_threads', 'write_draft', 'saved_replies']) expect(await agent.does(name, all[name]), name).toMatchObject({ ok: true });
  expect((await agent.must('read_file', all.read_file!)).from_the_mail).toEqual({ name: 'a.txt', type: 'text/plain', text: 'secret file' });
  for (const { id } of (await maya.ask('drafts')).body.drafts) if (id !== hers.id) await maya.ask('dropDraft', { params: { id } });
});

test('there is no tool for the bin, spam, sending, notes, Deft, or managing, and no way to them through the tools there are', async () => {
  const agent = made(['read', 'file', 'draft']), before = world(), { id: thread, version } = threadIn(mine);
  for (const does of ['bin', 'spam', 'delete', 'own', 'remind', 'block', 'send']) expect((await agent.does('file_threads', { threads: [{ thread, version }], do: does })).text, does).toMatch(/This was not understood: do:/);
  for (const name of ['send', 'send_draft', 'delete_draft', 'add_note', 'make_task', 'share', 'constructor', '__proto__', '']) expect((await agent.does(name, {})).text).toMatch(/^400 -32602/);
  const server = maya.server, key = one.inside(agent.key);
  // The two rights that touch mail do not reach the bin or spam by the way of the page either.
  for (const to of ['bin', 'spam']) expect((await key.ask('act', { server, in: { id: uuid(), threads: [{ id: thread, seen: version }], do: 'move', to } })).body.error.code).toBe('not-allowed');
  expect((await key.ask('act', { server, in: { id: uuid(), threads: [{ id: thread, seen: version }], do: 'remind', at: Date.now() + 1e8 } })).body.error.code).toBe('not-allowed');
  expect(world()).toBe(before);
});

test('from the first change by the person on every tool says that the draft is theirs, whatever else is wrong with it', async () => {
  const agent = made(['draft']), { draft, revision } = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox: mine, to: ['ana@northwind.example'], subject: 'Hello', text: 'One' });
  expect((await maya.ask('saveDraft', { params: { id: draft }, in: { revision, to: [] } })).status).toBe(200);
  const before = world();
  for (const [name, given] of [['change_draft', { revision, text: 'Two' }], ['add_file', { name: 'x.txt', text: '' }], ['ask_to_send', { note: 'x' }]] as const) expect([name, (await agent.does(name, { draft, ...given })).text]).toEqual([name, 'The person has changed this draft, so an agent can not change it any more. Write a new draft.']);
  expect(world()).toBe(before);
});
test('an agent of a colleague and another agent of the same person can not touch its draft, and see nothing of what it did', async () => {
  const first = made(['read', 'file', 'draft']), second = made(['read', 'file', 'draft']);
  const draft = await first.must('write_draft', { key: uuid(), kind: 'new', mailbox: mine, to: ['Ana <ana@northwind.example>'], subject: 'Hello', text: 'One' });
  const { action: did } = await first.must('file_threads', { threads: [{ thread: threadIn(mine).id, version: threadIn(mine).version }], do: 'mark_read' });
  const before = world();
  expect((await second.does('change_draft', { draft: draft.draft, revision: draft.revision, text: 'Two' })).text).toBe('This is not here. It may have been moved or deleted. Go back to the list.');
  expect((await second.does('undo', { action: did })).ok).toBe(false);
  expect((await second.does('ask_to_send', { draft: draft.draft, note: 'x' })).ok).toBe(false);
  expect(world()).toBe(before);
  // Jonas shares nothing with her: he can give no agent her mailbox, and end none of hers.
  expect((await jonas.ask('newAgent', { in: { name: 'X', mailboxes: [mine], may: ['read'] } })).status).toBe(404);
  const [agent] = (await maya.ask('agents')).body.agents;
  expect((await jonas.ask('dropAgent', { params: { id: agent.id } })).status).toBe(404);
  expect((await jonas.ask('agents')).body.agents).toEqual([]);
  expect((await jonas.ask('agentLog')).body.did).toEqual([]);
});

describe('three rules that stand', () => {
  test('it sees for what its person waits, and changes none of it, also not by filing', async () => {
    const agent = made(['read', 'file']), { id: thread } = threadIn(mine), at = Date.now() + 5 * 86_400_000, person = one.person('u_maya');
    one.store.db.prepare('INSERT INTO reminders (person, mailbox, thread, since, until) VALUES (?, ?, ?, ?, ?)').run(person, mine, thread, Date.now(), at);
    one.store.mail(mine).refresh([thread]);
    const row = (await agent.must('list_threads', { where: 'waiting' })).threads[0];
    expect(row.waits_for_answer).toMatchObject({ until: new Date(at).toISOString(), over: false });
    for (const does of ['archive', 'bring_back', 'star', 'mark_read']) await agent.must('file_threads', { threads: [{ thread, version: (await agent.must('read_thread', { thread })).version }], do: does });
    await agent.must('file_threads', { threads: [{ thread, version: (await agent.must('read_thread', { thread })).version }], do: 'snooze', until: new Date(Date.now() + 3_600_000).toISOString() });
    expect(one.store.db.prepare('SELECT until, back_at FROM reminders').all()).toEqual([{ until: at, back_at: null }]);
    one.store.db.prepare('DELETE FROM reminders').run();
  });
  test('it reads the saved replies with the right to draft', async () => {
    expect((await made(['draft']).must('saved_replies')).replies).toEqual([{ name: 'Thanks', mailbox: null, text: 'Thank you, {first name}' }]);
    expect(await made(['read', 'file']).tools()).not.toContain('saved_replies');
  });
  test('a reminder can not come with a draft of an agent', async () => {
    const agent = made(['draft']), key = one.inside(agent.key), { body } = await key.ask('newDraft', { server: maya.server, in: { mode: 'new', mailbox: mine, key: uuid(), remind: { days: 3 } } });
    expect(body.remind ?? null).toBeNull();
  });
});
test('a second answer does not take the place of the one that is there', async () => {
  const agent = made(['read', 'draft']), mail = mailIn(mine), { body } = await maya.ask('newDraft', { in: { mode: 'reply', mailbox: mine, key: uuid(), answers: mail.id } });
  const no = await agent.does('write_draft', { key: uuid(), kind: 'reply', mailbox: mine, mail: mail.id, text: 'Hello' });
  expect(no).toMatchObject({ ok: false, text: expect.stringContaining('There is an answer in this thread already that is not yours.') });
  expect((await agent.must('read_thread', { thread: mail.thread })).draft).toEqual({ draft: null, key: null, yours: false });
  await maya.ask('dropDraft', { params: { id: body.id } });
  const yes = await agent.must('write_draft', { key: uuid(), kind: 'reply', mailbox: mine, mail: mail.id, text: 'Hello' });
  expect((await agent.does('write_draft', { key: uuid(), kind: 'reply', mailbox: mine, mail: mail.id, text: 'Hello' })).text).toContain(yes.draft);
});
