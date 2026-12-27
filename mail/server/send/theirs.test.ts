/** What somebody changes in the copy of a draft in another mail program, while things go on here: nothing that is typed is written over, and nothing comes twice. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Draft } from '../../shared/types.ts';
import { Assistant } from '../../test/help/agent.ts';
import { until } from '../../test/help/server.ts';
import { filesIn, folder } from '../../test/help/store.ts';
import type { Who } from '../auth/access.ts';
import { readMail } from '../content/read.ts';
import { mime } from '../providers/fake/index.ts';
import { restore } from '../store/restore.ts';
import { QUIET } from './copies.ts';
import { dropDraft, saveDraft } from './drafts.ts';
import { newest, quiet, start, type It } from './test/start.ts';

let it: It;
beforeEach(() => { QUIET.ms = 60; });
afterEach(async () => { QUIET.ms = 4000; await it.one.stop(); });
const me = { name: 'Maya', email: 'maya@studio.example' }, words = (draft: { html: string }) => draft.html.replace(/<[^>]*>/g, '').trim();
const text = () => [...it.box.drafts.values()].map((raw) => readMail(raw).text);
const check = () => it.one.deps.inside.emit('check', it.mailbox);
const mark = (draft: string) => it.one.store.db.prepare('SELECT mark FROM draft_copies WHERE draft = ?').pluck().get(draft) as string | null;
/** Another program changes the copy where it lies. */
const theirs = (files: [string, string][], says = 'Changed there.') => {
  const [ref] = it.box.drafts.keys(), part = ([name, body]: [string, string]) => `--b\r\nContent-Type: application/octet-stream; name=${name}\r\nContent-Disposition: attachment; filename=${name}\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(body).toString('base64')}\r\n`;
  it.box.drafts.set(ref!, Buffer.from(`Message-ID: <x@x.example>\r\nFrom: Maya <maya@studio.example>\r\nTo: Ines <ines@northwind.example>\r\nSubject: Samples\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\n${says}\r\n${files.map(part).join('')}--b--\r\n`));
  check();
};
const who = (): Who => ({ is: 'person', person: it.one.deps.auth.person(it.one.person('u_maya'))!, session: '' });
/** Something happens here at the moment a file of the other program is kept. */
const whileKept = (what: () => void) => { const { vault } = it.one.store, seal = vault.seal.bind(vault); let done = false; vault.seal = (value, name) => { if (!done && name.startsWith('file ')) { done = true; queueMicrotask(what); } return seal(value, name); }; };
const contents = async (draft: Draft) => Object.fromEntries(await Promise.all(draft.files.map(async (file) => { const { save } = (await it.maya.ask('draftFile', { params: { id: draft.id, file: file.id } })).body; return [file.name, await (await fetch(it.maya.base + save)).text()] as const; })));

test('what is typed here while the files come in is not written over: theirs stands beside it, words and files together', async () => {
  it = await start();
  const draft = await it.draft();
  await until(() => mark(draft.id));
  whileKept(() => { const now = it.one.store.db.prepare('SELECT revision FROM drafts WHERE id = ?').pluck().get(draft.id) as number; saveDraft(it.one.deps, who(), draft.id, { revision: now, html: '<p>Typed here.</p>' }); });
  theirs([['one.txt', 'one'], ['two.txt', 'two']]);
  const both: Draft[] = await until(async () => { const all = await it.drafts(); return all.length === 2 && all; }, 'there are not two');
  const mine = both.find((one) => one.id === draft.id)!, other = both.find((one) => one.id !== draft.id)!;
  expect([words(mine), mine.files, words(other), await contents(other)]).toEqual(['Typed here.', [], 'Changed there.', { 'one.txt': 'one', 'two.txt': 'two' }]);
  await quiet(200);
  expect((await it.drafts()).length).toBe(2);
});

test('a file that can not be taken in is named, does not stop the rest, and makes no other draft at every look', async () => {
  it = await start();
  const draft = await it.draft();
  await until(() => mark(draft.id));
  theirs([['empty.txt', ''], ['good.txt', 'good']]);
  const now: Draft = await until(async () => { const [one] = await it.drafts(); return words(one) === 'Changed there.' && one; });
  expect([now.id, now.files.map((one) => one.name), now.lacks]).toEqual([draft.id, ['good.txt'], ['empty.txt']]);
  for (let round = 0; round < 3; round++) { check(); await quiet(60); }
  expect([(await it.drafts()).length, (await it.drafts())[0].revision]).toEqual([1, now.revision]);
  // Added again here, it is not missing any more.
  await it.addFile(now, 'empty.txt', 'not empty now');
  expect((await it.drafts())[0].lacks).toEqual([]);
});

test.each([['a person', 1], ['an assistant', 2]] as const)('a file that %s adds here, while somebody changes the copy there', async (who, drafts) => {
  it = await start();
  const agent = new Assistant(it.one.running.url, it.one.agent('u_maya', ['read', 'draft'], [it.mailbox]).key), { draft } = await agent.must('write_draft', { key: crypto.randomUUID(), kind: 'new', mailbox: it.mailbox, to: [it.ines.email], subject: 'Samples', text: 'The grey one.' });
  await until(() => mark(draft));
  // Ours is not written there before theirs has been read.
  QUIET.ms = 500;
  if (who === 'a person') await it.addFile({ id: draft }, 'prices.txt', 'x'); else await agent.must('add_file', { draft, name: 'prices.txt', text: 'x' });
  theirs([]);
  const all: Draft[] = await until(async () => { const now = await it.drafts(); return now.some((one: Draft) => words(one) === 'Changed there.') && now; });
  await quiet(200);
  // One of an assistant goes along with the words of the person only when they have chosen it.
  expect([(await it.drafts()).length, all.find((one) => words(one) === 'Changed there.')!.files.map((one) => one.name)]).toEqual([drafts, who === 'a person' ? ['prices.txt'] : []]);
});

test('a file with the same name and size and other bytes is another file', async () => {
  it = await start();
  const draft = await it.draft(), file = (await it.addFile(draft, 'plan.txt', 'grey')).body;
  await until(() => mark(draft.id) && [...it.box.drafts.values()].some((raw) => readMail(raw).files.length === 1));
  theirs([['plan.txt', 'blue']], 'The grey one.');
  const now: Draft = await until(async () => { const [one] = await it.drafts(); return one.files[0].id !== file.id && one; }, 'the other file did not come');
  expect([now.files.length, await contents(now)]).toEqual([1, { 'plan.txt': 'blue' }]);
});

test('a copy that could not be read back is read again before anything is written over it: what was changed there is kept', async () => {
  it = await start();
  const provider = it.one.deps.providers.of(it.mailbox), read = provider.readDraft!.bind(provider);
  provider.readDraft = async () => { throw new Error('the line was cut'); };
  const draft = await it.draft();
  await until(() => it.box.drafts.size === 1);
  await quiet(50);
  expect(mark(draft.id)).toBeNull();
  provider.readDraft = read;
  const [ref] = it.box.drafts.keys();
  it.box.drafts.set(ref!, mime({ messageId: 'x@x.example', from: me, to: [it.ines], subject: 'Samples', text: 'Changed there.', at: Date.now(), headers: { 'X-Deft-Mail-Draft': draft.id } }));
  // After a broken line it rests for a moment.
  it.one.clock.ahead += 60_000;
  await it.save(draft, { html: '<p>Typed here.</p>' });
  const both: Draft[] = await until(async () => { const all = await it.drafts(); return all.length === 2 && all; }, 'what was changed there is lost');
  expect(both.map((one) => [one.id === draft.id, words(one)]).sort()).toEqual([[false, 'Changed there.'], [true, 'Typed here.']]);
  // Each has a copy of its own in the end, and there is no third one.
  await until(() => both.every((one) => mark(one.id)));
  await quiet(50);
  expect(text().sort()).toEqual(['Changed there.', 'Typed here.']);
});

test('the same when nobody changed it, and when the server stopped right after the copy was taken: there is one draft and one copy', async () => {
  it = await start();
  let provider = it.one.deps.providers.of(it.mailbox), save = provider.saveDraft!.bind(provider);
  // The copy was taken, and nobody heard where it lies.
  provider.saveDraft = async (...given) => { await save(...given); throw new Error('the server stopped'); };
  const draft = await it.draft();
  await until(() => it.box.drafts.size === 1);
  await quiet(30);
  await it.one.restart();
  provider = it.one.deps.providers.of(it.mailbox); save = provider.saveDraft!.bind(provider);
  const maya = it.one.page(it.maya.session);
  maya.server = it.maya.server;
  await until(() => mark(draft.id), 'it does not know its own copy');
  expect([it.box.drafts.size, (await it.drafts(maya)).length]).toEqual([1, 1]);
  // And once more, over a copy that was there.
  provider.saveDraft = async (...given) => { await save(...given); throw new Error('the server stopped'); };
  await it.save(draft, { html: '<p>Second.</p>' }, maya);
  await until(() => text().join() === 'Second.');
  await quiet(30);
  provider.saveDraft = save;
  it.one.clock.ahead += 60_000;
  await it.save((await it.drafts(maya))[0], { html: '<p>Third.</p>' }, maya);
  await until(() => text().join() === 'Third.', `there are other copies: ${text().join()}`);
  expect((await it.drafts(maya)).length).toBe(1);
});

test('the draft goes away while its changed copy comes in: what somebody wrote there is a draft of its own', async () => {
  it = await start();
  const draft = await it.draft();
  await until(() => mark(draft.id));
  whileKept(() => dropDraft(it.one.deps, draft.id));
  theirs([['one.txt', 'one']]);
  const own: Draft = await until(async () => { const [one] = await it.drafts(); return one && one.id !== draft.id && one; }, 'what they wrote is lost');
  await quiet(100);
  expect([words(own), await contents(own), text(), it.one.lines.filter((line) => /^(error|drafts)/.test(line))]).toEqual(['Changed there.', { 'one.txt': 'one' }, ['Changed there.'], []]);
});

test('a refused mail leaves the thread and the list when its draft is thrown away', async () => {
  it = await start();
  it.box.behaviour.people = { [it.ines.email]: 'refused' };
  const draft = await it.draft({ mode: 'reply', answers: it.message, thread: it.thread }), { id } = (await it.send(draft)).body;
  it.go();
  await it.state(id, 'refused');
  expect((await it.show()).sending).toBe('refused');
  await it.maya.ask('dropDraft', { params: { id: draft.id } });
  expect([await it.all(), (await it.show()).sending, (await it.show()).messages.length]).toEqual([[], null, 1]);
});

test('a draft that moves to another mailbox leaves no line in the old one', async () => {
  it = await start();
  const other = it.one.connect('u_maya', 'maya@second.example', { style: 'folders' });
  await it.one.live(other.id);
  const draft = await it.draft({ mode: 'reply', answers: it.message, thread: it.thread }), list = async () => (await it.maya.ask('threads', { in: { where: 'drafts', mailbox: it.mailbox } })).body.threads.length;
  expect([(await it.show()).draft, await list()]).toEqual([draft.id, 1]);
  expect((await it.save(draft, { mailbox: other.id, thread: null, answers: null, mode: 'new', from: 'maya@second.example' })).status).toBe(200);
  expect([(await it.show()).draft, await list()]).toEqual([null, 0]);
});

test('a draft that may have gone out has no copy. What somebody wrote in it is a draft of its own that warns too, and one that holds our words just goes', async () => {
  const place = folder(), backups = join(place.path, 'backups');
  mkdirSync(backups);
  it = await start('folders', { rig: { path: place.path, config: { backups } } });
  const draft = await it.draft();
  // The backup knows the draft, and not yet its copy.
  await it.one.deps.backup.run();
  await until(() => mark(draft.id));
  const [ref] = it.box.drafts.keys();
  it.box.drafts.set(ref!, mime({ messageId: 'x@x.example', from: me, to: [it.ines], subject: 'Samples', text: 'Changed there.', at: Date.now(), headers: { 'X-Deft-Mail-Draft': draft.id } }));
  await it.one.restart(() => restore(filesIn(place.path), newest(backups), () => {}));
  const maya = await it.one.signIn('u_maya', it.one.page());
  check();
  await until(() => it.box.drafts.size === 0, 'the copy lies there without its warning');
  const all = await it.drafts(maya), warns = all.every((one: { mayHaveGone: string }) => one.mayHaveGone.includes('may have gone out'));
  expect([all.map(words).sort(), warns]).toEqual([['Changed there.', 'The grey one.'], true]);
  await it.one.running.stop();
  place.remove();
});

test('a mail server that hangs at a draft holds up nobody but its own mailbox', async () => {
  it = await start();
  const other = it.one.connect('u_maya', 'maya@second.example', { style: 'folders' });
  await it.one.live(other.id);
  let asked = false;
  it.one.deps.providers.of(it.mailbox).saveDraft = (_before, _mime, signal) => new Promise((_, fail) => { asked = true; signal.addEventListener('abort', () => fail(new Error('stopped'))); });
  await it.draft();
  await until(() => asked);
  await it.draft({ mailbox: other.id, from: 'maya@second.example' });
  await until(() => other.box.drafts.size === 1, 'the other mailbox waits');
});
