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

test.each(Array.from({ length: 90 }, (_, n) => n))('again %i', async () => {
  it = await start();
  const provider = it.one.deps.providers.of(it.mailbox), read = provider.readDraft!.bind(provider);
  provider.readDraft = async () => { throw new Error('the line was cut'); };
  const draft = await it.draft();
  await until(() => it.box.drafts.size === 1);
  await quiet(50);
  expect(mark(draft.id)).toBeNull();
  provider.readDraft = read;
  const [ref] = it.box.drafts.keys();
  it.box.drafts.set(ref!, mime({ messageId: 'x@x.example', from: me, to: [it.ines], subject: 'Samples', text: 'Changed there.', at: Date.now() }));
  // After a broken line it rests for a moment.
  it.one.clock.ahead += 60_000;
  await it.save(draft, { html: '<p>Typed here.</p>' });
  const both: Draft[] = await until(async () => { const all = await it.drafts(); return all.length === 2 && all; }, 'what was changed there is lost');
  expect(both.map((one) => [one.id === draft.id, words(one)]).sort()).toEqual([[false, 'Changed there.'], [true, 'Typed here.']]);
  await until(() => text().sort().join() === 'Changed there.,Typed here.').catch((error) => { console.log('STUCK', JSON.stringify([text(), Date.now() + it.one.clock.ahead, it.one.store.db.prepare('SELECT * FROM draft_copies').all().map((one: any) => ({ ...one, words: undefined })), it.one.store.db.prepare('SELECT id, revision, saved_at, sent_at, may_have_gone FROM drafts').all()])); throw error; });
});
