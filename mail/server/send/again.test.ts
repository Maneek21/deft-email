/** What happens to a mail that did not simply go: some said no, nobody knows, it waits for its line, or it came back from a backup. `box.went` is every mail that truly left. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, onTestFinished, test } from 'vitest';
import type { Numbered } from '../../shared/events.ts';
import type { Outgoing } from '../../shared/types.ts';
import { until } from '../../test/help/server.ts';
import { filesIn, folder } from '../../test/help/store.ts';
import { readMail } from '../content/read.ts';
import { SlowDown } from '../providers/provider.ts';
import { restore } from '../store/restore.ts';
import { GRACE } from './dispatch.ts';
import { LIES_IN_SENT, NOT_TO_WHOM } from './outgoing.ts';
import { newest, quiet, start, type It } from './test/start.ts';

let it: It;
afterEach(async () => { GRACE.ms = 8000; await it.one.stop(); });
const people = (...names: string[]) => names.map((name) => ({ name, email: `${name}@northwind.example` }));
const went = () => it.box.went.map((mail) => mail.to);
/** One mail to three: Ines has it, the two others got a clear no. */
async function partly() {
  it = await start();
  it.box.behaviour.people = { 'gone@northwind.example': 'refused', 'full@northwind.example': 'refused' };
  const draft = await it.draft({ mode: 'reply', answers: it.message, thread: it.thread, to: people('ines', 'gone'), bcc: people('full') }), { id } = (await it.send(draft)).body;
  it.go();
  await it.state(id, 'partly');
  await until(() => it.row(id).copy === 'filed');
  it.box.behaviour.people = {};
  return { id, draft };
}

describe('send again', () => {
  test('is a new mail for the people with a clear no, and for nobody else, and only once', async () => {
    const { id } = await partly(), key = crypto.randomUUID(), [first, twin] = await Promise.all([it.settle(id, 'send-again', key), it.settle(id, 'send-again', key)]);
    const out = first.body.outgoing as Outgoing;
    expect(twin.body.outgoing.id).toBe(out.id);
    expect(out).toMatchObject({ state: 'held', people: [{ email: 'gone@northwind.example', is: 'waiting' }, { email: 'full@northwind.example', is: 'waiting' }] });
    expect(out.id).not.toBe(id);
    // The first one has said all it had to say. Its answers stay as they were.
    expect(await it.out(id)).toBeUndefined();
    expect((await it.settle(id, 'send-again')).body.error.code).toBe('sent-again');
    it.go();
    await it.state(out.id, 'accepted');
    expect(went()).toEqual([['ines@northwind.example'], ['gone@northwind.example', 'full@northwind.example']]);
    const [one, two] = it.box.went.map((mail) => ({ read: readMail(mail.wire), mail }));
    // The same words, with marks of its own, and still no trace of the Bcc people.
    expect([two!.read.html, two!.read.to, two!.read.subject]).toEqual([one!.read.html, one!.read.to, one!.read.subject]);
    expect([two!.read.operation, two!.mail.messageId, two!.read.messageId]).toEqual([out.id, `<${out.id}@studio.example>`, `<${out.id}@studio.example>`]);
    expect(Buffer.from(two!.mail.wire).toString()).not.toMatch(/full@|^bcc:/im);
    await until(() => it.box.mails('sent').length === 2);
  });
  test('taken back, it is a draft for those people alone, and never goes to the others', async () => {
    const { id, draft } = await partly(), again = (await it.settle(id, 'send-again')).body.outgoing, back = (await it.takeBack(again.id)).body.draft;
    expect(back).toMatchObject({ to: [{ email: 'gone@northwind.example' }], cc: [], bcc: [{ email: 'full@northwind.example' }], html: draft.html, thread: it.thread, mayHaveGone: null });
    expect(back.id).not.toBe(draft.id);
    const right = (await it.save(back, { to: people('here'), bcc: [] })).body.draft, { id: last } = (await it.send(right)).body;
    it.go();
    await it.state(last, 'accepted');
    expect(went()).toEqual([['ines@northwind.example'], ['here@northwind.example']]);
    expect((await it.settle(id, 'send-again')).body.error.code).toBe('sent-again');
  });
  test('with another clear no the draft for them is back; while some are unsure it is only for those with a clear no', async () => {
    const { id } = await partly();
    it.box.behaviour.people = { 'gone@northwind.example': 'refused', 'full@northwind.example': 'unsure' };
    const again = (await it.settle(id, 'send-again')).body.outgoing;
    it.go();
    await it.state(again.id, 'unsure');
    const third = (await it.settle(again.id, 'send-again')).body.outgoing;
    expect(third.people.map((one: { email: string }) => one.email)).toEqual(['gone@northwind.example']);
    // The one nobody is sure about still waits for a word of the person.
    expect((await it.out(again.id)).state).toBe('unsure');
    it.go();
    await it.state(third.id, 'refused');
    expect((await it.drafts()).map((one: { to: { email: string }[] }) => one.to.map((who) => who.email))).toEqual([['gone@northwind.example']]);
    expect(went()).toEqual([['ines@northwind.example'], ['full@northwind.example']]);
  });
  test('is refused for a mail that all have, that nobody has, or that nobody is sure about', async () => {
    it = await start();
    const { id } = (await it.send(await it.draft())).body;
    expect((await it.settle(id, 'send-again')).body.error.code).toBe('not-allowed');
    it.box.behaviour.loseSendAnswer = true;
    it.go();
    await it.state(id, 'unsure');
    expect((await it.settle(id, 'send-again')).body.error.code).toBe('not-allowed');
    expect((await it.settle(id, 'release')).body.error.code).toBe('not-allowed');
    // "Leave it" fits only what went to some of them.
    expect((await it.settle(id, 'it-went')).body.outgoing.state).toBe('accepted');
  });
});

describe('nobody is sure', () => {
  test('a mail that lies in Sent did go: the person is spared the question', async () => {
    // Like Gmail: the provider files the copy itself. The line was cut after it took the mail.
    it = await start('labels');
    it.box.behaviour.people = { 'gone@northwind.example': 'refused' };
    const { id } = (await it.send(await it.draft({ to: people('ines', 'gone') }))).body, provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider);
    provider.send = async (mail, signal) => { const said = await real(mail, signal); return said.is === 'answered' ? { ...said, ref: null, people: said.people.map((one) => (one.is === 'accepted' ? { ...one, is: 'unsure' } : one)) } : said; };
    it.box.behaviour.cannotSearchSent = true;
    it.go();
    expect((await it.state(id, 'unsure')).people).toMatchObject([{ email: 'gone@northwind.example', is: 'refused' }, { email: 'ines@northwind.example', is: 'unsure' }]);
    it.box.behaviour.cannotSearchSent = false;
    it.go(60_000);
    expect(await it.state(id, 'partly')).toMatchObject({ copy: 'filed', text: null, people: [{ is: 'refused' }, { email: 'ines@northwind.example', is: 'accepted' }] });
    expect(went().length).toBe(1);
  });
  test('the server stopped in the middle: found in Sent it went, but only of one person alone it is known who has it', async () => {
    it = await start('labels');
    const [one, two] = [(await it.send(await it.draft())).body, (await it.send(await it.draft({ to: people('ines', 'bea') }))).body];
    for (const { id } of [one, two]) { it.one.store.db.prepare("UPDATE outgoing SET state = 'sending', started_at = 1 WHERE id = ?").run(id); it.box.deliver({ place: 'sent', messageId: `${id}@studio.example`, headers: { 'X-Deft-Mail-Operation': id } }); }
    await it.one.restart();
    await until(() => it.row(one.id).state === 'accepted' && it.row(two.id).text === NOT_TO_WHOM);
    const maya = it.one.page(it.maya.session);
    maya.server = it.maya.server;
    expect((await maya.ask('outgoing')).body.outgoing.find((mail: Outgoing) => mail.id === two.id)).toMatchObject({ state: 'unsure', people: [{ is: 'unsure' }, { is: 'unsure' }], fix: 'Ask them if it matters. Then say that it was sent.' });
    expect((await it.settle(two.id, 'back-to-draft', undefined, maya)).body.draft.mayHaveGone).toBe(LIES_IN_SENT);
  });
  test('one that does not lie there stays as unsure as it was, however often it is looked for', async () => {
    it = await start();
    it.box.behaviour.loseSendAnswer = true;
    const { id } = (await it.send(await it.draft())).body;
    it.go();
    await it.state(id, 'unsure');
    for (const wait of [6_000, 30_000, 120_000, 600_000]) { it.go(wait); await quiet(20); }
    expect(it.box.calls.findSent).toBeGreaterThan(2);
    expect(await it.out(id)).toMatchObject({ state: 'unsure', people: [{ is: 'unsure' }] });
    expect(went().length).toBe(1);
    // The finished mail stays for as long as the question is open.
    expect(it.row(id).mail).not.toBeNull();
    // The person says that it went. Now it gets its copy in Sent.
    expect((await it.settle(id, 'it-went')).body.outgoing.state).toBe('accepted');
    await until(() => it.box.mails('sent').length === 1);
    expect((await it.settle(id, 'it-went')).status).toBe(200);
    expect((await it.settle(id, 'back-to-draft')).body.error.code).toBe('not-allowed');
    expect((await it.settle(id, 'release')).body.error.code).toBe('not-allowed');
    expect(went().length).toBe(1);
  });
  test('back to a draft: whoever has it for certain is no longer in it', async () => {
    it = await start();
    it.box.behaviour.people = { 'bea@northwind.example': 'unsure' };
    const { id } = (await it.send(await it.draft({ to: people('ines'), cc: people('bea') }))).body;
    it.go();
    await it.state(id, 'unsure');
    const { draft } = (await it.settle(id, 'back-to-draft')).body;
    expect(draft).toMatchObject({ to: [], cc: [{ email: 'bea@northwind.example' }], mayHaveGone: expect.stringContaining('It is no longer to ines@northwind.example, who got it.') });
    // The same word once more gives the same draft.
    expect((await it.settle(id, 'back-to-draft')).body.draft).toEqual(draft);
    expect((await it.send(draft)).body.error.code).toBe('may-have-gone');
  });
  test('somebody the provider says nothing about is unsure', async () => {
    it = await start();
    const provider = it.one.deps.providers.of(it.mailbox);
    provider.send = async (mail) => ({ is: 'answered', ref: null, people: mail.to.slice(0, 1).map((email) => ({ email, is: 'accepted', text: null })) });
    const { id } = (await it.send(await it.draft({ to: people('ines', 'bea') }))).body;
    it.go();
    expect((await it.state(id, 'unsure')).people.map((one: { is: string }) => one.is).sort()).toEqual(['accepted', 'unsure']);
  });
});

describe('a mail that can not leave yet', () => {
  test('waits with growing gaps, quietly at first, and the person is told after two minutes', async () => {
    it = await start();
    const { body: me } = await it.maya.ask('me'), stream = await it.maya.listen(me.event), { id } = (await it.send(await it.draft())).body, gaps: number[] = [];
    const provider = it.one.deps.providers.of(it.mailbox);
    let tries = 0;
    provider.send = async () => { tries++; return { is: 'nothing-went', code: 'line', text: 'The mail server could not be reached.', fix: 'It is tried again by itself.', later: true }; };
    it.go();
    for (let round = 1; round <= 5; round++) {
      await until(() => tries === round && it.row(id).state === 'queued');
      gaps.push(it.row(id).next_at! - it.one.now());
      if (round < 5) it.go(gaps.at(-1)! + 50);
    }
    gaps.forEach((gap, i) => expect(Math.abs(gap - 10_000 * 2 ** i)).toBeLessThan(1500));
    // 150 seconds are over. Without another try the person was told at two minutes.
    const told = async () => { await quiet(30); return stream.heard.flatMap((one) => (one.event.is === 'outgoing' && one.event.outgoing.state === 'queued' ? [one.event.outgoing.text] : [])); }, words = await told();
    expect([words.slice(0, 3), words.at(-1)]).toEqual([[null, null, null], 'The mail server could not be reached.']);
    expect(it.box.went).toEqual([]);
    // It can still be taken back, and then nothing goes.
    expect((await it.takeBack(id)).status).toBe(200);
    await stream.stop();
  });
  test('the words come at two minutes also when the next try is far away, and a slow provider is given its time', async () => {
    it = await start();
    const { body: me } = await it.maya.ask('me'), stream = await it.maya.listen(me.event), { id } = (await it.send(await it.draft())).body;
    const provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider);
    provider.send = async () => { provider.send = real; throw new SlowDown(9 * 60_000); };
    it.go();
    await until(() => it.row(id).state === 'queued');
    expect(it.row(id).next_at! - it.one.now()).toBeGreaterThan(8 * 60_000);
    const words = () => stream.heard.flatMap((one: Numbered) => (one.event.is === 'outgoing' && one.event.outgoing.text ? [one.event.outgoing.text] : []));
    await quiet(30);
    expect(words()).toEqual([]);
    it.go(2 * 60_000);
    await until(() => words().length === 1);
    expect(words()).toEqual(['Your mail provider asks us to wait.']);
    expect(it.box.went).toEqual([]);
    it.go(9 * 60_000);
    await it.state(id, 'accepted');
    await stream.stop();
  });
  test('asked to slow down, the next mail of the same mailbox waits too', async () => {
    it = await start();
    const [first, second] = [(await it.send(await it.draft())).body, (await it.send(await it.draft())).body], provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider);
    let asked = 0;
    provider.send = async () => { asked++; throw new SlowDown(60_000); };
    it.go();
    await it.state(first.id, 'queued');
    await quiet();
    expect([asked, it.row(second.id).state]).toEqual([1, 'held']);
    provider.send = real;
    it.go(61_000);
    await it.state(first.id, 'accepted'); await it.state(second.id, 'accepted');
    expect(went().length).toBe(2);
  });
  test('after a whole day it is a draft again', async () => {
    it = await start();
    const draft = await it.draft(), { id } = (await it.send(draft)).body;
    it.one.deps.providers.of(it.mailbox).send = async () => ({ is: 'nothing-went', code: 'line', text: 'The mail server could not be reached.', fix: 'It is tried again by itself.', later: true });
    it.go();
    await it.state(id, 'queued');
    it.go(25 * 60 * 60_000);
    expect(await it.state(id, 'refused')).toMatchObject({ text: 'The mail server could not be reached.' });
    expect((await it.drafts()).map((one: { id: string }) => one.id)).toEqual([draft.id]);
    expect(it.box.went).toEqual([]);
  });
  test('the address must still be one to send from, and the finished mail must still be here', async () => {
    it = await start();
    const { id } = (await it.send(await it.draft())).body, sendAs = it.one.store.mailbox(it.mailbox)!.sendAs;
    it.one.store.changeMailbox(it.mailbox, { sendAs: [{ name: '', email: 'other@studio.example', from: 'person' }] });
    it.go();
    expect(await it.state(id, 'refused')).toMatchObject({ text: 'You can not send as maya@studio.example from this mailbox any more.' });
    it.one.store.changeMailbox(it.mailbox, { sendAs });
    const second = (await it.send((await it.drafts())[0])).body;
    it.one.store.db.prepare('UPDATE outgoing SET mail = NULL').run();
    it.go();
    expect(await it.state(second.id, 'refused')).toMatchObject({ text: 'The finished mail is not here any more.' });
    expect(it.box.went).toEqual([]);
  });
});

describe('asked before anybody waits', () => {
  test('more than fifty people: the press says how many the person has seen. Without a number, or with another one, it is asked', async () => {
    it = await start();
    const some = (count: number) => Array.from({ length: count }, (_, i) => ({ name: '', email: `p${i}@northwind.example` })), draft = await it.draft({ to: some(1), bcc: some(51) }), key = crypto.randomUUID();
    const first = await it.send(draft, { key });
    expect([first.status, first.body.error]).toEqual([409, { code: 'many-people', text: 'Not sent yet. This mail goes to 51 people.', fix: 'If that is right, send it to all of them.', people: 51 }]);
    // However often it is pressed: only the number is the yes.
    expect([(await it.send(draft, { key })).body.error.code, (await it.send(draft)).body.error.code]).toEqual(['many-people', 'many-people']);
    // Somebody was added in another window since the person saw the number.
    const changed = (await it.save(draft, { bcc: some(52) })).body.draft;
    expect((await it.send(changed, { people: 51 })).body.error).toMatchObject({ code: 'many-people', people: 52 });
    const { id } = (await it.send(changed, { people: 52 })).body;
    it.go();
    expect((await it.state(id, 'accepted')).people.length).toBe(52);
    expect((await it.send(await it.draft({ to: some(50) }))).status).toBe(200);
  });
  test('what the server called too big once is known from then on, to the page and at the press', async () => {
    it = await start();
    const draft = await it.draft();
    await it.addFile(draft, 'film.bin', new Uint8Array(3_000_000).fill(7));
    const [heavy] = await it.drafts(), provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider), { id } = (await it.send(heavy)).body;
    provider.send = async (mail, signal) => (mail.wire.length > 2_000_000 ? { is: 'nothing-went', code: 'too-big', text: 'This mail is too big for your mail server.', fix: 'Take out a file, or send it as a link.', later: false, certain: true } : real(mail, signal));
    it.go();
    expect((await it.state(id, 'refused')).text).toContain('too big');
    expect((await it.send((await it.drafts())[0])).body.error).toMatchObject({ code: 'mail-too-big', text: expect.stringMatching(/^This mail is 3\.9 MB\. Your mail server takes 3\.9 MB at the most\.$/) });
    expect((await it.maya.ask('me')).body.mailboxes[0].largest).toBeGreaterThan(3_900_000);
    expect((await it.send(await it.draft())).status).toBe(200);
  });
  test('a plain 552 to a small mail teaches nothing, and what was learned is forgotten after a day, with a new sign-in and when a larger one goes', async () => {
    it = await start();
    const provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider), learned = () => it.one.store.mailbox(it.mailbox)!.largest;
    let say: { certain?: boolean } | null = {};
    provider.send = async (mail, signal) => (say ? { is: 'nothing-went', code: 'too-big', text: 'This mail is too big for your mail server.', fix: 'Take out a file, or send it as a link.', later: false, ...say } : real(mail, signal));
    const goes = async (state: 'accepted' | 'refused') => { const { id } = (await it.send(await it.draft())).body; it.go(); await it.state(id, state); };
    const refusedAtOnce = async () => (await it.send(await it.draft())).body.error?.code;
    await goes('refused');
    expect(learned()).toBe(null);
    say = { certain: true };
    await goes('refused');
    expect(await refusedAtOnce()).toBe('mail-too-big');
    // A day later it is tried again, and it goes: from then on nothing is left of it.
    say = null;
    it.go(25 * 60 * 60_000);
    await goes('accepted');
    expect(learned()).toBe(null);
    say = { certain: true };
    await goes('refused');
    expect(await refusedAtOnce()).toBe('mail-too-big');
    const { email } = it.one.store.mailbox(it.mailbox)!;
    expect((await it.maya.ask('reconnect', { params: { id: it.mailbox }, in: { kind: 'password', email, password: 'x' } })).status).toBe(200);
    expect(learned()).toBe(null);
  });
});

describe('time', () => {
  test('sent later: at its own moment, over a restart, and never without the time to undo', async () => {
    it = await start();
    const at = it.one.now() + 8 * 60 * 60_000, { body: later } = await it.send(await it.draft(), { at });
    expect(later).toMatchObject({ state: 'scheduled', goesAt: at });
    // A moment that is over by now, or nearly: the person can still change their mind.
    const { body: soon } = await it.send(await it.draft(), { at: it.one.now() - 5000 });
    expect([soon.state, soon.goesAt - it.one.now() > 8000]).toEqual(['held', true]);
    it.go();
    await it.state(soon.id, 'accepted');
    it.go(7 * 60 * 60_000);
    await it.one.restart();
    await quiet();
    expect(went().length).toBe(1);
    // The server was off at the moment itself. It goes when it is back.
    await it.one.restart(() => { it.one.clock.ahead += 2 * 60 * 60_000; });
    await until(() => it.box.went.length === 2);
    // But after more than a day the person looks first.
    const maya = it.one.page(it.maya.session);
    maya.server = it.maya.server;
    const third = (await it.send(await it.draft({}, maya), { at: it.one.now() + 60 * 60_000 }, maya)).body;
    await it.one.restart(() => { it.one.clock.ahead += 26 * 60 * 60_000; });
    await until(() => it.row(third.id).state === 'on-hold');
    expect(it.box.went.length).toBe(2);
  });
  test('the clock of the machine is set back: the time to undo stays as long as it was, and a later hour stays that hour', async () => {
    it = await start();
    it.go(3 * 60 * 60_000);
    const at = it.one.now() + 60 * 60_000, held = (await it.send(await it.draft())).body, later = (await it.send(await it.draft(), { at })).body;
    it.go(-3 * 60 * 60_000);
    await until(() => it.row(held.id).goes_at - it.one.now() < 11_000);
    expect(it.row(held.id).goes_at - it.one.now()).toBeGreaterThan(8000);
    it.go();
    await it.state(held.id, 'accepted');
    expect([it.row(later.id).goes_at, it.row(later.id).state, went().length]).toEqual([at, 'scheduled', 1]);
  });
  test('pressed offline and still right: a fresh time to undo, and an event that says so', async () => {
    it = await start();
    const { event } = (await it.maya.ask('me')).body, stream = await it.maya.listen(event), seen = it.one.store.mail(it.mailbox).row(it.thread)!.version;
    const { body: out } = await it.send(await it.draft({ mode: 'reply', answers: it.message, thread: it.thread }), { pressedAt: it.one.now() - 30 * 60_000, seen });
    expect([out.state, out.goesAt - it.one.now() > 8000]).toEqual(['held', true]);
    await until(() => stream.heard.some((one) => one.event.is === 'outgoing' && one.event.outgoing.id === out.id && one.event.outgoing.state === 'held'));
    await stream.stop();
  });
  test('a server that is asked to stop waits for the answer of the mail that is leaving', async () => {
    it = await start();
    const { id } = (await it.send(await it.draft())).body;
    it.box.behaviour.slowMs = 400;
    it.go();
    await until(() => it.row(id).state === 'sending');
    await it.one.restart(() => { it.box.behaviour.slowMs = 0; });
    expect([it.row(id).state, it.box.went.length]).toEqual(['accepted', 1]);
    // Only one that takes too long is cut off, and then the truth is that nobody knows.
    const maya = it.one.page(it.maya.session);
    maya.server = it.maya.server;
    GRACE.ms = 100;
    const slow = (await it.send(await it.draft({}, maya), {}, maya)).body;
    it.one.deps.providers.of(it.mailbox).send = (mail, signal) => new Promise((done) => { signal.addEventListener('abort', () => done({ is: 'answered', ref: null, people: mail.to.map((email) => ({ email, is: 'unsure', text: null })) })); });
    it.go();
    await until(() => it.row(slow.id).state === 'sending');
    await it.one.restart();
    expect(it.row(slow.id).state).toBe('unsure');
  });
  test('an answer that can not be written down right away is not forgotten', async () => {
    it = await start();
    const { id } = (await it.send(await it.draft())).body, { db } = it.one.store;
    db.exec("CREATE TEMP TRIGGER full BEFORE UPDATE OF state ON main.outgoing WHEN NEW.state = 'accepted' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    it.go();
    await until(() => it.one.lines.some((line) => line.includes('could not be written down')));
    expect(it.row(id).state).toBe('sending');
    db.exec('DROP TRIGGER full');
    await it.state(id, 'accepted');
    expect(it.box.went.length).toBe(1);
  });
});

test('a press on a mail that was taken back does not say that it goes', async () => {
  it = await start();
  const draft = await it.draft(), key = crypto.randomUUID(), { id } = (await it.send(draft, { key })).body;
  await it.takeBack(id);
  expect((await it.send(draft, { key })).body.error.code).toBe('taken-back');
});

test('the database itself: the people with a clear no are offered again only once', async () => {
  const { id } = await partly();
  await it.settle(id, 'send-again');
  expect(() => it.one.store.db.prepare(`INSERT INTO outgoing (id, person, mailbox, key, draft, revision, again_of, kind, state, subject, goes_at, made_at, message_id, sender) SELECT 'x', person, mailbox, 'x', 'x', 1, ?, 'mail', 'held', '', 1, 1, 'x', 'x' FROM outgoing WHERE id = ?`).run(id, id)).toThrow(/UNIQUE/);
});

describe('after a restore', () => {
  test('the word of the person is not taken for the word of the mail server', async () => {
    const place = folder(), backups = join(place.path, 'backups');
    onTestFinished(place.remove);
    mkdirSync(backups);
    it = await start('folders', { rig: { path: place.path, config: { backups } } });
    it.box.behaviour.loseSendAnswer = true;
    const { id } = (await it.send(await it.draft())).body;
    it.go();
    await it.state(id, 'unsure');
    await it.one.deps.backup.run();
    // The person says that it went, so a copy of it is put into Sent. Then the disk is lost, and the question is open again.
    await it.settle(id, 'it-went');
    await until(() => it.box.mails('sent').length === 1);
    expect(Buffer.from(it.box.mails('sent')[0]!.raw).toString()).toMatch(/^X-Deft-Mail-Said: person\r\n/);
    await it.one.restart(() => restore(filesIn(place.path), newest(backups), () => {}));
    const maya = await it.one.signIn('u_maya', it.one.page()), looks = () => (it.box.calls.findSent ?? 0) + (it.box.calls.get ?? 0), before = looks();
    for (let round = 0; round < 5; round++) { it.go(6000); await quiet(30); }
    expect(looks()).toBeGreaterThan(before);
    expect((await maya.ask('outgoing')).body.outgoing).toMatchObject([{ id, state: 'unsure', people: [{ is: 'unsure' }] }]);
    await it.one.running.stop();
  });
  test('nothing goes by itself, and what lies in Sent is said for certain', async () => {
    const place = folder(), backups = join(place.path, 'backups');
    onTestFinished(place.remove);
    mkdirSync(backups);
    it = await start('labels', { rig: { path: place.path, config: { backups } } });
    // One goes after the backup, one never does, one is still a draft and is sent after it.
    const [first, second] = [(await it.send(await it.draft({ subject: 'First' }))).body, (await it.send(await it.draft({ subject: 'Second' }), { at: it.one.now() + 60 * 60_000 })).body], third = await it.draft({ subject: 'Third' }), fourth = await it.draft({ subject: 'Fourth' });
    await it.one.deps.backup.run();
    const { id } = (await it.send(third)).body;
    it.go();
    await it.state(first.id, 'accepted'); await it.state(id, 'accepted');
    await it.one.restart(() => restore(filesIn(place.path), newest(backups), () => {}));
    it.one.clock.ahead += 2 * 60 * 60_000;
    const maya = await it.one.signIn('u_maya', it.one.page()), out = async () => (await maya.ask('outgoing')).body.outgoing as Outgoing[];
    await until(async () => { it.go(1000); return (await out()).some((one) => one.id === first.id && one.state === 'accepted'); }, 'the first was not found');
    const now = await out();
    expect(now.find((one) => one.id === second.id), JSON.stringify(now)).toMatchObject({ state: 'on-hold', hold: 'restored' });
    await until(async () => (await it.drafts(maya)).find((one: { id: string }) => one.id === third.id).mayHaveGone === LIES_IN_SENT, 'the draft that went was not found');
    // Not finding it takes no warning away.
    expect((await it.drafts(maya)).find((one: { id: string }) => one.id === fourth.id).mayHaveGone).toContain('may have gone');
    expect((await it.settle(second.id, 'release', undefined, maya)).body.error.code).toBe('not-allowed');
    const { draft } = (await it.settle(second.id, 'back-to-draft', undefined, maya)).body;
    expect([draft.subject, draft.mayHaveGone]).toEqual(['Second', expect.stringContaining('may have gone out already')]);
    expect(it.box.went.length).toBe(2);
    await it.one.running.stop();
  });
});
