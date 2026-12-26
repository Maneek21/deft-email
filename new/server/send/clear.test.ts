/** What a person sees of a mail before, while and after it goes: its words, its size, its hidden people, its last answer, and when nothing is asked any more. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { readMail } from '../content/read.ts';
import { mime } from '../providers/fake/index.ts';
import { QUIET, SENT_ELSEWHERE } from './copies.ts';
import { quiet, start, type It } from './test/start.ts';

let it: It;
beforeEach(() => { QUIET.ms = 60; });
afterEach(async () => { QUIET.ms = 4000; await it.one.stop(); });
const person = (name: string, email = `${name}@northwind.example`) => ({ name: '', email });

describe('the copy of a draft at the provider', () => {
  const copies = () => [...it.box.drafts.values()].map((raw) => readMail(raw)), marked = () => until(() => it.one.store.db.prepare('SELECT mark FROM draft_copies').pluck().get(), 'no copy');
  /** Most programs write a changed draft to a new place, and keep our header on it. */
  const anew = (draft: { id: string }, text: string) => {
    const [ref] = it.box.drafts.keys();
    it.box.drafts.delete(ref!);
    it.box.drafts.set('draft/elsewhere', mime({ messageId: 'theirs@x.example', from: { name: 'Maya', email: 'maya@studio.example' }, to: [it.ines], subject: 'Samples', text, at: Date.now(), headers: { 'X-Deft-Mail-Draft': draft.id } }));
    it.one.deps.inside.emit('check', it.mailbox);
  };

  test('that another program changed and put somewhere else is found by its name, taken in, and written over later', async () => {
    it = await start();
    const draft = await it.draft();
    await marked();
    anew(draft, 'Changed there.');
    const now = await until(async () => { const [one] = await it.drafts(); return one.html.includes('Changed there.') && one; }, 'the change did not come back');
    expect([now.id, (await it.drafts()).length, now.mayHaveGone, it.box.calls.findSent ?? 0]).toEqual([draft.id, 1, null, 0]);
    await it.save(now, { html: '<p>And here again.</p>' });
    await until(() => copies().map((one) => one.text).join() === 'And here again.', 'there are two copies, or an old one');
  });

  test('goes from the old mailbox and comes to the new one when the person writes from another', async () => {
    it = await start();
    const other = it.one.connect('u_maya', 'maya@second.example', { style: 'folders' });
    await it.one.live(other.id);
    const draft = await it.draft(), provider = it.one.deps.providers.of(it.mailbox), real = provider.saveDraft!.bind(provider);
    await marked();
    // It is moved while the copy for the old mailbox is being written.
    let go: (() => void) | null = null;
    provider.saveDraft = async (...given) => { await new Promise<void>((done) => { go = done; }); return real(...given); };
    const next = (await it.save(draft, { html: '<p>More.</p>' })).body.draft;
    await until(() => go);
    expect((await it.save(next, { mailbox: other.id, thread: null, answers: null, from: 'maya@second.example' })).status).toBe(200);
    go!();
    await until(() => it.box.drafts.size === 0 && other.box.drafts.size === 1, 'the copy lies in the wrong mailbox');
    await quiet(200);
    expect([it.box.drafts.size, [...other.box.drafts.values()].map((raw) => readMail(raw).from.email)]).toEqual([0, ['maya@second.example']]);
  });

  test('that was sent from there still warns: Sent is looked at when the copy is nowhere', async () => {
    it = await start();
    const draft = await it.draft();
    await marked();
    const [raw] = it.box.drafts.values();
    it.box.drafts.clear();
    it.box.deliver({ raw: raw!, place: 'sent' });
    it.one.deps.inside.emit('check', it.mailbox);
    await until(async () => (await it.drafts())[0].mayHaveGone === SENT_ELSEWHERE);
    expect((await it.drafts())[0].id).toBe(draft.id);
  });
});

test('the Bcc people that the provider leaves out of its own copy are shown to the one who sent it, and to nobody else', async () => {
  it = await start('labels');
  it.box.behaviour.hidesBcc = true;
  it.one.share(it.mailbox, 'u_jonas', 'manage');
  const jonas = await it.one.signIn('u_jonas'), { id } = (await it.send(await it.draft({ mode: 'reply', thread: it.thread, answers: it.message, bcc: [person('kim')] }))).body;
  it.go();
  await it.state(id, 'accepted');
  const mine = await until(async () => (await it.show()).messages.find((one: { outgoing: { copy: string } | null; id: string }) => one.outgoing?.copy === 'filed' && !one.id.includes(id)), 'the copy did not come');
  expect(it.one.store.mail(it.mailbox).message(mine.id)!.bcc).toEqual([]);
  expect(mine.bcc).toEqual([person('kim')]);
  const theirs = (await jonas.ask('thread', { params: { id: it.thread } })).body.messages.find((one: { id: string }) => one.id === mine.id);
  expect(theirs.bcc).toEqual([]);
  expect((await it.maya.ask('message', { params: { id: mine.id } })).body.bcc).toEqual([person('kim')]);
});

describe('a mail on its way', () => {
  test('without a thread it carries its words, so that they can be read before it goes. In a thread they stand there', async () => {
    it = await start();
    it.one.store.changeMailbox(it.mailbox, { signature: 'Maya, Studio' });
    const alone = (await it.send(await it.draft({ html: '<p>The <b>grey</b> one.</p><p>And two more.</p>' }), { at: it.one.now() + 3_600_000 })).body;
    expect(alone).toMatchObject({ thread: null, state: 'scheduled', words: 'The grey one.\n\nAnd two more.\n\n-- \nMaya, Studio', closed: false });
    expect((await it.out(alone.id)).words).toBe(alone.words);
    const answer = (await it.send(await it.draft({ mode: 'reply', thread: it.thread, answers: it.message }))).body;
    expect([answer.thread, answer.words]).toEqual([it.thread, null]);
  });

  test('that went to some and was left as it is asks nothing any more, in its thread and after the copy came', async () => {
    it = await start();
    it.box.behaviour.people = { 'gone@northwind.example': 'refused' };
    const { id } = (await it.send(await it.draft({ mode: 'reply', thread: it.thread, answers: it.message, cc: [person('gone')] }))).body;
    it.go();
    expect(await it.state(id, 'partly')).toMatchObject({ closed: false });
    expect((await it.settle(id, 'it-went')).body.outgoing).toMatchObject({ state: 'partly', closed: true });
    it.go(0);
    const shown = await until(async () => { const last = (await it.show()).messages.at(-1); return last.outgoing?.copy === 'filed' && last; }, 'the copy did not come');
    expect(shown.outgoing).toMatchObject({ id, state: 'partly', closed: true, people: [{ is: 'accepted' }, { is: 'refused' }] });
  });

  test.each(['folders', 'labels'] as const)('that was put away from Sent since still says who wrote it and who did not get it, in a mailbox with %s', async (style) => {
    it = await start(style);
    it.box.behaviour.people = { 'gone@northwind.example': 'refused' };
    const draft = await it.draft({ mode: 'reply', thread: it.thread, answers: it.message, cc: [person('gone')] });
    it.one.store.db.prepare("UPDATE drafts SET written_by = 'Defty' WHERE id = ?").run(draft.id);
    const { id } = (await it.send(draft)).body, last = async () => (await it.show()).messages.find((one: { mine: boolean }) => one.mine), sent = () => it.box.mails().find((mail) => Buffer.from(mail.raw).includes(id))!;
    it.go();
    await it.state(id, 'partly');
    await until(async () => (await last())?.outgoing?.copy === 'filed' && it.one.store.mail(it.mailbox).byRef(sent().ref), 'the copy did not come');
    it.box.elsewhere(sent().ref, { place: 'archive' });
    it.go(0);
    await until(async () => (await last()).place === 'archive', 'nobody noticed');
    expect(await last()).toMatchObject({ draftedBy: 'Defty', outgoing: { id, people: [{ is: 'accepted' }, { email: 'gone@northwind.example', is: 'refused' }] } });
    // It comes back to us over a list, with the same name in its head. That one is not the mail we sent.
    it.box.deliver({ raw: Buffer.concat([Buffer.from('X-List: printers\r\n'), sent().raw, Buffer.from('\r\n')]), at: it.one.now() });
    it.go(0);
    await until(async () => (await it.show()).messages.length === 3, 'it did not come');
    expect((await it.show()).messages.filter((one: { mine: boolean }) => one.mine).map((one: { place: string; outgoing: object | null }) => [one.place, one.outgoing !== null]).sort()).toEqual([['archive', true], ['inbox', false]]);
  });

  test('of a mailbox that is asked to wait: every mail waits as long as was said, also one that is pressed meanwhile', async () => {
    it = await start();
    const first = (await it.send(await it.draft())).body;
    // Only the one that sends is asked to wait.
    const provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider);
    let knocks = 0;
    provider.send = async (mail, signal) => { if (!knocks++) it.box.behaviour.slowDown.push(5 * 60_000); return real(mail, signal); };
    it.one.clock.ahead += 11_000;
    it.one.deps.inside.emit('outgoing', it.mailbox);
    await until(() => it.row(first.id).state === 'queued');
    const second = (await it.send(await it.draft({ subject: 'Meanwhile' }))).body;
    it.one.clock.ahead += 4 * 60_000;
    it.one.deps.inside.emit('outgoing', it.mailbox);
    await quiet(150);
    expect([knocks, it.row(second.id).state]).toEqual([1, 'held']);
    it.one.clock.ahead += 60_000;
    it.one.deps.inside.emit('outgoing', it.mailbox);
    await it.state(first.id, 'accepted');
    await it.state(second.id, 'accepted');
    expect(knocks).toBe(3);
  });
});

test('how large a mail may be is said by the provider: the page knows it, and a larger one is refused at the press with both sizes', async () => {
  it = await start();
  expect((await it.maya.ask('me')).body.mailboxes[0].largest).toBeNull();
  it.box.behaviour.largest = 1_500_000;
  it.one.clock.ahead += 2 * 3_600_000;
  it.one.deps.inside.emit('check', it.mailbox);
  await until(async () => (await it.maya.ask('me')).body.mailboxes[0].largest === 1_500_000, 'the page does not know it');
  const draft = await it.draft();
  await it.addFile(draft, 'film.bin', new Uint8Array(1_400_000).fill(7));
  expect((await it.send((await it.drafts())[0])).body.error).toMatchObject({ code: 'mail-too-big', text: 'This mail is 1.8 MB. Your mail server takes 1.4 MB at the most.' });
  expect(it.box.calls.send ?? 0).toBe(0);
});

test('the other version of a draft names the one it belongs to', async () => {
  it = await start();
  const draft = await it.draft(), first = (await it.save(draft, { html: '<p>Here.</p>' })).body;
  expect([first.draft.versionOf, first.also]).toEqual([null, null]);
  const second = (await it.save(draft, { html: '<p>In another window.</p>' })).body;
  expect([second.draft.versionOf, second.also.versionOf, second.also.id === draft.id]).toEqual([null, draft.id, false]);
  expect((await it.drafts()).filter((one: { versionOf: string | null }) => one.versionOf === draft.id).length).toBe(1);
});

test('the quoted mail can be left out of an answer. A mail that is passed on goes along all the same', async () => {
  it = await start();
  const went = async (more: object) => { const { id } = (await it.send(await it.draft({ thread: it.thread, answers: it.message, quote: false, ...more }))).body; it.go(); await it.state(id, 'accepted'); return Buffer.from(it.box.went.at(-1)!.wire); };
  const answer = await went({ mode: 'reply' }), read = readMail(answer);
  expect([read.text, read.quoted, /^In-Reply-To: <a@x\.example>\r$/m.test(answer.toString())]).toEqual(['The grey one.', null, true]);
  const passed = readMail(await went({ mode: 'forward' }));
  expect(`${passed.text}${passed.quoted ?? ''}`).toContain('Which paper?');
});

test('the last answer to an invitation is still there when the mailbox file was filled again, and groups the thread', async () => {
  it = await start();
  const invite = ['From: Ines <ines@northwind.example>', 'To: maya@studio.example', 'Message-ID: <invite@x.example>', 'Subject: Lunch', 'Content-Type: text/calendar; method=REQUEST', '', 'BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:lunch-1', 'DTSTART:20270301T110000Z', 'DTEND:20270301T120000Z', 'SUMMARY:Lunch', 'ORGANIZER:mailto:ines@northwind.example', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:maya@studio.example', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const ref = it.box.deliver({ raw: Buffer.from(invite) }), file = () => it.one.store.mail(it.mailbox), mail = await until(() => file().byRef(ref));
  const shown = async () => (await it.maya.ask('message', { params: { id: mail.id } })).body.invite.answer, group = () => file().row(mail.thread)!.group;
  expect([await shown(), group()]).toEqual([null, 'needs']);
  const { body } = await it.maya.ask('answerInvite', { params: { id: mail.id }, in: { key: crypto.randomUUID(), answer: 'maybe' } });
  expect([await shown(), group()]).toEqual(['maybe', 'rest']);
  it.one.store.emptyMailbox(it.mailbox);
  await it.one.live(it.mailbox);
  await until(() => file().byRef(ref));
  expect([await shown(), group()]).toEqual(['maybe', 'rest']);
  // Taken back, there is nothing to write on, and it is open again.
  expect((await it.takeBack(body.id)).body).toEqual({ draft: null });
  expect([await shown(), group()]).toEqual([null, 'needs']);
});

test('a mail whose time comes while the server stops waits for the next start, and the server ends', async () => {
  // Another part takes a moment to end, and the queue is still there.
  it = await start('labels', { rig: { parts: { agents: { start: () => () => quiet(400) } } } });
  const { body: mail } = await it.send(await it.draft());
  it.one.clock.ahead += mail.goesAt - it.one.now() - 150;
  it.one.deps.inside.emit('outgoing', it.mailbox);
  const began = performance.now();
  let was = '';
  await it.one.restart(() => { was = 'stopped'; });
  expect([was, performance.now() - began < 5000]).toEqual(['stopped', true]);
  await until(() => it.box.went.length === 1, 'it did not go after the start');
});
