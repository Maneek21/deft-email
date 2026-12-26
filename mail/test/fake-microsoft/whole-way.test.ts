/** One whole way with a mailbox at Microsoft: connected, filled, read, starred, moved, archived, answered, sent with a large file, searched, signed out at Microsoft and in again. And what may go wrong on it. */
import { fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { hurry } from '../../server/providers/graph/test/world.ts';
import { QUIET } from '../../server/send/copies.ts';
import { GRACE } from '../../server/send/dispatch.ts';
import { NOT_TO_WHOM } from '../../server/send/outgoing.ts';
import { PAUSE } from '../../server/sync/keep.ts';
import { rig, until, type Page, type Rig } from '../help/server.ts';
import type { Birth } from './child.ts';
import { startFakeMicrosoft, type FakeMicrosoft, type MicrosoftMailbox } from './index.ts';

const EMAIL = 'maya@studio.example', INES = 'ines@northwind.example', MINUTE = 60_000, MB = 1024 * 1024, grace = GRACE.ms;
let one: Rig, microsoft: FakeMicrosoft, box: MicrosoftMailbox, maya: Page, suppliers: string, money: string;
beforeEach(async () => {
  PAUSE.ms = 20; QUIET.ms = 30;
  hurry(EMAIL);
  microsoft = await startFakeMicrosoft();
  microsoft.behaviour.counts = false;
  box = microsoft.account(EMAIL, 'Maya Lindqvist');
  suppliers = box.makeFolder('Suppliers'); money = box.makeFolder('Money', suppliers);
  one = await rig({ config: { microsoft: microsoft.config } });
  maya = await one.signIn('u_maya');
});
afterEach(async () => { GRACE.ms = grace; await one.stop(); await microsoft.stop(); });

const ask = async (...it: Parameters<Page['ask']>) => { const { status, body } = await maya.ask(...it); expect(status, JSON.stringify(body)).toBe(200); return body; };
const signIn = async (id?: string) => {
  const given = { kind: 'microsoft', browser: maya.browser }, { goTo } = id ? await ask('reconnect', { params: { id }, in: given }) : await ask('connect', { in: given }), back = await microsoft.agree(goTo, EMAIL);
  return (await ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).mailbox;
};
const list = async (where: string, more = {}) => (await ask('threads', { in: { where, ...more } })).threads as { id: string; subject: string; version: number }[];
const by = async (where: string, subject: string) => (await list(where)).find((row) => row.subject === subject);
const act = async (where: string, subject: string, what: object) => { const row = (await by(where, subject))!; expect(row, `${subject} in ${where}`).toBeDefined(); await ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row.id, seen: row.version }], ...what } }); return row.id; };
const there = (subject: string) => box.mails().find((mail) => mail.subject === subject)!;
const live = (id: string) => until(() => one.store.mailbox(id)!.health.state === 'live' && one.store.mail(id).state<{ over: boolean }>('fill')?.over, 'it did not fill');
const send = async (id: string, draft: { id: string; revision: number }, more: object = {}) => { await ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID(), ...more } }); one.clock.ahead += MINUTE; one.deps.inside.emit('outgoing', id); };
const newDraft = (id: string, more: object) => ask('newDraft', { in: { mode: 'new', mailbox: id, key: crypto.randomUUID(), to: [{ name: '', email: INES }], html: '<p>Hello</p>', ...more } });
const draftNow = async (id: string) => (await ask('drafts')).drafts.find((one: { id: string }) => one.id === id);
const state = () => one.store.db.prepare('SELECT state FROM outgoing ORDER BY made_at DESC').pluck().get();

test('connected, filled, read, starred, moved, archived, answered, sent with a large file, searched, signed out and in again', { timeout: 40_000 }, async () => {
  for (let i = 0; i < 120; i++) box.deliver({ subject: `Letter ${i}`, at: Date.now() - (i + 10) * MINUTE });
  box.deliver({ subject: 'Which paper?', messageId: 'paper@northwind.example', text: 'The grey one or the white one?', at: Date.now() - MINUTE });
  const { id } = await signIn();
  await live(id);
  expect((await ask('threads', { in: { where: 'inbox' } })).total).toBe(121);
  expect(one.store.labels(id).map((label) => [label.name, label.kind]).sort()).toEqual([['Suppliers', 'folder'], ['Suppliers/Money', 'folder']]);

  const paper = await act('inbox', 'Which paper?', { do: 'star', star: true });
  await act('inbox', 'Which paper?', { do: 'read', read: true });
  await act('inbox', 'Letter 3', { do: 'move', to: 'archive' });
  await act('inbox', 'Letter 4', { do: 'move', to: 'bin' });
  await act('inbox', 'Letter 5', { do: 'label', label: one.store.labels(id).find((label) => label.name === 'Suppliers/Money')!.id, on: true });
  await until(() => there('Which paper?').starred && !there('Which paper?').unread && there('Letter 3').place === 'archive' && there('Letter 4').place === 'bin' && there('Letter 5').labels[0] === money, 'Microsoft did not hear it');

  // New mail stands there with nothing pressed, also when a rule has put it into a folder.
  box.deliver({ subject: 'Filed by a rule', folder: suppliers });
  one.deps.inside.emit('check', id);
  await until(async () => (await list('all', { label: one.store.labels(id).find((label) => label.name === 'Suppliers')!.id })).some((row) => row.subject === 'Filed by a rule'), 'the filed mail did not come');

  const [message] = (await ask('thread', { params: { id: paper } })).messages, draft = await ask('newDraft', { in: { mode: 'reply', mailbox: id, thread: paper, answers: message.id, key: crypto.randomUUID(), html: '<p>The grey one.</p>' } });
  await until(() => box.drafts().length === 1, 'no copy of the draft came to Microsoft');
  const bytes = Buffer.alloc(8 * MB, 5), added = await maya.ask('addFile', { params: { id: draft.id }, body: new Uint8Array(bytes), headers: { 'Content-Type': 'application/pdf', 'X-File-Name': 'plan.pdf' } });
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  const now = await until(async () => { const it = await draftNow(draft.id); return it.files.length === 1 && it; });
  await send(id, now);
  await until(() => box.went.length === 1, 'the answer did not go', 20_000);
  expect(box.went[0]).toMatchObject({ to: [INES], files: [{ name: 'plan.pdf' }] });
  expect(box.went[0]!.files[0]!.bytes.equals(bytes)).toBe(true);
  expect(Buffer.from(box.went[0]!.wire).toString('latin1').slice(0, 2000)).toMatch(/^In-Reply-To: <paper@northwind\.example>/m);
  await until(async () => { const { messages } = await ask('thread', { params: { id: paper } }); return messages.length === 2 && messages[1].outgoing.state === 'accepted' && one.store.mail(id).message(messages[1].id)?.place === 'sent'; }, 'its copy did not come into the thread');
  await until(() => box.drafts().length === 0, 'something is left in Drafts');
  expect(box.mails('sent')).toHaveLength(1);

  expect((await ask('search', { in: { q: 'grey white' } })).hits.map((hit: { thread: { id: string } }) => hit.thread.id)).toEqual([paper]);

  // The person changes the password at Microsoft.
  microsoft.takeAway(EMAIL);
  await ask('checkNow', { params: { id } });
  await until(() => one.store.mailbox(id)!.health.state === 'signed-out', 'it did not notice');
  await act('inbox', 'Letter 7', { do: 'move', to: 'archive' });
  box.deliver({ subject: 'While you were away' });
  expect((await signIn(id)).id).toBe(id);
  await until(async () => there('Letter 7').place === 'archive' && await by('inbox', 'While you were away'), 'it did not go on');
  expect(box.went).toHaveLength(1);
});

test('a lost answer is unsure for a moment, and what lies in Sent says that it went, also under another Message-ID', async () => {
  microsoft.behaviour.ownMessageIds = 'sent';
  microsoft.behaviour.loseSendAnswer = true;
  const { id } = await signIn();
  await live(id);
  await send(id, await newDraft(id, { subject: 'Once' }));
  await until(() => state() === 'accepted', 'it stayed unsure');
  await new Promise((done) => setTimeout(done, 300));
  expect(box.went).toHaveLength(1);
});

test('an archived mail is put into a folder and taken back: it lies in the archive again, here and at Microsoft', async () => {
  const ref = box.deliver({ subject: 'Which paper?', place: 'archive' }), { id } = await signIn(), at = () => box.mails().find((it) => it.ref === ref);
  await live(id);
  const row = (await by('archive', 'Which paper?'))!, { id: press } = await ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row.id, seen: row.version }], do: 'label', label: one.store.labels(id).find((label) => label.name === 'Suppliers')!.id, on: true } });
  await until(() => at()!.labels[0] === suppliers, 'Microsoft did not hear it');
  await ask('undo', { params: { id: press } });
  await until(() => at()!.labels.length === 0, 'the undo was not told');
  expect(at()).toMatchObject({ place: 'archive', labels: [] });
});
test('a mail that lies in a folder already is not taken out of it by Archive, and is shown where it lies', async () => {
  const ref = box.deliver({ subject: 'Filed', folder: suppliers }), { id } = await signIn(), file = () => one.store.mail(id), label = () => one.store.labels(id).find((it) => it.name === 'Suppliers')!.id;
  await live(id);
  // The first list is told to its end. Then nobody here has heard of the folder.
  await new Promise((done) => setTimeout(done, 500));
  file().change([{ ref, place: 'inbox', labels: [], unread: true, starred: false }]);
  await act('inbox', 'Filed', { do: 'move', to: 'archive' });
  await until(() => (one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0, 'it was not told');
  expect(box.mails().find((it) => it.ref === ref)).toMatchObject({ labels: [suppliers] });
  expect(file().byRef(ref)).toMatchObject({ place: 'archive', labels: [label()] });
});

test('a folder that gets another name in Outlook has it here with the next look', async () => {
  const { id } = await signIn();
  await live(id);
  box.renameFolder(suppliers, 'Printers');
  one.deps.inside.emit('check', id, false);
  await until(() => one.store.labels(id).map((label) => label.name).sort().join() === 'Printers,Printers/Money', 'the folders have their old names');
});

// Microsoft does what it is asked, and the server never hears of it.
const STEPS = [['the mail is put into Drafts', /POST .*\/messages$/], ['it is made ready to go', /PATCH .*\/messages\//], ['it is told to go', /POST .*\/send$/]] as const;
const held = (on: RegExp) => new Promise<void>((then) => { microsoft.behaviour.hold = { on, then }; });
/** The first look in Sent can fall together with the start of the mailbox. Then it is looked for again five minutes later. */
const lookAgain = async (id: string) => { await live(id); await new Promise((done) => setTimeout(done, 200)); one.clock.ahead += 6 * MINUTE; one.deps.inside.emit('check', id); };

test.each(STEPS)('the server is stopped while %s: the mail goes once, and the page says so', { repeats: 19, timeout: 30_000 }, async (_, on) => {
  GRACE.ms = 50;
  const { id } = await signIn();
  await live(id);
  // No copy of the draft is made before it is sent.
  QUIET.ms = 60_000;
  const ended = held(on);
  await send(id, await newDraft(id, { subject: 'Once' }));
  await ended;
  await one.restart();
  await lookAgain(id);
  await until(() => state() === 'accepted', 'nobody says that it went').catch((error) => { console.log('STUCK', JSON.stringify({ now: Date.now(), ahead: one.clock.ahead, rows: one.store.db.prepare('SELECT * FROM outgoing').all(), health: one.store.mailbox(id)!.health, drafts: box.drafts().length, went: box.went.length, calls: box.calls.slice(-25).map((call) => call.name) }, (_key, value) => (Buffer.isBuffer(value) || value?.type === 'Buffer' ? 'bytes' : typeof value === 'string' && value.length > 200 ? value.slice(0, 200) : value))); throw error; });
  await until(() => box.drafts().length === 0, 'something is left in Drafts');
  expect(box.went).toHaveLength(1);
  expect(box.mails('sent')).toHaveLength(1);
});

test.each(STEPS)('the server is killed while %s: it never goes twice, and what is said of it is true', async (_, on) => {
  const goes = on.source.includes('send') ? 1 : 0, ready = on.source.startsWith('PATCH');
  const { id } = await signIn();
  await live(id);
  QUIET.ms = 60_000;
  const draft = await newDraft(id, { subject: 'Once' });
  await ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID() } });
  await one.restart(async () => {
    const ended = held(on), birth: Birth = { config: one.config, ahead: one.clock.ahead += MINUTE };
    const child = fork(join(import.meta.dirname, 'child.ts'), [], { env: { ...process.env, KILL_BIRTH: JSON.stringify(birth) }, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }), gone = new Promise<void>((done) => { child.once('exit', () => done()); });
    await Promise.race([ended, gone.then(() => { throw new Error('the server ended by itself'); })]);
    child.kill('SIGKILL');
    await gone;
  });
  await until(() => ['unsure', 'accepted'].includes(String(state())), 'nobody says what became of it');
  await lookAgain(id);
  if (goes) await until(() => state() === 'accepted', 'it went, and nobody says so');
  await new Promise((done) => setTimeout(done, 500));
  expect(box.went).toHaveLength(goes);
  expect(state()).toBe(goes ? 'accepted' : 'unsure');
  // What was told to go may still go: it stays where it is until somebody has decided.
  expect(box.drafts()).toHaveLength(ready ? 1 : 0);
});

test('nobody knows whether it went, the person says that it did not and sends it again: it goes once, and nothing is left in Drafts', async () => {
  const { id } = await signIn();
  await live(id);
  QUIET.ms = 60_000;
  microsoft.behaviour.say.push({ status: 500, on: /messages\.send/ });
  await send(id, await newDraft(id, { subject: 'Once' }));
  await until(() => state() === 'unsure', 'it is not unsure');
  expect(box.drafts()).toHaveLength(1);
  const { draft } = await ask('settle', { params: { id: one.store.db.prepare('SELECT id FROM outgoing').pluck().get() as string }, in: { say: 'back-to-draft', key: crypto.randomUUID() } });
  await send(id, draft, { sureItDidNotGo: true });
  await until(() => box.went.length === 1 && state() === 'accepted', 'it did not go');
  await until(() => box.drafts().length === 0, 'something is left in Drafts');
});

test('Microsoft wants a pause, and meanwhile the person sends the copy from Outlook: it does not go twice, and nobody says who of the two has it', async () => {
  const { id } = await signIn();
  await live(id);
  QUIET.ms = 60_000;
  microsoft.behaviour.say.push({ status: 429, headers: { 'Retry-After': '90' }, on: /messages\.send/ });
  await send(id, await newDraft(id, { subject: 'Once', to: [{ name: '', email: INES }, { name: '', email: 'jonas@northwind.example' }] }));
  await until(() => state() === 'queued' && box.drafts().length === 1, 'it does not wait');
  await box.sendElsewhere(box.drafts()[0]!.id);
  // The pause itself is over in some milliseconds here. Whoever asks before that waits as long once more.
  await new Promise((done) => setTimeout(done, 200));
  one.clock.ahead += 3 * MINUTE; one.deps.inside.emit('outgoing', id);
  await until(() => state() === 'unsure', 'it is not unsure');
  await lookAgain(id);
  await until(() => one.store.db.prepare('SELECT text FROM outgoing').pluck().get() === NOT_TO_WHOM, 'nobody says that it lies in Sent');
  expect(box.went).toHaveLength(1);
  expect(box.mails('sent')).toHaveLength(1);
});

test('the same with the answer to an invitation: pressed again it goes once, and nothing is left in Drafts', async () => {
  box.deliver({ raw: Buffer.from(readFileSync(join(import.meta.dirname, '../../server/content/test/mails/invite-request.eml'), 'utf8').replaceAll('sam@b.example', EMAIL)) });
  const { id } = await signIn();
  await live(id);
  QUIET.ms = 60_000;
  const message = (await ask('thread', { params: { id: (await list('inbox'))[0]!.id } })).messages[0].id, answer = async () => { const out = await ask('answerInvite', { params: { id: message }, in: { key: crypto.randomUUID(), answer: 'yes' } }); one.clock.ahead += MINUTE; one.deps.inside.emit('outgoing', id); return out; };
  microsoft.behaviour.say.push({ status: 500, on: /messages\.send/ });
  const first = await answer();
  await until(() => state() === 'unsure', 'it is not unsure');
  expect(box.drafts()).toHaveLength(1);
  await ask('settle', { params: { id: first.id }, in: { say: 'back-to-draft', key: crypto.randomUUID() } });
  await answer();
  await until(() => box.went.length === 1 && state() === 'accepted', 'it did not go');
  await until(() => box.drafts().length === 0, 'something is left in Drafts');
});
test('Microsoft answers with 5xx for ten minutes: nothing is lost, nothing is said to be gone, and it goes on by itself', async () => {
  for (let i = 0; i < 30; i++) box.deliver({ subject: `Letter ${i}`, at: Date.now() - (i + 1) * MINUTE });
  const { id } = await signIn();
  await live(id);
  const refs = one.store.mail(id).refs().length;
  microsoft.behaviour.away = true;
  await act('inbox', 'Letter 1', { do: 'move', to: 'archive' });
  box.deliver({ subject: 'Meanwhile' });
  await send(id, await newDraft(id, { subject: 'Waits' }));
  await until(() => one.store.mailbox(id)!.health.state === 'trouble', 'nobody hears of it');
  expect(one.store.mailbox(id)!.health).toMatchObject({ text: 'Microsoft could not do this right now.' });
  expect(one.store.mail(id).refs().length).toBe(refs);
  expect(state()).toBe('queued');
  microsoft.behaviour.away = false;
  one.clock.ahead += 11 * MINUTE;
  one.deps.inside.emit('outgoing', id); one.deps.inside.emit('check', id);
  await until(async () => await by('inbox', 'Meanwhile') && there('Letter 1').place === 'archive', 'it did not go on');
  await until(() => box.went.length === 1, 'the mail did not go');
  expect(box.drafts()).toEqual([]);
  expect(one.store.mail(id).refs().length).toBeGreaterThanOrEqual(refs + 1);
});

test('a draft that somebody goes on with in Outlook comes back, and one that is sent from there warns', async () => {
  const { id } = await signIn();
  await live(id);
  const draft = await newDraft(id, { subject: 'Together', html: '<p>First words</p>' });
  const copy = await until(() => box.drafts()[0], 'no copy came to Microsoft');
  await until(() => one.store.db.prepare('SELECT mark FROM draft_copies').pluck().get(), 'the copy was not read back');
  box.editDraft(copy.id, (words) => { words.body.content = words.body.content.replace('First words', 'Words from Outlook'); });
  one.deps.inside.emit('check', id);
  await until(async () => (await draftNow(draft.id)).html.includes('Words from Outlook'), 'what was written there did not come');
  await box.sendElsewhere(box.drafts()[0]!.id);
  one.deps.inside.emit('check', id);
  await until(async () => (await draftNow(draft.id)).mayHaveGone, 'the draft does not warn');
  expect(box.went).toHaveLength(1);
});
