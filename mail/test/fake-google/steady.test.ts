/** Google in bad weather, through the whole server: mail it says nothing about for a while, or never, a server that stops in between, and what is told twice. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { hurry } from '../../server/providers/gmail/test/world.ts';
import { QUIET } from '../../server/send/copies.ts';
import { tidy } from '../../server/send/dispatch.ts';
import { PAUSE } from '../../server/sync/keep.ts';
import { rig, until, type Page, type Rig } from '../help/server.ts';
import { startFakeGoogle, type FakeGoogle, type GoogleMailbox } from './index.ts';

const EMAIL = 'steady@studio.example', MINUTE = 60_000;
let one: Rig, google: FakeGoogle, box: GoogleMailbox, maya: Page, id: string;
beforeEach(async () => {
  PAUSE.ms = 5; QUIET.ms = 30;
  hurry(EMAIL);
  google = await startFakeGoogle();
  google.behaviour.counts = false;
  box = google.account(EMAIL, 'Maya Lindqvist', ['Money']);
  one = await rig({ config: { google: google.config } });
  maya = await one.signIn('u_maya');
});
afterEach(async () => { await one.stop(); await google.stop(); });

const bring = () => { id = one.store.addMailbox({ person: one.person('u_maya'), kind: 'gmail', name: 'Maya', email: EMAIL, signIn: { refresh: google.grant(EMAIL) }, can: { labels: true, searchAll: true } }); one.deps.inside.emit('mailbox', id); };
const file = () => one.store.mail(id);
const full = () => until(() => one.store.mailbox(id)!.health.state === 'live' && file().state<{ over: boolean }>('fill')?.over, 'it did not fill');
const waits = () => file().db.prepare('SELECT ref, old FROM core_later ORDER BY ref').all() as { ref: string; old: number }[];
const here = (ref: string) => file().byRef(ref);
const check = () => one.deps.inside.emit('check', id);
/** A whole round has begun and ended since now. */
const round = async () => { const before = one.store.mailbox(id)!.health; check(); await until(() => { const now = one.store.mailbox(id)!.health; return now.state === 'live' && before.state === 'live' ? now.checkedAt > before.checkedAt : now.state === 'live'; }, 'no round came to its end'); };
const act = async (ref: string, what: object) => { const { thread } = here(ref)!, row = file().row(thread)!; expect((await maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: thread, seen: row.version }], ...what } })).status).toBe(200); };

test('mail that Google says nothing about is written down, stops nobody, and is here as soon as it can be had, also after a restart', async () => {
  box.deliver({ subject: 'Old' });
  bring(); await full();
  const { heard, stop } = await maya.listen((await maya.ask('me')).body.event), arrived = () => heard.flatMap(({ event }) => (event.is === 'threads' ? event.arrived : []));
  const sick = [box.deliver({ subject: 'Sick one' }), box.deliver({ subject: 'Sick two' })], well = box.deliver({ subject: 'Well' });
  google.behaviour.sick.set(sick[0]!, 'always').set(sick[1]!, 'all');
  check();
  await until(() => here(well) && waits().length === 2, 'the two are not written down');
  expect(waits().map((it) => [it.ref, it.old])).toEqual(sick.sort().map((ref) => [ref, 0]));
  // The rest goes on: the point has moved, and what comes now is told.
  const next = box.deliver({ subject: 'Next' });
  check();
  await until(() => here(next), 'nothing came any more');
  expect(sick.map(here)).toEqual([null, null]);
  await stop();
  await one.restart();
  expect(waits()).toHaveLength(2);
  maya = await one.signIn('u_maya');
  const later = await maya.listen((await maya.ask('me')).body.event);
  google.behaviour.sick.delete(sick[0]!);
  one.clock.ahead += 3 * MINUTE;
  check();
  await until(() => here(sick[0]!), 'it did not come');
  await until(() => waits().length === 1, 'it is still written down');
  expect(waits().map((it) => it.ref)).toEqual([sick[1]]);
  // It is new to the person, and they are told once.
  const thread = here(sick[0]!)!.thread;
  await until(() => later.heard.some(({ event }) => event.is === 'threads' && event.arrived.includes(thread)), 'nobody was told');
  expect(arrived()).not.toContain(thread);
  await later.stop();
  // The other one is deleted. Nobody waits for it any more.
  box.removeElsewhere(sick[1]!);
  check();
  await until(() => !waits().length, 'it is waited for without an end');
  expect(file().refs().sort()).toEqual(box.mails().map((mail) => mail.ref).sort());
});

test('while Google answers about no mail, nothing moves and nothing is written down; after that all of it is here', async () => {
  for (let i = 0; i < 8; i++) box.deliver({ subject: `Letter ${i}` });
  bring(); await full();
  const point = file().state('changes');
  google.behaviour.mailsAway = true;
  const ids = Array.from({ length: 12 }, () => box.deliver());
  box.elsewhere(box.mails().at(-1)!.ref, { starred: true });
  check();
  await until(() => one.store.mailbox(id)!.health.state === 'trouble', 'nobody is told');
  expect(one.store.mailbox(id)!.health).toMatchObject({ text: 'Google could not do this right now.' });
  expect([file().state('changes'), waits(), ids.map(here).filter(Boolean)]).toEqual([point, [], []]);
  // Somebody opens one that is here and was never fetched whole: Google has trouble, and the mail is not gone.
  file().db.prepare('UPDATE messages SET whole = 0 WHERE ref = ?').run(box.mails().at(-1)!.ref);
  const { status, body } = await maya.ask('message', { params: { id: here(box.mails().at(-1)!.ref)!.id } });
  expect([status, body.error]).toEqual([503, { code: 'mail-not-now', text: 'Google has trouble with this mail right now.', fix: 'It is still there. Open it again in a few minutes.' }]);
  google.behaviour.mailsAway = false;
  check();
  await until(() => ids.every(here), 'mail is missing');
  await round();
  expect([waits(), here(box.mails().at(-1)!.ref)!.starred]).toEqual([[], true]);
});

test('the head of a mail is here and its text is not to be had right now: it says that this passes, the mail can be answered, and its words come when it is opened later', async () => {
  const ref = box.deliver({ subject: 'Which paper?', messageId: 'paper', text: 'The grey one or the white one?' });
  google.behaviour.sick.set(ref, 'raw');
  bring(); await full();
  const open = async () => (await maya.ask('message', { params: { id: here(ref)!.id } })).body, answer = async (mode: string) => { const { status, body } = await maya.ask('newDraft', { in: { mode, mailbox: id, thread: here(ref)!.thread, answers: here(ref)!.id, to: [{ name: '', email: 'ines@northwind.example' }], key: crypto.randomUUID(), html: '<p>The grey one.</p>' } }); return status === 200 ? maya.ask('send', { params: { id: body.id }, in: { revision: body.revision, key: crypto.randomUUID() } }) : { status, body }; };
  expect(await open()).toMatchObject({ text: '', missing: 'Google has trouble with this mail right now. It is still there. Open it again in a few minutes.' });
  expect((await answer('reply')).status).toBe(200);
  expect((await answer('forward')).body.error).toMatchObject({ code: 'no-text', text: expect.stringContaining('Google has trouble with this mail right now.'), fix: expect.stringContaining('in a few minutes') });
  google.behaviour.sick.clear();
  expect(await open()).toMatchObject({ text: 'The grey one or the white one?', missing: null });
});

test('a search that finds a mail which can not be had now does not count as complete, brings the others, and finds it the next time', async () => {
  const ids = Array.from({ length: 300 }, (_, i) => box.deliver({ subject: `Letter ${i}`, text: i > 290 && i < 294 ? 'the needle' : 'hay', at: Date.now() - i * MINUTE })), found = ids.slice(291, 294);
  google.behaviour.sick.set(found[1]!, 'always');
  google.behaviour.slowMs = 25;
  bring();
  await until(() => file().refs().length >= 5, 'nothing came');
  const search = async () => (await maya.ask('search', { in: { q: 'needle', mailbox: id } })).body as { hits: object[]; more: string }, over = () => until(async () => { const answer = await search(); return answer.more !== 'asking-provider' && answer; }, 'the search never ended');
  expect(await over()).toMatchObject({ hits: [{}, {}], more: 'provider-away' });
  google.behaviour.sick.clear();
  expect(await over()).toMatchObject({ hits: [{}, {}, {}], more: 'no' });
  google.behaviour.slowMs = 0;
  await full();
});

test('somebody goes on with a draft in Gmail, and once more while we look for it after a lost answer: all of it comes in, and nothing of theirs is deleted', async () => {
  bring(); await full();
  const provider = one.deps.providers.of(id), real = provider.saveDraft!.bind(provider), words = () => [...box.drafts.values()].map((mail) => Buffer.from(box.find(mail)!.raw).toString()), row = () => one.store.db.prepare('SELECT mark, wrote_revision AS wrote, revision FROM draft_copies').get() as { mark: string | null; wrote: number; revision: number } | undefined;
  const draft = (await maya.ask('newDraft', { in: { mode: 'new', mailbox: id, to: [{ name: '', email: 'ines@northwind.example' }], subject: 'Paper', html: '<p>First.</p>', key: crypto.randomUUID() } })).body;
  await until(() => row()?.mark, 'no copy');
  // The second one is written, and nobody hears of it.
  provider.saveDraft = async (...given) => { await real(...given); throw new Error('the line was cut'); };
  await maya.ask('saveDraft', { params: { id: draft.id }, in: { revision: draft.revision, subject: 'Paper two' } });
  await until(() => words().join().includes('Subject: Paper two') && row()!.wrote > row()!.revision, 'the second was not written');
  provider.saveDraft = real;
  // It is looked for: once somebody changes it before we read it, and once more right after.
  const [place] = [...box.drafts.keys()] as [string], edits = ['Changed there', 'And once more'];
  box.editDraft(place, (text) => text.replace('Paper two', edits.shift()!));
  google.behaviour.meanwhile = (name, query) => { if (name === 'drafts.get' && query.get('format') === 'minimal' && edits.length) box.editDraft(place, (text) => text.replace('Changed there', edits.shift()!)); };
  for (let looks = 0; edits.length && looks < 20; looks++) { one.clock.ahead += 10 * MINUTE; check(); await new Promise((done) => setTimeout(done, 50)); }
  expect(edits).toEqual([]);
  const there = () => words().map((text) => /Subject: (.*)/.exec(text)![1]!.trim()).sort();
  await until(() => there().join() === 'And once more,Changed there,Paper two', 'something is missing at Google');
  expect((await maya.ask('drafts')).body.drafts.map((it: { subject: string }) => it.subject).sort()).toEqual(['And once more', 'Changed there', 'Paper two']);
});

test('the filling goes on past a mail that can not be had, and brings it later', async () => {
  const ids = Array.from({ length: 130 }, (_, i) => box.deliver({ subject: `Letter ${i}`, at: Date.now() - i * MINUTE })), sick = [ids[3]!, ids[80]!, ids[81]!];
  for (const ref of sick) google.behaviour.sick.set(ref, 'always');
  bring(); await full();
  expect([file().refs().length, waits().map((it) => it.ref), waits()[0]!.old]).toEqual([127, sick.toSorted(), 1]);
  google.behaviour.sick.clear();
  one.clock.ahead += 3 * MINUTE;
  check();
  await until(() => file().refs().length === 130 && !waits().length, 'they did not come');
});

test('a comparison never drops the copy of a mail that Google says nothing about, and a wish for it waits', async () => {
  const money = box.labels[0]!.id, ids = Array.from({ length: 5 }, (_, i) => box.deliver({ subject: `Letter ${i}` }));
  bring(); await full();
  google.behaviour.sick.set(ids[1]!, 'always');
  // Every change of this mail is refused with a 5xx too.
  for (let i = 0; i < 400; i++) google.behaviour.say.push({ status: 503, on: /modify/ });
  await act(ids[1]!, { do: 'label', label: one.store.labels(id)[0]!.id, on: true });
  box.loseState(); box.removeElsewhere(ids[4]!);
  check();
  await until(() => file().state('compared') === file().state('compare') && file().state<number>('compare'), 'it was not compared');
  expect(ids.map((ref) => here(ref) !== null)).toEqual([true, true, true, true, false]);
  // Long after a wish that nobody wants to hear would have been given up.
  for (let i = 0; i < 10; i++) { one.clock.ahead += 10 * MINUTE; await round(); }
  expect(one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get()).toBe(1);
  expect(here(ids[1]!)!.labels).toHaveLength(1);
  google.behaviour.sick.clear(); google.behaviour.say.splice(0);
  one.clock.ahead += 10 * MINUTE;
  check();
  await until(() => box.mails().find((mail) => mail.ref === ids[1])!.labels.includes(money), 'the wish was lost');
}, 30_000);

test('after a gap the newest mail comes first', async () => {
  box.deliver({ subject: 'Old', at: Date.now() - 1000 * MINUTE });
  bring(); await full();
  const ids = Array.from({ length: 60 }, (_, i) => box.deliver({ subject: `Letter ${i}`, at: Date.now() - (60 - i) * MINUTE })), asked: string[] = [];
  box.loseState();
  google.behaviour.mailsAway = (ref) => { if (!asked.includes(ref)) asked.push(ref); return false; };
  check();
  await until(() => file().refs().length === 61, 'they did not come');
  const at = asked.map((ref) => ids.indexOf(ref));
  // A few are asked for together, so the order holds from one group to the next.
  expect(Math.min(...at.slice(0, 20))).toBeGreaterThan(Math.max(...at.slice(-20)));
});

test('what is told twice changes nothing and is said to nobody', async () => {
  const work = box.labels[0]!.id, ids = Array.from({ length: 6 }, (_, i) => box.deliver({ subject: `Letter ${i}` }));
  bring(); await full();
  const point = file().state<string>('changes')!;
  for (const ref of ids.slice(0, 3)) box.elsewhere(ref, { starred: true, addLabels: [work] });
  box.removeElsewhere(ids[4]!);
  const fresh = box.deliver({ subject: 'New' });
  check();
  await until(() => here(fresh) && !here(ids[4]!), 'it did not come');
  await round();
  const picture = () => file().db.prepare('SELECT name, thread, ref, place, unread, starred, labels, since FROM messages ORDER BY ref').all(), before = picture(), event = (await maya.ask('me')).body.event;
  // As a server of before wrote it, with a count behind it.
  file().setState('changes', `${point}/2`);
  await round(); await round();
  expect(file().state('changes')).toBe(String(box.history));
  expect(picture()).toEqual(before);
  expect(one.store.db.prepare("SELECT event FROM events WHERE n > ? AND event ->> 'is' = 'threads'").pluck().all(event)).toEqual([]);
});

test.each([['with its answer', false], ['with a lost answer', true]])('our own mail stands once in its thread from the first second on, also under a Message-ID of Google’s own: %s', async (_, lost) => {
  google.behaviour.ownMessageIds = true;
  google.behaviour.loseSendAnswer = lost;
  const asked = box.deliver({ subject: 'Which paper?', messageId: 'paper@northwind.example', at: Date.now() - MINUTE });
  bring(); await full();
  const { thread, id: answers } = here(asked)!, draft = (await maya.ask('newDraft', { in: { mode: 'reply', mailbox: id, thread, answers, key: crypto.randomUUID(), html: '<p>The grey one.</p>' } })).body;
  // The copy of an answer lies in its conversation.
  await until(() => box.drafts.size === 1, 'no copy of the draft');
  expect(box.find([...box.drafts.values()][0]!)!.threadId).toBe(asked);
  const out = (await maya.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID() } })).body, ours: number[] = [];
  const look = async () => { const { messages } = (await maya.ask('thread', { params: { id: thread } })).body, own = messages.filter((one: { mine: boolean }) => one.mine); ours.push(own.length); return own; };
  await look();
  one.clock.ahead += MINUTE;
  one.deps.inside.emit('outgoing', id);
  await until(async () => { const [own] = await look(); return own.outgoing.state === 'accepted' && file().hasMessage(own.id); }, 'its copy in Sent did not take its place');
  for (let i = 0; i < 5; i++) await look();
  expect(new Set(ours)).toEqual(new Set([1]));
  expect((await look())[0].outgoing).toMatchObject({ id: out.id, copy: 'filed' });
  expect(box.went).toHaveLength(1);
  // Nobody needs the finished bytes any more.
  const kept = () => one.store.db.prepare('SELECT mail FROM outgoing').pluck().get();
  expect(kept()).not.toBeNull();
  tidy(one.deps);
  expect(kept()).toBeNull();
  // It comes back over a list, with all our marks: another mail, and not the one in Sent.
  const [sent] = box.mails('sent');
  box.deliver({ raw: Buffer.concat([Buffer.from('X-List: printers\r\n'), sent!.raw, Buffer.from('\r\n')]), threadId: asked });
  check();
  await until(async () => (await look()).length === 2, 'it did not come');
  expect((await look()).map((one: { place: string; outgoing: object | null }) => [one.place, one.outgoing !== null]).sort()).toEqual([['inbox', false], ['sent', true]]);
});
