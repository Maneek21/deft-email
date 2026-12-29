/** The routes of this folder in the whole server, with a made-up mailbox behind it. */
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { filePart, routes } from './index.ts';
import { Pictures } from './outside.ts';
import { FORM, keptOf, readForStore, type View } from './kept.ts';
import { messageFor, readOptionsFor } from './serve.ts';
import { keepFile } from '../store/files.ts';
import { fileOf, whole } from '../sync/file.ts';
import { sound } from '../sync/test/same.ts';
import { noteAgain, sort } from '../threads/sort.ts';
import { buildMail, messageIdFor } from './build.ts';
import { readFile, readMail } from './read.ts';

const mailFile = (name: string) => readFileSync(join(import.meta.dirname, 'test/mails', `${name}.eml`));
const png = readFile(mailFile('body-inline-picture'), 'p1-1-2')!.bytes;
let world: Server, port = '', one: Rig, maya: Page, box: ReturnType<Rig['connect']>, asked: string[] = [], waiting = false;
beforeAll(async () => {
  world = createServer((ask, say) => { asked.push(ask.url!); if (ask.url === '/logo.png') say.end(png); else if (ask.url === '/never.png') { waiting = true; say.on('close', () => { waiting = false; }); } else say.writeHead(404).end(); });
  await new Promise<void>((go) => world.listen(0, '127.0.0.1', go));
  port = String((world.address() as AddressInfo).port);
  const pictures = new Pictures({ allowed: () => true, ports: new Set(['', port]), lookup: (_host, done) => done(null, [{ address: '127.0.0.1', family: 4 }]) });
  one = await rig({ parts: { content: { routes: (deps) => routes(deps, pictures) } } });
  maya = await one.signIn('u_maya');
  box = one.connect('u_maya', 'maya@studio.example');
});
afterAll(async () => { await one.stop(); world.closeAllConnections(); world.close(); });

/** What the sync will do: take it from the provider, read it, put it in. */
async function arrive(raw: Buffer, whole = true, place: 'inbox' | 'sent' = 'inbox'): Promise<string> {
  const ref = box.box.deliver({ raw, place }), provider = one.deps.providers.of(box.id), [remote] = await provider.get([ref], AbortSignal.timeout(1000));
  const given = whole ? remote! : { ...remote!, raw: null, headers: raw.subarray(0, raw.indexOf('\r\n\r\n') + 4) };
  const file = one.store.mail(box.id);
  file.put([{ remote: given, read: readForStore(given, readOptionsFor(one.deps, box.id)) }]);
  return file.byRef(ref)!.id;
}
const open = (path: string) => fetch(`${one.running.url}${path}`);

test('a mail in the contract\u2019s form, with signed addresses for its pictures and files', async () => {
  const id = await arrive(mailFile('body-inline-picture'));
  const { status, body } = await maya.ask('message', { params: { id } });
  expect(status).toBe(200);
  expect(body).toMatchObject({ id, place: 'inbox', unread: true, mine: false, from: { name: 'Pat Doe', email: 'pat@a.example' }, outgoing: null, draftedBy: null, pictures: 0 });
  expect(body.html).toContain('src="mail-file:p1-1-2"');

  const addresses = (await maya.ask('addresses', { params: { id }, in: { outside: false } })).body;
  expect(Object.keys(addresses.files)).toEqual(['p1-1-2']);
  const picture = await open(addresses.files['p1-1-2']);
  expect([picture.status, picture.headers.get('content-type'), Buffer.from(await picture.arrayBuffer()).equals(png)]).toEqual([200, 'image/png', true]);
  expect(picture.headers.get('content-security-policy')).toContain('sandbox');

  const pdf = (await maya.ask('file', { params: { id, file: 'p1-2' } })).body;
  const [shown, saved] = [await open(pdf.show), await open(pdf.save)];
  expect([shown.headers.get('content-type'), shown.headers.get('content-disposition')]).toEqual(['application/pdf', `inline; filename="plan.pdf"; filename*=UTF-8''plan.pdf`]);
  expect([saved.headers.get('content-type'), saved.headers.get('content-disposition')]).toEqual(['application/octet-stream', `attachment; filename="plan.pdf"; filename*=UTF-8''plan.pdf`]);
  expect((await maya.ask('file', { params: { id, file: 'p9' } })).status).toBe(404);

  const source = await open((await maya.ask('source', { params: { id } })).body.save);
  expect(source.headers.get('content-disposition')).toContain('attachment; filename="A picture.eml"');
  expect(Buffer.from(await source.arrayBuffer()).equals(mailFile('body-inline-picture'))).toBe(true);
});

test('pictures from outside come only when the person asks, through our server, and their address is never told', async () => {
  const raw = Buffer.from(`From: pat@a.example\r\nTo: maya@studio.example\r\nMessage-ID: <pictures@a.example>\r\nSubject: Pictures\r\nContent-Type: text/html\r\n\r\n<img src="http://pic.example:${port}/logo.png"><img src="http://pic.example:${port}/gone.png">`);
  const id = await arrive(raw);
  asked = [];
  const text = JSON.stringify((await maya.ask('message', { params: { id } })).body);
  expect(text).toContain('"pictures":2');
  expect(text).not.toContain('pic.example');
  expect((await maya.ask('addresses', { params: { id }, in: { outside: false } })).body.pictures).toEqual({});
  const { pictures } = (await maya.ask('addresses', { params: { id }, in: { outside: true } })).body;
  expect(Object.keys(pictures)).toEqual(['1', '2']);
  expect(JSON.stringify(pictures)).not.toContain('pic.example');
  expect(asked).toEqual([]);
  const answers = await Promise.all([open(pictures['1']), open(pictures['2'])]);
  expect(answers.map((answer) => answer.status)).toEqual([200, 404]);
  expect(answers[0]!.headers.get('content-type')).toBe('image/png');
  expect(asked.sort()).toEqual(['/gone.png', '/logo.png']);
  // A changed address opens nothing.
  expect((await open(pictures['1'].replace(/\.(.)/, (_all: string, first: string) => `.${first === 'A' ? 'B' : 'A'}`))).status).toBe(404);
});

test('a picture that the page no longer waits for is not fetched on', async () => {
  const id = await arrive(Buffer.from(`From: pat@a.example\r\nMessage-ID: <never@a.example>\r\nContent-Type: text/html\r\n\r\n<img src="http://pic.example:${port}/never.png">`));
  const { pictures } = (await maya.ask('addresses', { params: { id }, in: { outside: true } })).body, stop = new AbortController();
  const answer = fetch(`${one.running.url}${pictures['1']}`, { signal: stop.signal }).catch(() => 'left');
  await until(() => waiting, 'the picture was not asked for');
  stop.abort();
  expect(await answer).toBe('left');
  await until(() => !waiting, 'it is still fetched');
});

test('what can run is only ever saved', async () => {
  const id = await arrive(mailFile('file-says-png-is-svg'));
  const { show, save } = (await maya.ask('file', { params: { id, file: 'p1-2' } })).body;
  expect(show).toBeNull();
  expect((await open(save)).headers.get('content-type')).toBe('application/octet-stream');
  // Even an address that says "show" does not make it run.
  const forced = one.deps.auth.sign({ is: 'person', person: one.deps.auth.person(one.person('u_maya'))!, session: (one.store.db.prepare('SELECT id FROM sessions WHERE person = ?').pluck().get(one.person('u_maya')) as string) }, { message: id, part: filePart('p1-2', 'show') });
  const answer = await open(forced.address);
  expect([answer.headers.get('content-type'), answer.headers.get('content-disposition')!.slice(0, 10)]).toEqual(['application/octet-stream', 'attachment']);
});

test('nobody else can open it, and a signed address dies with the sign-in', async () => {
  const id = await arrive(mailFile('body-only-picture'));
  const jonas = await one.signIn('u_jonas');
  for (const [name, more] of [['message', {}], ['addresses', { in: { outside: true } }], ['source', {}]] as const) expect([name, (await jonas.ask(name, { params: { id }, ...more })).status]).toEqual([name, 404]);
  expect((await jonas.ask('file', { params: { id, file: 'p1' } })).status).toBe(404);
  one.share(box.id, 'u_jonas', 'read');
  const { save } = (await jonas.ask('file', { params: { id, file: 'p1' } })).body;
  expect((await open(save)).status).toBe(200);
  await jonas.ask('signOut');
  expect((await open(save)).status).toBeGreaterThanOrEqual(400);
});

test('a mail of which only the head is here is fetched when somebody opens it', async () => {
  const id = await arrive(mailFile('quote-gmail'), false), file = one.store.mail(box.id);
  expect([file.message(id)!.whole, messageFor(one.deps, file.message(id)!).html]).toEqual([false, '']);
  const { body } = await maya.ask('message', { params: { id } });
  expect([body.id, body.text, body.quoted.includes('Thursday or Friday?')]).toEqual([id, 'Friday works.\n\n--\nPat, A Company', true]);
  expect(file.message(id)!.whole).toBe(true);
});

test('opening a mail takes its text and nothing else: what is known here about its place and marks is newer than an answer on its way', async () => {
  const id = await arrive(mailFile('quote-gmail'), false), file = one.store.mail(box.id), { ref } = file.message(id)!;
  // Somebody has read and archived it, and the provider answers with how it stood before.
  file.change([{ ref, place: 'archive', unread: false, starred: true }]);
  const { body } = await maya.ask('message', { params: { id } }), now = file.message(id)!;
  expect([body.text.startsWith('Friday works.'), now.whole, now.place, now.unread, now.starred]).toEqual([true, true, 'archive', false, true]);
});

test('a mail that an older reader read is read again', async () => {
  const id = await arrive(mailFile('head-plain')), file = one.store.mail(box.id);
  file.setPart(id, 'view', { ...file.part<View>(id, 'view'), form: FORM - 1, html: 'old' });
  expect((await maya.ask('message', { params: { id } })).body.html).toContain('shall we have lunch');
  expect(file.part<View>(id, 'view')!.form).toBe(FORM);
});

test.each([['whole', true], ['of which only the head was here', false]] as const)('and then a mail %s has the sender that the newer reader found, and is counted for them and nobody else', async (_, full) => {
  const raw = Buffer.from(`From: Pat <pat(<bea@b.example>)@a.example>\r\nMessage-ID: <remark${full}@a.example>\r\nSubject: The table\r\n\r\nCan we move it?\r\n`), id = await arrive(raw, full), file = fileOf(one.deps, box.id);
  // The sync looks at each mail that comes. Here nobody did.
  whole(one.deps, [box.id], () => { const all = file.db.prepare('SELECT name, thread FROM messages').all() as { name: string; thread: string }[]; noteAgain(one.deps, box.id, all.map((it) => it.name)); sort(one.deps, box.id, all.map((it) => it.thread)); });
  const met = () => ['pat@a.example', 'bea@b.example', 'maya@studio.example'].map((email) => [file.withPerson(email, 50).some((mail) => mail.id === id), file.db.prepare('SELECT wrote + got FROM core_people WHERE email = ?').pluck().get(email) ?? 0]), before = met();
  expect(before).toEqual([[true, expect.any(Number)], [false, 0], [false, expect.any(Number)]]);
  // As an older reader left it, that took it for one of ours.
  const old = { ...readMail(raw), from: { name: 'Pat', email: 'maya@studio.example' } };
  whole(one.deps, [box.id], () => { file.renew(id, keptOf(old, { raw: full ? raw : null })); noteAgain(one.deps, box.id, [id]); sort(one.deps, box.id, [file.message(id)!.thread]); });
  file.setPart(id, 'view', { ...file.part<View>(id, 'view'), form: FORM - 1 });
  if (!full) file.db.prepare('UPDATE messages SET whole = 0 WHERE name = ?').run(id);
  sound(file);
  expect([file.message(id)!.from.email, file.message(id)!.mine, met()[0]![0]]).toEqual(['maya@studio.example', true, false]);
  expect((await maya.ask('thread', { params: { id: file.message(id)!.thread } })).body.messages[0].from).toEqual({ name: 'Pat', email: 'pat@a.example' });
  expect([file.message(id)!.from.email, file.message(id)!.mine, met()]).toEqual(['pat@a.example', false, before]);
  sound(file);
  // When it goes, nothing of it stays.
  whole(one.deps, [box.id], () => file.drop([file.message(id)!.ref]));
  sound(file);
  expect(met()).toEqual([[false, Number(before[0]![1]) - 1], ...before.slice(1)]);
});

test('its files are renewed too, and a whole thread looks at each of its mails', async () => {
  const id = await arrive(mailFile('invite-request')), file = one.store.mail(box.id), thread = file.message(id)!.thread;
  const older = () => {
    file.setPart(id, 'view', { ...file.part<View>(id, 'view'), form: FORM - 1, html: 'old' });
    file.db.prepare("UPDATE messages SET head = json_set(head, '$.files', json('[]')) WHERE name = ?").run(id);
    file.refresh([thread]);
    expect([file.message(id)!.files, file.row(thread)!.files]).toEqual([[], 0]);
  };
  older();
  const { body } = await maya.ask('thread', { params: { id: thread } });
  expect([body.messages[0].html.includes('You are invited.'), body.messages[0].files.map((one: { name: string }) => one.name), body.files]).toEqual([true, ['invite.ics'], 1]);
  expect(file.part<View>(id, 'view')!.form).toBe(FORM);
  older();
  expect((await maya.ask('threadsById', { in: { ids: [thread] } })).body.threads[0].messages[0].files).toHaveLength(1);
  // A mail that cannot be had now is shown as it is here.
  older();
  file.db.prepare("DELETE FROM bodies WHERE part = 'raw' AND message = (SELECT id FROM messages WHERE name = ?)").run(id);
  box.box.behaviour.signedOut = true;
  expect((await maya.ask('thread', { params: { id: thread } })).body.messages[0].html).toBe('old');
  box.box.behaviour.signedOut = false;
});

test('a large mail keeps no bytes here: its file comes from the provider, once for many questions', async () => {
  const big = Buffer.alloc(400_000, 'abc '), me = { name: 'Pat', email: 'pat@a.example' };
  const built = await buildMail({ draft: { mode: 'new', to: [{ name: '', email: 'maya@studio.example' }], cc: [], bcc: [], subject: 'Big', html: '<p>See</p>', files: [{ id: 'a', name: 'a.txt', type: 'text/plain', size: big.length, inline: false }], signature: false }, from: me, messageId: messageIdFor('big', me.email), operation: 'big', draftId: 'd', date: Date.now(), files: [{ id: 'a', name: 'a.txt', type: 'text/plain', bytes: big }] });
  const id = await arrive(built.wire), file = one.store.mail(box.id);
  expect(file.part(id, 'raw')).toBeNull();
  const before = box.box.calls.raw ?? 0, { save } = (await maya.ask('file', { params: { id, file: file.message(id)!.files[0]!.id } })).body;
  const bytes = await Promise.all(Array.from({ length: 5 }, async () => Buffer.from(await (await open(save)).arrayBuffer())));
  expect(bytes.every((one) => one.equals(big))).toBe(true);
  expect((box.box.calls.raw ?? 0) - before).toBe(1);
  // The provider is away and the bytes are not here: words, not a fault.
  const other = await arrive(Buffer.concat([built.wire.subarray(0, 10), Buffer.from('x'), built.wire.subarray(10)]));
  box.box.behaviour.cut.push('before');
  const answer = await open((await maya.ask('source', { params: { id: other } })).body.save);
  expect([answer.status, (await answer.json() as { error: { code: string } }).error.code]).toEqual([502, 'mailbox-away']);
  box.box.behaviour.signedOut = true;
  expect((await open((await maya.ask('source', { params: { id: other } })).body.save)).status).toBe(409);
  box.box.behaviour.signedOut = false;
});

test('while Deft is away what is here can be read, and nothing is fetched on an old yes', async () => {
  const small = await arrive(mailFile('head-plain')), head = await arrive(mailFile('quote-outlook-german'), false);
  const raw = Buffer.from(`From: pat@a.example\r\nTo: maya@studio.example\r\nMessage-ID: <large@a.example>\r\nSubject: Large\r\n\r\n${'All of it. '.repeat(20_000)}`), large = await arrive(raw);
  const calls = () => (box.box.calls.raw ?? 0) + (box.box.calls.get ?? 0), before = calls();
  const save = async (id: string) => { const answer = await open((await maya.ask('source', { params: { id } })).body.save); return [answer.status, answer.ok ? 'bytes' : (await answer.json() as { error: { code: string } }).error.code]; };
  one.clock.ahead += 6 * 60_000;
  await one.deft.unreachable();
  try {
    expect([(await maya.ask('message', { params: { id: small } })).status, (await maya.ask('message', { params: { id: large } })).body.text.length > 1000, await save(small)]).toEqual([200, true, [200, 'bytes']]);
    expect([await save(large), (await maya.ask('message', { params: { id: head } })).body.error.code, calls()]).toEqual([[503, 'deft-away'], 'deft-away', before]);
  } finally { await one.deft.reachable(); }
  one.clock.ahead += 60_000;
  expect([await save(large), (await maya.ask('message', { params: { id: head } })).status]).toEqual([[200, 'bytes'], 200]);
});

test('with its text a mail can get another name, and it is found all the same', async () => {
  const base = (text: string) => Buffer.from(`From: pat@a.example\r\nTo: maya@studio.example\r\nMessage-ID: <twins@a.example>\r\nSubject: Twins\r\n\r\n${text}\r\n`), file = one.store.mail(box.id), { db } = one.store;
  const first = await arrive(base('The first.')), second = await arrive(base('The second.')), refs = [first, second].map((id) => file.message(id)!.ref);
  db.prepare("INSERT INTO notes (id, mailbox, thread, person, key, text, at) VALUES ('twins', ?, ?, ?, 'twins', 'x', 1)").run(box.id, file.message(first)!.thread, one.person('u_maya'));
  file.refresh([file.message(first)!.thread]);
  file.drop(refs);
  // Both come again with their headers only, the second one first.
  for (const ref of refs.toReversed()) { const [remote] = await one.deps.providers.of(box.id).get([ref], AbortSignal.timeout(1000)), given = { ...remote!, raw: null, headers: remote!.raw!.subarray(0, Buffer.from(remote!.raw!).indexOf('\r\n\r\n') + 4) }; file.put([{ remote: given, read: readForStore(given) }], { filling: true }); }
  expect(file.byRef(refs[1]!)!.id).toBe(first);
  const { body } = await maya.ask('message', { params: { id: first } });
  expect([body.id, body.text.trim()]).toEqual([second, 'The second.']);
  expect(file.byRef(refs[0]!)!.id).toBe(first);
});

test('an invitation that repeats says so', async () => {
  const id = await arrive(mailFile('invite-outlook-weekly'));
  expect((await maya.ask('message', { params: { id } })).body.invite).toMatchObject({ title: 'Besprechung', repeats: 'Every 2 weeks on Monday and Wednesday, until 20 December 2027' });
});

test('our own mail shows how it went, and who drafted it', async () => {
  const me = { name: 'Maya', email: 'maya@studio.example' }, person = one.person('u_maya'), { db } = one.store;
  const built = await buildMail({ draft: { mode: 'new', to: [{ name: 'Pat', email: 'pat@a.example' }], cc: [], bcc: [{ name: '', email: 'kim@c.example' }], subject: 'Ours', html: '<p>Hi</p>', files: [], signature: false }, from: me, messageId: messageIdFor('op-7', me.email), operation: 'op-7', draftId: 'd-7', date: Date.now() });
  // The same mail came back over a list. It carries all our marks, and is not the one in Sent.
  const id = await arrive(built.copy, true, 'sent'), came = await arrive(built.wire);
  db.prepare("INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at, written_by, sent_at) VALUES ('d-7', ?, ?, 'k', '{}', 1, 1, 1, 'Defty', 2)").run(person, box.id);
  db.prepare("INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, subject, goes_at, made_at, message_id, sender) VALUES ('op-7', ?, ?, 'k', 'd-7', 1, 'mail', 'partly', 'Ours', 1, 1, ?, ?)").run(person, box.id, built.messageId, me.email);
  db.prepare("INSERT INTO outgoing_people VALUES ('op-7', 'pat@a.example', 'Pat', 'to', 'accepted', NULL), ('op-7', 'kim@c.example', '', 'bcc', 'refused', 'No such person')").run();
  const { body } = await maya.ask('message', { params: { id } });
  expect(body).toMatchObject({ mine: true, draftedBy: 'Defty', bcc: [{ email: 'kim@c.example' }], outgoing: { id: 'op-7', state: 'partly', to: [{ name: 'Pat', email: 'pat@a.example' }], people: [{ email: 'pat@a.example', is: 'accepted' }, { email: 'kim@c.example', is: 'refused', text: 'No such person' }] } });
  expect((await maya.ask('message', { params: { id: came } })).body).toMatchObject({ mine: true, draftedBy: null, bcc: [], outgoing: null });
  expect(readMail(built.wire).bcc).toEqual([]);
});

test('a file of a draft', async () => {
  const { db } = one.store, person = one.person('u_maya');
  db.prepare("INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at) VALUES ('d-8', ?, ?, 'k8', '{}', 1, 1, 1)").run(person, box.id);
  await keepFile(one.deps, png, (file) => db.prepare("INSERT INTO draft_files VALUES ('d-8', 'f-8', 'photo.png', 'image/png', ?, ?, 'mark', 1)").run(png.length, file));
  const session = db.prepare('SELECT id FROM sessions WHERE person = ? ORDER BY made_at DESC').pluck().get(person) as string;
  const who = { is: 'person' as const, person: one.deps.auth.person(person)!, session };
  const answer = await open(one.deps.auth.sign(who, { draft: 'd-8', part: filePart('f-8', 'show') }).address);
  expect([answer.headers.get('content-type'), Buffer.from(await answer.arrayBuffer()).equals(png)]).toEqual(['image/png', true]);
  expect((await open(one.deps.auth.sign(who, { draft: 'd-8', part: 'source' }).address)).status).toBe(404);
});
