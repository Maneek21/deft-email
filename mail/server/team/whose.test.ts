/** Whose a thread is: given, taken, found, kept and let go, through the whole server, and what somebody hears who may not. */
import { afterEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { Assistant } from '../../test/help/agent.ts';
import type { FakeMail, FakeOptions } from '../providers/fake/index.ts';
import { restore } from '../store/restore.ts';
import { PAUSE } from '../sync/keep.ts';

PAUSE.ms = 20;
let one: Rig;
afterEach(async () => { await one.stop(); });
const AMARA = { name: 'Amara Oduya', email: 'amara@brightwell.example' }, HOUR = 3_600_000;
type Row = { id: string; owner: string | null; subject: string; version: number; places: string[] };

/** Maya shares a mailbox with Jonas, who may answer in it. Hanne is in the workspace and has nothing to do with it. */
async function begin(style: FakeOptions['style'] = 'labels', options: Parameters<typeof rig>[0] = {}) {
  one = await rig(options);
  const maya = await one.signIn('u_maya'), jonas = await one.signIn('u_jonas'), hanne = await one.signIn('u_hanne'), { box, id } = one.connect('u_maya', 'hello@studio.example', { style, now: one.now });
  one.share(id, 'u_jonas', 'reply');
  await one.live(id);
  const file = () => one.store.mail(id);
  const it = {
    maya, jonas, hanne, box, id, file,
    async comes(subject: string, more: FakeMail = {}) { box.deliver({ from: AMARA, subject, at: one.now() - 1000, ...more }); await until(() => it.row(subject), `${subject} did not come`); return it.row(subject)!.id; },
    row: (subject: string) => { const thread = file().db.prepare("SELECT thread FROM messages WHERE head ->> '$.subject' = ? ORDER BY id DESC").pluck().get(subject) as string | undefined; return thread === undefined ? null : file().row(thread); },
    act: async (page: Page, threads: string[], what: object) => (await page.ask('act', { in: { id: crypto.randomUUID(), threads: threads.map((thread) => ({ id: thread, seen: file().row(thread)?.version ?? 1 })), ...what } })),
    give: async (page: Page, threads: string | string[], person: string | null) => (await it.act(page, [threads].flat(), { do: 'own', person })).body,
    list: async (page: Page, where: string, more: object = {}) => { const { body } = await page.ask('threads', { in: { where, ...more } }); return { subjects: (body.threads as Row[] | undefined)?.map((row) => row.subject), total: body.total as number }; },
    names: async (page: Page, where: string) => (await it.list(page, where)).subjects,
    owner: async (page: Page, thread: string) => (await page.ask('thread', { params: { id: thread } })).body.owner,
    find: async (page: Page, q: string) => ((await page.ask('search', { in: { q } })).body.hits as { thread: Row }[]).map((hit) => hit.thread.subject),
    set: async (people: { id: string; may: string }[]) => (await maya.ask('setAccess', { params: { id }, in: { people, from: (await maya.ask('access', { params: { id } })).body.list } })).status,
    async restart(between?: () => void) { await one.restart(between); for (const page of [maya, jonas, hanne]) Object.assign(page, { base: one.running.url }); },
  };
  return it;
}
type It = Awaited<ReturnType<typeof begin>>;
/** What a page has been told since, as text. The mark at the end is for this one alone. */
async function told(page: Page, who: string, after: number): Promise<{ is: string; [name: string]: unknown }[]> {
  const stream = await page.listen(after), mark = `end-${crypto.randomUUID()}`, all: { is: string }[] = [];
  one.deps.events.say({ is: 'mailbox-gone', id: mark }, { person: one.person(who) });
  for (;;) { const next = await stream.next(); if (!next) break; if ((next.event as { id?: string }).id === mark) break; all.push(next.event); }
  await stream.stop();
  return all;
}

describe.each(['labels', 'folders'] as const)('a mailbox with %s', (style) => {
  test('one press gives a thread, both see it, the later press counts, and an undo gives it back to whoever had it', async () => {
    const it = await begin(style), thread = await it.comes('Which paper?'), first = one.deps.events.newest();
    expect(await it.give(it.maya, thread, 'u_jonas')).toMatchObject({ threads: [{ ok: true }], rows: [{ owner: 'u_jonas' }] });
    expect([await it.owner(it.maya, thread), await it.owner(it.jonas, thread)]).toEqual(['u_jonas', 'u_jonas']);
    for (const [page, who] of [[it.maya, 'u_maya'], [it.jonas, 'u_jonas']] as const) expect((await told(page, who, first)).findLast((event) => event.is === 'threads')).toMatchObject({ rows: [{ id: thread, owner: 'u_jonas' }] });
    // Both at the same moment: whoever comes later has the last word, and both hear the same.
    await Promise.all([it.give(it.maya, thread, 'u_maya'), it.give(it.jonas, thread, null)]);
    const last = one.store.mail(it.id).row(thread)!.owner;
    expect([await it.owner(it.maya, thread), await it.owner(it.jonas, thread)]).toEqual([last, last]);
    await it.give(it.maya, thread, 'u_maya');
    const given = await it.give(it.jonas, thread, 'u_jonas');
    expect((await it.jonas.ask('undo', { params: { id: given.id } })).body.rows[0].owner).toBe('u_maya');
    // What somebody has changed since stays.
    const again = await it.give(it.jonas, thread, 'u_jonas');
    await it.give(it.maya, thread, null);
    expect((await it.jonas.ask('undo', { params: { id: again.id } })).body).toMatchObject({ threads: [{ ok: false }], rows: [{ owner: null }] });
  });

  test('it stays while the thread is archived, sleeps, moves, is fetched again and is answered from outside', async () => {
    const it = await begin(style), thread = await it.comes('Which paper?', { messageId: 'a@x.example' });
    await it.give(it.maya, thread, 'u_jonas');
    for (const what of [{ do: 'move', to: 'archive' }, { do: 'move', to: 'inbox' }, { do: 'snooze', until: one.now() + HOUR }, { do: 'move', to: 'spam' }, { do: 'move', to: 'inbox' }, { do: 'move', to: 'archive' }]) { await it.act(it.maya, [thread], what); expect([what, one.store.mail(it.id).row(thread)!.owner]).toEqual([what, 'u_jonas']); }
    await until(() => one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() === 0);
    // It is his wherever it lies, but not in his inbox now.
    expect([await it.names(it.jonas, 'mine'), await it.names(it.jonas, 'mine-elsewhere'), await it.names(it.maya, 'nobody'), await it.find(it.maya, 'with:jonas')]).toEqual([[], ['Which paper?'], [], ['Which paper?']]);
    it.box.deliver({ from: AMARA, subject: 'Re: Which paper?', messageId: 'b@x.example', answers: ['a@x.example'], at: one.now() });
    await until(() => one.store.mail(it.id).row(thread)?.count === 2, 'the answer did not come');
    expect([await it.names(it.jonas, 'mine'), await it.names(it.jonas, 'mine-elsewhere'), await it.names(it.maya, 'nobody')]).toEqual([['Which paper?'], [], []]);
    one.store.emptyMailbox(it.id);
    await one.live(it.id);
    expect([await it.owner(it.maya, thread), await it.names(it.jonas, 'mine')]).toEqual(['u_jonas', ['Which paper?']]);
  });
});

test('the lists and their numbers: what I have in the inbox, what I have elsewhere, and what nobody has', async () => {
  const it = await begin();
  for (const subject of ['One', 'Two', 'Three', 'Four']) await it.comes(subject);
  const [a, b, c] = ['One', 'Two', 'Three'].map((subject) => it.row(subject)!.id) as [string, string, string];
  expect(await it.list(it.maya, 'nobody')).toMatchObject({ total: 4 });
  await it.give(it.maya, [a, b], 'u_jonas'); await it.give(it.jonas, c, 'u_maya');
  await it.act(it.jonas, [b], { do: 'move', to: 'archive' });
  expect([await it.list(it.jonas, 'mine'), await it.list(it.jonas, 'mine-elsewhere'), await it.list(it.maya, 'mine'), await it.list(it.maya, 'nobody'), await it.list(it.jonas, 'nobody')])
    .toEqual([{ subjects: ['One'], total: 1 }, { subjects: ['Two'], total: 1 }, { subjects: ['Three'], total: 1 }, { subjects: ['Four'], total: 1 }, { subjects: ['Four'], total: 1 }]);
  // A mailbox of one's own has nothing in them, however full it is.
  const own = one.connect('u_maya', 'maya@studio.example');
  own.box.deliver({ subject: 'Only mine' });
  await one.live(own.id);
  expect(await it.list(it.maya, 'nobody')).toEqual({ subjects: ['Four'], total: 1 });
  expect(await it.find(it.maya, 'with:nobody')).toEqual(['Four']);
  // By pages, and in one mailbox.
  await it.give(it.maya, [a, b, c], null);
  const page = (await it.maya.ask('threads', { in: { where: 'nobody', limit: 2 } })).body;
  expect([page.threads.length, page.total, (await it.maya.ask('threads', { in: { where: 'nobody', limit: 2, cursor: page.cursor } })).body.threads.length, (await it.list(it.maya, 'nobody', { mailbox: own.id })).total]).toEqual([2, 3, 1, 0]);
});

test('what came back to somebody because nobody has answered is among what they have, at the time it came', async () => {
  const it = await begin(), thread = await it.comes('Quote', { messageId: 'q@x.example', at: one.now() - 3 * HOUR }), answers = one.store.mail(it.id).messages(thread)[0]!.id;
  await it.comes('Later', { at: one.now() - HOUR });
  await it.give(it.maya, [thread, it.row('Later')!.id], 'u_jonas');
  const draft = (await it.jonas.ask('newDraft', { in: { mode: 'reply', mailbox: it.id, thread, answers, to: [AMARA], subject: 'Re: Quote', html: '<p>Here.</p>', key: crypto.randomUUID(), remind: { at: one.now() + HOUR } } })).body;
  await it.jonas.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID() } });
  one.clock.ahead += 11_000; one.deps.inside.emit('outgoing', it.id);
  await until(() => it.box.went.length === 1);
  await it.act(it.jonas, [thread], { do: 'move', to: 'archive' });
  expect(await it.list(it.jonas, 'mine')).toEqual({ subjects: ['Later'], total: 1 });
  one.clock.ahead += 2 * HOUR; one.deps.inside.emit('check', it.id);
  await until(async () => (await it.list(it.jonas, 'mine')).total === 2, 'it did not come back');
  expect([await it.names(it.jonas, 'mine'), await it.names(it.jonas, 'mine-elsewhere'), await it.names(it.maya, 'nobody')]).toEqual([['Quote', 'Later'], [], []]);
});

describe('who may', () => {
  test('whoever may sort gives and takes away, and only somebody who may answer there right now can be given one', async () => {
    const it = await begin(), thread = await it.comes('Which paper?'), her = 'u_hanne';
    // She is in the workspace, and that is not enough. Then she may read, then sort, and only then answer.
    expect((await it.give(it.maya, thread, her)).threads).toEqual([{ id: thread, ok: false, text: 'This person can not open this mailbox. Share it with them first.' }]);
    for (const may of ['read', 'sort'] as const) { one.share(it.id, her, may); expect((await it.give(it.maya, thread, her)).threads[0]).toMatchObject({ ok: false, text: 'This person may not answer in this mailbox. Choose somebody else.' }); }
    // To sort is enough for giving.
    expect((await it.give(it.hanne, thread, 'u_jonas')).rows[0].owner).toBe('u_jonas');
    expect((await it.give(it.hanne, thread, null)).rows[0].owner).toBeNull();
    one.share(it.id, her, 'reply');
    expect((await it.give(it.maya, thread, her)).rows[0].owner).toBe(her);
    one.share(it.id, her, 'read');
    expect((await it.give(it.hanne, thread, null)).error.code).toBe('not-found');
    // Nobody who is not in the workspace, by whatever name.
    for (const name of ['u_nobody', 'u_her']) expect((await it.act(it.maya, [thread], { do: 'own', person: name })).status).toBe(404);
  });

  test('several at once: one in a mailbox where they may not answer stays, and the others go', async () => {
    const it = await begin(), thread = await it.comes('Shared'), own = one.connect('u_maya', 'maya@studio.example');
    own.box.deliver({ subject: 'Only mine' });
    await one.live(own.id);
    const mine = one.store.mail(own.id).list({ list: 'inbox', limit: 1 })[0]!, { body } = await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: thread, seen: it.row('Shared')!.version }, { id: mine.id, seen: mine.version }], do: 'own', person: 'u_jonas' } });
    expect(body.threads.map((row: { ok: boolean }) => row.ok)).toEqual([true, false]);
    expect((await it.jonas.ask('thread', { params: { id: mine.id } })).status).toBe(404);
  });

  test('somebody who may not read the mailbox learns nothing: no name, number, list, search or event', async () => {
    const it = await begin(), first = one.deps.events.newest(), thread = await it.comes('The walrus price');
    await it.give(it.maya, thread, 'u_jonas'); await it.give(it.jonas, thread, 'u_maya'); await it.give(it.maya, thread, null);
    for (const where of ['mine', 'mine-elsewhere', 'nobody']) expect(await it.list(it.hanne, where)).toEqual({ subjects: [], total: 0 });
    for (const q of ['with:jonas', 'with:nobody', 'with:me', '-with:jonas', 'walrus with:nobody']) expect([q, await it.find(it.hanne, q)]).toEqual([q, []]);
    // The same answer as for a thread that is not there, to a press and to a look.
    const no = await it.act(it.hanne, [thread], { do: 'own', person: 'u_hanne' }), never = await it.act(it.hanne, [`${it.id}.none`], { do: 'own', person: 'u_hanne' });
    expect([no.status, no.body]).toEqual([404, never.body]);
    expect((await it.hanne.ask('threads', { in: { where: 'nobody', mailbox: it.id } })).status).toBe(404);
    expect(JSON.stringify([await told(it.hanne, 'u_hanne', first), (await it.hanne.ask('me')).body])).not.toMatch(/walrus|Jonas|given|hello@/);
    expect(one.store.mail(it.id).row(thread)!.owner).toBeNull();
  });

  test('a guest sees that somebody has it, and by name only those whom Deft shows them', async () => {
    const it = await begin(), gil = await one.signIn('u_gil'), thread = await it.comes('Which paper?');
    one.share(it.id, 'u_gil', 'reply');
    const first = one.deps.events.newest();
    await it.give(it.maya, thread, 'u_jonas');
    const people = async (page: Page) => (await page.ask('me')).body.mailboxes.find((box: { id: string }) => box.id === it.id).people.map((one: { id: string }) => one.id);
    expect([await it.owner(gil, thread), await it.find(gil, 'with:jonas'), await people(gil)]).toEqual(['somebody', [], ['u_gil']]);
    expect(JSON.stringify(await told(gil, 'u_gil', first))).not.toMatch(/u_jonas|Jonas/);
    // Neither is he told who has given him something.
    const later = one.deps.events.newest();
    await it.give(it.maya, thread, 'u_gil');
    expect((await told(gil, 'u_gil', later)).filter((event) => event.is === 'given')).toEqual([{ is: 'given', by: 'somebody', threads: [thread] }]);
    // He may take it and let it go, and a name that he guesses is one that nobody has.
    expect((await it.give(gil, thread, null)).rows[0].owner).toBeNull();
    expect((await it.act(gil, [thread], { do: 'own', person: 'u_jonas' })).status).toBe(404);
    await it.give(it.maya, thread, 'u_jonas');
    one.deft.met.push({ guest: 'u_gil', with: 'u_jonas' });
    await gil.ask('places');
    expect([await it.owner(gil, thread), await it.find(gil, 'with:jonas')]).toEqual(['u_jonas', ['Which paper?']]);
  });

  test('an assistant sees who has it, finds it by that, and can not change it', async () => {
    const it = await begin(), thread = await it.comes('Which paper?'), { key } = one.agent('u_maya', ['read', 'file', 'draft'], [it.id]), agent = new Assistant(one.running.url, key);
    const has = async () => [(await agent.must('list_threads', {})).threads[0].who_has_it, (await agent.must('read_thread', { thread })).who_has_it];
    expect(await has()).toEqual([null, null]);
    await it.give(it.maya, thread, 'u_jonas');
    expect([await has(), (await agent.must('search', { query: 'with:jonas' })).threads.length, (await agent.must('search', { query: 'with:nobody' })).threads.length]).toEqual([[expect.stringMatching(/^Jonas/), expect.stringMatching(/^Jonas/)], 1, 0]);
    await it.give(it.maya, thread, 'u_maya');
    expect(await has()).toEqual(['me', 'me']);
    const inside = one.inside(key, it.maya.server);
    expect((await it.act(inside, [thread], { do: 'own', person: null })).status).toBe(403);
    expect((await agent.does('file_threads', { threads: [{ thread, version: it.row('Which paper?')!.version }], do: 'own' })).ok).toBe(false);
    expect(one.store.mail(it.id).row(thread)!.owner).toBe('u_maya');
  });
});

describe('who uses the mailbox', () => {
  test('stands with it for everybody who may read it, those first whom one gave something to last', async () => {
    const it = await begin(), thread = await it.comes('Which paper?');
    one.share(it.id, 'u_hanne', 'read');
    const people = async (page: Page) => (await page.ask('me')).body.mailboxes.find((box: { id: string }) => box.id === it.id).people.map((person: { id: string; may: string }) => `${person.id} ${person.may}`);
    expect(await people(it.maya)).toEqual(['u_hanne read', 'u_jonas reply', 'u_maya manage']);
    await it.give(it.maya, thread, 'u_jonas');
    expect([await people(it.maya), await people(it.hanne)]).toEqual([['u_jonas reply', 'u_hanne read', 'u_maya manage'], ['u_hanne read', 'u_jonas reply', 'u_maya manage']]);
    // Their other pages have the new order at once, and nobody else hears of it.
    const before = one.deps.events.newest();
    await it.give(it.maya, thread, null); await it.give(it.maya, thread, 'u_maya');
    expect((await told(it.maya, 'u_maya', before)).findLast((event) => event.is === 'mailbox')).toMatchObject({ mailbox: { people: [{ id: 'u_maya' }, { id: 'u_jonas' }, { id: 'u_hanne' }] } });
    expect((await told(it.hanne, 'u_hanne', before)).filter((event) => event.is === 'mailbox')).toEqual([]);
    // Each page hears it when the list changes, and a mailbox of one person has nobody in it.
    const first = one.deps.events.newest();
    await it.set([{ id: 'u_jonas', may: 'manage' }]);
    expect((await told(it.jonas, 'u_jonas', first)).findLast((event) => event.is === 'mailbox')).toMatchObject({ mailbox: { people: [{ id: 'u_jonas', may: 'manage' }, { id: 'u_maya' }] } });
    await it.set([]);
    expect((await it.maya.ask('me')).body.mailboxes[0]).toMatchObject({ shared: false });
    expect((await it.maya.ask('me')).body.mailboxes[0].people).toBeUndefined();
  });

  test('who is taken out, or may not answer any more, has nothing: it is nobody’s, and everybody hears it at once', async () => {
    const it = await begin(), a = await it.comes('One'), b = await it.comes('Two');
    one.share(it.id, 'u_hanne', 'reply');
    await it.give(it.maya, a, 'u_jonas'); await it.give(it.maya, b, 'u_hanne');
    const first = one.deps.events.newest();
    await it.set([{ id: 'u_hanne', may: 'reply' }]);
    expect([await it.names(it.maya, 'nobody'), await it.owner(it.maya, a), await it.owner(it.maya, b)]).toEqual([['One'], null, 'u_hanne']);
    expect((await told(it.hanne, 'u_hanne', first)).find((event) => event.is === 'threads')).toMatchObject({ rows: [{ id: a, owner: null }] });
    await it.set([{ id: 'u_hanne', may: 'sort' }]);
    expect((await it.list(it.maya, 'nobody')).total).toBe(2);
    // An undo does not give it back to somebody who may not have it.
    await it.set([{ id: 'u_hanne', may: 'reply' }]);
    await it.give(it.maya, a, 'u_hanne');
    const taken = await it.give(it.maya, a, 'u_maya');
    one.share(it.id, 'u_hanne', 'read');
    expect((await it.maya.ask('undo', { params: { id: taken.id } })).body.rows[0].owner).toBeNull();
  });

  test('who leaves the workspace has nothing, whether they were ever here or not', async () => {
    const it = await begin(), a = await it.comes('One'), b = await it.comes('Two');
    // One of them was never signed in to Email. Deft lists them all the same.
    const hers = one.store.db.prepare("SELECT person FROM people WHERE standing = 'known' AND listed_at IS NOT NULL AND workspace = (SELECT workspace FROM people WHERE person = 'u_maya')").pluck().get() as string | undefined;
    await it.give(it.maya, a, 'u_jonas');
    if (hers) { one.share(it.id, hers, 'reply'); expect((await it.give(it.maya, b, hers)).rows[0].owner).toBe(hers); }
    one.deft.remove('u_jonas'); if (hers) one.deft.remove(hers);
    // The next time that Deft says who is in the workspace.
    one.clock.ahead += 2 * HOUR;
    await one.signIn('u_maya', one.page());
    await until(async () => (await it.list(it.maya, 'nobody')).total === 2, 'somebody who has left still has a thread');
    expect((await it.give(it.maya, a, 'u_jonas')).error?.code).toBe('not-found');
  });

  test('a backup that is set back asks Deft first: who has left since has nothing, before anybody sees a page', async () => {
    const it = await begin(), a = await it.comes('One'), b = await it.comes('Two');
    await it.give(it.maya, a, 'u_jonas'); await it.give(it.maya, b, 'u_hanne');
    one.share(it.id, 'u_hanne', 'reply'); await it.give(it.maya, b, 'u_hanne');
    const copy = `${one.config.data}/../copy.backup`;
    one.store.db.prepare('VACUUM INTO ?').run(copy);
    one.deft.remove('u_jonas');
    await it.restart(() => { restore(one.config, copy, () => {}); });
    const maya = await one.signIn('u_maya', one.page());
    await one.live(it.id);
    expect([await it.owner(maya, a), await it.owner(maya, b), await it.names(maya, 'nobody')]).toEqual([null, 'u_hanne', ['One']]);
  });
});

test('two threads that turn out to be one keep the one who got theirs later', async () => {
  for (const [first, second] of [['u_jonas', 'u_maya'], ['u_maya', 'u_jonas']] as const) {
    if (one) await one.stop().catch(() => {});
    const it = await begin('folders'), a = await it.comes('Part one', { messageId: 'one@x.example' }), b = await it.comes('Part two', { messageId: 'three@x.example', answers: ['two@x.example'] });
    await it.give(it.maya, b, first); one.clock.ahead += 1000; await it.give(it.maya, a, second);
    // The mail between the two was missing.
    it.box.deliver({ from: AMARA, subject: 'The one between', messageId: 'two@x.example', answers: ['one@x.example'], at: one.now() });
    await until(() => it.row('Part one')!.id === it.row('Part two')!.id, 'they are still two');
    expect([it.row('Part one')!.owner, one.store.db.prepare('SELECT count(*) FROM owners').pluck().get()]).toEqual([second, 1]);
  }
});
