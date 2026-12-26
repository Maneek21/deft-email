/** A mail that waits has no copy in Drafts that somebody could send too, and one that has left from there is never sent again. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { until } from '../../test/help/server.ts';
import { filesIn, folder } from '../../test/help/store.ts';
import { readMail } from '../content/read.ts';
import { mime } from '../providers/fake/index.ts';
import { restore } from '../store/restore.ts';
import { QUIET } from './copies.ts';
import { GRACE } from './dispatch.ts';
import { SlowDown } from '../providers/provider.ts';
import { copyInSent } from './ours.ts';
import type { OutgoingRow } from './outgoing.ts';
import { newest, quiet, start, type It } from './test/start.ts';

let it: It;
beforeEach(() => { QUIET.ms = 40; });
afterEach(async () => { QUIET.ms = 4000; GRACE.ms = 8000; await it.one.stop(); });
const HOUR = 3_600_000, me = { name: 'Maya', email: 'maya@studio.example' }, words = (draft: { html: string }) => draft.html.replace(/<[^>]*>/g, '').trim();
const copy = (draft: string) => it.one.store.db.prepare('SELECT ref, mark, revision FROM draft_copies WHERE draft = ?').get(draft) as { ref: string | null; mark: string | null; revision: number } | undefined;
const copied = async (given = {}) => { const draft = await it.draft(given); await until(() => copy(draft.id)?.mark, 'no copy was made'); return draft; };
const later = (more = {}) => ({ at: it.one.now() + 2 * HOUR, ...more });
const text = () => [...it.box.drafts.values()].map((raw) => readMail(raw).text.trim());
/** Somebody goes on with the copy in another program. `place`: that program puts it at a new one. */
const goesOn = (draft: string, says: string, place = false) => {
  const [ref] = it.box.drafts.keys(), raw = mime({ messageId: 'other@x.example', from: me, to: [it.ines], subject: 'Samples', text: says, at: Date.now(), headers: { 'X-Deft-Mail-Draft': draft } });
  if (place) it.box.drafts.delete(ref!);
  it.box.drafts.set(place ? 'draft/elsewhere' : ref!, raw);
};
/** Somebody sends the copy from there. */
const sendThere = () => { const [[ref, raw]] = [...it.box.drafts] as [[string, Uint8Array]]; it.box.drafts.delete(ref); it.box.deliver({ raw, place: 'sent' }); };

describe.each(['folders', 'labels'] as const)('in a mailbox with %s', (style) => {
  test('the copy stays for the seconds in which a send can be taken back, and goes as soon as the mail waits for its hour', async () => {
    it = await start(style);
    const now = await copied();
    const held = (await it.send(now)).body;
    await quiet(120);
    expect(it.box.drafts.size).toBe(1);
    expect((await it.takeBack(held.id)).body.draft.id).toBe(now.id);
    const again = (await it.drafts())[0], out = (await it.send(again, later())).body;
    expect(out.state).toBe('scheduled');
    await until(() => it.box.drafts.size === 0, 'the copy of a mail that waits still lies there');
    // It comes back as a draft, and so does its copy.
    await it.takeBack(out.id);
    await until(() => it.box.drafts.size === 1 && copy(now.id)?.mark, 'the copy was not made anew');
    expect([text(), it.box.went]).toEqual([['The grey one.'], []]);
  });

  test('what somebody changed in it is taken in first, as a draft of its own, and the mail goes as it was', async () => {
    it = await start(style);
    const draft = await copied();
    goesOn(draft.id, 'Changed there.', style === 'folders');
    const out = (await it.send(draft, later())).body, all = await until(async () => { const some = await it.drafts(); return some.length === 1 && some; }, 'what they wrote is not here');
    expect([words(all[0]), all[0].id === draft.id, all[0].mayHaveGone]).toEqual(['Changed there.', false, null]);
    // The copy is the one of that draft now: it is not taken away, and it goes on with it.
    await until(() => copy(all[0].id)?.ref && !copy(draft.id), 'the copy belongs to nobody');
    await it.save(all[0], { html: '<p>And here.</p>' });
    await until(() => text().join() === 'And here.', 'it does not go on');
    it.go(3 * HOUR);
    await it.state(out.id, 'accepted');
    expect(it.box.went).toHaveLength(1);
    await quiet();
    expect((await it.drafts()).map(words)).toEqual(['And here.']);
  });

  test('one that was sent from there holds the mail back, and it never goes by itself', async () => {
    it = await start(style);
    const draft = await copied();
    sendThere();
    const out = (await it.send(draft, later())).body, held = await it.state(out.id, 'on-hold');
    expect(held).toMatchObject({ hold: 'restored', copy: 'filed', text: 'The copy of this in your Drafts was sent from another mail program.', fix: expect.stringContaining('Look in Sent') });
    it.go(3 * HOUR);
    await quiet(200);
    expect(it.box.went).toEqual([]);
    expect((await it.settle(out.id, 'release')).status).toBe(409);
    // As a draft it warns, or the person says that this was enough.
    const back = (await it.settle(out.id, 'back-to-draft')).body.draft;
    expect(back.mayHaveGone).toContain('may have gone out already');
    const other = await copied({ subject: 'Second' });
    sendThere();
    const second = (await it.send(other, later())).body;
    await it.state(second.id, 'on-hold');
    expect((await it.settle(second.id, 'it-went')).status).toBe(200);
    await quiet();
    expect([it.box.went, it.box.mails('sent')]).toMatchObject([[], { length: 2 }]);
  });

  test('when nobody can tell whether it was sent from there, the person is asked, and a draft says so too', async () => {
    it = await start(style);
    const draft = await copied(), other = await copied({ subject: 'Second', html: '<p>Second</p>' });
    it.box.behaviour.cannotSearchSent = true;
    it.box.drafts.clear();
    const out = (await it.send(draft, later())).body;
    expect(await it.state(out.id, 'on-hold')).toMatchObject({ text: expect.stringContaining('nobody can say whether it was sent from there'), copy: 'waiting' });
    it.one.deps.inside.emit('check', it.mailbox);
    const warned = await until(async () => (await it.drafts()).find((one: { id: string; mayHaveGone: string | null }) => one.id === other.id && one.mayHaveGone), 'the draft does not say so');
    expect(warned.mayHaveGone).toBe('The copy of this in your Drafts is gone, and nobody can say whether it was sent from there. Look in Sent before you send it.');
    // Deleted there, and it is known that it was not sent: then the mail goes.
    it.box.behaviour.cannotSearchSent = false;
    const third = await copied({ subject: 'Third' });
    it.box.drafts.clear();
    const goes = (await it.send(third, later())).body;
    await until(() => !copy(third.id), 'it was not looked after');
    it.go(3 * HOUR);
    await it.state(goes.id, 'accepted');
  });

  /** Only whoever sends is told that time has passed, and not whoever looks after the copies. */
  const due = (ms: number) => { it.one.clock.ahead += ms; it.one.deps.inside.emit('outgoing', it.mailbox); };
  test('when it could not be taken away before the mail is due, the send looks first', async () => {
    it = await start(style);
    const draft = await copied(), provider = it.one.deps.providers.of(it.mailbox), { dropDraft, readDraft } = provider;
    // Nobody answers for the two hours it waits, and somebody sends it from there meanwhile.
    provider.dropDraft = provider.readDraft = async () => { throw new Error('the line was cut'); };
    const out = (await it.send(draft, later())).body;
    await quiet(100);
    expect(it.box.drafts.size).toBe(1);
    due(3 * HOUR);
    // It can still not be asked: then the mail waits on.
    expect(await it.state(out.id, 'queued')).toMatchObject({ people: [{ is: 'waiting' }] });
    expect(it.box.went).toEqual([]);
    sendThere();
    Object.assign(provider, { dropDraft, readDraft });
    due(HOUR);
    await it.state(out.id, 'on-hold');
    expect(it.box.went).toEqual([]);
  });

  test('one that was sent from there right after the press does not go a second time', async () => {
    it = await start(style);
    const draft = await copied(), out = (await it.send(draft)).body;
    sendThere();
    due(11_000);
    await it.state(out.id, 'on-hold');
    expect(it.box.went).toEqual([]);
    // When nothing can be asked about the copy in these seconds, the mail goes all the same.
    const second = await copied({ subject: 'Second' }), provider = it.one.deps.providers.of(it.mailbox);
    provider.dropDraft = async () => { throw new Error('the line was cut'); };
    const goes = (await it.send(second)).body;
    due(11_000);
    await it.state(goes.id, 'accepted');
    expect(it.box.went).toHaveLength(1);
  });
});

test('our own mail is known by its place, by its mark or by its Message-ID, whichever is there, and by the last two only in Sent', async () => {
  it = await start('labels');
  const draft = await it.draft(), { id } = (await it.send(draft)).body, row = () => it.one.store.db.prepare('SELECT * FROM outgoing WHERE id = ?').get(id) as OutgoingRow, bare = row().message_id.replace(/[<>]/g, '');
  const put = async (place: 'sent' | 'inbox', messageId: string, mark: boolean) => { const ref = it.box.deliver({ from: me, to: [it.ines], subject: 'Samples', text: `${place} ${messageId} ${mark}`, place, messageId, headers: mark ? { 'X-Deft-Mail-Operation': id } : {} }); await until(() => it.one.store.mail(it.mailbox).byRef(ref)); return ref; };
  const known = (more = {}) => copyInSent(it.one.deps, { ...row(), ...more })?.ref ?? null;
  await put('inbox', bare, true);
  const other = await put('sent', 'nothing-of-ours@x.example', false);
  expect(known()).toBeNull();
  expect(known({ copy_ref: other })).toBe(other);
  const marked = await put('sent', 'of-the-provider@x.example', true);
  expect(known()).toBe(marked);
  // It left with a tidy subject, and the row keeps what the person typed.
  expect(known({ subject: '  Samples ' })).toBe(marked);
  const named = await put('sent', bare, false);
  expect(known()).toBe(named);
});

test('a draft that moved to another mailbox before its mail was sent: the copy goes from where it lies, and one that was sent from there holds the mail back', async () => {
  it = await start('labels');
  const other = it.one.connect('u_maya', 'maya@second.example', { style: 'labels' });
  await it.one.live(other.id);
  const second = await copied({ subject: 'Second' });
  sendThere();
  const [moved] = (await it.drafts()).filter((one: { id: string }) => one.id === second.id), to = { mailbox: other.id, from: 'maya@second.example' };
  // Whoever looks after the copies is told of nothing before the mail is due.
  const provider = it.one.deps.providers.of(it.mailbox), { dropDraft } = provider;
  provider.dropDraft = async () => { throw new Error('the line was cut'); };
  const now = (await it.save(moved, to)).body.draft, out = (await it.send(now, later())).body;
  await quiet(100);
  provider.dropDraft = dropDraft!;
  it.one.clock.ahead += 3 * HOUR;
  it.one.deps.inside.emit('outgoing', other.id);
  await it.state(out.id, 'on-hold');
  expect([it.box.went, other.box.went]).toEqual([[], []]);
  // Nobody sent this one: it is gone from the old mailbox before the mail leaves by the new one.
  const first = await copied({ subject: 'First' }), goes = (await it.send((await it.save(first, to)).body.draft, later())).body;
  await until(() => it.box.drafts.size === 0, 'the copy stays in the old mailbox');
  it.one.clock.ahead += 3 * HOUR;
  it.one.deps.inside.emit('outgoing', other.id);
  await it.state(goes.id, 'accepted');
  expect(other.box.went).toHaveLength(1);
});

test('a mail whose copy lies in another mailbox that is signed out waits until somebody can look there. One that is sent at once comes back with a warning, and goes when the person is sure', async () => {
  it = await start('labels');
  const other = it.one.connect('u_maya', 'maya@second.example', { style: 'labels' });
  await it.one.live(other.id);
  const first = await copied({ subject: 'First' }), second = await copied({ subject: 'Second' }), third = await copied({ subject: 'Third' }), to = { mailbox: other.id, from: 'maya@second.example' };
  // Its copy is sent from there, and that mailbox can not be opened any more. So nobody here has heard of it.
  it.box.behaviour.signedOut = true;
  sendThere();
  const outs = [];
  for (const one of [first, second]) outs.push((await it.send((await it.save(one, to)).body.draft, later())).body);
  it.one.clock.ahead += 3 * HOUR;
  it.one.deps.inside.emit('outgoing', other.id);
  for (const out of outs) {
    await it.state(out.id, 'queued');
    expect((it.row(out.id) as unknown as { fix: string }).fix).toContain('It lies in maya@studio.example');
  }
  expect(other.box.went).toEqual([]);
  const now = (await it.send((await it.save(third, to)).body.draft)).body;
  it.one.clock.ahead += 11_000;
  it.one.deps.inside.emit('outgoing', other.id);
  expect((await it.state(now.id, 'refused')).text).toContain('A copy of this lies in the Drafts of maya@studio.example, which can not be opened now');
  expect((await it.drafts()).map((one: { id: string; mayHaveGone: string | null }) => [one.id, one.mayHaveGone])).toEqual([[third.id, 'This may have gone out already. Look in Sent before you send it.']]);
  const { draft } = (await it.takeBack(outs[1].id)).body;
  expect((await it.send(draft)).body.error).toMatchObject({ code: 'may-have-gone' });
  const again = (await it.send(draft, { sureItDidNotGo: true })).body;
  it.one.clock.ahead += 11_000;
  it.one.deps.inside.emit('outgoing', other.id);
  await it.state(again.id, 'accepted');
  expect(other.box.went).toHaveLength(1);
  // Signed in again it is seen that the first one has gone already.
  it.box.behaviour.signedOut = false;
  // After a password that was refused only a person can have it tried once more.
  await it.maya.ask('checkNow', { params: { id: it.mailbox } });
  await until(() => it.one.store.mailbox(it.mailbox)!.health.state === 'live', 'it is not signed in again');
  it.one.clock.ahead += 6 * 60_000;
  it.one.deps.inside.emit('outgoing', other.id);
  await it.state(outs[0].id, 'on-hold');
  expect(other.box.went).toHaveLength(1);
});

test('a mail that is sent at once does not go while its copy lies in another mailbox that does not answer', async () => {
  it = await start('labels');
  const other = it.one.connect('u_maya', 'maya@second.example', { style: 'labels' }), provider = it.one.deps.providers.of(it.mailbox), silent = (_: string, signal: AbortSignal) => new Promise<never>((_done, fail) => { signal.addEventListener('abort', () => { fail(signal.reason as Error); }, { once: true }); }), broken = async () => { throw new Error('the line was cut'); }, real = AbortSignal.timeout.bind(AbortSignal);
  await it.one.live(other.id);
  const all = [await copied({ subject: 'Silent' }), await copied({ subject: 'Broken' })];
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => real(ms === 10_000 ? 50 : ms));
  for (const [i, draft] of all.entries()) {
    provider.readDraft = provider.findDraft = provider.dropDraft = i ? broken : silent;
    const out = (await it.send((await it.save(draft, { mailbox: other.id, from: 'maya@second.example' })).body.draft)).body;
    it.one.clock.ahead += 11_000;
    it.one.deps.inside.emit('outgoing', other.id);
    expect((await it.state(out.id, 'refused')).text).toContain('A copy of this lies in the Drafts of maya@studio.example, which can not be opened now');
  }
  expect(other.box.went).toEqual([]);
  vi.restoreAllMocks();
});

test('a mail that is sent at once waits when its provider asks for a pause, also when it says so without a word, and its copy is looked at before it goes', async () => {
  const real = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => real(ms === 10_000 ? 50 : ms));
  for (const quietly of [false, true]) {
    if (quietly) await it.one.stop();
    it = await start('labels');
    const draft = await copied(), provider = it.one.deps.providers.of(it.mailbox), { dropDraft } = provider;
    provider.dropDraft = quietly ? (_ref, signal) => new Promise<never>((_done, fail) => { signal.addEventListener('abort', () => { fail(signal.reason as Error); }, { once: true }); }) : async () => { throw new SlowDown(15_000.4); };
    Object.assign(provider, { rests: 15_000 });
    const out = (await it.send(draft)).body;
    it.go();
    expect(await it.state(out.id, 'queued')).toMatchObject({ text: expect.stringContaining('Drafts') });
    // In this pause somebody sends the copy from there.
    sendThere();
    Object.assign(provider, { dropDraft, rests: 0 });
    it.go(16_000);
    await it.state(out.id, 'on-hold');
    expect(it.box.went).toEqual([]);
  }
  vi.restoreAllMocks();
});

test('a pause is counted in whole milliseconds, because the time after it is written down so: a mail whose hour has come waits for it and goes', async () => {
  it = await start('labels');
  const draft = await copied(), provider = it.one.deps.providers.of(it.mailbox), { dropDraft, readDraft } = provider;
  provider.dropDraft = provider.readDraft = async () => { throw new SlowDown(15_000.4); };
  const out = (await it.send(draft, later())).body;
  it.one.clock.ahead += 3 * HOUR;
  it.one.deps.inside.emit('outgoing', it.mailbox);
  await it.state(out.id, 'queued');
  Object.assign(provider, { dropDraft, readDraft });
  it.go(16_000);
  await it.state(out.id, 'accepted');
});

test('a mail that is sent at once goes although its provider asks for a pause with reading alone, as with IMAP beside SMTP', async () => {
  it = await start('folders');
  const draft = await copied(), provider = it.one.deps.providers.of(it.mailbox);
  provider.dropDraft = provider.readDraft = async () => { throw new SlowDown(10 * 60_000); };
  const out = (await it.send(draft)).body;
  it.go();
  await it.state(out.id, 'accepted');
  expect(it.box.went).toHaveLength(1);
});

test('a mail whose hour has come waits for its provider, and the person gives it another hour meanwhile: it stands there with that hour', async () => {
  it = await start('labels');
  const draft = await copied(), provider = it.one.deps.providers.of(it.mailbox);
  provider.dropDraft = provider.readDraft = async () => { throw new Error('the line was cut'); };
  const out = (await it.send(draft, later())).body, at = it.one.now() + 24 * HOUR;
  const { db } = it.one.store, said: string[] = [];
  db.function('said', (state) => { said.push(String(state)); return null; });
  db.exec('CREATE TEMP TRIGGER hears AFTER UPDATE OF state ON main.outgoing BEGIN SELECT said(NEW.state); END');
  let asked = false;
  provider.dropDraft = provider.readDraft = async () => { if (!asked) { asked = true; await it.maya.ask('hour', { params: { id: out.id }, in: { at } }); } throw new Error('the line was cut'); };
  it.one.clock.ahead += 3 * HOUR;
  it.one.deps.inside.emit('outgoing', it.mailbox);
  await until(() => asked, 'nobody looked at the copy');
  await quiet();
  expect(await it.out(out.id)).toMatchObject({ state: 'scheduled', goesAt: at });
  expect(said).not.toContain('queued');
});

test('a mailbox is disconnected while nobody can look at the copies in it: what goes on in another one waits for the person, and says why', async () => {
  it = await start('labels');
  const other = it.one.connect('u_maya', 'maya@second.example', { style: 'labels' }), to = { mailbox: other.id, from: 'maya@second.example' };
  await it.one.live(other.id);
  const first = await copied({ subject: 'First' }), second = await copied({ subject: 'Second' }), own = await it.draft({ ...to, subject: 'Own' });
  it.box.behaviour.signedOut = true;
  sendThere();
  const out = (await it.send((await it.save(first, to)).body.draft, later())).body, goes = (await it.send(own, later())).body;
  await it.save(second, to);
  expect((await it.maya.ask('removeMailbox', { params: { id: it.mailbox }, in: { sure: 'yes' } })).body).toEqual({ ok: true });
  const why = 'A copy of this was in the Drafts of maya@studio.example, which is not connected any more, and nobody can say whether it was sent from there.';
  expect(await it.state(out.id, 'on-hold')).toMatchObject({ text: why, fix: 'Look in Sent of that mailbox, then say what is true.' });
  expect((await it.drafts()).map((one: { id: string; mayHaveGone: string | null }) => [one.id, one.mayHaveGone])).toEqual([[second.id, `${why} Look in Sent of that mailbox before you send it.`]]);
  it.one.clock.ahead += 3 * HOUR;
  it.one.deps.inside.emit('outgoing', other.id);
  await it.state(goes.id, 'accepted');
  expect(other.box.went).toHaveLength(1);
});

test('a server that stops while it looks at the copy writes nothing about the mail, which goes after the next start', async () => {
  it = await start('labels');
  const draft = await copied(), provider = it.one.deps.providers.of(it.mailbox), { db } = it.one.store, said: string[] = [];
  provider.dropDraft = provider.readDraft = async () => { throw new Error('the line was cut'); };
  const out = (await it.send(draft, later())).body;
  await quiet(100);
  let asked = 0;
  provider.dropDraft = provider.readDraft = (_ref, signal) => new Promise<never>((_done, fail) => { asked++; signal.addEventListener('abort', () => { fail(signal.reason as Error); }, { once: true }); });
  db.function('said', (text) => { said.push(String(text)); return null; });
  db.exec('CREATE TEMP TRIGGER hears AFTER UPDATE OF text ON main.outgoing BEGIN SELECT said(NEW.text); END');
  it.one.clock.ahead += 3 * HOUR;
  it.one.deps.inside.emit('outgoing', it.mailbox);
  await until(() => asked);
  await quiet(50);
  GRACE.ms = 50;
  await it.one.restart();
  expect(said).toEqual([]);
  await until(() => it.row(out.id).state === 'accepted', 'it did not go after the start');
  expect(it.box.went).toHaveLength(1);
});

test('after a restore a mail that went since then is found in Sent, and nobody says that another program sent it', async () => {
  const place = folder(), backups = join(place.path, 'backups');
  mkdirSync(backups);
  it = await start('labels', { rig: { path: place.path, config: { backups } } });
  const draft = await copied(), provider = it.one.deps.providers.of(it.mailbox), { dropDraft } = provider;
  provider.dropDraft = async () => { throw new Error('the line was cut'); };
  const out = (await it.send(draft, later())).body;
  await quiet(60);
  // The backup knows of the copy, and of the mail that waits.
  await it.one.deps.backup.run();
  provider.dropDraft = dropDraft!;
  it.one.clock.ahead += 3 * HOUR;
  it.go(0);
  await it.state(out.id, 'accepted');
  await until(() => it.box.drafts.size === 0);
  await it.one.restart(() => restore(filesIn(place.path), newest(backups), () => {}));
  await it.one.signIn('u_maya');
  const row = () => it.one.store.db.prepare('SELECT state, text FROM outgoing WHERE id = ?').get(out.id) as { state: string; text: string | null };
  it.one.deps.inside.emit('check', it.mailbox);
  await until(() => row().state === 'accepted', 'it is not found in Sent');
  expect([row().text, it.box.went.length]).toEqual([null, 1]);
  await it.one.running.stop();
  place.remove();
});

test('one that somebody went on with after ours was thrown away here, or after its mail had gone, is a draft of its own', async () => {
  it = await start('folders');
  const draft = await copied();
  goesOn(draft.id, 'Changed there.');
  await it.maya.ask('dropDraft', { params: { id: draft.id } });
  const [own] = await until(async () => { const some = await it.drafts(); return some.length === 1 && some; }, 'what they wrote was thrown away');
  expect([words(own), own.id === draft.id, own.to[0].email, own.subject]).toEqual(['Changed there.', false, it.ines.email, 'Samples']);
  await it.maya.ask('dropDraft', { params: { id: own.id } });
  await until(() => it.box.drafts.size === 0, 'a copy that nobody changed stays');
  // Right after the press of Send, in the seconds before it goes.
  const second = await copied({ html: '<p>Second</p>' }), out = (await it.send(second)).body;
  // Defty had written it. What a person makes of it is no word of Defty's any more.
  it.one.store.db.prepare("UPDATE drafts SET written_by = 'Defty' WHERE id = ?").run(second.id);
  goesOn(second.id, 'Changed after the press.', true);
  it.go();
  await it.state(out.id, 'accepted');
  const all = await until(async () => { const some = await it.drafts(); return some.length === 1 && some; }, 'what they wrote was thrown away');
  expect([all.map(words), all[0].edited, it.box.went.length]).toEqual([['Changed after the press.'], true, 1]);
});

test('a copy that was begun is found after a lost answer and a restart, and is not made twice', async () => {
  it = await start('folders');
  const provider = it.one.deps.providers.of(it.mailbox), real = provider.saveDraft!.bind(provider);
  let lost = 0;
  provider.saveDraft = async (...given) => { await real(...given); lost++; throw new Error('the answer was lost'); };
  const draft = await it.draft();
  await until(() => lost, 'no copy was tried');
  await it.one.restart();
  await until(() => copy(draft.id)?.mark, 'it was not found');
  expect([it.box.drafts.size, text()]).toEqual([1, ['The grey one.']]);
  // The same with a newer one: the old one goes then, and not what somebody else wrote.
  const maya = await it.one.signIn('u_maya'), again = it.one.deps.providers.of(it.mailbox), save = again.saveDraft!.bind(again);
  again.saveDraft = async (before, ...given) => { await save(null, ...given); void before; throw new Error('the answer was lost'); };
  await it.save((await it.drafts(maya))[0], { html: '<p>The white one.</p>' }, maya);
  await until(() => it.box.drafts.size === 2, 'the second was not tried');
  again.saveDraft = save;
  await it.one.restart();
  await until(() => it.box.drafts.size === 1 && text()[0] === 'The white one.', 'two of them lie there');
});
