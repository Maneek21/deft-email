/** Somebody loses a mailbox, or signs out, while the server waits for something in the middle of their request: then nothing is given out, written down or sent any more. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { Api } from '../../shared/api.ts';
import type { Page } from '../../test/help/server.ts';
import { LIMITS } from '../content/index.ts';
import type { FakeMail } from '../providers/fake/index.ts';
import { doors } from '../send/answers.ts';
import { quiet, start, type It } from '../send/test/start.ts';

let it: It, jonas: Page;
const press = doors.pressOut;
afterEach(async () => { doors.pressOut = press; await it.one.stop(); });
/** Jonas may manage the mailbox of Maya. */
async function shared(mail?: FakeMail) {
  it = await start('labels', mail ? { mail } : {});
  it.one.share(it.mailbox, 'u_jonas', 'manage');
  jonas = await it.one.signIn('u_jonas');
}
const takeAway = () => { it.one.store.db.prepare('DELETE FROM access').run(); };
/** The guard has let the request in, and a moment later something happens. */
const afterGuard = (route: keyof Api, what: () => unknown) => { const { access } = it.one.deps, guard = access.guard.bind(access); access.guard = (name, asked) => { guard(name, asked); if (name === route) { access.guard = guard; setImmediate(what); } }; };
/** Its text is not here yet, and the mail server takes a moment to give it. */
const onlyHead = () => { it.one.store.mail(it.mailbox).db.prepare('UPDATE messages SET whole = 0').run(); it.box.behaviour.slowMs = 60; };
const code = async (asked: Promise<{ status: number; body: { error?: { code: string } } }>) => { const { status, body } = await asked; return [status, body.error?.code]; };
const GONE = [404, 'not-found'];

test.each(['thread', 'message', 'threadsById'] as const)('%s: mail is given out only to whoever may read it when it is ready', async (route) => {
  await shared();
  onlyHead();
  afterGuard(route, takeAway);
  expect(await code(jonas.ask(route, route === 'threadsById' ? { in: { ids: [it.thread] } } : { params: { id: route === 'thread' ? it.thread : it.message } }))).toEqual(GONE);
});
test.each(['source', 'file'] as const)('a signed address gives no bytes to whoever has lost the mailbox while the provider was asked (%s)', async (what) => {
  await shared({ raw: Buffer.from(`From: Ines <ines@northwind.example>\r\nTo: maya@studio.example\r\nSubject: Plan\r\nMessage-ID: <plan@x.example>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\n${'Here it is.\r\n'.repeat(20_000)}--x\r\nContent-Type: text/plain; name=plan.txt\r\nContent-Disposition: attachment; filename=plan.txt\r\n\r\nthe plan\r\n--x--\r\n`) });
  const { access, store } = it.one.deps, may = access.may.bind(access), file = store.mail(it.mailbox).message(it.message)!.files[0]!.id;
  const address = (await (what === 'source' ? jonas.ask('source', { params: { id: it.message } }) : jonas.ask('file', { params: { id: it.message, file } }))).body.save;
  const get = async () => { const answer = await fetch(it.one.running.url + address); return [answer.status, answer.status === 200 ? (await answer.text()).includes('the plan') : (await answer.json() as { error: { code: string } }).error.code]; };
  onlyHead();
  // The address was looked at and is good. Then the provider is asked for the bytes.
  const lose = (how: () => void) => { access.may = (...given) => { access.may = may; setImmediate(how); return may(...given); }; };
  lose(takeAway);
  expect(await get()).toEqual(GONE);
  it.one.share(it.mailbox, 'u_jonas', 'read');
  expect(await get()).toEqual([200, true]);
});
test('a file that is sent up while the session ends is not called too big, and only one that is too big is', async () => {
  await shared();
  const draft = await it.draft({}, jonas), { auth } = it.one.deps, still = auth.still.bind(auth);
  // The bytes come in, and before the last of them the person has signed out.
  let asked = 0;
  auth.still = ((who: Parameters<typeof still>[0]) => { if (++asked === 1) it.one.store.db.prepare('DELETE FROM sessions WHERE person = ?').run(it.one.person('u_jonas')); return still(who); }) as typeof still;
  expect(await code(it.addFile(draft, 'a.txt', 'a', 'text/plain', jonas))).toEqual([401, 'sign-in']);
  auth.still = still;
  expect(await code(it.addFile(await it.draft(), 'large.bin', Buffer.alloc(LIMITS.file + 1)))).toEqual([413, 'file-too-big']);
});
test('nor to a session that has ended', async () => {
  await shared();
  onlyHead();
  afterGuard('thread', () => it.one.store.db.prepare('DELETE FROM sessions WHERE person = ?').run(it.one.person('u_jonas')));
  expect(await code(jonas.ask('thread', { params: { id: it.thread } }))).toEqual([401, 'sign-in']);
});
test('a search over several mailboxes leaves out the one that was taken away meanwhile', async () => {
  await shared();
  const file = it.one.store.mail(it.mailbox), row = file.row.bind(file);
  expect((await jonas.ask('search', { in: { q: 'paper' } })).body.hits.length).toBe(1);
  // While the answer is put together.
  file.row = (thread) => { file.row = row; takeAway(); return row(thread); };
  expect((await jonas.ask('search', { in: { q: 'paper' } })).body.hits).toEqual([]);
});

test('a mail that is being built is not written down', async () => {
  await shared();
  const draft = await it.draft({}, jonas);
  afterGuard('send', takeAway);
  expect(await code(it.send(draft, {}, jonas))).toEqual(GONE);
  expect(it.one.store.db.prepare('SELECT count(*) FROM outgoing').pluck().get()).toBe(0);
});
test('a second try is not either, nor a new draft, nor a file', async () => {
  await shared();
  it.box.behaviour.people = { 'gone@northwind.example': 'refused' };
  const { id } = (await it.send(await it.draft({ to: [it.ines, { name: '', email: 'gone@northwind.example' }] }))).body;
  it.go();
  await it.state(id, 'partly');
  const { vault, db } = it.one.store, seal = vault.seal.bind(vault), count = (table: string) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
  /** At the moment the bytes lie on the disk. */
  const onKeep = () => { vault.seal = (value, name) => { if (name.startsWith('file ')) { vault.seal = seal; takeAway(); } return seal(value, name); }; };
  onKeep();
  expect(await code(it.settle(id, 'send-again', undefined, jonas))).toEqual(GONE);
  expect(count('outgoing')).toBe(1);
  it.one.share(it.mailbox, 'u_jonas', 'manage');
  const draft = await it.draft({}, jonas), before = count('drafts');
  onKeep();
  expect(await code(it.addFile(draft, 'a.txt', 'a', 'text/plain', jonas))).toEqual(GONE);
  expect(count('draft_files')).toBe(0);
  it.one.share(it.mailbox, 'u_jonas', 'manage');
  onlyHead();
  afterGuard('newDraft', takeAway);
  expect(await code(jonas.ask('newDraft', { in: { mode: 'forward', mailbox: it.mailbox, answers: it.message, key: crypto.randomUUID() } }))).toEqual(GONE);
  expect(count('drafts')).toBe(before);
});
test('a press that comes again gets its mail only while the mailbox it was sent from is open to the person', async () => {
  await shared();
  const own = it.one.connect('u_jonas', 'jonas@studio.example').id, key = crypto.randomUUID(), draft = await it.draft({}, jonas);
  it.box.behaviour.people = { 'ines@northwind.example': 'refused' };
  const sent = (await it.send(draft, { key }, jonas)).body;
  it.go();
  await it.state(sent.id, 'refused');
  // Nobody took it, so the draft is back. He goes on with it in a mailbox of his own.
  const [back] = await it.drafts(jonas), saved = (await it.save(back, { mailbox: own, from: 'jonas@studio.example' }, jonas)).body.draft;
  expect((await it.send(saved, { key }, jonas)).body.id).toBe(sent.id);
  takeAway();
  expect(await code(it.send(saved, { key }, jonas))).toEqual(GONE);
});
test('a sign-in is not kept, and no label is made at the provider', async () => {
  await shared();
  const { db } = it.one.store, signIn = () => (db.prepare('SELECT sign_in FROM mailboxes').pluck().get() as Buffer).toString('hex'), before = signIn();
  it.box.behaviour.slowMs = 60;
  afterGuard('reconnect', takeAway);
  expect(await code(jonas.ask('reconnect', { params: { id: it.mailbox }, in: { kind: 'password', email: 'maya@studio.example', password: 'x' } }))).toEqual(GONE);
  expect(signIn()).toBe(before);
  it.one.share(it.mailbox, 'u_jonas', 'manage');
  const { auth } = it.one.deps, check = auth.check.bind(auth);
  auth.check = async (person, why) => { await check(person, why); auth.check = check; takeAway(); };
  expect(await code(jonas.ask('makeLabel', { params: { id: it.mailbox }, in: { name: 'Clients', color: null } }))).toEqual(GONE);
  expect(it.box.calls.makeLabel).toBeUndefined();
});
test('the one press that leaves a list is not made', async () => {
  await shared({ raw: readFileSync(join(import.meta.dirname, '../content/test/mails/list-press.eml')) });
  let pressed = 0;
  doors.pressOut = async () => { pressed++; return { done: true }; };
  afterGuard('unsubscribe', takeAway);
  expect(await code(jonas.ask('unsubscribe', { params: { id: it.message }, in: { key: crypto.randomUUID(), to: 'club.example' } }))).toEqual(GONE);
  await quiet();
  expect(pressed).toBe(0);
});

test('an agent names a thread or a mail in a draft only with the right to read. With `draft` alone it writes new mail', async () => {
  it = await start();
  const agent = (...may: ('read' | 'draft')[]) => { const page = it.one.inside(it.one.agent('u_maya', may, [it.mailbox]).key); page.server = it.maya.server; return page; }, writer = agent('draft'), reader = agent('read', 'draft');
  const make = (page: Page, more: object) => page.ask('newDraft', { in: { mode: 'reply', mailbox: it.mailbox, key: crypto.randomUUID(), ...more } });
  for (const more of [{ answers: it.message }, { thread: it.thread }]) expect(await code(make(writer, more))).toEqual([403, 'not-allowed']);
  // Whether there is such a mail is not said either.
  expect(await code(make(writer, { answers: `${it.mailbox}.mnone` }))).toEqual([403, 'not-allowed']);
  const own = (await make(writer, { mode: 'new', subject: 'Hello' })).body;
  expect(own.subject).toBe('Hello');
  expect(await code(it.save(own, { answers: it.message }, writer))).toEqual([403, 'not-allowed']);
  expect((await it.save(own, { subject: 'Hello again' }, writer)).status).toBe(200);
  expect((await make(reader, { answers: it.message })).body.subject).toBe('Re: Samples');
});
