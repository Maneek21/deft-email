/** A mailbox at Gmail that changes its way in while things go on, while something hangs, and while the server is killed between two steps. */
import { copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { NAMES } from '../../server/mailboxes/away.ts';
import { wayOf } from '../../server/mailboxes/way.ts';
import { readState } from '../../server/providers/imap/changes.ts';
import { headers } from '../../server/providers/gmail/heads.ts';
import type { MailProvider, RemoteMessage } from '../../server/providers/provider.ts';
import { QUIET } from '../../server/send/copies.ts';
import { look, put, type Here } from '../../server/sync/changes.ts';
import { PAUSE } from '../../server/sync/keep.ts';
import { until } from '../help/server.ts';
import { twoWays, type TwoWays } from './two-ways.ts';

const EMAIL = 'ways@studio.example', INES = 'ines@northwind.example', MINUTE = 60_000;
let it: TwoWays;
beforeEach(async () => { PAUSE.ms = 10; QUIET.ms = 30; it = await twoWays(EMAIL); });
afterEach(async () => { NAMES.ms = 40_000; await it.stop(); });
const letters = (count: number, more: (i: number) => object = () => ({})) => Array.from({ length: count }, (_, i) => it.box.deliver({ subject: `Letter ${i}`, messageId: `m${i}`, at: Date.now() - (i + 1) * MINUTE, ...more(i) }));
const refs = () => it.file().refs().sort(), atGoogle = () => it.box.mails().map((mail) => mail.ref).sort();
const write = (subject: string, more = {}) => it.ask('newDraft', { in: { mode: 'new', mailbox: it.id, key: crypto.randomUUID(), subject, to: [{ name: '', email: INES }], html: `<p>${subject}</p>`, ...more } });
const send = async (draft: { id: string; revision: number }, more = {}) => it.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID(), ...more } });
const copyOf = (draft: string) => it.one.store.db.prepare('SELECT ref, revision, mark, seek FROM draft_copies WHERE draft = ?').get(draft) as { ref: string | null; revision: number; mark: string | null; seek: number } | undefined;
const drafts = () => [...it.box.drafts.values()].map((id) => headers(it.box.find(id)!.raw).get('subject'));

test('what the old way in still brings is not written: no mail, no point, no place of a sent mail', async () => {
  letters(3);
  await it.byPassword(); await it.live();
  const file = it.file(), { deps } = it.one, signal = new AbortController().signal;
  let answer = (_: Awaited<ReturnType<MailProvider['changes']>>) => {};
  const mail = (ref: string): RemoteMessage => ({ ref, threadRef: null, place: 'inbox', labels: [], unread: true, starred: false, at: Date.now(), raw: new TextEncoder().encode(`Message-ID: <late-${ref}@far.example>\r\nSubject: Late\r\n\r\nx`), headers: null, size: 1 });
  const provider = { changes: () => new Promise((done) => { answer = done; }) } as unknown as MailProvider;
  const old: Here = { deps, mailbox: it.id, provider, signal, file, way: wayOf(deps.store, it.id), may: async () => {}, relabel: false, strangers: new Set(), looks: 0 }, looking = look(old).then(() => 'written', () => 'not written');
  await until(() => answer.length === 1, 'nobody asked');
  await it.byGoogle(); await it.live();
  const point = file.state('changes');
  answer({ changes: [{ is: 'new', message: mail('1:9:INBOX') }], state: '1{}', more: false, lost: false });
  expect(await looking).toBe('not written');
  await expect(put(old, [mail('1:10:INBOX')])).rejects.toThrow('another way in');
  // There and back is no way to look the same again.
  await it.byPassword(); await it.live();
  await expect(put(old, [mail('1:11:INBOX')])).rejects.toThrow('another way in');
  expect([file.refs().length, point === file.state('changes')]).toEqual([3, false]);
});

test('a mail that is leaving by the old way in: its place there is not taken for one at Google, and it is known in Sent', async () => {
  letters(2);
  await it.byGoogle(); await it.live();
  it.google.behaviour.slowMs = 0;
  const draft = await write('On its way');
  await send(draft);
  // The answer of Google comes when the mailbox has a password again.
  let going: () => void = () => {};
  const { one } = it, provider = one.deps.providers.of(it.id), real = provider.send.bind(provider);
  provider.send = async (mail, signal) => { const result = await real(mail, signal); await new Promise<void>((done) => { going = done; }); return result; };
  one.clock.ahead += MINUTE;
  one.deps.inside.emit('outgoing', it.id);
  await until(() => it.box.went.length === 1, 'it did not go');
  expect((await it.byPassword()).status).toBe(200);
  going();
  await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'accepted'").get(), 'the answer was not written down');
  const ref = () => one.store.db.prepare('SELECT copy_ref FROM outgoing').pluck().get() as string | null;
  expect(ref()).not.toBe(it.box.mails('sent')[0]!.ref);
  await it.live();
  await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE copy = 'filed'").get(), 'its copy was not found');
  expect(it.file().byRef(ref()!)?.remotePlace).toBe('sent');
  // And back: the place goes along under its new name.
  await it.byGoogle();
  expect(ref()).toBe(it.box.mails('sent')[0]!.ref);
  expect(it.box.went).toHaveLength(1);
});

test('killed between the two files: everything is compared, and no mail is there twice', async () => {
  const money = it.box.labels[1]!.id;
  letters(12, (i) => ({ place: i % 5 === 4 ? 'archive' : 'inbox', starred: i === 3, labels: i % 3 ? [] : [money] }));
  await it.byPassword(); await it.live();
  const row = (await it.ask('threads', { in: { where: 'inbox' } })).threads[1];
  await it.ask('addNote', { params: { id: row.id }, in: { key: crypto.randomUUID(), text: 'Ask Jonas', mentions: [] } });
  const before = it.picture(), path = join(it.one.config.data, 'mailboxes', `${it.id}.db`), notes = () => it.one.store.db.prepare('SELECT thread, text FROM notes').all(), noted = notes();
  it.file().db.pragma('wal_checkpoint(TRUNCATE)');
  copyFileSync(path, `${path}.before`);
  await it.byGoogle(); await it.live();
  // The workspace file has the change, and the one of the mailbox is as it was before.
  await it.one.restart(() => { for (const end of ['-wal', '-shm']) rmSync(`${path}${end}`, { force: true }); copyFileSync(`${path}.before`, path); });
  it.maya = await it.one.signIn('u_maya');
  await until(() => it.file().state<number>('way') === 1, 'nobody noticed'); await it.live();
  expect([it.picture(), refs(), notes()]).toEqual([before, atGoogle(), noted]);
  // The other way round too: a point of Google is no point over IMAP.
  expect(readState('15000')).toBeNull();
  expect(readState('1{"INBOX":{"v":"1","n":2,"c":1}}')).not.toBeNull();
});

test('when the change fails the old way goes on, and when it takes too long to name every mail it is done without the names', async () => {
  const ids = letters(8);
  await it.byPassword(); await it.live();
  it.google.behaviour.companySaysNo = true;
  expect((await it.finish(await it.begin())).status).toBe(400);
  expect([it.one.store.mailbox(it.id)!.kind, wayOf(it.one.store, it.id)]).toEqual(['imap', 0]);
  it.way!.imap.add(Buffer.from('Message-ID: <later@far.example>\r\nSubject: Later\r\n\r\nx'));
  await it.ask('checkNow', { params: { id: it.id } });
  await until(() => it.file().byMessageId('later@far.example').length, 'the old way does not go on');
  it.box.deliver({ messageId: 'later@far.example', raw: new TextEncoder().encode('Message-ID: <later@far.example>\r\nSubject: Later\r\n\r\nx') });
  const before = it.picture();
  it.google.behaviour.companySaysNo = false;
  NAMES.ms = 300;
  it.way!.imap.script = ({ line }) => /FETCH 1:\*.*X-GM-MSGID/i.test(line);
  const began = Date.now();
  await it.byGoogle();
  expect(Date.now() - began).toBeLessThan(5000);
  await it.live();
  expect(it.picture()).toEqual(before);
  expect(refs()).toEqual(atGoogle());
  expect(ids).toHaveLength(8);
});

test('without the names, a mail that can not be had yet keeps its old copy until it is here, and one that was deleted goes then', async () => {
  const ids = letters(8);
  await it.byPassword(); await it.live();
  const row = (await it.ask('threads', { in: { where: 'inbox' } })).threads.find((one: { subject: string }) => one.subject === 'Letter 3');
  await it.ask('addNote', { params: { id: row.id }, in: { key: crypto.randomUUID(), text: 'Ask Jonas', mentions: [] } });
  const before = it.picture();
  it.box.removeElsewhere(ids[6]!);
  it.google.behaviour.sick.set(ids[3]!, 'always');
  it.way!.imap.login = 'NO [AUTHENTICATIONFAILED] Invalid credentials'; it.way!.imap.cutAll();
  await it.byGoogle(); await it.live();
  expect(it.picture()).toEqual(before);
  expect(refs().filter((ref) => !ids.includes(ref))).toHaveLength(2);
  it.google.behaviour.sick.clear();
  it.one.clock.ahead += 3 * MINUTE;
  await it.ask('checkNow', { params: { id: it.id } });
  await until(() => refs().join() === atGoogle().join(), 'the two are not settled');
  expect(it.picture()).toEqual(before.filter((mail) => mail[0] !== 'm6'));
  // From now on refs are of one kind again, and nothing waits for a better name.
  await until(() => it.file().state('renamed') === 0 && it.file().state<string[]>('doubt')!.length === 0, 'it still takes the refs for new ones');
  expect(it.file().hasThread(row.id)).toBe(true);
});

test('labels move together with the mails: no list of one is empty in between, and an undo from before finds its label', async () => {
  const [suppliers, money] = it.box.labels.map((label) => label.id) as [string, string];
  letters(9, (i) => ({ labels: i % 3 === 0 ? [money] : i % 3 === 1 ? [suppliers, money] : [] }));
  await it.byPassword(); await it.live();
  const label = (name: string) => it.one.store.labels(it.id).find((one) => one.name === name)!.id, list = async (name: string) => (await it.ask('threads', { in: { where: 'all', label: label(name) } })), old = label('Money');
  const before = await list('Money'), row = (await it.ask('threads', { in: { where: 'inbox' } })).threads.find((one: { subject: string }) => one.subject === 'Letter 0'), action = crypto.randomUUID();
  expect(before.total).toBe(6);
  await it.ask('act', { in: { id: action, threads: [{ id: row.id, seen: row.version }], do: 'label', label: old, on: false } });
  await until(() => !it.one.store.db.prepare('SELECT 1 FROM wishes').get(), 'IMAP was not told');
  it.box.elsewhere(it.box.mails()[0]!.ref, { removeLabels: [money] });
  // Google is slow from now on: what is seen right after the change is what the change itself has written.
  let shown: { total: number; threads: { labels: string[] }[] } | undefined, unread = -1;
  const { inside } = it.one.deps;
  inside.prependOnceListener('mailbox', () => { const file = it.file(); unread = file.labels().find((one) => one.name === 'Money')!.unread; shown = { total: Object.values(file.counts(`label:${label('Money')}`)).reduce((sum, one) => sum + one.count, 0), threads: file.list({ list: `label:${label('Money')}`, limit: 50 }) }; });
  const { heard, stop } = await it.maya.listen((await it.ask('me')).event);
  await it.byGoogle();
  expect(label('Money')).not.toBe(old);
  expect([shown!.total, shown!.threads.length, unread, shown!.threads.every((one) => one.labels.includes(label('Money')) && !one.labels.includes(old))]).toEqual([5, 5, 5, true]);
  await it.live();
  expect((await list('Suppliers')).total).toBe(3);
  await until(() => heard.some(({ event }) => event.is === 'labels' && event.labels.some((one) => one.id === label('Money'))) && heard.some(({ event }) => event.is === 'threads' && event.rows.some((one) => one.labels.includes(label('Money')))), 'the pages do not hear of it');
  await stop();
  await it.ask('undo', { params: { id: action } });
  await until(() => it.box.mails().find((mail) => mail.messageId === 'm0')!.labels.includes(money), 'the label did not come back');
});

test('the copy of a draft: found by its own Message-ID, made anew when it is nowhere, and one that was sent from there says so', async () => {
  letters(2);
  await it.byPassword(); await it.live();
  await it.ask('addSendAs', { params: { id: it.id }, in: { address: { name: '', email: 'maya@second.example' } } });
  const [found, lost, sent] = [await write('Found', { from: 'maya@second.example' }), await write('Lost'), await write('Sent there')];
  await until(() => [found, lost, sent].every((one) => copyOf(one.id)?.mark), 'no copies over IMAP');
  // Another sender by now: the copy that lies there still has the old one in its name.
  const raw = (subject: string) => it.way!.imap.letters.find((letter) => letter.raw.includes(`Subject: ${subject}\r\n`))!.raw;
  for (let i = 0; i < 10; i++) it.box.newDraft(new TextEncoder().encode(`Message-ID: <own${i}@far.example>\r\nSubject: Mine ${i}\r\n\r\nx`), Date.now());
  const place = it.box.newDraft(raw('Found'), Date.now() - MINUTE);
  it.box.deliver({ raw: raw('Sent there'), place: 'sent' });
  await it.byGoogle();
  await until(() => copyOf(found.id)?.ref?.includes(place) && copyOf(lost.id)?.ref, 'the copies were not found or made');
  expect(copyOf(found.id)).toMatchObject({ seek: 0, mark: expect.any(String) });
  expect(drafts().filter((subject) => !subject!.startsWith('Mine')).sort()).toEqual(['Found', 'Lost']);
  await until(async () => (await it.ask('drafts')).drafts.find((one: { id: string }) => one.id === sent.id).mayHaveGone?.includes('sent from another mail program'), 'it does not say so');
  // It goes on as one copy.
  const now = (await it.ask('drafts')).drafts.find((one: { id: string }) => one.id === lost.id);
  await it.ask('saveDraft', { params: { id: lost.id }, in: { revision: now.revision, subject: 'Lost and found' } });
  await until(() => drafts().includes('Lost and found'), 'the copy is not kept any more');
  expect(drafts().filter((subject) => subject!.startsWith('Lost'))).toEqual(['Lost and found']);
});

test('a copy that is just being written when the way in changes: its old place is not written down, and it is not there twice', async () => {
  letters(1);
  await it.byGoogle(); await it.live();
  const provider = it.one.deps.providers.of(it.id), real = provider.saveDraft!.bind(provider);
  let going: () => void = () => {}, made = '';
  provider.saveDraft = async (...given) => { made = await real(...given); await new Promise<void>((done) => { going = done; }); return made; };
  const draft = await write('Just now');
  await until(() => made, 'no copy was made');
  expect((await it.byPassword()).status).toBe(200);
  going();
  await until(() => copyOf(draft.id)?.mark, 'no copy over IMAP');
  expect(copyOf(draft.id)!.ref).toMatch(/^\d+:\d+:/);
  expect(it.way!.imap.letters.filter((letter) => letter.raw.includes('Subject: Just now'))).toHaveLength(1);
  // It lies at Google too, as Gmail would show one and the same draft both ways: it is found there and stays one.
  await it.byGoogle();
  await until(() => copyOf(draft.id)?.ref?.startsWith('draft:') && copyOf(draft.id)?.mark, 'it was not found');
  expect(drafts()).toEqual(['Just now']);
});

test('what was learned about the size from the old way is forgotten', async () => {
  letters(1);
  await it.byPassword(); await it.live();
  it.one.store.changeMailbox(it.id, { largest: 6_000_000, largestAt: it.one.store.now() });
  await it.byGoogle();
  expect(it.one.store.mailbox(it.id)).toMatchObject({ kind: 'gmail', largest: null, largestAt: null });
});

test('labels that change their ids among each other: each keeps its mail, its number and its colour, and one that is gone gives its old id away', async () => {
  // Over IMAP the id of a label is its name. At Google the one called Suppliers has the id Money and the other way round, and Plans has the id Old.
  it.box.labels.splice(0, Infinity, ...([['Money', 'Suppliers'], ['Suppliers', 'Money'], ['Old', 'Plans'], ['Label_9', 'Old']] as const).map(([id, name]) => ({ id, name, type: 'user' as const })));
  letters(12, (i) => ({ labels: [['Money'], ['Suppliers', 'Label_9'], ['Money', 'Suppliers', 'Old']][i % 3] }));
  await it.byPassword(); await it.live();
  const labels = () => it.one.store.labels(it.id).filter((label) => label.name !== 'Old'), of = (name: string) => it.one.store.labels(it.id).find((label) => label.name === name)!.id;
  const all = () => ({
    labels: Object.fromEntries(labels().map((label) => [label.name, [label.color, label.unread, it.file().list({ list: `label:${label.id}`, limit: 50 }).map((row) => row.subject).sort().join()]])),
    mails: it.picture().map((mail) => [mail[0], String(mail[6]).split(',').filter((name) => name !== 'Old').join()]),
  });
  for (const [name, color] of [['Money', '#3b7a57'], ['Suppliers', '#a4452c'], ['Old', '#000000']] as const) await it.ask('changeLabel', { params: { id: of(name) }, in: { color } });
  it.box.dropLabel('Label_9');
  const before = all();
  // What the change itself has written, before anything is compared.
  let after: unknown;
  it.one.deps.inside.prependOnceListener('mailbox', () => { after = all(); });
  await it.byGoogle();
  expect(after).toEqual(before);
  expect(before.labels).toMatchObject({ Money: ['#3b7a57', 8, expect.any(String)], Suppliers: ['#a4452c', 8, expect.any(String)], Plans: [null, 4, expect.any(String)] });
});

test('back to a password: only as this very mailbox, also when the servers are typed by hand', async () => {
  letters(1);
  await it.byGoogle(); await it.live();
  const no = await it.byPassword({ user: 'jonas@studio.example' });
  expect([no.status, no.body.error.code]).toEqual([409, 'another-mailbox']);
  expect(it.way!.imap.heard).toEqual([]);
  expect(it.one.store.mailbox(it.id)!.kind).toBe('gmail');
  // Capitals are no other name.
  expect((await it.byPassword({ user: 'Ways@Studio.Example' })).status).toBe(200);
  expect(it.one.store.mailbox(it.id)!.kind).toBe('imap');
});
