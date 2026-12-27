/** Private notes, the list of who may do what, and who is writing: through the whole server. */
import { afterEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeOptions } from '../providers/fake/index.ts';
import { isWriting, start, WRITING } from './index.ts';

let one: Rig;
afterEach(async () => { WRITING.ms = 12_000; await one.stop(); });
type It = Awaited<ReturnType<typeof begin>>;
async function begin(style: FakeOptions['style'] = 'folders') {
  one = await rig();
  const maya = await one.signIn('u_maya'), jonas = await one.signIn('u_jonas'), hanne = await one.signIn('u_hanne'), { box, id } = one.connect('u_maya', 'maya@studio.example', { style });
  box.deliver({ subject: 'Samples', messageId: 'a@x.example', text: 'Which paper?', at: Date.now() - 60_000 });
  await one.live(id);
  const thread = one.store.mail(id).list({ list: 'inbox', limit: 1 })[0]!.id;
  /** As the page sends it: with what it said about the mailbox when the note was written. */
  const note = (page: Page, text: string, more: object = {}) => page.ask('addNote', { params: { id: thread }, in: { key: crypto.randomUUID(), text, mentions: [], shared: one.store.mailbox(id)!.shared, ...more } });
  const notes = async (page: Page) => (await page.ask('notes', { params: { id: thread } })).body.notes;
  /** Changes the list as it stands now, or as it was when `from` was read. */
  const named = async (page: Page) => (await page.ask('access', { params: { id } })).body.list as string, set = async (page: Page, people: object[], from?: string) => page.ask('setAccess', { params: { id }, in: { people, from: from ?? await named(maya) } });
  const list = async (page: Page) => (await page.ask('access', { params: { id } })).body.people?.map((person: { id: string; may: string }) => `${person.id} ${person.may}`);
  return { maya, jonas, hanne, box, id, thread, note, notes, set, list, named };
}
/** What a stream has said so far, up to `enough`. */
async function hears(stream: Awaited<ReturnType<Page['listen']>>, enough: (all: string) => boolean) {
  const said: { is: string }[] = [];
  await until(() => { while (stream.heard.length) said.push(stream.heard.shift()!.event); return enough(JSON.stringify(said)); }, 'it was not said');
  return said;
}

describe('private notes', () => {
  test('are seen by those who may read the mailbox, and by nobody else', async () => {
    const it = await begin(), first = one.deps.events.newest();
    one.share(it.id, 'u_jonas', 'read');
    const mine = (await it.note(it.maya, ' Do not promise Thursday. ')).body;
    expect(mine).toMatchObject({ who: 'u_maya', thread: it.thread, text: 'Do not promise Thursday.', mentions: [] });
    expect((await it.note(it.jonas, 'I ask the mill.', { mentions: ['u_maya', 'u_hanne', 'u_maya'] })).body).toMatchObject({ who: 'u_jonas', mentions: ['u_maya'] });
    for (const page of [it.maya, it.jonas]) expect((await it.notes(page)).map((note: { text: string }) => note.text)).toEqual(['Do not promise Thursday.', 'I ask the mill.']);
    expect(one.store.mail(it.id).row(it.thread)!.notes).toEqual({ '': 2 });
    // Hanne owns the workspace. That gives her no right to anybody's mail.
    for (const answer of [await it.hanne.ask('notes', { params: { id: it.thread } }), await it.note(it.hanne, 'x')]) expect([answer.status, answer.body.error.code]).toEqual([404, 'not-found']);
    const [his, hers] = [await it.jonas.listen(first), await it.hanne.listen(first)];
    expect((await hears(his, (all) => all.includes('I ask the mill.'))).filter((event) => event.is === 'note')).toHaveLength(2);
    one.deps.events.say({ is: 'mailbox-gone', id: 'end' }, { person: one.person('u_hanne') });
    expect(JSON.stringify(await hears(hers, (all) => all.includes('end')))).not.toMatch(/promise|mill|Samples/);
    await his.stop(); await hers.stop();
    // Out of the list again, he sees none of it.
    await it.set(it.maya, []);
    expect((await it.jonas.ask('notes', { params: { id: it.thread } })).status).toBe(404);
  });

  test('what somebody wrote while the mailbox was theirs alone stays their own, also after it was shared', async () => {
    const it = await begin(), before = (await it.note(it.maya, 'He always pays late.')).body, first = one.deps.events.newest();
    expect(before).toMatchObject({ own: true });
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }]);
    expect((await it.note(it.maya, 'He called.')).body).toMatchObject({ own: false });
    const texts = async (page: Page) => (await it.notes(page)).map((note: { text: string; own: boolean }) => [note.text, note.own]), count = async (page: Page) => (await page.ask('thread', { params: { id: it.thread } })).body.notes;
    expect([await texts(it.maya), await texts(it.jonas)]).toEqual([[['He always pays late.', true], ['He called.', false]], [['He called.', false]]]);
    expect([await count(it.maya), await count(it.jonas)]).toEqual([2, 1]);
    const his = await it.jonas.listen(first);
    expect(JSON.stringify(await hears(his, (all) => all.includes('He called.')))).not.toMatch(/pays late/);
    await his.stop();
    // Alone again, what she writes is her own again. What was written for both stays for both.
    await it.set(it.maya, []);
    expect((await it.note(it.maya, 'Only for me.')).body).toMatchObject({ own: true });
    await it.set(it.maya, [{ id: 'u_jonas', may: 'read' }]);
    expect(await texts(it.jonas)).toEqual([['He called.', false]]);
  });

  test('a note that comes later than it was written is for those who could read it in both moments', async () => {
    const it = await begin(), texts = async (page: Page) => (await it.notes(page)).map((note: { text: string; own: boolean }) => [note.text, note.own]), first = one.deps.events.newest();
    // Written without a line under "Only you", and the mailbox is shared before it arrives. And one of a page that does not say how it was.
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }]);
    expect((await it.note(it.maya, 'He always pays late.', { shared: false })).body).toMatchObject({ own: true });
    expect((await it.note(it.maya, 'Nobody can say.', { shared: undefined })).body).toMatchObject({ own: true });
    await it.note(it.maya, 'He called.');
    expect([await texts(it.jonas), (await it.jonas.ask('thread', { params: { id: it.thread } })).body.notes]).toEqual([[['He called.', false]], 1]);
    const his = await it.jonas.listen(first);
    expect(JSON.stringify(await hears(his, (all) => all.includes('He called.')))).not.toMatch(/pays late|Nobody can say/);
    await his.stop();
    // The other way round: written for both, and nobody else is there any more when it arrives. It stays hers when the mailbox is shared again.
    await it.set(it.maya, []);
    expect((await it.note(it.maya, 'For both, too late.', { shared: true })).body).toMatchObject({ own: true });
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }]);
    expect(await texts(it.jonas)).toEqual([['He called.', false]]);
    expect(await texts(it.maya)).toHaveLength(4);
  });

  test('a guest reads the notes, but of the people only those Deft shows them', async () => {
    const it = await begin(), gil = await one.signIn('u_gil');
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }, { id: 'u_gil', may: 'read' }]);
    const first = one.deps.events.newest();
    await it.note(it.jonas, 'Ask Maya and Gil.', { mentions: ['u_maya', 'u_gil'] });
    const [seen] = await it.notes(gil);
    expect(seen).toMatchObject({ who: 'somebody', text: 'Ask Maya and Gil.', mentions: ['u_gil'] });
    const stream = await gil.listen(first), said = (await hears(stream, (all) => all.includes('Ask Maya'))).filter((event) => event.is === 'note');
    expect(said).toEqual([{ is: 'note', note: seen }]);
    await stream.stop();
    // He is not told either that somebody he does not see reads this.
    expect((await it.note(gil, 'Yes.', { mentions: ['u_maya', 'u_hanne'] })).body.mentions).toEqual([]);
    // Deft shows him Jonas now.
    one.deft.met.push({ guest: 'u_gil', with: 'u_jonas' });
    await gil.ask('places');
    expect((await it.notes(gil))[0]).toMatchObject({ who: 'u_jonas', mentions: ['u_gil'] });
  });

  test('the same key writes one, an empty one is not kept, and an agent has no way to them', async () => {
    const it = await begin(), key = crypto.randomUUID();
    const all = await Promise.all([1, 2, 3].map(() => it.note(it.maya, 'Once.', { key })));
    expect(new Set(all.map((answer) => answer.body.id)).size).toBe(1);
    expect((await it.note(it.maya, '   ')).body.error.code).toBe('no-text');
    const agent = one.inside(one.agent('u_maya', ['read', 'file', 'draft'], [it.id]).key);
    agent.server = it.maya.server;
    expect((await agent.ask('thread', { params: { id: it.thread } })).status).toBe(200);
    for (const answer of [await agent.ask('notes', { params: { id: it.thread } }), await it.note(agent, 'x')]) expect(answer.status).toBe(403);
    expect(await it.notes(it.maya)).toHaveLength(1);
  });

  test('a key that is known and another thread is refused like any other press, and gives out nothing', async () => {
    const it = await begin(), key = crypto.randomUUID();
    const other = one.connect('u_maya', 'hello@studio.example');
    other.box.deliver({ subject: 'Another one', text: 'Hello.' });
    await one.live(other.id);
    const at = one.store.mail(other.id).list({ list: 'inbox', limit: 1 })[0]!.id;
    await it.note(it.maya, 'He always pays late.', { key });
    const answer = await it.maya.ask('addNote', { params: { id: at }, in: { key, text: 'Something else.', mentions: [] } });
    expect([answer.status, answer.body.error.code]).toEqual([409, 'other-press']);
    expect(JSON.stringify(answer.body)).not.toMatch(/pays late/);
    expect([(await it.maya.ask('notes', { params: { id: at } })).body.notes, (await it.notes(it.maya)).length]).toEqual([[], 1]);
    // In its own thread it is the same note, as often as it comes.
    expect((await it.note(it.maya, 'He always pays late.', { key })).status).toBe(200);
  });

  test('stay with their thread when the mail is fetched again', async () => {
    const it = await begin();
    await it.note(it.maya, 'Still here.');
    await one.restart(() => {});
    one.store.emptyMailbox(it.id);
    await one.live(it.id);
    const page = one.page(it.maya.session);
    expect((await it.notes(page)).map((note: { text: string }) => note.text)).toEqual(['Still here.']);
    expect(one.store.mail(it.id).row(it.thread)!.notes).toEqual({ [one.person('u_maya')]: 1 });
  });

  /** Words that stand nowhere but in the notes. */
  const SECRET = /walrus|Zimtstern|0815-4711/i, words = ['The walrus price is 0815-4711.', 'Zimtstern <b>walrus</b>\n> walrus'];
  test.each(['labels', 'folders'] as const)('are in no byte that leaves, no draft, no quote, no forward, no download and no list: %s', async (style) => {
    const it = await begin(style), { store } = one, file = store.mail(it.id);
    one.share(it.id, 'u_jonas', 'reply');
    for (const text of words) { await it.note(it.maya, text); await it.note(it.jonas, text); }
    const answers = file.messages(it.thread)[0]!.id, to = [{ name: 'Ines', email: 'ines@northwind.example' }], heard: string[] = [];
    // Everything that anybody is told, but for the notes themselves.
    const ask = async (page: Page, name: Parameters<Page['ask']>[0], asking: Parameters<Page['ask']>[1] = {}) => { const { status, body } = await page.ask(name, asking); heard.push(`${name} ${JSON.stringify(body)}`); expect(status, name).toBe(200); return body; };
    for (const [page, mode, all] of [[it.maya, 'reply', []], [it.maya, 'forward', []], [it.jonas, 'all', [{ name: '', email: 'bea@lanternbooks.example' }]]] as const) {
      const draft = await ask(page, 'newDraft', { in: { mode, mailbox: it.id, thread: it.thread, answers, to, cc: all, subject: mode === 'forward' ? 'Fwd: Samples' : 'Re: Samples', html: '<p>The grey one.</p>', key: crypto.randomUUID() } });
      await ask(page, 'drafts');
      const saved = await ask(page, 'saveDraft', { params: { id: draft.id }, in: { revision: draft.revision, html: '<p>The grey one, please.</p>' } });
      await ask(page, 'send', { params: { id: draft.id }, in: { revision: saved.draft.revision, key: crypto.randomUUID() } });
    }
    one.clock.ahead += 11_000;
    one.deps.inside.emit('outgoing', it.id);
    await until(() => it.box.went.length === 3 && it.box.mails('sent').length === 3, 'the mails did not go');
    await until(() => file.messages(it.thread).length === 4, 'the copies did not come');
    const wires = it.box.went.map((mail) => Buffer.from(mail.wire).toString('latin1'));
    // The older mail is quoted and passed on: these are the mails that would have carried a note.
    for (const wire of wires) { const body = Buffer.from(wire).toString().replace(/=\r\n/g, ''); expect(body).toMatch(/Which paper\?/); }

    for (const page of [it.maya, it.jonas]) {
      const thread = await ask(page, 'thread', { params: { id: it.thread } });
      await ask(page, 'threadsById', { in: { ids: [it.thread] } }); await ask(page, 'outgoing'); await ask(page, 'links', { params: { id: it.thread } }); await ask(page, 'panel', { params: { id: it.thread } }); await ask(page, 'me');
      for (const where of ['inbox', 'sent', 'all'] as const) await ask(page, 'threads', { in: { where } });
      for (const message of thread.messages) {
        await ask(page, 'message', { params: { id: message.id } });
        const { save } = await ask(page, 'source', { params: { id: message.id } });
        heard.push(`source ${Buffer.from(await (await fetch(`${page.base}${save}`)).arrayBuffer()).toString('latin1')}`);
      }
    }
    // What Deft got.
    await ask(it.maya, 'makeTask', { params: { id: it.thread }, in: { key: crypto.randomUUID(), title: 'Ask the mill', text: 'Which paper?', project: 'pr_site', who: null, due: null } });
    await ask(it.maya, 'makePage', { params: { id: it.thread }, in: { key: crypto.randomUUID(), title: 'Samples', text: 'Which paper?', audience: 'team' } });
    // The words that search looks in.
    for (const word of ['walrus', 'Zimtstern', '4711']) expect(file.find(`"${word}"`, { limit: 10 })).toEqual([]);
    expect(file.find('"paper"', { limit: 10 }).length).toBeGreaterThan(0);

    /** Every byte, and what base64 or quoted-printable hides in it. */
    const open = (text: string) => [text, text.replace(/=\r?\n/g, ''), ...[...text.matchAll(/(?:[A-Za-z0-9+/]{4,76}\r?\n?)+={0,2}/g)].map(([run]) => Buffer.from(run, 'base64').toString('latin1'))].join('\n');
    const tables = (db: typeof store.db, not: string[]) => (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'words%' AND name NOT LIKE 'sqlite%'").pluck().all() as string[]).filter((name) => !not.includes(name))
      .flatMap((name) => (db.prepare(`SELECT * FROM ${name}`).all() as Record<string, unknown>[]).map((row) => [name, Object.values(row).map((value) => (Buffer.isBuffer(value) ? value.toString('latin1') : String(value))).join('\n')] as const));
    const parts = file.messages(it.thread).flatMap((message) => ['view', 'raw', 'outside'].map((part) => ['part', part === 'raw' ? Buffer.from(file.part<Uint8Array>(message.id, part) ?? []).toString('latin1') : JSON.stringify(file.part(message.id, part))] as const));
    const everything: (readonly [string, string])[] = [
      ...it.box.went.flatMap((mail) => [['wire', Buffer.from(mail.wire).toString('latin1')] as const]), ...it.box.mails().map((mail) => ['mailbox', Buffer.from(mail.raw).toString('latin1')] as const), ...[...it.box.drafts.values()].map((bytes) => ['draft there', Buffer.from(bytes).toString('latin1')] as const),
      ...heard.map((text) => ['answer', text] as const), ['Deft', JSON.stringify([one.deft.tasks, one.deft.pages, one.deft.calls])], ['log', one.lines.join('\n')], ...parts,
      // `events` holds the word to the pages of those who may read it, and `notes` is where they live.
      ...tables(store.db, ['notes', 'events']), ...tables(file.db, ['bodies']),
    ];
    expect(everything.length).toBeGreaterThan(60);
    for (const [where, text] of everything) expect(SECRET.test(open(text)), `a note is in: ${where}`).toBe(false);
    // The measure itself finds what is there.
    expect(SECRET.test(open(Buffer.from('a long line with a walrus in it').toString('base64')))).toBe(true);
    expect(JSON.stringify(await it.notes(it.jonas))).toMatch(SECRET);
  });
});

describe('who may do what in a mailbox', () => {
  test('the list is changed as a whole, told to everybody, and works at once', async () => {
    const it = await begin(), first = one.deps.events.newest();
    expect(await it.list(it.maya)).toEqual(['u_maya manage']);
    expect((await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }, { id: 'u_hanne', may: 'read' }, { id: 'u_maya', may: 'read' }])).status).toBe(200);
    // The one who connected it stays who they are.
    expect(await it.list(it.jonas)).toEqual(['u_maya manage', 'u_hanne read', 'u_jonas reply']);
    expect((await it.jonas.ask('me')).body.mailboxes).toMatchObject([{ id: it.id, shared: true, mine: false }]);
    const seen = one.store.mail(it.id).row(it.thread)!.version, star = (page: Page) => page.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: it.thread, seen }], do: 'star', star: true } });
    expect([(await star(it.jonas)).status, (await star(it.hanne)).status]).toEqual([200, 404]);
    for (const page of [it.jonas, it.hanne]) expect((await it.set(page, [])).status).toBe(404);
    const his = await it.jonas.listen(first);
    await it.set(it.maya, [{ id: 'u_hanne', may: 'manage' }]);
    // While he was in it he heard of it, and each time it was checked. The last word is that it is gone.
    const heard = (await hears(his, (all) => all.includes('mailbox-gone'))).map((event) => event.is);
    expect([new Set(heard), heard.filter((is) => is === 'mailbox-gone').length, heard.at(-1)]).toEqual([new Set(['mailbox', 'threads', 'mailbox-gone']), 1, 'mailbox-gone']);
    await his.stop();
    expect((await it.jonas.ask('thread', { params: { id: it.thread } })).status).toBe(404);
    expect((await it.jonas.ask('me')).body.mailboxes).toEqual([]);
    // Hanne manages it now, but Maya can not be taken out.
    expect((await it.set(it.hanne, [])).status).toBe(200);
    expect(await it.list(it.maya)).toEqual(['u_maya manage']);
    expect((await it.maya.ask('me')).body.mailboxes).toMatchObject([{ shared: false, mine: true }]);
    expect(await it.list(it.hanne)).toBeUndefined();
  });

  test('says how many notes a new colleague would see, and counts none that only its writer sees', async () => {
    const it = await begin(), notes = async () => (await it.maya.ask('access', { params: { id: it.id } })).body.notes;
    await it.note(it.maya, 'He always pays late.');
    expect(await notes()).toBe(0);
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }]);
    await it.note(it.jonas, 'I ask the mill.');
    // Alone again: the one from that time is still for others.
    await it.set(it.maya, []);
    await it.note(it.maya, 'Only for me.');
    expect(await notes()).toBe(1);
    await it.set(it.maya, [{ id: 'u_hanne', may: 'read' }]);
    expect((await it.notes(it.hanne)).map((note: { text: string }) => note.text)).toEqual(['I ask the mill.']);
  });

  test('a guest sees their own line and nobody else’s', async () => {
    const it = await begin(), gil = await one.signIn('u_gil');
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }, { id: 'u_gil', may: 'read' }]);
    expect([await it.list(gil), await it.list(it.jonas)]).toEqual([['u_gil read'], ['u_maya manage', 'u_gil read', 'u_jonas reply']]);
    // With the list they are shown, everybody else would be out.
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }, { id: 'u_gil', may: 'manage' }]);
    expect((await it.set(gil, [{ id: 'u_gil', may: 'manage' }])).body.error.code).toBe('not-allowed');
    expect(await it.list(it.maya)).toEqual(['u_maya manage', 'u_gil manage', 'u_jonas reply']);
  });

  test('a list that has changed since is refused, so that nobody who was taken out comes back', async () => {
    const it = await begin();
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }, { id: 'u_hanne', may: 'manage' }]);
    const old = await it.named(it.hanne);
    await it.set(it.maya, [{ id: 'u_hanne', may: 'manage' }]);
    // Hanne still looks at the list with Jonas in it.
    const answer = await it.set(it.hanne, [{ id: 'u_jonas', may: 'read' }, { id: 'u_hanne', may: 'manage' }], old);
    expect([answer.status, answer.body.error]).toEqual([409, { code: 'list-changed', text: 'Somebody else has changed this list meanwhile, so nothing was saved.', fix: 'Look at it as it is now, then make your change again.' }]);
    expect(await it.list(it.maya)).toEqual(['u_maya manage', 'u_hanne manage']);
    // Two changes from the same list at the same moment: one of them is done.
    const now = await it.named(it.maya), both = await Promise.all([it.set(it.maya, [{ id: 'u_hanne', may: 'read' }], now), it.set(it.maya, [{ id: 'u_hanne', may: 'reply' }], now)]);
    expect(both.map((one) => one.status).sort()).toEqual([200, 409]);
  });

  test('somebody who sorts may do that and not write, and their page is told what they may', async () => {
    const it = await begin(), first = one.deps.events.newest();
    await it.set(it.maya, [{ id: 'u_jonas', may: 'sort' }]);
    const seen = one.store.mail(it.id).row(it.thread)!.version, act = await it.jonas.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: it.thread, seen }], do: 'move', to: 'archive' } });
    const draft = await it.jonas.ask('newDraft', { in: { mode: 'new', mailbox: it.id, key: crypto.randomUUID() } });
    expect([act.status, draft.status, (await it.jonas.ask('me')).body.mailboxes[0].may, (await it.maya.ask('me')).body.mailboxes[0].may]).toEqual([200, 404, 'sort', 'manage']);
    const stream = await it.jonas.listen(first);
    expect((await hears(stream, (all) => all.includes('"mailbox"'))).find((event) => event.is === 'mailbox')).toMatchObject({ mailbox: { id: it.id, mine: false, may: 'sort' } });
    await stream.stop();
  });

  test('only people of the workspace, and all of the list or nothing', async () => {
    const it = await begin();
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }]);
    expect((await it.set(it.maya, [{ id: 'u_hanne', may: 'read' }, { id: 'u_priya', may: 'read' }])).body.error).toMatchObject({ code: 'not-a-colleague', text: 'One of these people is not in your workspace.' });
    expect(await it.list(it.maya)).toEqual(['u_maya manage', 'u_jonas reply']);
    // Somebody who left Deft is let in nowhere, and does not stop the list from being saved.
    one.deft.remove('u_jonas');
    one.clock.ahead += 61 * 60_000;
    await until(async () => { await it.maya.ask('me'); return one.deps.auth.colleague(one.deps.auth.person(one.person('u_maya'))!, 'u_jonas') === null; }, 'he is still in the list of Deft');
    expect((await it.jonas.ask('notes', { params: { id: it.thread } })).body.error.code).toBe('refused');
    expect((await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }, { id: 'u_hanne', may: 'read' }])).status).toBe(200);
  });
});

describe('who is writing', () => {
  const writing = (it: It, page: Page, on: boolean) => page.ask('writing', { params: { id: it.thread }, in: { on } });
  test('is said once, and ends when they stop or when nothing more is heard', async () => {
    const it = await begin();
    // In a mailbox of one's own there is nobody to tell.
    const before = one.deps.events.newest();
    expect((await writing(it, it.maya, true)).body).toEqual({ ok: true });
    expect(one.deps.events.newest()).toBe(before);
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }, { id: 'u_hanne', may: 'read' }]);
    WRITING.ms = 80;
    const stream = await it.maya.listen(one.deps.events.newest());
    for (let i = 0; i < 4; i++) { expect((await writing(it, it.jonas, true)).status).toBe(200); await new Promise((done) => setTimeout(done, 40)); }
    const who = { is: 'writing', thread: it.thread, who: 'u_jonas' };
    expect(await hears(stream, (all) => all.includes('false'))).toEqual([{ ...who, on: true }, { ...who, on: false }]);
    WRITING.ms = 12_000;
    await writing(it, it.jonas, true); await writing(it, it.jonas, false); await writing(it, it.jonas, false);
    expect(await hears(stream, (all) => all.includes('false'))).toEqual([{ ...who, on: true }, { ...who, on: false }]);
    // Somebody who may only read does not answer.
    expect((await writing(it, it.hanne, true)).status).toBe(404);
    await stream.stop();
  });

  test('nobody begins to write in a server that is ending: its clock would ring when the store is closed', async () => {
    const it = await begin();
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }]);
    const end = start(one.deps), before = one.deps.events.newest();
    end();
    expect((await writing(it, it.jonas, true)).body).toEqual({ ok: true });
    expect([isWriting(one.deps, it.thread), one.deps.events.newest()]).toEqual([false, before]);
  });

  test('nobody writes for ever, also when the server stops in the middle', async () => {
    const it = await begin();
    await it.set(it.maya, [{ id: 'u_jonas', may: 'reply' }]);
    const last = () => JSON.parse(one.store.db.prepare(`SELECT event FROM events WHERE event LIKE '{"is":"writing"%' ORDER BY n DESC LIMIT 1`).pluck().get() as string).on;
    await writing(it, it.jonas, true);
    expect(last()).toBe(true);
    await one.restart();
    expect(last()).toBe(false);
    // As after a crash: the word that it began is the last one.
    one.deps.events.say({ is: 'writing', thread: it.thread, who: 'u_jonas', on: true }, { mailbox: it.id });
    await one.restart();
    expect(last()).toBe(false);
  });
});
