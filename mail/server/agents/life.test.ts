/** The life of a key: who makes it, what it opens, when it ends, and what is written down of what was done with it. */
import { randomUUID as uuid } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { Assistant } from '../../test/help/agent.ts';
import { rig, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeMailbox } from '../providers/fake/index.ts';
import { AGENTS } from './index.ts';
import { KEPT } from './log.ts';

let one: Rig, maya: Page, jonas: Page, box: FakeMailbox, mailbox: string;
const HOUR = 3_600_000, DAY = 24 * HOUR;
beforeEach(async () => { one = await rig(); maya = await one.signIn('u_maya'); jonas = await one.signIn('u_jonas'); ({ box, id: mailbox } = one.connect('u_maya', 'maya@studio.example')); box.deliver({ subject: 'Paper', text: 'secret words' }); await one.live(mailbox); });
afterEach(async () => { await one.stop(); });
const make = async (page: Page, may = ['read'], mailboxes = [mailbox], name = 'Helper') => { const { status, body } = await page.ask('newAgent', { in: { name, mailboxes, may } }); return { status, body, agent: new Assistant(one.running.url, body.key ?? null) }; };
const log = async (page = maya, cursor?: string) => (await page.ask('agentLog', { in: cursor ? { cursor } : {} })).body as { did: any[]; cursor: string | null };
const works = async (agent: Assistant) => (await agent.say('tools/list')).status === 200;
const setAccess = async (id: string, people: { id: string; may: string }[]) => { const { list } = (await maya.ask('access', { params: { id } })).body; expect((await maya.ask('setAccess', { params: { id }, in: { people, from: list } })).status).toBe(200); };

describe('making one', () => {
  test('the key is said once, with the address, and nothing else holds it', async () => {
    const { body } = await make(maya, ['draft', 'read', 'read'], [mailbox, mailbox], '  Claude   Code ');
    expect(body).toMatchObject({ key: expect.stringMatching(/^ea_[\w-]{43}$/), address: 'http://localhost:8790/mcp', agent: { name: 'Claude Code', mailboxes: [mailbox], may: ['read', 'draft'], usedAt: null } });
    const { agents } = (await maya.ask('agents')).body;
    expect(agents).toEqual([body.agent]);
    const file = JSON.stringify(['agents', 'agent_mailboxes', 'agent_log', 'events', 'meta'].map((table) => one.store.db.prepare(`SELECT * FROM ${table}`).all()));
    expect([JSON.stringify(agents), file, one.lines.join()].some((text) => text.includes(body.key) || text.includes(body.key.slice(3)))).toBe(false);
    await new Assistant(one.running.url, body.key).say('tools/list');
    expect((await maya.ask('agents')).body.agents[0].usedAt).toBeGreaterThan(0);
  });
  test('only for mailboxes one manages, with a name and a right, and not without end', async () => {
    one.share(mailbox, 'u_jonas', 'reply');
    expect((await make(jonas)).status).toBe(404);
    expect((await make(maya, ['read'], [])).body.error.code).toBe('no-mailbox');
    expect((await make(maya, [])).body.error.code).toBe('no-right');
    expect([(await make(maya, ['read'], [mailbox], '   ')).body.error.code, (await make(maya, ['read'], [mailbox], 'x'.repeat(61))).body.error.code]).toEqual(['no-name', 'no-name']);
    for (let i = 0; i < AGENTS; i++) one.agent('u_maya', ['read'], [mailbox]);
    expect((await make(maya)).body.error.code).toBe('many-agents');
    expect(one.store.db.prepare('SELECT count(*) FROM agents').pluck().get()).toBe(AGENTS);
  });
});

describe('it ends', () => {
  test('when its person ends it, at once and also in the middle of its work', async () => {
    const { body, agent } = await make(maya), { agent: other } = await make(maya);
    let end = async () => { end = async () => {}; await maya.ask('dropAgent', { params: { id: body.agent.id } }); };
    // Between the question and the answer: the words are read already.
    const { store } = one.deps, labels = store.labels.bind(store);
    store.labels = (id) => { void end(); one.store.db.prepare('UPDATE agents SET ended_at = 1 WHERE id = ?').run(body.agent.id); return labels(id); };
    const did = await agent.does('list_threads');
    store.labels = labels;
    expect([did.ok, did.text]).toEqual([false, 'You are not signed in. Sign in with Deft.']);
    expect([await works(agent), await works(other)]).toEqual([false, true]);
    expect((await maya.ask('agents')).body.agents).toHaveLength(1);
  });
  test('when they sign out everywhere, and not when they sign out on one of two devices', async () => {
    const { agent } = await make(maya), phone = await one.signIn('u_maya', one.page());
    await phone.ask('signOut');
    expect(await works(agent)).toBe(true);
    await maya.ask('signOut');
    expect(await works(agent)).toBe(false);
    // Whoever comes back makes a new one.
    await one.signIn('u_maya', maya);
    expect([await works(agent), (await maya.ask('agents')).body.agents]).toEqual([false, []]);
  });
  test('when they leave the workspace', async () => {
    const { agent } = await make(maya);
    one.deft.remove('u_maya');
    one.clock.ahead += 6 * 60_000;
    expect(await works(agent)).toBe(false);
    expect(one.store.db.prepare('SELECT count(*) FROM agents WHERE ended_at IS NULL').pluck().get()).toBe(0);
  });
  test('after a restore', async () => {
    const { agent } = await make(maya);
    // What store/restore.ts does to the file is tested there. Here: a key that it has ended opens nothing.
    one.store.db.prepare('UPDATE agents SET ended_at = ? WHERE ended_at IS NULL').run(one.now());
    expect(await works(agent)).toBe(false);
  });
  test('a mailbox that they lose is gone from it at once, and does not come back with them. A key without a mailbox is over', async () => {
    const { box: team, id: shared } = one.connect('u_jonas', 'hello@studio.example');
    team.deliver({ subject: 'For all', text: 'team words' });
    await one.live(shared);
    one.share(shared, 'u_maya', 'manage');
    const { agent } = await make(maya, ['read'], [mailbox, shared]), { agent: only } = await make(maya, ['read'], [shared]), sees = async () => (await agent.must('mailboxes')).mailboxes.map((it: any) => it.mailbox).sort();
    expect(await sees()).toEqual([mailbox, shared].sort());
    const thread = (await agent.must('search', { query: 'team' })).threads[0].thread, read = async () => { const { thread, subject } = (await log()).did.find((it) => it.what === 'read')!; return [thread, subject]; };
    await agent.must('read_thread', { thread });
    expect(await read()).toEqual([thread, 'For all']);
    const { list } = (await jonas.ask('access', { params: { id: shared } })).body;
    expect((await jonas.ask('setAccess', { params: { id: shared }, in: { people: [], from: list } })).status).toBe(200);
    expect(await sees()).toEqual([mailbox]);
    expect((await agent.does('read_thread', { thread })).text).toMatch(/^This is not here/);
    expect(await works(only)).toBe(false);
    // That it read something stays written down. What it was they may not see any more.
    expect(await read()).toEqual([null, null]);
    one.share(shared, 'u_maya', 'manage');
    expect(await sees()).toEqual([mailbox]);
  });
  test('when its mailbox is disconnected', async () => {
    const { agent } = await make(maya);
    expect((await maya.ask('removeMailbox', { params: { id: mailbox }, in: { sure: 'yes' } })).status).toBe(200);
    expect(await works(agent)).toBe(false);
  });
  test('it waits while its person has to sign in at Deft again, and says so', async () => {
    const { agent } = await make(maya);
    one.store.db.prepare("UPDATE people SET standing = 'signed-out' WHERE person = 'u_maya'").run();
    const did = await agent.does('list_threads');
    expect([did.ok, did.text]).toEqual([false, 'Your sign-in at Deft has ended. Reading, new mail and scheduled mail wait until you sign in again. Sign in with Deft again. Nothing is lost.']);
    expect((await agent.say('tools/list')).status).toBe(401);
  });
});

describe('what it did is written down', () => {
  test('reading once for a thread and an hour, everything else each time, and no word of a mail', async () => {
    const { agent } = await make(maya, ['read', 'file', 'draft'], [mailbox], 'Codex');
    // The start of an hour, so that no hour ends in the middle of this.
    one.clock.ahead += HOUR - one.now() % HOUR + 1000;
    const [{ thread, version }] = (await agent.must('list_threads')).threads;
    for (let i = 0; i < 3; i++) { await agent.must('read_thread', { thread }); await agent.must('list_threads'); await agent.must('search', { query: 'secret' }); }
    const { action } = await agent.must('file_threads', { threads: [{ thread, version }], do: 'star', key: uuid() });
    const draft = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox, to: ['a@b.example'], subject: 'My own secret words', text: 'secret words' });
    await agent.must('change_draft', { draft: draft.draft, revision: draft.revision, text: 'more secret words' });
    await agent.must('ask_to_send', { draft: draft.draft, note: 'secret words' });
    expect((await log()).did.map((it) => [it.agent, it.what, it.thread])).toEqual([['Codex', 'ask', null], ['Codex', 'change-draft', null], ['Codex', 'draft', null], ['Codex', 'star', thread], ['Codex', 'search', null], ['Codex', 'read', thread], ['Codex', 'list', null]]);
    expect((await log()).did[3]).toMatchObject({ subject: 'Paper', action: { id: action, undone: false } });
    expect((await log()).did[2]).toMatchObject({ draft: draft.draft, action: null });
    expect(JSON.stringify(one.store.db.prepare('SELECT * FROM agent_log').all())).not.toMatch(/secret|Paper|b\.example/);
    one.clock.ahead += HOUR;
    await agent.must('read_thread', { thread });
    expect((await log()).did.filter((it) => it.what === 'read')).toHaveLength(2);
    // The person takes back what it did.
    expect((await maya.ask('undo', { params: { id: action } })).status).toBe(409);
    const again = await agent.must('file_threads', { threads: [{ thread, version: (await agent.must('read_thread', { thread })).version }], do: 'archive' });
    expect((await maya.ask('undo', { params: { id: again.action } })).status).toBe(200);
    expect((await log()).did[0]).toMatchObject({ what: 'archive', action: { id: again.action, undone: true } });
  });
  test('the same press twice stands there once, and what was refused not at all', async () => {
    const { agent } = await make(maya, ['read', 'file', 'draft']), [{ thread, version }] = (await agent.must('list_threads')).threads, key = uuid(), draft = uuid();
    for (let i = 0; i < 2; i++) { await agent.must('file_threads', { threads: [{ thread, version }], do: 'archive', key }); await agent.must('write_draft', { key: draft, kind: 'new', mailbox, text: 'x' }); }
    await agent.does('file_threads', { threads: [{ thread: `${mailbox}.tnowhere`, version }], do: 'archive' });
    await agent.does('undo', { action: uuid() });
    expect((await log()).did.map((it) => it.what)).toEqual(['draft', 'archive', 'list']);
  });
  test('new is what came since the thread was read the last time, also when it was long ago', async () => {
    const { agent } = await make(maya), [{ thread }] = (await agent.must('list_threads')).threads, news = async () => (await agent.must('read_thread', { thread })).mails_newest_first.map((it: any) => [it.from_the_mail.text, it.new]);
    expect(await news()).toEqual([['secret words', true]]);
    expect(await news()).toEqual([['secret words', false]]);
    const [root] = box.mails();
    one.clock.ahead += 2 * DAY;
    box.deliver({ subject: 'Re: Paper', text: 'later', answers: [root!.messageId!], at: one.now() });
    one.deps.inside.emit('check', mailbox);
    await expect.poll(() => one.store.mail(mailbox).messages(thread).length).toBe(2);
    expect(await news()).toEqual([['later', true], ['secret words', false]]);
    expect(await news()).toEqual([['later', false], ['secret words', false]]);
  });
  test('page by page, and only to the person whose agents they are', async () => {
    const { agent } = await make(maya, ['file']);
    one.share(mailbox, 'u_jonas', 'manage');
    const thread = one.store.mail(mailbox).list({ list: 'inbox', limit: 1 })[0]!.id;
    for (let i = 0; i < 60; i++) await agent.must('file_threads', { threads: [{ thread, version: 9e15 }], do: i % 2 ? 'star' : 'unstar' });
    const first = await log(), next = await log(maya, first.cursor!);
    expect([first.did.length, next.did.length, next.cursor, new Set([...first.did, ...next.did].map((it) => it.id)).size]).toEqual([50, 10, null, 60]);
    expect((await log(jonas)).did).toEqual([]);
    expect((await one.inside(agent.key).ask('agentLog')).status).toBe(403);
  });
  test('what is older than ninety days is thrown away, with agents that ended before', async () => {
    const { agent, body } = await make(maya);
    await agent.must('list_threads');
    await maya.ask('dropAgent', { params: { id: body.agent.id } });
    expect((await log()).did).toHaveLength(1);
    one.clock.ahead += KEPT + DAY;
    await one.signIn('u_maya', maya);
    expect((await log()).did).toEqual([]);
    await one.restart();
    expect(['agent_log', 'agents', 'agent_mailboxes'].map((table) => one.store.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get())).toEqual([0, 0, 0]);
  });
});
