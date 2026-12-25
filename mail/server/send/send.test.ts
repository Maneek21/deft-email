/** The send path, through the whole server: one press is one mail, whatever happens on the way. `box.went` is every mail that truly left. */
import Database from 'better-sqlite3-multiple-ciphers';
import { afterEach, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeOptions } from '../providers/fake/index.ts';
import * as search from '../search/index.ts';
import { workspacePath } from '../store/index.ts';

let one: Rig;
afterEach(async () => { await one.stop(); });
type It = Awaited<ReturnType<typeof begin>>;
async function begin(style: FakeOptions['style'] = 'folders', options: Parameters<typeof rig>[0] = {}) {
  one = await rig(options);
  const maya = await one.signIn('u_maya'), { box, id } = one.connect('u_maya', 'maya@studio.example', { style });
  box.deliver({ subject: 'Samples', messageId: 'a@x.example', text: 'Which paper?', at: Date.now() - 60_000 });
  await one.live(id);
  const [row] = one.store.mail(id).list({ list: 'inbox', limit: 1 }), thread = row!.id, answers = one.store.mail(id).messages(thread)[0]!.id;
  const draft = async (more: object = {}) => (await maya.ask('newDraft', { in: { mode: 'reply', mailbox: id, thread, answers, to: [{ name: 'Ines', email: 'ines@northwind.example' }], subject: 'Re: Samples', html: '<p>The grey one.</p>', key: crypto.randomUUID(), ...more } })).body;
  const send = (what: { id: string; revision: number }, more: object = {}, page: Page = maya) => page.ask('send', { params: { id: what.id }, in: { revision: what.revision, key: crypto.randomUUID(), ...more } });
  const out = async (which: string) => (await maya.ask('outgoing')).body.outgoing.find((mail: { id: string }) => mail.id === which);
  /** The undo time is over. */
  const go = () => { one.clock.ahead += 11_000; one.deps.inside.emit('outgoing', id); };
  const show = async () => (await maya.ask('thread', { params: { id: thread } })).body;
  return { maya, box, id, thread, answers, draft, send, out, go, show };
}
const state = (it: It, id: string, wanted: string) => until(async () => { const mail = await it.out(id); return mail?.state === wanted && mail; }, `it did not become ${wanted}`);

describe.each(['folders', 'labels'] as const)('a mailbox with %s', (style) => {
  test('held, shown in its thread, sent once, filed, and then the copy in Sent stands for it', async () => {
    const it = await begin(style), draft = await it.draft();
    expect((await it.show()).draft).toBe(draft.id);
    const held = (await it.send(draft)).body;
    expect(held).toMatchObject({ state: 'held', kind: 'mail', to: [{ name: 'Ines', email: 'ines@northwind.example' }], people: [{ is: 'waiting' }], copy: 'waiting', hold: null });
    expect((await it.maya.ask('drafts')).body.drafts).toEqual([]);
    expect(await it.show()).toMatchObject({ draft: null, sending: 'held', count: 1, messages: [{ mine: false }, { mine: true, place: 'sent', text: 'The grey one.', outgoing: { id: held.id, state: 'held' } }] });
    expect(it.box.went).toEqual([]);
    it.go();
    expect(await state(it, held.id, 'accepted')).toMatchObject({ people: [{ email: 'ines@northwind.example', is: 'accepted' }] });
    const thread = await until(async () => { const now = await it.show(); return now.count === 2 && now; }, 'the copy did not come');
    expect(thread).toMatchObject({ sending: null, places: expect.arrayContaining(['inbox', 'sent']), messages: [{}, { mine: true, outgoing: { id: held.id, state: 'accepted', copy: 'filed' }, quoted: expect.stringContaining('Which paper?') }] });
    expect(thread.messages.length).toBe(2);
    expect(it.box.went.length).toBe(1);
    expect(it.box.mails('sent').length).toBe(1);
    const wire = Buffer.from(it.box.went[0]!.wire).toString();
    expect(wire).toMatch(/^In-Reply-To: <a@x.example>\r$/m);
    expect(wire).toContain(`X-Deft-Mail-Operation: ${held.id}`);
  });

  test('what waits for a word of the person is in the list, however much has gone out since', async () => {
    const it = await begin(style), { db } = one.store, waits = (await it.send(await it.draft(), { at: Date.now() + 86_400_000 * 7 })).body;
    expect(waits.state).toBe('scheduled');
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600)
      INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, subject, goes_at, made_at, settled_at, message_id, sender)
      SELECT 'o_later' || i, person, mailbox, 'k' || i, 'd_later' || i, 1, 'mail', 'accepted', 'Letter ' || i, made_at + i, made_at + i, made_at + i, 'later' || i || '@x.example', sender FROM outgoing, n WHERE id = '${waits.id}'`);
    const { outgoing } = (await it.maya.ask('outgoing')).body as { outgoing: { id: string }[] };
    // Of what has gone the newest are enough. The newest is on top, and what waits is where its time puts it.
    expect([outgoing.length, outgoing[0]!.id, outgoing.at(-1)!.id]).toEqual([501, 'o_later600', waits.id]);
  });

  test('taken back in time: nothing goes, the draft is back as it was, and can go later', async () => {
    const it = await begin(style), draft = await it.draft(), first = (await it.send(draft)).body;
    const back = await it.maya.ask('takeBack', { params: { id: first.id } });
    expect(back.body.draft).toMatchObject({ id: draft.id, html: draft.html, thread: it.thread, mayHaveGone: null });
    // The answer was lost and the page asks once more.
    expect((await it.maya.ask('takeBack', { params: { id: first.id } })).body).toEqual(back.body);
    expect(await it.out(first.id)).toBeUndefined();
    it.go();
    await new Promise((done) => setTimeout(done, 80));
    expect(it.box.went).toEqual([]);
    expect((await it.show()).messages.length).toBe(1);
    const second = (await it.send(back.body.draft)).body;
    expect(second.id).not.toBe(first.id);
    it.go();
    await state(it, second.id, 'accepted');
    expect(it.box.went.map((mail) => mail.operation)).toEqual([second.id]);
    expect((await it.maya.ask('takeBack', { params: { id: second.id } })).body.error.code).toBe('too-late');
  });
});

test('a mail goes with the signature that was seen or not at all, also when it was changed while the mail was made ready, and a press that comes again hears the same', async () => {
  const it = await begin(), draft = await it.draft(), change = (signature: string) => it.maya.ask('changeMailbox', { params: { id: it.id }, in: { signature } }), key = crypto.randomUUID();
  await change('<p>Maya</p>');
  expect((await it.send(draft, { key, signature: '<p>Ines</p>' })).body.error).toMatchObject({ code: 'other-signature', text: 'Not sent. The signature of this mailbox was changed after you pressed Send.' });
  expect((await it.send(draft, { key, signature: '<p>Ines</p>' })).body.error.code).toBe('other-signature');
  expect((await it.maya.ask('drafts')).body.drafts).toHaveLength(1);
  // Changed in the same moment: it is made with the one that was seen, or it says no.
  let [held] = await Promise.all([it.send(draft, { key, signature: '<p>Maya</p>' }), change('<p>Later</p>')]);
  if (held.body.error) { expect(held.body.error.code).toBe('other-signature'); await change('<p>Maya</p>'); held = await it.send(draft, { key, signature: '<p>Maya</p>' }); await change('<p>Later</p>'); }
  expect(held.body).toMatchObject({ state: 'held' });
  it.go();
  await state(it, held.body.id, 'accepted');
  expect(Buffer.from(it.box.went[0]!.wire).toString()).toMatch(/Maya/);
  // One without a signature does not care which one there is.
  const bare = await it.draft({ signature: false });
  expect((await it.send(bare, { signature: '<p>Maya</p>' })).body.state).toBe('held');
});

test('a draft that has gone out says so to whoever saves it or adds a file to it, and one that was deleted is not here', async () => {
  const it = await begin(), draft = await it.draft(), save = () => it.maya.ask('saveDraft', { params: { id: draft.id }, in: { revision: draft.revision, html: '<p>More.</p>' } }), add = () => it.maya.ask('addFile', { params: { id: draft.id }, body: 'x', headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'plan.txt' } });
  const out = (await it.send(draft)).body;
  expect([(await save()).body.error.code, (await add()).body.error.code, (await it.maya.ask('dropDraft', { params: { id: draft.id } })).body.error.code]).toEqual(['gone-out', 'gone-out', 'not-found']);
  // Somebody else hears nothing of it.
  const hanne = await one.signIn('u_hanne');
  expect((await hanne.ask('saveDraft', { params: { id: draft.id }, in: { revision: 1, html: '' } })).body.error.code).toBe('not-found');
  const { draft: back } = (await it.maya.ask('takeBack', { params: { id: out.id } })).body;
  expect((await it.maya.ask('dropDraft', { params: { id: back.id } })).body).toEqual({ ok: true });
  expect([(await save()).body.error.code, (await add()).body.error.code]).toEqual(['not-found', 'not-found']);
});

test('a mail that becomes due while the server stops does not hold it up, and goes at the next start', async () => {
  // Going round without an end would also stop the clock of this test. So the clock of the server counts how often it is asked, and ends that.
  let stopping = false, asked = 0, ahead = 0;
  const now = () => { if (stopping && ++asked > 5000) throw new Error('the server goes round and does not stop'); return Date.now() + ahead; };
  // Another part takes a moment to end, as one does that waits for a mail server. It ends before the sending.
  const slow = { ...search, start: () => () => new Promise<void>((done) => { setTimeout(done, 50); }) };
  const it = await begin('folders', { now, parts: { search: slow } }), held = (await it.send(await it.draft())).body;
  one.deps.stopping.addEventListener('abort', () => { stopping = true; ahead = 11_000; one.deps.inside.emit('outgoing', it.id); }, { once: true });
  await one.restart(() => { expect(asked).toBeLessThan(1000); expect(it.box.went).toEqual([]); stopping = false; });
  await until(() => it.box.went.length > 0, 'it did not go at the next start');
  expect(it.box.went.map((mail) => mail.operation)).toEqual([held.id]);
});

test('one press is one mail, however often it is asked for, and also when it has gone already', async () => {
  const it = await begin(), draft = await it.draft(), key = crypto.randomUUID();
  const all = await Promise.all(Array.from({ length: 5 }, () => it.send(draft, { key })));
  expect(new Set(all.map((answer) => answer.body.id)).size).toBe(1);
  it.go();
  await state(it, all[0]!.body.id, 'accepted');
  expect((await it.send(draft, { key })).body).toMatchObject({ id: all[0]!.body.id, state: 'accepted' });
  // Another press on the same draft finds no draft any more.
  expect((await it.send(draft)).status).toBe(404);
  expect(it.box.went.length).toBe(1);
});

test('two presses at the same moment on one draft: one goes', async () => {
  const it = await begin(), draft = await it.draft(), all = await Promise.all([it.send(draft), it.send(draft), it.send(draft)]);
  expect(all.map((answer) => answer.status).sort()).toEqual([200, 404, 404]);
  it.go();
  await state(it, all.find((answer) => answer.status === 200)!.body.id, 'accepted');
  expect(it.box.went.length).toBe(1);
});

test('what goes is what the person saw: another revision, another address and nobody are refused', async () => {
  const it = await begin(), draft = await it.draft(), saved = (await it.maya.ask('saveDraft', { params: { id: draft.id }, in: { revision: 1, html: '<p>Changed.</p>' } })).body.draft;
  expect((await it.send(draft)).body.error.code).toBe('newer-draft');
  expect((await it.send(await it.draft({ from: 'boss@studio.example' }))).body.error.code).toBe('not-yours');
  expect((await it.send(await it.draft({ to: [] }))).body.error).toMatchObject({ code: 'no-people', fix: 'Add an address.' });
  expect((await it.send(saved)).status).toBe(200);
});

test('a save over somebody else\u2019s save keeps both', async () => {
  const it = await begin(), draft = await it.draft();
  await it.maya.ask('saveDraft', { params: { id: draft.id }, in: { revision: 1, html: '<p>From the phone.</p>' } });
  const { body } = await it.maya.ask('saveDraft', { params: { id: draft.id }, in: { revision: 1, html: '<p>From the desk.</p>' } });
  expect(body).toMatchObject({ draft: { id: draft.id, revision: 3, html: '<p>From the desk.</p>' }, also: { revision: 1, html: '<p>From the phone.</p>' } });
  expect((await it.maya.ask('drafts')).body.drafts.length).toBe(2);
});

test('`sending` is on the disk before the first byte, and from then on it can not be taken back', async () => {
  const it = await begin(), draft = await it.draft(), { id } = (await it.send(draft)).body, { data } = one.config, provider = one.deps.providers.of(it.id), real = provider.send.bind(provider);
  let onDisk = '', back = 0;
  provider.send = async (mail, signal) => {
    // Read from the file itself, as another process would after a crash.
    const other = new Database(workspacePath(data), { readonly: true }), key = one.store.vault.key('workspace file 1').toString('hex');
    other.pragma("cipher = 'chacha20'"); other.pragma(`key = "raw:${key}"`);
    onDisk = other.prepare('SELECT state FROM outgoing WHERE id = ?').pluck().get(id) as string;
    other.close();
    back = (await it.maya.ask('takeBack', { params: { id } })).status;
    return real(mail, signal);
  };
  it.go();
  await state(it, id, 'accepted');
  expect([onDisk, back]).toEqual(['sending', 409]);
  expect(it.box.went.length).toBe(1);
});

test('taking back and going out at the same moment: one of the two wins, never both', async () => {
  const it = await begin();
  let backs = 0;
  for (let round = 0; round < 40; round++) {
    const draft = await it.draft(), { id } = (await it.send(draft)).body, before = it.box.went.length;
    // Deft is asked right before a mail goes, so there is time for the person to be quicker, or a little too late.
    const pause = new Promise((done) => setTimeout(done, (round % 14) / 2)), press = () => it.maya.ask('takeBack', { params: { id } });
    let asked: ReturnType<typeof press>;
    if (round % 2) { it.go(); await pause; asked = press(); } else { asked = press(); await pause; it.go(); }
    const back = (await asked).status === 200;
    if (back) { backs++; await new Promise((done) => setTimeout(done, 10)); } else await state(it, id, 'accepted');
    expect([back, it.box.went.length - before]).toEqual(back ? [true, 0] : [false, 1]);
  }
  expect(backs).toBeGreaterThan(0);
  expect(backs).toBeLessThan(40);
});

test('a server that dies while a mail leaves never sends it again: the person says what is true', async () => {
  const it = await begin(), { id } = (await it.send(await it.draft())).body;
  one.store.db.prepare("UPDATE outgoing SET state = 'sending', started_at = 1 WHERE id = ?").run(id);
  await one.restart();
  const maya = one.page(it.maya.session);
  maya.server = it.maya.server;
  one.clock.ahead += 60_000;
  one.deps.inside.emit('outgoing', it.id);
  await new Promise((done) => setTimeout(done, 80));
  expect(it.box.went).toEqual([]);
  expect((await maya.ask('outgoing')).body.outgoing).toMatchObject([{ id, state: 'unsure', people: [{ is: 'unsure' }] }]);
  const back = await maya.ask('settle', { params: { id }, in: { key: crypto.randomUUID(), say: 'back-to-draft' } });
  expect(back.body.draft.mayHaveGone).toMatch(/may have gone out already/);
  expect((await it.send(back.body.draft, {}, maya)).body.error.code).toBe('may-have-gone');
  const sure = await it.send(back.body.draft, { sureItDidNotGo: true }, maya);
  expect(sure.body.state).toBe('held');
});

test('no answer after it left is `unsure`, and settled by the person; a line that breaks before that is tried again by itself', async () => {
  const it = await begin(), first = (await it.send(await it.draft())).body;
  it.box.behaviour.loseSendAnswer = true;
  it.go();
  expect(await state(it, first.id, 'unsure')).toMatchObject({ copy: 'waiting', fix: expect.stringContaining('Look in Sent') });
  it.go(); it.go();
  await new Promise((done) => setTimeout(done, 80));
  expect(it.box.went.length).toBe(1);
  expect((await it.maya.ask('settle', { params: { id: first.id }, in: { key: crypto.randomUUID(), say: 'it-went' } })).status).toBe(200);
  expect(await it.out(first.id)).toBeUndefined();
  it.box.behaviour.loseSendAnswer = false;
  const second = (await it.send(await it.draft())).body, provider = one.deps.providers.of(it.id), real = provider.send.bind(provider);
  provider.send = (mail, signal) => { it.box.behaviour.cut.push('before'); provider.send = real; return real(mail, signal); };
  it.go();
  expect(await state(it, second.id, 'queued')).toMatchObject({ text: 'The mail server could not be reached.' });
  it.go();
  await state(it, second.id, 'accepted');
  expect(it.box.went.map((mail) => mail.operation)).toEqual([first.id, second.id]);
});

test('a clear no brings the draft back with the words of the server; some yes and some no is `partly`', async () => {
  const it = await begin(), draft = await it.draft({ to: [{ name: '', email: 'nobody@northwind.example' }] }), first = (await it.send(draft)).body;
  it.box.behaviour.people['nobody@northwind.example'] = 'refused';
  it.go();
  expect(await state(it, first.id, 'refused')).toMatchObject({ text: 'There is no such mailbox.', people: [{ is: 'refused' }] });
  const [back] = (await it.maya.ask('drafts')).body.drafts;
  expect(back.id).toBe(draft.id);
  const saved = (await it.maya.ask('saveDraft', { params: { id: back.id }, in: { revision: back.revision, to: [{ name: '', email: 'nobody@northwind.example' }, { name: '', email: 'ines@northwind.example' }] } })).body.draft;
  const second = (await it.send(saved)).body;
  // The older try has said all it had to say.
  expect(await it.out(first.id)).toBeUndefined();
  it.go();
  expect((await state(it, second.id, 'partly')).people).toMatchObject([{ is: 'accepted' }, { is: 'refused' }]);
  expect(it.box.went.map((mail) => mail.to)).toEqual([['ines@northwind.example']]);
});

test('an address in other letters is refused in words by a server that does not know them', async () => {
  const it = await begin(), { id } = (await it.send(await it.draft({ to: [{ name: '', email: 'दीप्ति@northwind.example' }] }))).body;
  it.box.behaviour.plainLettersOnly = true;
  it.go();
  expect(await state(it, id, 'refused')).toMatchObject({ text: expect.stringContaining('plain letters') });
  expect(it.box.went).toEqual([]);
});

test('Deft is asked right before a mail goes: for somebody who was removed nothing leaves', async () => {
  const it = await begin(), { id } = (await it.send(await it.draft())).body;
  one.deft.remove('u_maya');
  it.go();
  await until(() => one.store.db.prepare('SELECT state FROM outgoing WHERE id = ?').pluck().get(id) === 'queued');
  expect(it.box.went).toEqual([]);
});

test('a copy that is not taken by Sent is tried again, and never sends the mail again', async () => {
  const it = await begin(), { id } = (await it.send(await it.draft())).body;
  it.box.behaviour.noSentCopy = true;
  it.go();
  expect((await state(it, id, 'accepted')).copy).toBe('waiting');
  await until(() => (it.box.calls.fileCopy ?? 0) > 0);
  it.box.behaviour.noSentCopy = false;
  one.clock.ahead += 60_000;
  one.deps.inside.emit('outgoing', it.id);
  await until(async () => (await it.out(id)).copy === 'filed');
  expect([it.box.went.length, it.box.mails('sent').length]).toEqual([1, 1]);
});

test('pressed offline: too late, or after newer mail, it waits for a word of the person', async () => {
  const it = await begin(), seen = one.store.mail(it.id).row(it.thread)!.version;
  const late = (await it.send(await it.draft(), { pressedAt: one.now() - 2 * 60 * 60_000 })).body;
  expect(late).toMatchObject({ state: 'on-hold', hold: 'late' });
  it.box.deliver({ subject: 'Re: Samples', messageId: 'b@x.example', answers: ['a@x.example'] });
  await until(() => one.store.mail(it.id).row(it.thread)!.count === 2);
  const newer = (await it.send(await it.draft(), { pressedAt: one.now() - 1000, seen })).body;
  expect(newer).toMatchObject({ state: 'on-hold', hold: 'newer-mail' });
  it.go();
  await new Promise((done) => setTimeout(done, 80));
  expect(it.box.went).toEqual([]);
  expect((await it.maya.ask('settle', { params: { id: newer.id }, in: { key: crypto.randomUUID(), say: 'release' } })).body.outgoing.state).toBe('queued');
  await state(it, newer.id, 'accepted');
  expect((await it.maya.ask('takeBack', { params: { id: late.id } })).body.draft.mayHaveGone).toBeNull();
  expect(it.box.went.length).toBe(1);
});
