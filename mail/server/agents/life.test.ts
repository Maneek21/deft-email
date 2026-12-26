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
  test('a key that ends with its mailbox takes no other one along, also when no page of its person was open for a month', async () => {
    const { box: team, id: shared } = one.connect('u_jonas', 'hello@studio.example');
    team.deliver({ subject: 'For all', text: 'team words' }); await one.live(shared); one.share(shared, 'u_maya', 'manage');
    const { agent: only } = await make(maya, ['read'], [shared]), { agent: other } = await make(maya, ['read'], [mailbox]);
    // It ran out by itself: nobody has signed out.
    one.store.db.prepare('UPDATE sessions SET until = 1 WHERE person = ?').run(one.person('u_maya'));
    const { list } = (await jonas.ask('access', { params: { id: shared } })).body;
    expect((await jonas.ask('setAccess', { params: { id: shared }, in: { people: [], from: list } })).status).toBe(200);
    expect([await works(only), await works(other)]).toEqual([false, true]);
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
    expect((await log()).did.map((it) => [it.agent, it.what, it.thread])).toEqual([['Codex', 'ask', null], ['Codex', 'change-draft', null], ['Codex', 'draft', null], ['Codex', 'star', thread], ['Codex', 'search', null], ['Codex', 'list', null], ['Codex', 'read', thread]]);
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
  test('the same press twice stands there once', async () => {
    const { agent } = await make(maya, ['read', 'file', 'draft']), [{ thread, version }] = (await agent.must('list_threads')).threads, key = uuid(), draft = uuid();
    for (let i = 0; i < 2; i++) { await agent.must('file_threads', { threads: [{ thread, version }], do: 'archive', key }); await agent.must('write_draft', { key: draft, kind: 'new', mailbox, text: 'x' }); }
    expect((await log()).did.map((it) => it.what)).toEqual(['draft', 'archive', 'list']);
  });
  test('a key that did one thing does no other, and nothing is written down that was not done', async () => {
    const { agent } = await make(maya, ['read', 'file']), [{ thread, version }] = (await agent.must('list_threads')).threads, key = uuid(), given = { threads: [{ thread, version }], key };
    await agent.must('file_threads', { ...given, do: 'archive' });
    expect(await agent.does('file_threads', { ...given, do: 'star' })).toMatchObject({ ok: false, text: 'Something else was done with this key already. Make a new key for each thing.' });
    expect([(await log()).did.map((it) => it.what), one.store.mail(mailbox).row(thread)!.starred]).toEqual([['archive', 'list'], false]);
    // Nor for another one of the same person.
    const { agent: other } = await make(maya, ['read', 'file']);
    for (const does of ['archive', 'star']) expect((await other.does('file_threads', { ...given, do: does })).text).toContain('Something else was done with this key already.');
    // The same thing once more is answered as before.
    expect((await agent.must('file_threads', { ...given, do: 'archive' })).action).toBe(key);
    // After a month nobody knows what it did, and still it does nothing more.
    one.store.db.prepare('DELETE FROM actions WHERE id = ?').run(key);
    for (const who of [agent, other]) for (const does of ['archive', 'star']) expect(await who.does('file_threads', { ...given, do: does })).toMatchObject({ ok: false, text: 'This key was used before. Make a new key for each thing.' });
    expect([(await log()).did.map((it) => it.what), one.store.mail(mailbox).row(thread)!.starred]).toEqual([['archive', 'list'], false]);
  });
  test('an answer beside the one of the person, and an undo that comes too late or finds something else there, stand there too', async () => {
    const { agent } = await make(maya, ['read', 'file', 'draft']), [{ thread, version }] = (await agent.must('list_threads')).threads, file = one.store.mail(mailbox), mail = file.messages(thread)[0]!.id;
    const refused = async () => (await log()).did.filter((it) => it.tried).map((it) => `${it.tried.tool} ${it.tried.why}`), files = async (what: object) => (await agent.must('file_threads', { threads: [{ thread, version: file.row(thread)!.version }], ...what })).action as string;
    // One of its own is nothing that was refused.
    const reply = () => agent.does('write_draft', { key: uuid(), kind: 'reply', mailbox, mail, text: 'x' }), { draft } = await agent.must('write_draft', { key: uuid(), kind: 'reply', mailbox, mail, text: 'x' });
    expect([(await reply()).text, await refused()]).toEqual([expect.stringContaining(draft), []]);
    // As soon as the person has changed it, it is theirs.
    await maya.ask('saveDraft', { params: { id: draft }, in: { revision: 1, html: '<div>Mine</div>' } });
    expect([(await reply()).text, await refused()]).toEqual([expect.not.stringContaining(draft), ['write_draft theirs']]);
    await maya.ask('dropDraft', { params: { id: draft } });
    await maya.ask('newDraft', { in: { mode: 'reply', mailbox, key: uuid(), answers: mail } });
    expect([(await reply()).ok, await refused()]).toEqual([false, ['write_draft theirs']]);
    const action = await files({ do: 'archive' });
    await maya.ask('act', { in: { id: uuid(), threads: [{ id: thread, seen: version + 100 }], do: 'move', to: 'bin' } });
    expect((await agent.must('undo', { action })).threads).toMatchObject([{ done: false }]);
    expect(await refused()).toEqual(['undo stays', 'write_draft theirs']);
    const late = await files({ do: 'star' });
    one.clock.ahead += 2 * HOUR;
    expect((await agent.does('undo', { action: late })).text).toContain('This can not be undone any more.');
    expect(await refused()).toEqual(['undo stays', 'undo stays', 'write_draft theirs']);
  });
  test('what was refused stands there once for each tool, reason and hour, and says of nothing what it was', async () => {
    one.clock.ahead += HOUR - one.now() % HOUR + 1000;
    const { box: his, id: other } = one.connect('u_jonas', 'jonas@studio.example');
    his.deliver({ subject: 'Only for Jonas', text: 'x' }); await one.live(other);
    const theirs = one.store.mail(other).list({ list: 'inbox', limit: 1 })[0]!, { agent } = await make(maya, ['read', 'file', 'draft'], [mailbox], 'Codex'), { agent: reader } = await make(maya, ['read'], [mailbox], 'Reader');
    const said = async () => (await log()).did.map((it) => [it.agent, it.what, it.tried && [it.tried.tool, it.tried.why].join(' ')]);
    // A thread of somebody else and one that was never there are the same.
    for (const thread of [theirs.id, `${mailbox}.tnowhere`, theirs.id]) expect((await agent.does('read_thread', { thread })).ok).toBe(false);
    await agent.does('list_threads', { mailbox: other });
    await agent.does('undo', { action: uuid() });
    // A tool that this key has no right to, and one that nobody has.
    expect((await reader.does('write_draft', { key: uuid(), kind: 'new', mailbox, text: 'x' })).text).toMatch(/There is no tool of this name for this key/);
    await reader.does('send_mail', { to: 'Only for Jonas' });
    expect(await said()).toEqual([['Reader', 'refused', 'write_draft right'], ['Codex', 'refused', 'undo closed'], ['Codex', 'refused', 'list_threads closed'], ['Codex', 'refused', 'read_thread closed']]);
    // A draft that is the person's by now, and threads of which some could not be sorted.
    const { draft, revision } = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox, text: 'x' });
    await maya.ask('saveDraft', { params: { id: draft }, in: { revision, subject: 'Mine' } });
    await agent.does('change_draft', { draft, revision, text: 'y' });
    const own = one.store.mail(mailbox).list({ list: 'inbox', limit: 1 })[0]!;
    expect((await agent.must('file_threads', { threads: [{ thread: own.id, version: own.version }, { thread: theirs.id, version: 1 }], do: 'star' })).threads.map((it: any) => it.done)).toEqual([true, false]);
    expect((await said()).slice(0, 4)).toEqual([['Codex', 'refused', 'file_threads closed'], ['Codex', 'star', null], ['Codex', 'refused', 'change_draft theirs'], ['Codex', 'draft', null]]);
    // Nothing else about any of them, for the person and in the file.
    const { did } = await log(), refused = did.filter((it) => it.what === 'refused');
    for (const it of refused) expect(it).toMatchObject({ thread: null, subject: null, draft: null, action: null });
    expect(JSON.stringify(one.store.db.prepare("SELECT * FROM agent_log WHERE what LIKE 'refused%'").all())).not.toMatch(new RegExp(`${other}|tnowhere|${draft}|Jonas`));
    // What was put wrongly is no refusal, and in the next hour it is said anew.
    await agent.does('list_threads', { limit: 9999 }); await agent.does('search', {});
    expect((await log()).did).toHaveLength(did.length);
    one.clock.ahead += HOUR;
    await agent.does('read_thread', { thread: theirs.id });
    expect((await said())[0]).toEqual(['Codex', 'refused', 'read_thread closed']);
    expect((await log()).did).toHaveLength(did.length + 1);
  });
  test('the newest stands first, also when an old line got a new time, over both pages', async () => {
    one.clock.ahead += HOUR - one.now() % HOUR + 1000;
    const { agent } = await make(maya, ['read', 'file']), [{ thread }] = (await agent.must('list_threads')).threads;
    for (let i = 0; i < 55; i++) { one.clock.ahead += 1000; await agent.must('file_threads', { threads: [{ thread, version: 9e15 }], do: i % 2 ? 'star' : 'unstar' }); }
    one.clock.ahead += 1000;
    await agent.must('list_threads');
    const first = await log(), next = await log(maya, first.cursor!), all = [...first.did, ...next.did];
    expect([first.did.length, first.did[0].what, all.length, new Set(all.map((it) => it.id)).size]).toEqual([50, 'list', 56, 56]);
    expect(all.map((it) => it.at)).toEqual(all.map((it) => it.at).sort((a, b) => b - a));
  });
  test('a draft to open and an undo stand there only while they work', async () => {
    const { box: team, id: shared } = one.connect('u_jonas', 'hello@studio.example');
    team.deliver({ subject: 'For all', text: 'team words' }); await one.live(shared); one.share(shared, 'u_maya', 'manage');
    const { agent } = await make(maya, ['read', 'file', 'draft'], [mailbox, shared]), row = one.store.mail(shared).list({ list: 'inbox', limit: 1 })[0]!, both = async () => { const { did } = await log(); return [did.find((it) => it.what === 'draft').draft, did.find((it) => it.what === 'archive').action?.id ?? null]; };
    const { draft } = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox: shared, text: 'x' }), { action } = await agent.must('file_threads', { threads: [{ thread: row.id, version: row.version }], do: 'archive' });
    expect(await both()).toEqual([draft, action]);
    // To read is not enough for either.
    one.share(shared, 'u_maya', 'read');
    expect(await both()).toEqual([null, null]);
    expect([(await maya.ask('undo', { params: { id: action } })).status]).toEqual([404]);
    one.store.db.prepare('DELETE FROM access').run();
    expect(await both()).toEqual([null, null]);
  });
  test('one press on many threads says how many they are, on whichever page a part of it stands', async () => {
    for (let i = 0; i < 59; i++) box.deliver({ subject: `Letter ${i}`, text: 'x' });
    one.deps.inside.emit('check', mailbox);
    await expect.poll(() => one.store.mail(mailbox).list({ list: 'inbox', limit: 100 }).length).toBe(60);
    const { agent } = await make(maya, ['file']), rows = one.store.mail(mailbox).list({ list: 'inbox', limit: 100 });
    const { action } = await agent.must('file_threads', { threads: rows.map((it) => ({ thread: it.id, version: it.version })), do: 'archive' }), first = await log(), next = await log(maya, first.cursor!);
    expect([first.did.length, next.did.length]).toEqual([50, 10]);
    expect(new Set([...first.did, ...next.did].map((it) => `${it.action.id} ${it.action.threads}`))).toEqual(new Set([`${action} 60`]));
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
