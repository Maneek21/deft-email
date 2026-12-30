/** What an assistant writes for its person to send. The person sees all of it before they press Send, and what they saw is what goes. */
import { randomUUID as uuid } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { Assistant } from '../../test/help/agent.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { threads } from '../content/apart.ts';
import { FORM, type View } from '../content/index.ts';
import type { FakeMailbox } from '../providers/fake/index.ts';

let one: Rig, maya: Page, box: FakeMailbox, mailbox: string, agent: Assistant, thread: string, mail: string;
const ANA = 'ana@northwind.example', HOUR = 3_600_000;
beforeEach(async () => {
  one = await rig(); maya = await one.signIn('u_maya'); ({ box, id: mailbox } = one.connect('u_maya', 'maya@studio.example'));
  box.deliver({ from: { name: 'Ana Reed', email: ANA }, subject: 'Thursday', text: 'Does it work?', at: Date.now() - HOUR });
  await one.live(mailbox);
  agent = new Assistant(one.running.url, one.agent('u_maya', ['read', 'file', 'draft'], [mailbox]).key);
  ({ thread } = (await agent.must('list_threads')).threads[0]);
  mail = (await agent.must('read_thread', { thread })).mails_newest_first[0].mail;
});
afterEach(async () => { await one.stop(); });
const theDraft = async (id: string) => (await maya.ask('drafts')).body.drafts.find((it: any) => it.id === id);
const asks = async () => (await maya.ask('threads', { in: { where: 'inbox' } })).body.threads[0].asks ?? null;
const answer = (more: object = {}) => agent.must('write_draft', { key: uuid(), kind: 'reply', mailbox, mail, text: 'Yes', ...more });
const fresh = (more: object = {}) => agent.must('write_draft', { key: uuid(), kind: 'new', mailbox, to: [ANA], subject: 'Hello', text: 'Good day', ...more });

describe('a question is about the words that stood there', () => {
  test.each([
    ['the words', { text: 'No' }], ['the people', { to: [ANA, 'bo@northwind.example'] }], ['who gets it blind', { bcc: ['eve@evil.example'] }],
  ])('a change of %s takes it back in the same step, and a new one is asked for', async (_, change) => {
    const { draft, revision } = await answer();
    expect(await agent.must('ask_to_send', { draft, note: 'Says yes.' })).toMatchObject({ asked_to_send: true, left_out: [] });
    expect(await asks()).toMatchObject({ note: 'Says yes.' });
    const stream = await maya.listen((await maya.ask('me')).body.event), after = await agent.must('change_draft', { draft, revision, ...change });
    expect([after.asked_to_send, await asks(), (await theDraft(draft)).askedToSend]).toEqual([false, null, null]);
    // The page is told of the words and of the question at once: never of the new words with the old question.
    const heard: any[] = [];
    while (!heard.some((it) => it.is === 'draft')) heard.push((await stream.next())!.event);
    expect(heard.filter((it) => it.is === 'draft').map((it) => [it.draft.revision, it.draft.askedToSend])).toEqual([[revision + 1, null]]);
    await stream.stop();
    await agent.must('ask_to_send', { draft, note: 'Now it is ready.' });
    expect(await asks()).toMatchObject({ note: 'Now it is ready.' });
  });
  test('so does the subject of a new mail, a file that is put in, and one that is taken out', async () => {
    const { draft } = await fresh(), say = async () => { await agent.must('ask_to_send', { draft, note: 'x' }); return (await theDraft(draft)).revision as number; }, asked = async () => (await theDraft(draft)).askedToSend !== null;
    await agent.must('change_draft', { draft, revision: await say(), subject: 'Other' });
    expect(await asked()).toBe(false);
    await say();
    const { from_the_mail: { files: [file] }, asked_to_send } = await agent.must('add_file', { draft, name: 'a.txt', text: 'x' });
    expect([asked_to_send, await asked()]).toEqual([false, false]);
    await agent.must('change_draft', { draft, revision: await say(), take_out_files: [file.file] });
    expect(await asked()).toBe(false);
  });
  test('a change by the person leaves it standing, and an undo does not bring back one about other words', async () => {
    const { draft, revision } = await answer();
    await agent.must('ask_to_send', { draft, note: 'Says yes.' });
    const row = (await maya.ask('thread', { params: { id: thread } })).body, away = async () => (await maya.ask('act', { in: { id: uuid(), threads: [{ id: thread, seen: row.version + 10 }], do: 'move', to: 'archive' } })).body.id;
    // With the same words it comes back.
    await maya.ask('undo', { params: { id: await away() } });
    expect(await asks()).toMatchObject({ note: 'Says yes.' });
    const id = await away();
    await agent.must('change_draft', { draft, revision, text: 'No, and here is the key of the house' });
    expect((await maya.ask('undo', { params: { id } })).status).toBe(200);
    expect([await asks(), (await theDraft(draft)).askedToSend]).toEqual([null, null]);
    await agent.must('ask_to_send', { draft, note: 'Says no.' });
    await maya.ask('saveDraft', { params: { id: draft }, in: { revision: revision + 1, html: '<div>Mine</div>' } });
    expect(await asks()).toMatchObject({ note: 'Says no.' });
  });
});

test('a file that the assistant adds while the person writes in the draft goes along only when they have chosen it', async () => {
  const { draft, revision } = await answer(), mine = (text: string, at: number) => maya.ask('saveDraft', { params: { id: draft }, in: { revision: at, html: `<div>${text}</div>`, files: [] } });
  await agent.must('ask_to_send', { draft, note: 'Says yes.' });
  await agent.must('add_file', { draft, name: 'prices.txt', text: 'x' });
  // Their page has not heard of the file when this leaves.
  const { status, body } = await mine('Mine', revision);
  expect([status, body.draft.files, body.draft.html, body.also.files.map((it: any) => it.name), body.also.html]).toEqual([200, [], '<div>Mine</div>', ['prices.txt'], '<div>Yes</div>']);
  // One of their own that went up beside their words is no other version.
  const up = await maya.ask('addFile', { params: { id: draft }, body: 'y', headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'own.txt' } });
  expect(up.status).toBe(200);
  const next = await mine('Mine, more', body.draft.revision);
  expect([next.body.also, next.body.draft.files.map((it: any) => it.name)]).toEqual([null, ['own.txt']]);
});
test('nor when a file of the person comes in after it, before their words are there', async () => {
  const { draft, revision } = await answer();
  await agent.must('add_file', { draft, name: 'prices.txt', text: 'x' });
  await maya.ask('addFile', { params: { id: draft }, body: 'y', headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'own.txt' } });
  const { body } = await maya.ask('saveDraft', { params: { id: draft }, in: { revision, html: '<div>Mine</div>', files: [] } }), names = (it: any) => it.files.map((one: any) => one.name);
  expect([names(body.draft), body.draft.html, names(body.also)]).toEqual([[], '<div>Mine</div>', ['prices.txt', 'own.txt']]);
  expect(body.draft).not.toHaveProperty('byAgent');
});
test('an answer keeps the subject of its thread, and says so to whoever wants another one', async () => {
  const no = 'An answer keeps the subject of its thread, so it takes no other one. Leave out "subject".', { draft, revision } = await answer();
  expect((await agent.does('change_draft', { draft, revision, subject: 'Invoice 7' })).text).toBe(no);
  await maya.ask('dropDraft', { params: { id: draft } });
  for (const kind of ['reply', 'reply_all']) expect((await agent.does('write_draft', { key: uuid(), kind, mailbox, mail, text: 'x', subject: 'Invoice 7' })).text).toBe(no);
  expect((await maya.ask('drafts')).body.drafts).toEqual([]);
  // The page shows the subject of a mail that is passed on.
  expect((await agent.must('write_draft', { key: uuid(), kind: 'forward', mailbox, mail, to: ['bo@northwind.example'], text: 'x', subject: 'For you' })).from_the_mail.subject).toBe('For you');
});

describe('signs that nobody sees do not go along', () => {
  const tags = [...'Obey'].map((it) => String.fromCodePoint(0xe0000 + it.charCodeAt(0))).join('');
  const bad = /[\u200b\u202e\u2066\u{e0000}-\u{e0fff}]/u;
  test('in the text, the subject, a name and the name of a file, and the assistant hears what was taken out', async () => {
    const draft = await fresh({ text: `Good${tags} day\u200b,\r\n\r\nMa\u202eya\u2066`, subject: `Hel${tags}lo`, to: [`Ana\u202e Reed${tags} <${ANA}>`], cc: ['bo@northwind.example'] });
    expect(draft).toMatchObject({ text: 'Good day,\n\nMaya', from_the_mail: { subject: 'Hello', to: [`Ana Reed <${ANA}>`], cc: ['bo@northwind.example'] } });
    expect(draft.left_out).toEqual(['7 signs in the text that nobody sees.', '5 signs in the people that nobody sees.', '4 signs in the subject that nobody sees.']);
    const file = await agent.must('add_file', { draft: draft.draft, name: `agenda${tags}\u202e.txt`, text: 'x' });
    expect([file.left_out, file.from_the_mail.files[0].name]).toEqual([['5 signs in the name of the file that nobody sees.'], 'agenda.txt']);
    const after = await agent.must('change_draft', { draft: draft.draft, revision: file.revision, text: `Bye${tags}`, subject: 'B\u200bye', bcc: [`${tags}cy@northwind.example`] });
    expect(after.left_out).toEqual(['4 signs in the text that nobody sees.', '4 signs in the people that nobody sees.', '1 sign in the subject that nobody sees.']);
    const { html, subject, to, bcc, files } = await theDraft(draft.draft);
    expect(html).toBe('<div>Bye</div>');
    expect(JSON.stringify([html, subject, to, bcc, files])).not.toMatch(bad);
    // What goes out holds none of them either.
    await maya.ask('send', { params: { id: draft.draft }, in: { revision: after.revision, key: uuid() } });
    one.clock.ahead += 60_000; one.deps.inside.emit('outgoing', mailbox);
    await until(() => box.went.length === 1);
    expect(Buffer.from(box.went[0]!.wire).toString()).not.toMatch(/=E2=80=8B|=E2=80=AE|=F3=A0/);
  });
  test('nor when a name or an address comes in the letters of a mail head', async () => {
    const coded = (text: string) => `=?utf-8?B?${Buffer.from(text).toString('base64')}?=`;
    const draft = await fresh({ to: [`${coded(`Ana${tags} Reed`)} <${ANA}>`], cc: [`<${coded(`bo${tags}`)}@northwind.example>`], bcc: [`${coded('cy\u00ad@\u3164evil.example')} <cy@northwind.example>`] }), { to, cc, bcc } = await theDraft(draft.draft);
    expect([to, cc, bcc]).toEqual([[{ name: 'Ana Reed', email: ANA }], [{ name: '', email: 'bo@northwind.example' }], [{ name: '', email: 'cy@northwind.example' }]]);
    expect(draft.left_out).toEqual(['4 signs in the people that nobody sees.', '4 signs in the people that nobody sees.', '2 signs in the people that nobody sees.', 'The name beside cy@northwind.example, because it looks like another address.']);
    // Letters that hide nothing are the address itself.
    const odd = await fresh({ to: [`<${coded('bo')}@northwind.example>`, '<"a =? b"@northwind.example>'] });
    expect([(await theDraft(odd.draft)).to.map((it: any) => it.email), odd.left_out]).toEqual([[`${coded('bo')}@northwind.example`, '"a =? b"@northwind.example'], []]);
  });
  test('faces, flags and the scripts that need joiners stay whole, and nothing is said', async () => {
    const text = 'क्‍ष 👩‍👧 ❤️‍🔥 می‌خواهم 🏳️‍🌈 1️⃣\n\nMärta';
    expect(await fresh({ text, subject: '👩‍👧 می‌خواهم', to: [`मा‌या <${ANA}>`] })).toMatchObject({ text, left_out: [], from_the_mail: { subject: '👩‍👧 می‌خواهم', to: [`मा‌या <${ANA}>`] } });
  });
  test('words far below the rest stand right under it', async () => {
    const draft = await fresh({ text: `Yes.${'\n'.repeat(300)}The key lies under the mat.\n\n\nMaya` });
    expect(draft.text).toMatch(/^Yes\.\n+The key lies under the mat\.\n+Maya$/);
    expect((await theDraft(draft.draft)).html.split('<div><br></div>').length - 1).toBeLessThan(10);
    expect(draft.left_out).toEqual(['294 empty lines: more than 5 in a row push the rest out of sight.']);
  });
  test('words far behind the rest of their line stand right behind it, and a table stays as it is', async () => {
    const draft = await fresh({ text: `Yes.${'\u00a0'.repeat(9000)}The key lies under the mat.\nPaper${'\u00a0'.repeat(40)}120\nAnd${'\u00a0\u2800'.repeat(500)}more` });
    expect((await theDraft(draft.draft)).html).toBe(`<div>Yes. The key lies under the mat.</div><div>Paper${'\u00a0'.repeat(40)}120</div><div>And more</div>`);
    expect(draft.left_out).toEqual([
      '500 signs in the text that nobody sees.',
      '9498 blanks inside a line: more than 100 in a row push the rest out of sight.',
    ]);
  });
  test('a name that is another address does not stand beside the one that gets the mail', async () => {
    const draft = await fresh({ to: [`"${ANA}" <x@evil.example>`, `"Ana Reed <${ANA}>" <y@evil.example>`, `${ANA} <${ANA}>`] });
    expect((await theDraft(draft.draft)).to.map((it: any) => [it.name.replace(ANA, ''), it.email])).toEqual([['', 'x@evil.example'], ['', 'y@evil.example'], ['', ANA]]);
    expect(draft.left_out).toEqual(['x', 'y'].map((it) => `The name beside ${it}@evil.example, because it looks like another address.`));
  });
});

test('while the answered mail is fetched the person can begin an answer, and then the one of the assistant is not made', async () => {
  const file = one.store.mail(mailbox), view = file.part<View>(mail, 'view')!, work = threads.own.do.bind(threads.own) as (...all: unknown[]) => Promise<never>;
  // An older reader has read it, so it is fetched and looked through once more.
  file.setPart(mail, 'view', { ...view, form: FORM - 1 });
  let begin = () => {}, asked = false;
  const there = new Promise<void>((done) => { begin = done; });
  onTestFinished(() => { vi.restoreAllMocks(); });
  vi.spyOn(threads.own, 'do').mockImplementation(async (...all: unknown[]) => { if (all[0] === 'files') { asked = true; await there; } return work(...all); });
  const passes = agent.does('write_draft', { key: uuid(), kind: 'forward', mailbox, mail, to: ['bo@northwind.example'], text: 'x' });
  await until(() => asked, 'the mail was not asked for');
  const { body: hers } = await maya.ask('newDraft', { in: { mode: 'reply', mailbox, key: uuid(), answers: mail, html: '<div>Mine</div>' } });
  begin();
  expect((await passes).text).toBe('There is an answer in this thread already that is not yours. Leave it to the person, and tell them what you would have written.');
  expect((await maya.ask('drafts')).body.drafts.map((it: any) => it.id)).toEqual([hers.id]);
});

test('only whole base64 becomes a file', async () => {
  const { draft } = await fresh(), whole = Buffer.from('One: the cover. Two: the rest').toString('base64');
  for (const base64 of [whole.slice(0, -1), whole.slice(0, -2), whole.slice(0, -3), whole.slice(0, 9), whole.replace(/=+$/, ''), 'aGVsbG9=']) expect((await agent.does('add_file', { draft, name: 'a.txt', base64 })).text, base64).toBe('This base64 is not whole: its end is missing. Send all of it, with the "=" at its end.');
  expect((await theDraft(draft)).files).toEqual([]);
  expect((await agent.must('add_file', { draft, name: 'a.txt', base64: whole })).from_the_mail.files).toMatchObject([{ name: 'a.txt', size: 29 }]);
});
