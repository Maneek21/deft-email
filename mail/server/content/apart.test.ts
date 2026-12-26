/** Reading and building in a thread of its own: the same results, nothing handed over, and what does not end is ended. */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { rig, type Page, type Rig } from '../../test/help/server.ts';
import { buildMailApart, mailInviteApart, mailWayOutApart, originalFilesApart, readFileApart, readForQuoteApart, readForStoreApart, readMailApart, Threads, threads } from './apart.ts';
import { buildMail, CannotBuild, messageIdFor, plainDraft, type MailToBuild } from './build.ts';
import { readForStore, type View } from './kept.ts';
import { LIMITS } from './limits.ts';
import { mailInvite, mailWayOut, originalFiles, readFile, readForQuote, readMail } from './read.ts';

const mailFile = (name: string) => readFileSync(join(import.meta.dirname, 'test/mails', `${name}.eml`));
const me = { name: 'Pat', email: 'pat@a.example' }, sam = { name: '', email: 'sam@b.example' };
const mail = (more: Partial<MailToBuild> = {}): MailToBuild => ({ draft: plainDraft(sam, 'Hello', 'Hi'), from: me, messageId: messageIdFor('o', me.email), operation: 'o', draftId: 'd', date: 1, ...more });
const said = (promise: Promise<unknown>) => promise.then(() => 'it was done', (error: unknown) => error instanceof CannotBuild ? error.code : String(error));

test('in the other thread everything is as it is here', async () => {
  const picture = mailFile('body-inline-picture'), before = Buffer.from(picture), options = { mine: ['sam@b.example'], now: 5 };
  expect(await readForStoreApart({ raw: picture, headers: null }, options)).toEqual(readForStore({ raw: picture, headers: null }, options));
  expect(await readMailApart(picture, options)).toEqual(readMail(picture, options));
  expect(await readForQuoteApart(picture)).toEqual(readForQuote(picture));
  expect(await originalFilesApart(picture)).toEqual(originalFiles(picture));
  const file = await readFileApart(picture, 'p1-2');
  expect(file).toEqual(readFile(picture, 'p1-2'));
  expect(Buffer.isBuffer(file!.bytes)).toBe(true);
  expect(await readFileApart(picture, 'p9')).toBeNull();
  for (const name of ['invite-request', 'invite-own-zone', 'head-plain']) expect(await mailInviteApart(mailFile(name), options)).toEqual(mailInvite(mailFile(name), options));
  for (const name of ['list-press', 'list-mail', 'head-plain']) expect(await mailWayOutApart(mailFile(name))).toEqual(mailWayOut(mailFile(name)));
  // What was given stays here, whole: the bytes are copied.
  expect(picture.equals(before)).toBe(true);
});

test('a mail is built there as it is here, and what is wrong is said in the same words', async () => {
  const bytes = Buffer.from('a file'), files = [{ id: 'f', name: 'a.txt', type: 'text/plain', bytes }];
  for (const bcc of [[], [{ name: 'Kim', email: 'kim@c.example' }]]) {
    const one = mail({ files, answers: mailFile('quote-gmail'), draft: { ...plainDraft(sam, 'Re: Plans', 'Hi'), mode: 'reply', bcc, files: [{ id: 'f', name: 'a.txt', type: 'text/plain', size: 6, inline: false }] } });
    const [there, here] = await Promise.all([buildMailApart(one), buildMail(one)]);
    // The lines between the parts are made up anew each time.
    const plain = (wire: Buffer) => wire.toString('latin1').replace(/--_NmP[^\s"]*/g, '--part');
    expect([plain(there.wire), plain(there.copy), there.to, there.people]).toEqual([plain(here.wire), plain(here.copy), here.to, here.people]);
    expect(there.copy.equals(there.wire)).toBe(bcc.length === 0);
    expect(readMail(there.wire).files.map((file) => file.name)).toEqual(['a.txt']);
  }
  expect(bytes.toString()).toBe('a file');
  expect(await said(buildMailApart(mail({ draft: { ...plainDraft(sam, 'x', 'x'), to: [] } })))).toBe('no-people');
});

test('many at once all come, each with its own answer', async () => {
  const all = await Promise.all(Array.from({ length: 200 }, (_one, i) => readForStoreApart({ raw: Buffer.from(`Subject: ${i}\r\n\r\nHi ${i}`), headers: null })));
  expect(all.map((one) => one.subject)).toEqual(Array.from({ length: 200 }, (_one, i) => String(i)));
});

test('when a thread can not be made the job fails, and its place is free again', async () => {
  // An address that no thread can be made of, and later one that works.
  const file = new URL('https://a.example/work.ts'), own = new Threads({ file }), raw = mailFile('head-plain');
  const failed = await Promise.allSettled(Array.from({ length: LIMITS.workers * 3 }, () => own.do('read', [raw])));
  expect(failed.map((one) => one.status)).toEqual(failed.map(() => 'rejected'));
  file.href = new URL('./work.ts', import.meta.url).href;
  expect((await Promise.all(Array.from({ length: LIMITS.workers * 2 }, () => own.do('read', [raw])))).map((one) => one.subject)).toEqual(Array(LIMITS.workers * 2).fill('Lunch on Friday'));
});

describe('a mail that never ends', () => {
  const was = threads.own;
  const raw = Buffer.from('From: Pat Doe <pat@a.example>\r\nTo: maya@studio.example\r\nMessage-ID: <never@a.example>\r\nSubject: Endless\r\n\r\nThis never ends\r\n');
  let one: Rig, maya: Page;
  beforeAll(async () => {
    threads.own = new Threads({ file: new URL('./test/never.ts', import.meta.url), job: 'test', ms: 700, headMs: 400 });
    one = await rig(); maya = await one.signIn('u_maya');
  });
  afterAll(async () => { threads.own = was; await one.stop(); });

  test('is ended, and gives the same honest result as one that cannot be read', async () => {
    const from = performance.now(), kept = await readForStoreApart({ raw, headers: null }), view = kept.parts.view as View;
    expect(performance.now() - from).toBeGreaterThan(690);
    expect(kept).toMatchObject({ subject: 'Endless', from: { email: 'pat@a.example' }, snippet: expect.stringMatching(/^This mail could not be read\./) });
    expect([view.cut, kept.parts.raw]).toEqual([true, raw]);
    expect(await readMailApart(raw)).toMatchObject({ subject: 'Endless', cut: true, text: '', unread: view.unread });
    // When its head does not end either, only the line and the original are left.
    expect(await readForStoreApart({ raw: Buffer.concat([raw, Buffer.from('Not even its head')]), headers: null })).toMatchObject({ subject: '', snippet: expect.stringMatching(/^This mail could not be read\./) });
    expect(await said(readFileApart(raw, 'p1'))).toBe('cannot-read');
    expect(await said(originalFilesApart(raw))).toBe('cannot-read');
    expect(await said(buildMailApart(mail({ answers: raw })))).toBe('cannot-build');
    // The next one finds a fresh thread.
    expect((await readForStoreApart({ raw: mailFile('head-plain'), headers: null })).subject).toBe('Lunch on Friday');
  });

  test('or that wants all memory takes nothing with it', async () => {
    // In a process of its own: `--max-old-space-size` in NODE_OPTIONS, which some machines have, wins over the limit of a thread.
    const from = performance.now(), { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, 'test/hungry.ts')], { env: { ...process.env, NODE_OPTIONS: '' } });
    expect(JSON.parse(stdout)).toEqual(['Hungry', expect.stringMatching(/^This mail could not be read\./), 'Next', 'Hi']);
    // It was the memory that ended it, not the time.
    expect(performance.now() - from).toBeLessThan(LIMITS.workMs - 1000);
  });

  test('does not keep the server from answering', async () => {
    const box = one.connect('u_maya', 'maya@studio.example'), ref = box.box.deliver({ raw }), file = one.store.mail(box.id);
    const [remote] = await one.deps.providers.of(box.id).get([ref], AbortSignal.timeout(1000)), head = raw.subarray(0, raw.indexOf('\r\n\r\n') + 4);
    // Only its head is here. It is read when somebody opens it.
    file.put([{ remote: { ...remote!, raw: null, headers: head }, read: readForStore({ raw: null, headers: head }) }]);
    const id = file.byRef(ref)!.id;
    let open = true;
    const opened = maya.ask('message', { params: { id } }).finally(() => { open = false; }), took: number[] = [];
    while (open) { const from = performance.now(); expect((await maya.ask('me')).status).toBe(200); took.push(performance.now() - from); await new Promise((go) => setTimeout(go, 10)); }
    expect(took.length).toBeGreaterThan(10);
    expect(Math.max(...took)).toBeLessThan(200);
    expect((await opened).body).toMatchObject({ id, text: '', html: '', missing: expect.stringMatching(/^This mail could not be read\./), from: { name: 'Pat Doe' } });
    // Its original can be saved all the same, and a file of it says what is wrong.
    const { save } = (await maya.ask('source', { params: { id } })).body;
    expect(Buffer.from(await (await fetch(`${one.running.url}${save}`)).arrayBuffer()).equals(raw)).toBe(true);
  });
});

test('a mail with hundreds of files is opened once to pass it on, not once for each', { timeout: 60_000 }, async () => {
  const count = 300, original = Buffer.concat([Buffer.from('From: a@a.example\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n\r\nHi\r\n'), ...Array.from({ length: count }, (_one, i) => Buffer.from(`--b\r\nContent-Type: application/octet-stream; name=f${i}.bin\r\n\r\n${`${i} `.repeat(8000)}\r\n`)), Buffer.from('--b--')]);
  const files = originalFiles(original), build = async (some: typeof files) => { const from = performance.now(), built = await buildMail(mail({ answers: original, draft: { ...plainDraft(sam, 'Fwd: x', 'x'), mode: 'forward', files: some } })); expect(readMail(built.wire).files.length).toBe(some.length); return performance.now() - from; };
  expect(files.length).toBe(count);
  await build(files.slice(0, 1));
  const [first, all] = [await build(files.slice(0, 1)), await build(files)];
  // What each file costs is its own packing, a few milliseconds, and not another look at all of them.
  expect((all - first) / count).toBeLessThan(6);
});
