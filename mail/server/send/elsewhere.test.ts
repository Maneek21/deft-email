/** Somebody goes on with the copy of a draft in another mail program, or sends it from there: nothing goes twice, no words are lost, and what we say about it is true, also after a stop in the middle. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Draft } from '../../shared/types.ts';
import { until } from '../../test/help/server.ts';
import { buildMail, messageIdFor, plainDraft } from '../content/build.ts';
import { readMail } from '../content/read.ts';
import { mime } from '../providers/fake/index.ts';
import { masterKey, vault } from '../store/cipher.ts';
import { openWorkspace, workspacePath } from '../store/index.ts';
import { nothingPut, SignedOut, type MailProvider } from '../providers/provider.ts';
import { clearToSend, NOBODY_KNOWS, QUIET, SENT_ELSEWHERE } from './copies.ts';
import { BY_WORD } from './look.ts';
import { quiet, start, type It } from './test/start.ts';

let it: It;
beforeEach(() => { QUIET.ms = 40; });
afterEach(async () => { QUIET.ms = 4000; await it.one.stop(); });
const MINUTE = 60_000, HOUR = 60 * MINUTE, me = { name: 'Maya', email: 'maya@studio.example' }, words = (draft: { html: string }) => draft.html.replace(/<[^>]*>/g, '').trim();
type Row = { ref: string | null; mark: string | null; wrote: string | null; name: string | null; revision: number };
const copy = (draft: string) => it.one.store.db.prepare('SELECT * FROM draft_copies WHERE draft = ?').get(draft) as Row | undefined;
const copied = async (given = {}): Promise<Draft> => { const draft = await it.draft(given); await until(() => copy(draft.id)?.mark, 'no copy was made'); return draft; };
const later = () => ({ at: it.one.now() + 2 * HOUR });
const text = () => [...it.box.drafts.values()].map((raw) => readMail(raw).text.trim()).sort();
const check = () => it.one.deps.inside.emit('check', it.mailbox);
const provider = (): MailProvider => it.one.deps.providers.of(it.mailbox);
/** Another program writes the copy anew, under the name it has. `place`: where. Left out: where it lies. */
const goesOn = (says: string, place?: string) => {
  const [[ref, old]] = [...it.box.drafts] as [[string, Uint8Array]], raw = mime({ messageId: 'theirs@x.example', from: me, to: [it.ines], subject: 'Samples', text: says, at: Date.now(), headers: { 'X-Deft-Mail-Draft': readMail(old).draft! } });
  if (place) it.box.drafts.delete(ref);
  it.box.drafts.set(place ?? ref, raw);
};
const sendThere = (at?: number) => { const [[ref, raw]] = [...it.box.drafts] as [[string, Uint8Array]]; it.box.drafts.delete(ref); return it.box.deliver({ raw, place: 'sent', ...(at === undefined ? {} : { at }) }); };
/** One method of the provider does something first, once, or for as long as `more` says. */
const before = <K extends 'readDraft' | 'findSent' | 'dropDraft' | 'saveDraft'>(name: K, work: () => Promise<void> | void) => { const one = provider(), real = (one[name] as (...given: unknown[]) => Promise<unknown>).bind(one); let done = false; Object.assign(one, { [name]: async (...given: unknown[]) => { if (!done) { done = true; await work(); } return real(...given); } }); };
const alone = async (): Promise<Draft> => until(async () => { const all = await it.drafts(); return all.length === 1 && all[0]; }, 'there is not one draft');

describe.each(['folders', 'labels'] as const)('in a mailbox with %s', (style) => {
  test('a stop between the look in Sent and the hold leaves the copy known, so the mail is held after it', async () => {
    it = await start(style);
    const draft = await copied(), { db } = it.one.store;
    sendThere();
    db.exec("CREATE TRIGGER stopped BEFORE UPDATE OF state ON outgoing WHEN new.state = 'on-hold' BEGIN SELECT raise(ABORT, 'the server stopped'); END");
    const looked = it.box.calls.findSent ?? 0, out = (await it.send(draft, later())).body;
    await until(() => (it.box.calls.findSent ?? 0) > looked, 'nobody looked');
    await quiet();
    expect(copy(draft.id)).toBeDefined();
    db.exec('DROP TRIGGER stopped');
    it.go(3 * HOUR);
    expect(await it.state(out.id, 'on-hold')).toMatchObject({ hold: 'restored' });
    expect(it.box.went).toEqual([]);
  });

  test('Send is pressed while Sent is looked at: the mail that waits by then is held back', async () => {
    it = await start(style);
    const draft = await copied();
    sendThere();
    let out = { id: '' };
    before('findSent', async () => { out = (await it.send(draft, later())).body; });
    check();
    await until(() => out.id, 'Sent was not looked at');
    await it.state(out.id, 'on-hold');
    it.go(3 * HOUR);
    await quiet();
    expect(it.box.went).toEqual([]);
  });

  test('the mail is taken back while Sent is looked at: then the draft warns', async () => {
    it = await start(style);
    const draft = await copied();
    sendThere();
    before('findSent', async () => { const [out] = await it.all(); await it.takeBack(out.id); });
    await it.send(draft, later());
    await until(async () => (await it.drafts())[0]?.mayHaveGone === SENT_ELSEWHERE, 'the draft does not warn');
    expect(it.box.went).toEqual([]);
  });

  test('what somebody wrote after the press is a draft of its own, and stays the copy of it under the old name: a further change and a send from there are found', async () => {
    it = await start(style);
    const first = await copied();
    goesOn('Changed there.');
    const out = (await it.send(first, later())).body, own = await alone();
    expect([own.id === first.id, copy(own.id)]).toMatchObject([false, { name: first.id }]);
    goesOn('And once more.', 'draft/of-the-other-program');
    check();
    await until(async () => words(await alone()) === 'And once more.', 'the second change was not found');
    expect((await alone()).id).toBe(own.id);
    sendThere();
    check();
    await until(async () => (await alone()).mayHaveGone === SENT_ELSEWHERE, 'it does not say that it was sent');
    // It was the copy of the first draft too, whose mail still waits. The person says whether that one goes as well.
    expect(await it.state(out.id, 'on-hold')).toMatchObject({ hold: 'restored', text: 'The copy of this in your Drafts was sent from another mail program.' });
    it.go(3 * HOUR);
    await quiet();
    expect(it.box.went).toEqual([]);
  });

  test('what somebody made of the copy after the press is looked at once more before the mail goes, and a mail goes in its hour while that one still lies there', async () => {
    it = await start(style);
    const mails: { id: string }[] = [];
    for (const subject of ['Samples', 'More samples']) {
      const draft = await copied({ subject });
      goesOn('Changed there.');
      mails.push((await it.send(draft, later())).body);
      await until(async () => (await it.drafts()).length === mails.length, 'theirs did not come in');
      if (mails.length === 1) { it.go(3 * HOUR); await it.state(mails[0]!.id, 'accepted'); it.box.drafts.clear(); }
    }
    sendThere();
    // Nobody looks at the copies before the hour of the mail.
    it.one.clock.ahead += 3 * HOUR;
    it.one.deps.inside.emit('outgoing', it.mailbox);
    await it.state(mails[1]!.id, 'on-hold');
    expect(it.box.went).toHaveLength(1);
  });

  test('ours is taken back after somebody went on: each of the two keeps its own copy, though they go by the same name', async () => {
    it = await start(style);
    const first = await copied();
    goesOn('Changed there.');
    const out = (await it.send(first, later())).body, own = await alone(), { ref } = copy(own.id)!;
    await it.takeBack(out.id);
    await until(() => copy(first.id)?.mark && it.box.drafts.size === 2, 'ours has no copy again');
    goesOn('And once more.', style === 'folders' ? 'draft/of-the-other-program' : undefined);
    // Ours is the newest of that name.
    const ours = copy(first.id)!.ref!, raw = it.box.drafts.get(ours)!;
    it.box.drafts.delete(ours); it.box.drafts.set(ours, raw);
    check();
    const all: Draft[] = await until(async () => { const found = await it.drafts(); return found.some((one: Draft) => words(one) === 'And once more.') && found; }, 'the second change was not found');
    expect(all.map((one) => [one.id === own.id, words(one)]).sort()).toEqual([[false, 'The grey one.'], [true, 'And once more.']]);
    expect(copy(own.id)!.ref).not.toBe(ref);
  });

  test('its copy has its own name as soon as ours is written there, and no old one is left behind', async () => {
    it = await start(style);
    const first = await copied();
    goesOn('Changed there.');
    await it.send(first, later());
    const own = await alone();
    await until(() => copy(own.id)?.ref);
    await it.save(own, { html: '<p>And here.</p>' });
    await until(() => copy(own.id)?.name === null && copy(own.id)?.mark, 'it still goes by the old name');
    expect([text(), readMail([...it.box.drafts.values()][0]!).draft]).toEqual([['And here.'], own.id]);
  });

  test('our own mail in Sent has the name of the draft too. Nobody says that another program sent it', async () => {
    it = await start(style);
    const first = await copied(), out = (await it.send(first)).body;
    goesOn('Changed after the press.');
    it.go();
    await it.state(out.id, 'accepted');
    const own = await alone();
    await until(() => copy(own.id)?.ref && it.box.mails('sent').length === 1);
    it.box.drafts.clear();
    check();
    await until(() => copy(own.id)?.ref === null, 'nobody looked');
    await quiet();
    expect((await alone()).mayHaveGone).toBeNull();
  });

  test('what was read and not taken in is not ours: Send is pressed right after the copy was read', async () => {
    it = await start(style);
    const draft = await copied();
    goesOn('Changed there.');
    const one = provider(), real = one.readDraft!.bind(one);
    let out: { id: string } | null = null;
    one.readDraft = async (...given) => { const read = await real(...given); if (!out) { out = { id: '' }; out = (await it.send(draft, later())).body; } return read; };
    check();
    await until(() => out?.id);
    expect(words(await alone())).toBe('Changed there.');
    expect(text()).toEqual(['Changed there.']);
  });

  test('somebody goes on with it right before ours is written over it: theirs is a draft of its own, and nothing is lost', async () => {
    it = await start(style);
    const draft = await copied();
    before('saveDraft', () => goesOn('Changed there.', style === 'folders' ? 'draft/of-the-other-program' : undefined));
    await it.save(draft, { html: '<p>Changed here.</p>' });
    const both: Draft[] = await until(async () => { it.go(1000); const all = await it.drafts(); return all.length === 2 && all; }, 'theirs was not found');
    expect(both.map((one) => [one.id === draft.id, words(one)]).sort()).toEqual([[false, 'Changed there.'], [true, 'Changed here.']]);
    await until(() => text().join() === 'Changed here.,Changed there.', 'they do not both have a copy');
  });

  test('what somebody changed at the same time as we did stands beside ours. When they send it before ours is written over it, both say so', async () => {
    it = await start(style);
    const draft = await copied();
    QUIET.ms = 24 * HOUR;
    await it.save(draft, { html: '<p>Changed here.</p>' });
    goesOn('Changed there.');
    check();
    const own: Draft = await until(async () => (await it.drafts()).find((one: Draft) => one.id !== draft.id), 'theirs did not come in'), out = (await it.send(own, later())).body;
    sendThere();
    // Nobody looks at the copies before the hour of the mail.
    it.one.clock.ahead += 3 * HOUR;
    it.one.deps.inside.emit('outgoing', it.mailbox);
    await it.state(out.id, 'on-hold');
    expect([(await it.drafts()).map((one: Draft) => [one.id === draft.id, one.mayHaveGone]), it.box.went]).toEqual([[[true, SENT_ELSEWHERE]], []]);
  });

  test('somebody sends it right before ours is written over it: no new copy is made, and the draft warns', async () => {
    it = await start(style);
    const draft = await copied();
    before('saveDraft', () => { sendThere(); });
    await it.save(draft, { html: '<p>Changed here.</p>' });
    await until(async () => { it.go(1000); return (await it.drafts())[0].mayHaveGone !== null; }, 'the draft does not warn');
    expect(text()).toEqual([]);
  });

  test('a copy that is gone after days is looked for in Sent from when it last lay in Drafts, not from when the draft was begun', async () => {
    it = await start(style);
    const one = provider(), find = one.findSent.bind(one), asked: number[] = [];
    one.findSent = (what, since, signal) => { asked.push(since); return find(what, since, signal); };
    const draft = await copied(), seen = () => (copy(draft.id) as Row & { seen: number }).seen;
    for (let day = 0; day < 3; day++) { const last = seen(); it.go(24 * HOUR); await until(() => seen() > last, 'nobody looked at the copy'); }
    const last = seen();
    expect(it.one.now() - last).toBeLessThan(HOUR);
    sendThere(it.one.now());
    it.go(HOUR);
    await until(async () => (await it.drafts())[0].mayHaveGone === SENT_ELSEWHERE, 'the draft does not warn');
    // A look that was still going on can have seen it once more since `last` was read.
    expect(asked.filter((since) => since < last)).toEqual([]);
    expect(asked.length).toBeGreaterThan(0);
  });

  test('what can not be taken in stays there, whatever becomes of ours', async () => {
    it = await start(style);
    const draft = await copied(), long = 'Too long for a draft. '.repeat(100_000), there = () => [...it.box.drafts.values()].some((raw) => raw.length > long.length);
    for (const place of [undefined, 'draft/of-the-other-program']) {
      goesOn(long, place);
      const read = it.box.calls.readDraft ?? 0;
      it.go(HOUR);
      await until(() => (it.box.calls.readDraft ?? 0) > read, 'nobody looked');
      await quiet(300);
    }
    await it.maya.ask('dropDraft', { params: { id: draft.id } });
    for (let round = 0; round < 3; round++) { it.go(HOUR); await quiet(150); }
    expect(there()).toBe(true);
  }, 30_000);

  test('a place that an earlier version wrote down says nothing about whose words lie there: they are taken in after the update, and not deleted', async () => {
    it = await start(style);
    const draft = await copied();
    goesOn('Changed there.');
    const { ref } = (await provider().readDraft!(copy(draft.id)!.ref!, new AbortController().signal))!, dispatched = (await it.send(draft)).body;
    // As it stood there before: the place of the last look, and no name.
    await it.one.restart(() => { const db = openWorkspace(workspacePath(it.one.config.data), vault(masterKey(it.one.config, () => {}))); try { db.prepare('UPDATE draft_copies SET ref = ?').run(ref); db.exec('ALTER TABLE draft_copies DROP COLUMN owners; ALTER TABLE draft_copies DROP COLUMN seen; ALTER TABLE draft_copies DROP COLUMN name; ALTER TABLE draft_copies DROP COLUMN theirs'); db.prepare("UPDATE meta SET value = value - 3 WHERE key = 'form of send'").run(); } finally { db.close(); } });
    const maya = await it.one.signIn('u_maya');
    it.go();
    const own: Draft = await until(async () => { const [one] = (await maya.ask('drafts')).body.drafts; return one; }, 'what they wrote was deleted');
    expect([words(own), own.id === draft.id, text()]).toEqual(['Changed there.', false, ['Changed there.']]);
    await until(async () => (await maya.ask('outgoing')).body.outgoing.find((mail: { id: string }) => mail.id === dispatched.id)?.state === 'accepted', 'it did not go');
  });

  test('a copy that was never made is not called gone: the draft does not warn, and its mail goes in its hour', async () => {
    it = await start(style);
    it.box.behaviour.cannotSearchSent = true;
    let tries = 0;
    provider().saveDraft = async () => { tries++; throw nothingPut(new Error('there is no room')); };
    const draft = await it.draft();
    await until(() => tries);
    it.go(MINUTE);
    await until(() => tries > 1 && copy(draft.id)?.wrote === null, 'it was not tried again');
    expect((await it.drafts())[0].mayHaveGone).toBeNull();
    const out = (await it.send(draft, later())).body;
    it.go(3 * HOUR);
    await it.state(out.id, 'accepted');
    // One that lay there is another matter.
    Object.assign(provider(), { saveDraft: it.box.open().saveDraft });
    const known = await copied({ subject: 'Second' });
    it.box.drafts.clear();
    check();
    await until(async () => (await it.drafts()).find((one: Draft) => one.id === known.id)?.mayHaveGone === NOBODY_KNOWS, 'nobody says that it is gone');
  });

  test('a copy of which nobody heard whether it was made may have been sent from there: when nobody can tell, the mail waits for the person', async () => {
    it = await start(style);
    it.box.behaviour.cannotSearchSent = true;
    const one = provider(), save = one.saveDraft!.bind(one);
    let lost = false;
    one.saveDraft = async (...given) => { await save(...given); lost = true; throw new Error('the answer was lost'); };
    const draft = await it.draft();
    await until(() => lost, 'no copy was tried');
    sendThere();
    const out = (await it.send(draft, later())).body;
    it.go(3 * HOUR);
    expect(await it.state(out.id, 'on-hold')).toMatchObject({ text: expect.stringContaining('nobody can say whether it was sent from there') });
    expect(it.box.went).toEqual([]);
  });

  test('somebody goes on with it again and again, and each version is to go in its hour: when the last one is sent from there, all of them wait for the person', async () => {
    it = await start(style);
    const outs: string[] = [];
    let last = await copied();
    for (const says of ['The second.', 'The third.']) {
      goesOn(says);
      outs.push((await it.send(last, later())).body.id);
      last = await until(async () => { const [one] = await it.drafts(); return one && words(one) === says && copy(one.id)?.ref && one; }, 'what they wrote did not come in');
    }
    sendThere();
    // Nobody looks at the copies before the hour of the mails.
    it.one.clock.ahead += 3 * HOUR;
    it.one.deps.inside.emit('outgoing', it.mailbox);
    for (const out of outs) await it.state(out, 'on-hold');
    expect([(await it.drafts()).map((one: Draft) => one.mayHaveGone), it.box.went]).toEqual([[SENT_ELSEWHERE], []]);
  });

  test('a draft that moved to another mailbox after its copy was sent from there says so before anybody presses Send', async () => {
    it = await start(style);
    const other = it.one.connect('u_maya', 'maya@second.example', { style });
    await it.one.live(other.id);
    const draft = await copied();
    sendThere();
    expect((await it.save(draft, { mailbox: other.id, from: 'maya@second.example' })).status).toBe(200);
    await until(async () => (await it.drafts())[0].mayHaveGone === SENT_ELSEWHERE, 'the draft does not warn');
  });

  test('a copy whose place has to be looked for first is sent from there right before we take it away: Sent is asked, and the draft warns', async () => {
    it = await start(style);
    const draft = await copied();
    it.one.store.db.prepare('UPDATE draft_copies SET seek = 1 WHERE draft = ?').run(draft.id);
    before('dropDraft', () => { sendThere(); });
    await clearToSend(it.one.deps, draft.id, it.mailbox, new AbortController().signal);
    expect([(await it.drafts())[0].mayHaveGone, copy(draft.id)]).toEqual([SENT_ELSEWHERE, undefined]);
  });

  test('a mailbox where no copy could be made, or where it was deleted, is not asked when the draft goes from another one', async () => {
    it = await start(style);
    const other = it.one.connect('u_maya', 'maya@second.example', { style }), draft = await it.draft({ mailbox: other.id, from: 'maya@second.example' }), { providers, store } = it.one.deps, of = providers.of.bind(providers);
    store.db.prepare('INSERT OR REPLACE INTO draft_copies (draft, mailbox, revision) VALUES (?, ?, 0)').run(draft.id, it.mailbox);
    providers.of = (mailbox) => { if (mailbox === it.mailbox) throw new SignedOut('Sign in again.', 'Sign in.'); return of(mailbox); };
    expect(await clearToSend(it.one.deps, draft.id, other.id, new AbortController().signal)).toBe(true);
    providers.of = of;
  });

  test('a mail that goes from another mailbox is held back all the same, and has no place in Sent that lies in the first one', async () => {
    it = await start(style);
    const other = it.one.connect('u_maya', 'maya@second.example', { style });
    await it.one.live(other.id);
    const draft = await copied();
    // Whoever looks after the copies hears nothing before the press.
    before('findSent', () => { throw new Error('the line was cut'); });
    sendThere();
    const moved = (await it.save(draft, { mailbox: other.id, from: 'maya@second.example' })).body.draft, out = (await it.send(moved, later())).body;
    it.one.clock.ahead += 3 * HOUR;
    it.one.deps.inside.emit('outgoing', other.id);
    const held = await it.state(out.id, 'on-hold');
    expect([held.hold, held.copy, held.text, it.one.store.db.prepare('SELECT copy_ref FROM outgoing WHERE id = ?').pluck().get(out.id)]).toEqual(['restored', 'waiting', 'The copy of this in your Drafts was sent from another mail program.', null]);
    expect([it.box.went, other.box.went]).toEqual([[], []]);
  });

  test('a mail whose copy can never be looked at does not wait for ever: after a day its draft is back, and says why', async () => {
    it = await start(style);
    const draft = await copied(), one = provider();
    one.dropDraft = one.readDraft = async () => { throw new Error('the line was cut'); };
    const out = (await it.send(draft, later())).body;
    it.go(3 * HOUR);
    expect(await it.state(out.id, 'queued')).toMatchObject({ people: [{ is: 'waiting' }] });
    it.go(24 * HOUR);
    expect(await it.state(out.id, 'refused')).toMatchObject({ text: 'Its copy in your Drafts could not be looked at for a whole day, so this did not go.', fix: expect.stringContaining('Look in Sent') });
    expect([(await it.drafts())[0].mayHaveGone, it.box.went]).toEqual(['This may have gone out already. Look in Sent before you send it.', []]);
  });

  test('a mail that was pressed right before the server was away for hours is no mail of a moment ago: its copy is looked at first', async () => {
    it = await start(style);
    const draft = await copied(), out = (await it.send(draft)).body;
    // Drafts can not be looked at for a while after the start. In that time it waits, however much it was in a hurry when it was pressed.
    const open = it.box.open.bind(it.box), cut = async (): Promise<never> => { if (away) throw new Error('the line was cut'); return null as never; };
    let away = true;
    it.box.open = () => { const real = open(), { readDraft, dropDraft } = real; return Object.assign(real, { readDraft: async (...given: Parameters<NonNullable<typeof readDraft>>) => { await cut(); return readDraft!(...given); }, dropDraft: async (...given: Parameters<NonNullable<typeof dropDraft>>) => { await cut(); return dropDraft!(...given); } }); };
    await it.one.restart(() => { it.one.clock.ahead += 5 * HOUR; sendThere(); });
    const maya = await it.one.signIn('u_maya'), state = async () => (await maya.ask('outgoing')).body.outgoing.find((mail: { id: string }) => mail.id === out.id)?.state;
    await until(async () => await state() === 'queued', 'it does not wait');
    away = false;
    it.go(MINUTE);
    await until(async () => await state() === 'on-hold', 'it is not held');
    expect(it.box.went).toEqual([]);
  });
});

test('in a mailbox with folders, what somebody made of the copy is sent from there right before we take it away, because ours lies beside it by now: the draft warns, and the mail that waits is held', async () => {
  it = await start('folders');
  const first = await copied();
  goesOn('Changed there.');
  const out = (await it.send(first, later())).body, own = await alone();
  expect(copy(own.id)).toMatchObject({ name: first.id });
  before('dropDraft', () => { const [ref, raw] = [...it.box.drafts].find(([, one]) => readMail(one).text.includes('Changed there.'))!; it.box.drafts.delete(ref); it.box.deliver({ raw, place: 'sent' }); });
  await it.save(own, { html: '<p>Changed here.</p>' });
  await until(async () => (await alone()).mayHaveGone === SENT_ELSEWHERE, 'the draft does not warn');
  expect(await it.state(out.id, 'on-hold')).toMatchObject({ hold: 'restored' });
  expect(words(await alone())).toBe('Changed here.');
});

test.each(['folders', 'labels'] as const)('in a mailbox with %s, what somebody made of the copy is sent from there right before we take it away, and Sent does not answer in that moment: it is asked again, the draft warns and the mail is held', async (style) => {
  it = await start(style);
  const first = await copied();
  goesOn('Changed there.');
  const out = (await it.send(first, later())).body, own = await alone();
  expect(copy(own.id)).toMatchObject({ name: first.id });
  before('dropDraft', () => { sendThere(); });
  before('findSent', () => { throw new Error('the line was cut'); });
  await it.save(own, { html: '<p>Changed here.</p>' });
  await until(async () => { it.go(1000); return (await alone()).mayHaveGone === SENT_ELSEWHERE; }, 'the draft does not warn');
  expect(await it.state(out.id, 'on-hold')).toMatchObject({ hold: 'restored' });
  expect([words(await alone()), text()]).toEqual(['Changed here.', []]);
});

test('in a mailbox with folders, somebody goes on with the copy right before we take the old one away, and it lies at another place then: their words come in beside ours', async () => {
  it = await start('folders');
  const first = await copied();
  goesOn('Changed there.');
  await it.send(first, later());
  const own = await alone();
  before('dropDraft', () => { goesOn('Changed there again.', 'draft/new'); });
  await it.save(own, { html: '<p>Changed here.</p>' });
  await until(async () => { it.go(1000); return (await it.drafts()).length === 2; }, 'their words did not come in');
  expect((await it.drafts()).map(words).sort()).toEqual(['Changed here.', 'Changed there again.']);
});

test('what we put into Sent on the word of the person is no proof, also when the provider files its copies itself', async () => {
  it = await start('labels');
  Object.assign(it.box.behaviour, { loseSendAnswer: true, noSentCopy: true });
  const draft = await it.draft(), out = (await it.send(draft)).body, from = me.email;
  it.go();
  await it.state(out.id, 'unsure');
  const put = async (operation: string, said: boolean) => {
    const { copy: raw } = await buildMail({ draft: plainDraft(it.ines, 'Samples', 'The grey one.'), from: me, messageId: messageIdFor(operation, from), operation, draftId: draft.id, date: it.one.now() });
    it.box.deliver({ raw: said ? Buffer.concat([Buffer.from(`${BY_WORD}: person\r\n`), raw]) : raw, place: 'sent', at: it.one.now() });
  };
  await put(out.id, true);
  const looked = it.box.calls.findSent ?? 0;
  it.go(11 * MINUTE);
  await until(() => (it.box.calls.findSent ?? 0) > looked || it.box.calls.get, 'nobody looked');
  await quiet(200);
  expect((await it.out(out.id)).state).toBe('unsure');
  it.box.removeElsewhere(it.box.mails('sent')[0]!.ref);
  await put(out.id, false);
  it.go(HOUR);
  await it.state(out.id, 'accepted');
});
