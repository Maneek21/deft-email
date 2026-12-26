/** "Tell me if nobody answers": on a whole server, with a made-up mailbox behind it. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Remind, ThreadRow } from '../../shared/types.ts';
import type { FakeMail } from '../providers/fake/index.ts';
import { timeOf } from '../store/backup.ts';
import { restore } from '../store/restore.ts';
import { KEPT } from '../auth/tidy.ts';
import { PAUSE } from '../sync/keep.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { untilOf } from './remind.ts';

const DAY = 86_400_000, HOUR = 3_600_000, INES = { name: 'Ines Duarte', email: 'ines@northwind.example' }, ZONE = 'Europe/Berlin';
let one: Rig, maya: Page, box: ReturnType<Rig['connect']>, backups: string;
const soon = PAUSE.ms;
beforeEach(async () => {
  PAUSE.ms = 20;
  backups = mkdtempSync(join(tmpdir(), 'email-backups-'));
  one = await rig({ config: { backups } });
  maya = await one.signIn('u_maya');
  box = one.connect('u_maya', 'maya@studio.example', { now: one.now });
  box.box.deliver({ from: INES, subject: 'Plan', text: 'Here is the plan.', messageId: 'plan-1@made-up.example', at: one.now() - 3 * HOUR });
  await one.live(box.id);
});
afterEach(async () => { await one.stop(); rmSync(backups, { recursive: true, force: true }); PAUSE.ms = soon; });

const rowsIn = async (where: string, page = maya, more: object = {}): Promise<ThreadRow[]> => (await page.ask('threads', { in: { where, ...more } })).body.threads;
const rowOf = async (subject: string, page = maya): Promise<ThreadRow | undefined> => (await rowsIn('all', page)).find((row) => row.subject.includes(subject));
const kept = () => one.store.db.prepare('SELECT * FROM reminders ORDER BY id').all() as { person: string; thread: string | null; since: number | null; until: number | null; back_at: number | null; automatic: number }[];
/** Time goes on, and the server does what is due. */
const pass = (ms: number) => { one.clock.ahead += ms; one.deps.inside.emit('outgoing', box.id); one.deps.inside.emit('check', box.id); };
/** The keeper has looked at the provider once more, after everything that is said now. */
async function looked(mailbox = box) { const n = mailbox.box.calls.changes ?? 0; one.deps.inside.emit('check', mailbox.id); await until(() => (mailbox.box.calls.changes ?? 0) >= n + 2 || (one.deps.inside.emit('check', mailbox.id), false), 'nobody looked'); }
type How = { remind?: Remind | null; at?: number; to?: { name: string; email: string }[]; page?: Page; mailbox?: string; thread?: boolean };
async function write({ remind = { days: 3 }, at, to = [INES], page = maya, mailbox = box.id, thread = true }: How = {}) {
  const answered = thread ? (await rowsIn('all', page, { mailbox })).find((row) => row.subject.includes('Plan'))! : null, message = answered && (await page.ask('thread', { params: { id: answered.id } })).body.messages[0].id;
  const draft = (await page.ask('newDraft', { in: { key: randomUUID(), mode: thread ? 'reply' : 'new', mailbox, to, subject: thread ? 'Re: Plan' : 'Something new', html: '<p>Shall we?</p>', remind, ...(answered ? { thread: answered.id, answers: message } : {}) } })).body;
  const out = await page.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: randomUUID(), zone: ZONE, ...(at ? { at } : {}) } });
  expect(out.status).toBe(200);
  return { draft: draft.id as string, out: out.body.id as string };
}
/** The server ends and begins again, at another address. */
const restart = async (between = () => {}) => { await one.restart(between); const { session, server } = maya; maya = one.page(session); maya.server = server; };
const gone = async (n = 1, mailbox = box) => { pass(31_000); await until(() => mailbox.box.went.length === n && !one.store.db.prepare("SELECT 1 FROM outgoing WHERE state IN ('held', 'queued', 'sending') AND closed_at IS NULL").get(), 'the mail did not go'); };
const answer = (more: FakeMail = {}, mailbox = box) => mailbox.box.deliver({ from: INES, subject: 'Re: Plan', text: 'Yes.', answers: ['plan-1@made-up.example'], ...more });
const act = (what: object, thread: string, page = maya, id = randomUUID()) => page.ask('act', { in: { id, threads: [{ id: thread, seen: Number.MAX_SAFE_INTEGER }], ...what } });

test('a day counts in the zone of the person, and comes in the morning; a time that has passed counts from the going', () => {
  const at = (text: string) => Date.parse(text);
  expect(untilOf({ days: 1, zone: ZONE, pressed: 0 }, at('2026-12-08T10:24:00+01:00'))).toBe(at('2026-12-09T08:00:00+01:00'));
  // Late in the evening it is tomorrow already elsewhere, and in March the clocks change.
  expect(untilOf({ days: 3, zone: 'America/New_York', pressed: 0 }, at('2026-03-06T23:30:00-05:00'))).toBe(at('2026-03-09T08:00:00-04:00'));
  expect(untilOf({ days: 1, zone: 'Nowhere/Land', pressed: 0 }, at('2026-12-08T10:24:00Z'))).toBe(at('2026-12-09T08:00:00Z'));
  expect(untilOf({ at: 5000, pressed: 1000 }, 2000)).toBe(5000);
  expect(untilOf({ at: 5000, pressed: 1000 }, 6000)).toBe(10_000);
  // One that lay before the press already says nothing about this mail: nobody is told before the next morning.
  expect(untilOf({ at: at('2026-12-04T09:00:00+01:00'), zone: ZONE, pressed: at('2026-12-07T10:00:00+01:00') }, at('2026-12-07T10:00:30+01:00'))).toBe(at('2026-12-08T08:00:00+01:00'));
});

describe('a mail that went', () => {
  test('nobody answers: the thread comes back to the top of what needs me, once, and says since when', async () => {
    await write();
    expect(kept()).toMatchObject([{ since: null, until: null }]);
    await gone();
    const [{ since, until: when }] = kept() as unknown as [{ since: number; until: number }];
    expect(when).toBe(untilOf({ days: 3, zone: ZONE, pressed: 0 }, since));
    const thread = (await rowOf('Plan'))!;
    expect(thread.waits).toEqual({ since, until: when, back: null, automatic: false });
    expect((await rowsIn('waiting')).map((row) => row.id)).toEqual([thread.id]);
    // It was put away meanwhile, and waits all the same.
    expect((await act({ do: 'move', to: 'archive' }, thread.id)).body.rows[0].waits).toMatchObject({ back: null });
    expect(await rowsIn('inbox')).toEqual([]);
    box.box.deliver({ from: { name: 'Oscar', email: 'oscar@harbour.example' }, subject: 'Newer', at: one.now() + 1000 });
    pass(when - one.now() - 60_000);
    await looked();
    expect((await rowOf('Plan'))!.waits!.back).toBeNull();
    pass(61_000);
    await until(async () => (await rowOf('Plan'))!.waits!.back, 'it did not come back');
    const all = (await maya.ask('threads', { in: { where: 'inbox' } })).body, [first] = all.threads as ThreadRow[];
    expect([first!.id, first!.group, first!.waits, first!.places.includes('inbox')]).toEqual([thread.id, 'needs', { since, until: when, back: expect.any(Number), automatic: false }, true]);
    // On top is its place in the inbox. Everywhere else it stands where its last mail says.
    const times = (await rowsIn('all')).map((row) => row.at);
    expect(first!.at).toBeLessThan(first!.waits!.back!);
    expect(times).toEqual(times.toSorted((a, b) => b - a));
    expect([all.total, all.groups.needs.count]).toEqual([2, 1]);
    expect((await rowsIn('inbox', maya, { group: 'needs' })).map((row) => row.id)).toEqual([thread.id]);
    expect(await rowsIn('waiting')).toEqual([]);
    // Archived, it stays away, and an undo brings it back.
    const id = randomUUID();
    await act({ do: 'move', to: 'archive' }, thread.id, maya, id);
    expect((await rowsIn('inbox')).map((row) => row.subject)).toEqual(['Newer']);
    pass(5 * DAY); await looked();
    expect((await rowsIn('inbox')).map((row) => row.subject)).toEqual(['Newer']);
    one.clock.ahead -= 5 * DAY;
    await maya.ask('undo', { params: { id } });
    expect((await rowsIn('inbox'))[0]!.waits).toMatchObject({ back: expect.any(Number) });
  });

  test('somebody answers in time: nothing happens, and the reminder is gone', async () => {
    await write(); await gone();
    answer({ at: one.now() + 1000 });
    await until(() => kept().length === 0, 'the answer did not end it');
    expect((await rowOf('Plan'))!.waits).toBeUndefined();
    expect(await rowsIn('waiting')).toEqual([]);
    pass(4 * DAY); await looked();
    expect((await rowsIn('inbox')).filter((row) => row.waits)).toEqual([]);
  });

  test.each([
    ['out of office', { headers: { 'Auto-Submitted': 'auto-replied' }, subject: 'Away: Re: Plan' }],
    ['a bounce', { from: { name: 'Mail Delivery', email: 'mailer-daemon@northwind.example' }, subject: 'Undelivered' }],
    ['a receipt', { headers: { 'X-Kind': 'x' }, subject: 'Read: Re: Plan', raw: Buffer.from(['Message-ID: <receipt@northwind.example>', 'From: Ines Duarte <ines@northwind.example>', 'To: maya@studio.example', 'Subject: Read: Re: Plan', 'References: <plan-1@made-up.example>', 'Content-Type: multipart/report; report-type=disposition-notification; boundary="r"', '', '--r', 'Content-Type: text/plain', '', 'Your message was read.', '--r', 'Content-Type: message/disposition-notification', '', 'Disposition: manual-action/MDN-sent-manually; displayed', '', '--r--', ''].join('\r\n')) }],
    ['one that says it only in its subject', { subject: 'Automatic reply: Plan' }],
  ] as [string, FakeMail][])('%s is no answer, and it says that this is all that came', async (_, mail) => {
    await write(); await gone();
    answer({ at: one.now() + 1000, ...mail });
    await looked();
    expect(kept()).toHaveLength(1);
    pass(4 * DAY);
    await until(() => kept()[0]?.back_at, 'it did not come back');
    expect((await rowsIn('inbox'))[0]!.waits).toMatchObject({ back: expect.any(Number), automatic: true });
    // A person answers after all: then there is nothing to say any more, and the mail stands there itself.
    answer({ at: one.now() + 1000 });
    await until(() => kept().length === 0);
    expect((await rowsIn('inbox'))[0]!.waits).toBeUndefined();
  });

  test('a mail for a later hour counts from when it has gone, also when its hour is changed', async () => {
    const at = one.now() + 2 * DAY, { out } = await write({ remind: { days: 1 }, at });
    pass(26 * HOUR); await looked();
    expect([kept()[0]!.since, (await rowsIn('waiting')).length]).toEqual([null, 0]);
    await maya.ask('hour', { params: { id: out }, in: { at: at + DAY } });
    pass(2 * DAY);
    await until(() => box.box.went.length === 1 && kept()[0]?.since);
    expect(kept()[0]!.until).toBe(untilOf({ days: 1, zone: ZONE, pressed: 0 }, kept()[0]!.since!));
    expect(kept()[0]!.since).toBeGreaterThan(at + 20 * HOUR);
  });

  test('taken back, it has none; the draft still has the wish, and the next press begins anew', async () => {
    const { draft, out } = await write();
    const back = (await maya.ask('takeBack', { params: { id: out } })).body.draft;
    expect([kept(), back.id, back.remind]).toEqual([[], draft, { days: 3 }]);
    pass(4 * DAY); await looked();
    expect((await rowsIn('inbox')).some((row) => row.waits)).toBe(false);
    await maya.ask('send', { params: { id: draft }, in: { revision: back.revision, key: randomUUID(), zone: ZONE } });
    await gone();
    expect(kept()).toHaveLength(1);
  });

  test('refused by everybody, it has none', async () => {
    box.box.behaviour.people[INES.email] = 'refused';
    const { draft } = await write();
    pass(31_000);
    await until(() => kept().length === 0, 'it was kept');
    expect((await maya.ask('drafts')).body.drafts).toMatchObject([{ id: draft, remind: { days: 3 } }]);
  });

  test('a mail nobody is sure about does not count as gone until the person says so', async () => {
    box.box.behaviour.loseSendAnswer = true; box.box.behaviour.noSentCopy = true;
    const { out } = await write();
    pass(31_000);
    await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'unsure'").get());
    pass(5 * DAY); await looked();
    expect([kept()[0]!.since, await rowsIn('waiting')]).toEqual([null, []]);
    await maya.ask('settle', { params: { id: out }, in: { key: randomUUID(), say: 'it-went' } });
    // It went days ago, and nobody has answered since.
    pass(0);
    await until(() => kept()[0]?.back_at, 'it does not run');
  });
  test('and when the person says that it did not go, there is none', async () => {
    box.box.behaviour.loseSendAnswer = true; box.box.behaviour.noSentCopy = true;
    const { out } = await write();
    pass(31_000);
    await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'unsure'").get());
    await maya.ask('settle', { params: { id: out }, in: { key: randomUUID(), say: 'back-to-draft' } });
    expect(kept()).toEqual([]);
  });

  test('a new mail has no thread before its copy lies in Sent, and comes back out of it', async () => {
    await write({ thread: false }); await gone();
    const row = await until(async () => (await rowsIn('waiting'))[0], 'it does not stand among what I wait for');
    expect([row.subject, row.places]).toEqual(['Something new', ['sent']]);
    pass(4 * DAY);
    await until(() => kept()[0]?.back_at);
    expect((await rowsIn('inbox'))[0]).toMatchObject({ id: row.id, group: 'needs', places: ['inbox', 'sent'], waits: { back: expect.any(Number) } });
    // Nothing was done to the mail itself: it lies where it was.
    expect(box.box.mails('sent')).toHaveLength(1);
    await act({ do: 'move', to: 'archive' }, row.id);
    expect((await rowsIn('inbox')).map((one_) => one_.subject)).toEqual(['Plan']);
    expect([kept(), box.box.mails('sent').length]).toEqual([[], 1]);
  });

  test('a new mail that is answered before its copy lies in Sent is waited for no more as soon as that is here', async () => {
    box.box.behaviour.noSentCopy = true;
    await write({ thread: false }); await gone();
    const [{ messageId, wire }] = box.box.went as [(typeof box.box.went)[0]];
    answer({ answers: [messageId.replace(/[<>]/g, '')], subject: 'Re: Something new', at: one.now() + 1000 });
    await until(async () => (await rowsIn('inbox')).some((row) => row.subject.includes('Something new')), 'the answer is not here');
    expect(kept()).toMatchObject([{ thread: null, since: expect.any(Number) }]);
    box.box.deliver({ raw: wire, place: 'sent' });
    await until(() => (one.deps.inside.emit('check', box.id), kept().length === 0), 'it still waits');
    expect(await rowsIn('waiting')).toEqual([]);
  });
  test('when the person says of a mail that it went, and it was answered already, nobody waits for that', async () => {
    box.box.behaviour.loseSendAnswer = true; box.box.behaviour.noSentCopy = true;
    const { out } = await write();
    pass(31_000);
    await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'unsure'").get());
    answer({ answers: ['plan-1@made-up.example', box.box.went[0]!.messageId.replace(/[<>]/g, '')], text: 'Yes, let us.' });
    await until(async () => (await rowOf('Plan'))!.count === 2, 'the answer is not here');
    expect(kept()).toMatchObject([{ since: null }]);
    pass(HOUR);
    await maya.ask('settle', { params: { id: out }, in: { key: randomUUID(), say: 'it-went' } });
    expect([kept(), await rowsIn('waiting')]).toEqual([[], []]);
  });
  test('a new mail whose copy lay in Sent before anybody knew that it went stands among what I wait for at once', async () => {
    box.box.behaviour.loseSendAnswer = true;
    const { out } = await write({ thread: false });
    const real = one.deps.providers.of(box.id), find = real.findSent;
    // Nobody can look in Sent, so the person says it.
    real.findSent = async () => { throw new Error('not now'); };
    pass(31_000);
    await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'unsure'").get());
    await until(async () => (await rowsIn('sent')).some((row) => row.subject === 'Something new'));
    await maya.ask('settle', { params: { id: out }, in: { key: randomUUID(), say: 'it-went' } });
    real.findSent = find;
    expect(kept()[0]).toMatchObject({ thread: expect.any(String), since: expect.any(Number) });
    expect((await rowsIn('waiting')).map((row) => row.subject)).toEqual(['Something new']);
  });

  test.each(['labels', 'folders'] as const)('in a mailbox with %s what came before the mail had gone answers nothing, however long it lay here, and neither does spam. A mail that names ours does, whatever its clock says', async (style) => {
    if (style === 'folders') { await maya.ask('removeMailbox', { params: { id: box.id }, in: { sure: 'yes' } }); box = one.connect('u_maya', 'maya@studio.example', { now: one.now, style }); box.box.deliver({ from: INES, subject: 'Plan', text: 'Here is the plan.', messageId: 'plan-1@made-up.example', at: one.now() - 3 * HOUR }); await one.live(box.id); }
    const hour = one.now() + 2 * HOUR, { out } = await write({ at: hour }), deliver = box.box.deliver.bind(box.box);
    // An IMAP server files the copy with the time that stands in it: the hour that was planned.
    box.box.deliver = (mail = {}) => deliver(mail.place === 'sent' ? { ...mail, at: hour } : mail);
    await one.restart(); const { session, server } = maya; maya = one.page(session); maya.server = server;
    one.clock.ahead += 4 * HOUR;
    answer({ text: 'Another word.', at: hour + HOUR });
    pass(3 * HOUR);
    await until(() => box.box.went.length === 1 && kept()[0]?.since && kept()[0]?.thread, 'it did not go');
    answer({ text: 'Buy this.', at: one.now() + 1000, place: 'spam' });
    pass(10_000); await looked();
    expect(kept()).toHaveLength(1);
    const own = (one.store.db.prepare('SELECT message_id FROM outgoing WHERE id = ?').pluck().get(out) as string).replace(/[<>]/g, '');
    answer({ answers: ['plan-1@made-up.example', own], at: one.now() - 31 * HOUR, subject: 'Automatic reply: Plan' });
    await until(() => (one.deps.inside.emit('check', box.id), kept()[0]?.automatic === 1), 'nobody remembers the automatic answer');
    answer({ answers: ['plan-1@made-up.example', own], at: one.now() - 30 * HOUR });
    await until(() => (one.deps.inside.emit('check', box.id), kept().length === 0), 'it does not count');
  });

  test('while a mail is named that the provider can not give yet, nobody says that there is no answer', async () => {
    await write({ remind: { days: 1 } }); await gone();
    const real = one.deps.providers.of(box.id), get = real.get.bind(real), ref = answer({ at: one.now() + 1000 });
    let away = true;
    real.get = async (refs, signal, later) => { if (!away || !refs.includes(ref)) return get(refs, signal, later); later?.add(ref); return get(refs.filter((it) => it !== ref), signal, later); };
    const changes = real.changes.bind(real);
    real.changes = async (...all) => { const next = await changes(...all); const named = (it: (typeof next.changes)[number]) => it.is === 'new' && it.message.ref === ref; return away && next.changes.some(named) ? { ...next, changes: next.changes.filter((it) => !named(it)), later: [...next.later ?? [], ref] } : next; };
    await looked(); pass(2 * DAY); await looked();
    expect(kept()).toMatchObject([{ back_at: null }]);
    away = false;
    await until(() => (pass(10 * 60_000), kept().length === 0), 'the answer did not count');
  });

  test('an older mail that is settled later does not take the place of the newer one', async () => {
    box.box.behaviour.loseSendAnswer = true; box.box.behaviour.noSentCopy = true;
    const { out } = await write();
    pass(31_000);
    await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'unsure'").get());
    box.box.behaviour.loseSendAnswer = false; box.box.behaviour.noSentCopy = false;
    pass(DAY);
    await write({ remind: { days: 10 } }); pass(31_000);
    const later = await until(() => kept().find((row) => row.since));
    await maya.ask('settle', { params: { id: out }, in: { key: randomUUID(), say: 'it-went' } });
    expect(kept()).toEqual([later]);
  });

  test('whoever writes once more has seen to what came back, and a new wish takes the place of the one before', async () => {
    await write({ remind: { days: 1 } }); await gone();
    pass(2 * DAY); await until(() => kept()[0]?.back_at);
    await write({ remind: null }); await gone(2);
    expect(kept()).toEqual([]);
    await write({ remind: { days: 1 } }); await gone(3);
    await write({ remind: { days: 5 } }); await gone(4);
    expect(kept()).toHaveLength(1);
    expect(kept()[0]!.until! - kept()[0]!.since!).toBeGreaterThan(4 * DAY);
  });
});

describe('a thread that is here already', () => {
  test('it is set, changed and ended by hand, each with a way back', async () => {
    await write({ remind: null }); await gone(); await looked();
    const thread = (await rowOf('Plan'))!.id, at = one.now() + 2 * DAY, [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
    expect((await act({ do: 'remind', at }, thread, maya, first)).body).toMatchObject({ threads: [{ ok: true }], rows: [{ waits: { until: at, back: null } }] });
    await act({ do: 'remind', at: at + DAY }, thread, maya, second);
    expect((await rowsIn('waiting'))[0]!.waits!.until).toBe(at + DAY);
    await act({ do: 'remind', at: null }, thread, maya, third);
    expect(await rowsIn('waiting')).toEqual([]);
    await maya.ask('undo', { params: { id: third } });
    expect((await rowsIn('waiting'))[0]!.waits!.until).toBe(at + DAY);
    await maya.ask('undo', { params: { id: second } });
    expect((await rowsIn('waiting'))[0]!.waits!.until).toBe(at);
    await maya.ask('undo', { params: { id: first } });
    expect(await rowsIn('waiting')).toEqual([]);
  });
  test('where somebody else wrote last there is nothing to wait for, and an undo does not bring back what was answered', async () => {
    const thread = (await rowOf('Plan'))!.id;
    const no = (await act({ do: 'remind', at: one.now() + DAY }, thread)).body;
    expect([no.threads[0].ok, no.threads[0].text]).toEqual([false, 'There is no mail of yours in this thread that still waits for an answer. Write one first.']);
    await write(); await gone(); await looked();
    const id = randomUUID();
    await act({ do: 'remind', at: null }, thread, maya, id);
    answer({ at: one.now() + 1000 });
    await looked(); await until(async () => (await rowOf('Plan'))!.count === 3);
    await maya.ask('undo', { params: { id } });
    expect(kept()).toEqual([]);
  });
  test('what was pressed before it came back, and arrives after that, does not end it: nobody has seen it yet', async () => {
    await write(); await gone();
    const { id, version } = (await rowOf('Plan'))!, late = (what: object) => maya.ask('act', { in: { id: randomUUID(), threads: [{ id, seen: version }], ...what } });
    pass(4 * DAY);
    await until(async () => (await rowOf('Plan'))?.waits?.back);
    for (const what of [{ do: 'move', to: 'archive' }, { do: 'snooze', until: one.now() + DAY }]) {
      expect((await late(what)).body.rows[0].waits.back).toBeGreaterThan(version);
      expect((await rowsIn('inbox')).map((row) => row.id)).toEqual([id]);
    }
    // Whoever has seen it and puts it away is done with it.
    const now = (await rowOf('Plan'))!;
    await maya.ask('act', { in: { id: randomUUID(), threads: [{ id, seen: now.version }], do: 'move', to: 'archive' } });
    expect(kept()).toEqual([]);
  });
  test.each(['here', 'in another program'])('an answer that lay in spam ends it when it is taken out %s, also after it came back', async (how) => {
    await write(); await gone();
    const ref = answer({ at: one.now() + 1000, place: 'spam' });
    pass(4 * DAY);
    await until(async () => (await rowOf('Plan'))?.waits?.back, 'spam was an answer');
    if (how === 'here') expect((await act({ do: 'move', to: 'inbox' }, (await rowOf('Plan'))!.id)).body.rows[0].waits).toBeUndefined();
    else { box.box.elsewhere(ref, { place: 'inbox' }); await looked(); }
    await until(async () => (await rowOf('Plan'))!.waits === undefined, 'it still says that nobody has answered');
    expect(kept()).toEqual([]);
  });
  test('snoozed after it came back, it comes once more if there still is no answer', async () => {
    await write({ remind: { days: 1 } }); await gone();
    pass(2 * DAY); await until(() => kept()[0]?.back_at);
    const thread = (await rowOf('Plan'))!.id, at = one.now() + DAY;
    await act({ do: 'snooze', until: at }, thread);
    expect((await rowOf('Plan'))!.waits).toMatchObject({ until: at, back: null });
    expect(await rowsIn('inbox')).toEqual([]);
    pass(DAY + 1000);
    await until(() => kept()[0]?.back_at);
    expect((await rowsIn('inbox'))[0]!.waits!.back).toBeGreaterThan(0);
  });
  test('thrown away, nobody waits for anything there', async () => {
    await write({ thread: false }); await gone();
    const [row] = await until(async () => { const all = await rowsIn('waiting'); return all.length && all; });
    await act({ do: 'move', to: 'bin' }, row!.id);
    expect(kept()).toEqual([]);
  });
});

describe('it holds', () => {
  test('the server was off when the time came: it comes when the server is back, once, and never when the answer came meanwhile', async () => {
    await write(); await gone();
    await restart(() => { one.clock.ahead += 10 * DAY; });
    await until(() => kept()[0]?.back_at, 'it did not come after the start');
    const back = kept()[0]!.back_at;
    await restart();
    await one.live(box.id); await looked();
    expect(kept()).toMatchObject([{ back_at: back }]);

    await write({ remind: { days: 1 } }); await gone(2); await looked();
    // The answer lies at the provider before the server is there again, so nobody is told that there is none.
    await restart(() => { one.clock.ahead += 10 * DAY; answer({ at: one.now() - DAY }); });
    const seen: unknown[] = [], watch = setInterval(() => { try { seen.push(kept()[0]?.back_at ?? null); } catch { /* The server is not there. */ } }, 5);
    await until(() => kept().length === 0, 'the answer was not seen');
    clearInterval(watch);
    expect(seen.filter(Boolean)).toEqual([]);
  });
  test('while the provider can not be asked nobody can say it', async () => {
    await write(); await gone();
    box.box.behaviour.signedOut = true;
    pass(5 * DAY);
    await until(() => one.store.mailbox(box.id)!.health.state === 'signed-out');
    await new Promise((done) => setTimeout(done, 100));
    expect(kept()[0]!.back_at).toBeNull();
    box.box.behaviour.signedOut = false;
    await maya.ask('reconnect', { params: { id: box.id }, in: { kind: 'password', email: 'maya@studio.example', password: 'x' } });
    await until(() => kept()[0]?.back_at, 'it did not come after the new sign-in');
  });
  test('the mailbox is filled anew, and the server is set back to a copy', async () => {
    await write(); await gone(); await looked();
    const thread = kept()[0]!.thread;
    one.store.emptyMailbox(box.id);
    await one.live(box.id); await looked();
    expect((await rowsIn('waiting'))[0]).toMatchObject({ id: thread, waits: { back: null } });

    await one.deps.backup.run();
    const newest = readdirSync(backups).filter((name) => timeOf(name) !== null).sort().at(-1)!, { data, key, keyFile } = one.config;
    await one.restart(() => { restore({ data, key, keyFile }, join(backups, newest), () => {}, one.now()); one.clock.ahead += 5 * DAY; });
    maya = await one.signIn('u_maya', one.page());
    await until(() => kept()[0]?.back_at, 'it did not outlive the copy');
    expect((await rowsIn('inbox'))[0]).toMatchObject({ id: thread, waits: { back: expect.any(Number) } });
  });
  test('a mail that went and was answered after the copy was made is not waited for when the server is set back to it', async () => {
    await write({ at: one.now() + HOUR });
    await one.deps.backup.run();
    pass(HOUR + 60_000);
    await until(() => box.box.mails().some((mail) => mail.place === 'sent'), 'it did not go');
    answer({ at: one.now() + 60_000 });
    const newest = readdirSync(backups).filter((name) => timeOf(name) !== null).sort().at(-1)!, { data, key, keyFile } = one.config;
    await one.restart(() => { restore({ data, key, keyFile }, join(backups, newest), () => {}, one.now()); one.clock.ahead += 5 * DAY; });
    maya = await one.signIn('u_maya', one.page());
    await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'accepted'").get(), 'nobody saw that it went');
    await until(() => kept().length === 0, 'it waits for an answer that is here');
    expect((await rowOf('Plan'))!.waits).toBeUndefined();
  });
  test('the server stops while a mail goes out, and learns only days later that it went: an answer from meanwhile is one', async () => {
    const { out } = await write();
    // As a stop in the middle leaves it: the mail server has it, and nobody wrote that down.
    one.store.db.prepare("UPDATE outgoing SET state = 'sending', started_at = ? WHERE id = ?").run(one.now(), out);
    box.box.deliver({ place: 'sent', subject: 'Re: Plan', answers: ['plan-1@made-up.example'], headers: { 'X-Deft-Mail-Operation': out } });
    await one.restart(() => { answer({ at: one.now() + 60_000 }); one.clock.ahead += 5 * DAY; });
    await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'accepted'").get(), 'nobody saw that it went');
    await until(() => kept().length === 0, 'it waits for an answer that is here');
  });
  test('after a stop between what became of the mail and this, the next start sees to it', async () => {
    await write(); await gone();
    await restart();
    one.store.db.prepare('UPDATE reminders SET since = NULL, until = NULL, wish = ?').run(JSON.stringify({ days: 3, zone: ZONE, pressed: 0 }));
    await restart();
    expect(kept()[0]!.since).not.toBeNull();
  });
  test('two threads become one: the later mail counts', async () => {
    await write({ remind: { days: 1 } }); await gone(); await looked();
    const { db } = one.store, [{ thread, since }] = kept() as unknown as [{ thread: string; since: number }], other = `${box.id}.other`;
    db.prepare('INSERT INTO reminders (person, mailbox, thread, since, until) SELECT person, mailbox, ?, since + 5, until + 5 FROM reminders').run(other);
    const { moveThread } = await import('../store/mailbox.ts');
    moveThread(db, other, thread);
    expect(kept()).toMatchObject([{ thread, since: since + 5 }]);
  });
});

describe('in a shared mailbox', () => {
  let hanne: Page, hello: ReturnType<Rig['connect']>;
  beforeEach(async () => {
    hanne = await one.signIn('u_hanne');
    hello = one.connect('u_maya', 'hello@studio.example', { now: one.now });
    one.share(hello.id, 'u_hanne', 'reply');
    hello.box.deliver({ from: INES, to: [{ name: '', email: 'hello@studio.example' }], subject: 'Plan', text: 'Here is the plan.', messageId: 'plan-1@made-up.example', at: one.now() - HOUR });
    await one.live(hello.id);
  });
  test('it is mine alone: a colleague sees nothing of it, and what I do with it moves nothing for them', async () => {
    await write({ page: hanne, mailbox: hello.id }); pass(31_000); one.deps.inside.emit('outgoing', hello.id);
    await until(() => kept()[0]?.since);
    const of = async (page: Page) => (await rowsIn('all', page, { mailbox: hello.id }))[0]!;
    expect([(await of(maya)).waits, (await of(hanne)).waits?.back]).toEqual([undefined, null]);
    await act({ do: 'move', to: 'archive' }, (await of(maya)).id);
    one.clock.ahead += 5 * DAY; one.deps.inside.emit('check', hello.id);
    await until(() => kept()[0]?.back_at);
    expect([(await rowsIn('inbox', maya, { mailbox: hello.id })).length, (await rowsIn('inbox', hanne)).map((row) => Boolean(row.waits?.back))]).toEqual([0, [true]]);
    // What Maya does ends nothing of Hanne's.
    await act({ do: 'move', to: 'archive' }, (await of(maya)).id);
    expect((await rowsIn('inbox', hanne)).length).toBe(1);
    const counts = (await hanne.ask('threads', { in: { where: 'inbox' } })).body;
    expect([counts.total, counts.groups.needs.count]).toEqual([1, 1]);
  });
  test('a colleague who writes on is somebody else: nobody is told any more, and only a reminder on the newer mail runs', async () => {
    await write({ page: hanne, mailbox: hello.id }); await gone(1, hello);
    await until(() => kept()[0]?.thread && kept()[0]?.since);
    const thread = kept()[0]!.thread!, ended = randomUUID();
    // Ended by hand first, so that an undo has something to bring back.
    await act({ do: 'remind', at: null }, thread, hanne, ended);
    await write({ mailbox: hello.id, remind: null });
    one.clock.ahead += 31_000; one.deps.inside.emit('outgoing', hello.id);
    await until(() => hello.box.went.length === 2);
    await hanne.ask('undo', { params: { id: ended } });
    expect(kept()).toEqual([]);
    expect((await act({ do: 'remind', at: one.now() + DAY }, thread, hanne)).body.threads[0].ok).toBe(true);
    await write({ mailbox: hello.id, remind: { days: 1 } });
    one.clock.ahead += 31_000; one.deps.inside.emit('outgoing', hello.id);
    await until(() => hello.box.went.length === 3 && kept().every((row) => row.since));
    expect(kept().map((row) => row.person)).toEqual([one.person('u_maya')]);
    expect((await rowsIn('waiting', hanne)).length).toBe(0);
  });
  test('a colleague who wrote before is no answer, also when the server learns later that their mail went', async () => {
    await write({ mailbox: hello.id, remind: null }); await gone(1, hello);
    await write({ page: hanne, mailbox: hello.id }); one.clock.ahead += 31_000; one.deps.inside.emit('outgoing', hello.id);
    await until(() => hello.box.went.length === 2 && kept()[0]?.thread && kept()[0]?.since);
    // As after a restore: both went while the copy did not know it, and each was found in Sent at its own time.
    one.store.db.prepare('UPDATE outgoing SET settled_at = ? WHERE person = ?').run(one.now() + HOUR, one.person('u_maya'));
    one.clock.ahead += 5 * DAY; one.deps.inside.emit('check', hello.id);
    await until(async () => (await rowOf('Plan', hanne))?.waits?.back, 'the older mail counts as an answer');
  });
  test('two people can wait for the same answer, each until their own day, and take back what they did', async () => {
    await write({ page: hanne, mailbox: hello.id }); await gone(1, hello);
    await until(() => kept()[0]?.thread && kept()[0]?.since);
    const thread = kept()[0]!.thread!, ended = randomUUID();
    expect((await act({ do: 'remind', at: one.now() + DAY }, thread, maya)).body.threads[0].ok).toBe(true);
    expect((await act({ do: 'remind', at: null }, thread, hanne, ended)).status).toBe(200);
    expect((await hanne.ask('undo', { params: { id: ended } })).status).toBe(200);
    expect(kept().map((row) => row.person).sort()).toEqual([one.person('u_maya'), one.person('u_hanne')].sort());
    one.clock.ahead += 2 * DAY; one.deps.inside.emit('check', hello.id);
    await until(() => kept().some((row) => row.back_at));
    expect(kept().map((row) => [row.person === one.person('u_maya'), row.back_at !== null]).sort()).toEqual([[false, false], [true, true]]);
  });
  test('a second try for those who did not get it is no new word: whoever waits goes on waiting', async () => {
    hello.box.behaviour.people['oscar@harbour.example'] = 'refused';
    await write({ page: hanne, mailbox: hello.id, to: [INES, { name: 'Oscar', email: 'oscar@harbour.example' }] }); await gone(1, hello);
    await until(() => kept()[0]?.thread && kept()[0]?.since);
    hello.box.behaviour.people = {};
    const { id } = one.store.db.prepare('SELECT id FROM outgoing').get() as { id: string };
    expect((await maya.ask('settle', { params: { id }, in: { key: randomUUID(), say: 'send-again' } })).status).toBe(200);
    await gone(2, hello);
    expect(kept()).toHaveLength(1);
    one.clock.ahead += 5 * DAY; one.deps.inside.emit('check', hello.id);
    await until(() => kept()[0]?.back_at, 'nobody was told');
  });
  test('nobody is told who lost the right to read, however that came about, and theirs goes with what is kept for them', async () => {
    await write({ page: hanne, mailbox: hello.id }); await gone(1, hello);
    await until(() => kept()[0]?.thread && kept()[0]?.since);
    one.store.db.prepare('DELETE FROM access WHERE mailbox = ?').run(hello.id);
    one.clock.ahead += 5 * DAY; one.deps.inside.emit('check', hello.id);
    await until(() => kept().length === 0, 'it was kept');
    one.share(hello.id, 'u_hanne', 'reply');
    expect((await act({ do: 'remind', at: one.now() + 90 * DAY }, (await rowsIn('all', hanne, { mailbox: hello.id }))[0]!.id, hanne)).body.threads[0].ok).toBe(true);
    one.deft.remove('u_hanne');
    // The server has heard of it, and that was long ago.
    await one.deps.auth.check(one.person('u_hanne'), 'send').catch(() => {});
    one.store.db.prepare("UPDATE people SET standing = 'refused', refused_at = ? WHERE id = ?").run(one.now() - KEPT - 1000, one.person('u_hanne'));
    await restart();
    await until(() => kept().length === 0, 'it outlived what is kept for them');
  });
  test('it ends when I may not read the mailbox any more, or when it goes', async () => {
    await write({ page: hanne, mailbox: hello.id }); one.clock.ahead += 31_000; one.deps.inside.emit('outgoing', hello.id);
    await until(() => kept()[0]?.since);
    const { list } = (await maya.ask('access', { params: { id: hello.id } })).body;
    await maya.ask('setAccess', { params: { id: hello.id }, in: { people: [], from: list } });
    expect(kept()).toEqual([]);
    await write({ mailbox: hello.id }); one.clock.ahead += 31_000; one.deps.inside.emit('outgoing', hello.id);
    await until(() => kept()[0]?.since);
    expect((await maya.ask('removeMailbox', { params: { id: hello.id }, in: { sure: 'yes' } })).status).toBe(200);
    expect(kept()).toEqual([]);
  });
  test('whoever may only read can still end theirs, and take that back; an agent can not touch it', async () => {
    await write({ page: hanne, mailbox: hello.id }); one.clock.ahead += 31_000; one.deps.inside.emit('outgoing', hello.id);
    await until(() => kept()[0]?.thread && kept()[0]?.since);
    one.share(hello.id, 'u_hanne', 'read');
    const id = randomUUID(), thread = kept()[0]!.thread!;
    expect((await act({ do: 'remind', at: null }, thread, hanne, id)).status).toBe(200);
    expect(kept()).toEqual([]);
    expect((await hanne.ask('undo', { params: { id } })).status).toBe(200);
    expect(kept()).toHaveLength(1);
    const helper = one.inside(one.agent('u_maya', ['read', 'file', 'draft'], [hello.id]).key);
    helper.server = maya.server;
    expect((await act({ do: 'remind', at: one.now() + DAY }, thread, helper)).status).toBe(403);
    const draft = (await helper.ask('newDraft', { in: { key: randomUUID(), mode: 'new', mailbox: hello.id, to: [INES], remind: { days: 1 } } })).body;
    expect(draft.remind).toBeUndefined();
  });
  test('an agent that files a thread which came back leaves it there: its person has not seen it yet', async () => {
    await write(); await gone();
    pass(4 * DAY);
    const thread = (await until(async () => { const row = await rowOf('Plan'); return row?.waits?.back && row; })).id, helper = one.inside(one.agent('u_maya', ['read', 'file'], [box.id]).key);
    helper.server = maya.server;
    for (const what of [{ do: 'move', to: 'archive' }, { do: 'snooze', until: one.now() + DAY }]) expect((await act(what, thread, helper)).status).toBe(200);
    expect(kept()).toMatchObject([{ back_at: expect.any(Number) }]);
    expect((await rowsIn('inbox', maya, { mailbox: box.id })).map((row) => row.id)).toEqual([thread]);
  });
});
