/** Rules on a whole server, with both kinds of made-up mailbox: what fits, what is done, who wins, and what stays in the inbox all the same. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { RuleThen, RuleWhen } from '../../shared/types.ts';
import { until } from '../../test/help/server.ts';
import type { RemoteMessage } from '../providers/provider.ts';
import { PAUSE } from '../sync/keep.ts';
import { BEA, INES, world, type World } from './test/world.ts';

const soon = PAUSE.ms;
let it: World;
beforeEach(() => { PAUSE.ms = 20; });
afterEach(async () => { await it?.stop(); PAUSE.ms = soon; });
const OUT: RuleThen = { place: 'out' };

describe('what fits', () => {
  beforeEach(async () => { it = await world('labels', {}, { sendAs: [{ name: 'Maya', email: 'maya@studio.example' }, { name: 'Maya', email: 'hello@studio.example' }] }); await it.live(); });
  const LIST = { 'List-Id': '<news.northwind.example>' };
  const cases: [string, RuleWhen, Parameters<World['comes']>[0], Parameters<World['comes']>[0]][] = [
    ['an address, however it is written', { from: BEA }, { subject: 'Yes', from: { name: 'B.', email: 'Bea@Northwind.example' } }, { subject: 'No', from: { name: 'Bea Oduya', email: 'bea@harbour.example' } }],
    ['everything of a domain and what lies under it', { from: { domain: 'northwind.example' } }, { subject: 'Yes', from: { name: '', email: 'shop@mail.northwind.example' } }, { subject: 'No', from: { name: '', email: 'x@notnorthwind.example' } }],
    ['one of my addresses', { to: 'hello@studio.example' }, { subject: 'Yes', to: [INES], cc: [{ name: '', email: 'Hello@studio.example' }] }, { subject: 'No', to: [{ name: '', email: 'maya@studio.example' }] }],
    ['words in the subject, one after the other', { subject: 'weekly report' }, { subject: 'Yes: the WEEKLY Reports' }, { subject: 'No: report, weekly' }],
    ['a file', { file: true }, { subject: 'Yes', raw: withFile('Yes') }, { subject: 'No', text: 'No file.' }],
    ['a mailing list', { list: true }, { subject: 'Yes', headers: LIST }, { subject: 'No' }],
    ['several together', { from: BEA, subject: 'report', list: true }, { subject: 'Yes report', headers: LIST }, { subject: 'No report' }],
  ];
  test.each(cases)('%s', async (_, when, yes, no) => {
    await it.make(when, OUT);
    await it.comes(no); await it.comes(yes);
    expect([it.stands(yes.subject), it.stands(no.subject)]).toEqual(['archive', 'inbox']);
  });
  test('a rule without a condition, without a deed, with two places or a strange address is not taken', async () => {
    const no = async (when: object, then: object) => (await it.maya.ask('newRule', { params: { id: it.id }, in: { key: randomUUID(), when, then } })).body.error?.code;
    expect([await no({}, OUT), await no({ from: BEA }, {}), await no({ subject: ' !? ' }, OUT), await no({ to: 'x@y.example' }, OUT), await no({ from: { domain: 'nowhere' } }, OUT), await no({ from: { name: '', email: 'x' } }, OUT), await no({ from: BEA }, { label: `${it.id}.lnone` })])
      .toEqual(['half-a-rule', 'half-a-rule', 'half-a-rule', 'half-a-rule', 'half-a-rule', 'half-a-rule', 'no-label']);
    expect(await it.rules()).toEqual([]);
  });
});

describe.each(['labels', 'folders'] as const)('what is done, with %s', (style) => {
  beforeEach(async () => { it = await world(style); await it.live(); });

  test('each deed is done here at once and then at the provider, and the page never sees the mail in the inbox', async () => {
    const studio = it.label('Studio').id, all: [string, RuleThen, string][] = [
      ['Out', OUT, 'archive'], ['Label', { label: studio }, style === 'labels' ? 'inbox Studio' : 'archive Studio'], ['Both', { ...OUT, label: studio }, 'archive Studio'], ['Star', { star: true }, 'inbox star'], ['Read', { read: true }, 'inbox read'],
      ['All', { ...OUT, label: studio, star: true, read: true }, 'archive Studio read star'],
    ];
    for (const [subject, then] of all) await it.make({ subject }, then);
    const events = await it.maya.listen(it.one.deps.events.newest());
    for (const [subject, , stands] of all) { await it.comes({ subject }); expect(it.stands(subject)).toBe(stands); }
    await it.settled();
    for (const [subject, , stands] of all) expect([it.there(subject), it.stands(subject)]).toEqual([stands, stands]);
    // Each mail was one call at the most, however much was done with it.
    expect(it.box.calls.apply).toBeLessThanOrEqual(all.length);
    const told = events.heard.flatMap(({ event }) => (event.is === 'threads' ? event.rows.map((row) => ({ subject: row.subject, places: row.places, arrived: event.arrived.includes(row.id) })) : []));
    for (const [subject, , stands] of all) {
      const its = told.filter((one) => one.subject === subject);
      expect(its.length).toBeGreaterThan(0);
      if (stands.startsWith('archive')) expect(its.filter((one) => one.places.includes('inbox') || one.arrived)).toEqual([]);
      if (subject === 'Read') expect(its.some((one) => one.arrived)).toBe(false);
      if (subject === 'Star') expect(its.filter((one) => one.arrived).length).toBe(1);
    }
    await events.stop();
  });

  test('the group it stands in: needs me, or not, until the thread goes on', async () => {
    await it.make({ subject: 'Quiet' }, { place: 'rest' }); await it.make({ subject: 'Loud' }, { place: 'needs' });
    await it.comes({ subject: 'Quiet', text: 'Can you send me the plan?' }); await it.comes({ subject: 'Loud', text: 'For your files.', headers: { 'List-Id': '<x.example>' } });
    expect([it.row('Quiet'), it.row('Loud')]).toMatchObject([{ group: 'rest', places: ['inbox'] }, { group: 'needs', why: 'A rule moved it here' }]);
    expect((await it.thread('Loud')).ruled).toEqual({ rules: [(await it.rules()).find((one) => one.when.subject === 'Loud')!.id], did: { place: 'needs' } });
  });

  test('a rule does nothing with what was here before, and nothing after it was switched off or removed', async () => {
    await it.comes({ subject: 'Before' });
    const { rule } = await it.make({ from: BEA }, OUT);
    await it.comes({ subject: 'One' });
    await it.maya.ask('changeRule', { params: { id: rule.id }, in: { on: false } });
    await it.comes({ subject: 'Two' });
    await it.maya.ask('changeRule', { params: { id: rule.id }, in: { on: true } });
    await it.comes({ subject: 'Three' });
    expect((await it.maya.ask('dropRule', { params: { id: rule.id }, in: { seen: rule.version } })).status).toBe(200);
    await it.comes({ subject: 'Four' });
    expect(['Before', 'One', 'Two', 'Three', 'Four'].map(it.stands)).toEqual(['inbox', 'archive', 'inbox', 'archive', 'inbox']);
  });

  test('of two that disagree the upper one wins, and all that fit do the rest', async () => {
    const [studio, clients] = [it.label('Studio').id, it.label('Clients').id];
    // The newest stands on top.
    const lower = (await it.make({ from: BEA }, { ...OUT, label: clients, star: true })).rule, upper = (await it.make({ from: BEA }, { ...OUT, label: studio, read: true })).rule;
    expect((await it.rules()).map((one) => one.id)).toEqual([upper.id, lower.id]);
    await it.comes({ subject: 'First' });
    expect(it.stands('First')).toBe(style === 'labels' ? 'archive Clients Studio read star' : 'archive Studio read star');
    await it.maya.ask('changeRule', { params: { id: upper.id }, in: { before: null } });
    await it.comes({ subject: 'Second' });
    expect(it.stands('Second')).toBe(style === 'labels' ? 'archive Clients Studio read star' : 'archive Clients read star');
    // Out of the inbox, or on top of it: only one of them can be.
    await it.make({ from: BEA }, { place: 'needs' });
    await it.comes({ subject: 'Third' });
    expect([it.stands('Third'), it.row('Third')!.group]).toEqual([style === 'labels' ? 'inbox Clients Studio read star' : 'inbox read star', 'needs']);
  });

  test('a rule whose label is gone does nothing at all and says so, and one whose label has another name goes on', async () => {
    const { rule } = await it.make({ from: BEA }, { ...OUT, label: it.label('Studio').id, star: true });
    await it.maya.ask('changeLabel', { params: { id: it.label('Studio').id }, in: { name: 'Atelier' } });
    await it.comes({ subject: 'Renamed' });
    expect([it.stands('Renamed'), (await it.rules())[0]]).toMatchObject(['archive Atelier star', { labelName: 'Atelier', gone: false }]);
    it.box.options.labels.splice(0, 1);
    await until(async () => { it.one.deps.inside.emit('mailbox', it.id); await new Promise((done) => setTimeout(done, 100)); return !it.label('Atelier'); }, 'the label did not go');
    await it.live();
    await it.comes({ subject: 'Without' });
    expect([it.stands('Without'), (await it.rules())[0]]).toMatchObject(['inbox', { id: rule.id, gone: true, labelName: 'Atelier' }]);
  });
});

describe('what stays in the inbox although a rule fits', () => {
  const setup = async (then: RuleThen = { ...OUT, read: true, star: true }) => { it = await world('labels'); it.box.deliver({ from: BEA, subject: 'Plan', messageId: 'plan@x.example', at: it.one.now() - 3_600_000 }); await it.live(); await it.make({ from: BEA }, then); };
  const answer = (subject = 'Re: Plan', more: object = {}) => it.comes({ subject, answers: ['plan@x.example'], ...more });

  test('an answer that somebody waits for, and not an automatic one', async () => {
    await setup();
    const { thread } = it.here('Plan')!;
    const wait = () => it.one.store.db.prepare('INSERT INTO reminders (person, mailbox, thread, since, until) VALUES (?, ?, ?, ?, ?)').run(it.one.person('u_maya'), it.id, thread, it.one.now() - 60_000, it.one.now() + 86_400_000);
    wait();
    await answer('Automatic reply: Plan', { headers: { 'Auto-Submitted': 'auto-replied' } });
    await answer();
    // The star hides nothing, so that is done.
    expect([it.stands('Automatic reply: Plan'), it.stands('Re: Plan')]).toEqual(['archive read star', 'inbox star']);
    expect(it.one.store.db.prepare('SELECT count(*) FROM reminders').pluck().get()).toBe(0);
    // It has had its turn, and nobody waits any more by now: told once more it stays all the same.
    it.box.loseState(); await it.looked(); await it.looked();
    expect(it.stands('Re: Plan')).toBe('inbox star');
    await answer('Re: Re: Plan');
    expect(it.stands('Re: Re: Plan')).toBe('archive read star');
  });

  test('an invitation that is not answered yet, and not one that was cancelled', async () => {
    await setup();
    await it.comes({ subject: 'Lunch', raw: invitation('Lunch', 'REQUEST') });
    await it.comes({ subject: 'Dinner', raw: invitation('Dinner', 'CANCEL') });
    expect([it.stands('Lunch'), it.stands('Dinner')]).toEqual(['inbox star', 'archive read star']);
  });

  /** New mail comes with its head alone, until `held` is false and somebody asks once more. */
  const headsFirst = async (before: () => void = () => {}) => {
    it = await world('labels'); before();
    const gate = { held: true, open: async (...subjects: string[]) => { gate.held = false; it.one.clock.ahead += 61 * 60_000; for (const subject of subjects) await until(() => { it.one.deps.inside.emit('check', it.id); return it.here(subject)!.whole; }, `the text of ${subject} did not come`); } };
    const open = it.box.open.bind(it.box), head = (mail: RemoteMessage): RemoteMessage => { const raw = Buffer.from(mail.raw!); return { ...mail, raw: null, headers: raw.subarray(0, raw.indexOf('\r\n\r\n') + 4) }; };
    it.box.open = () => { const real = open(); return { ...real, changes: async (...all) => { const next = await real.changes(...all); return { ...next, changes: next.changes.map((one) => (one.is === 'new' ? { ...one, message: head(one.message) } : one)) }; }, get: async (...all) => (await real.get(...all)).map((mail) => (gate.held ? { ...head(mail), notNow: { text: 'Not now.', fix: 'Later.' } } : mail)) }; };
    await it.live();
    return gate;
  };
  test('one whose text comes after its head waits for it: only the text says that it is an invitation, or that it has a file', async () => {
    const gate = await headsFirst();
    await it.make({ from: BEA }, { ...OUT, star: true }); await it.make({ from: INES, file: true }, { label: it.label('Studio').id }); await it.make({ from: INES }, { star: true });
    await it.comes({ subject: 'Lunch', raw: invitation('Lunch', 'REQUEST') }); await it.comes({ subject: 'Letter' });
    await it.comes({ subject: 'Plain', from: INES });
    expect([it.stands('Lunch'), it.stands('Letter'), it.here('Letter')!.whole]).toEqual(['inbox', 'inbox', false]);
    // Also after a stop.
    gate.held = false; await it.restart(); await it.live(); await gate.open('Lunch', 'Letter', 'Plain');
    expect([it.stands('Lunch'), it.stands('Letter'), it.stands('Plain')]).toEqual(['inbox star', 'archive star', 'inbox star']);
    await it.looked();
    expect([it.stands('Lunch'), it.file().state('rules-wait')]).toEqual(['inbox star', []]);
  });

  test('while one waits for its text nobody is told of it, and what somebody waited for when its head came stays', async () => {
    const gate = await headsFirst(() => it.box.deliver({ from: INES, subject: 'Plan', messageId: 'plan@x.example', at: it.one.now() - 3_600_000 }));
    await it.make({ from: BEA }, OUT);
    const events = await it.maya.listen(it.one.deps.events.newest()), told = () => events.heard.flatMap(({ event }) => (event.is === 'threads' ? event.arrived : []));
    it.one.store.db.prepare('INSERT INTO reminders (person, mailbox, thread, since, until) VALUES (?, ?, ?, ?, ?)').run(it.one.person('u_maya'), it.id, it.here('Plan')!.thread, it.one.now() - 60_000, it.one.now() + 86_400_000);
    await answer(); await it.comes({ subject: 'Letter' }); await it.comes({ subject: 'Other', from: INES });
    await until(() => told().length > 0, 'nobody was told of the one that no rule is for');
    expect([told(), it.stands('Re: Plan'), it.stands('Letter')]).toEqual([[it.here('Other')!.thread], 'inbox', 'inbox']);
    await gate.open('Re: Plan', 'Letter');
    await until(() => told().length > 1, 'nobody was told of the one that stays');
    expect([told().slice(1), it.stands('Re: Plan'), it.stands('Letter')]).toEqual([[it.here('Re: Plan')!.thread], 'inbox', 'archive']);
    await events.stop();
  });
  test('whoever opens one that waits for its text brings the text, and the rule has its turn then', async () => {
    const gate = await headsFirst();
    await it.make({ from: BEA }, OUT);
    await it.comes({ subject: 'Letter' });
    expect(it.stands('Letter')).toBe('inbox');
    gate.held = false;
    expect((await it.thread('Letter')).messages[0]!.missing).toBeNull();
    expect([it.here('Letter')!.whole, it.stands('Letter'), it.file().state('rules-wait')]).toEqual([true, 'archive', []]);
    await it.settled();
    expect(it.there('Letter')).toBe('archive');
    // What is given to the page is how it stands after that.
    gate.held = true;
    await it.make({ from: INES }, { read: true });
    await it.comes({ subject: 'Card', from: INES });
    gate.held = false;
    expect([(await it.thread('Card')).messages[0]!.unread, it.stands('Card')]).toEqual([false, 'inbox read']);
  });
  test('one that waited and stays is told to pages and devices, and wakes what sleeps in its thread: also when a page was first to bring its text', async () => {
    const gate = await headsFirst(() => it.box.deliver({ from: INES, subject: 'Plan', messageId: 'plan@x.example', at: it.one.now() - 3_600_000 })), { db } = it.one.store;
    db.prepare("INSERT INTO push_devices (id, person, root, mark, sealed, name, says, which, clears, made_at) VALUES ('v', ?, (SELECT coalesce(root, id) FROM sessions LIMIT 1), 'm', x'00', 'x', 'that', 'all', 0, 1)").run(it.one.person('u_maya'));
    // That a sleeping thread was woken is written down beside it, and is not told.
    const pushed = db.prepare("SELECT mail FROM push_mail WHERE state <> 'over' OR back IS NULL").pluck();
    await it.make({ from: BEA, file: true }, OUT);
    const events = await it.maya.listen(it.one.deps.events.newest()), told = () => events.heard.flatMap(({ event }) => (event.is === 'threads' ? event.arrived : []));
    await it.act('Plan', { do: 'snooze', until: it.one.now() + 86_400_000 });
    await answer(); await it.looked();
    expect([it.row('Plan')!.places, told(), pushed.all()]).toEqual([['inbox', 'snoozed'], [], []]);
    gate.held = false;
    const row = it.row('Plan')!;
    expect((await it.maya.ask('threadsById', { in: { ids: [row.id] } })).body.threads[0].messages.map((one: { place: string }) => one.place)).toEqual(['inbox', 'inbox']);
    expect([it.row('Plan')!.places, it.stands('Re: Plan'), pushed.all()]).toEqual([['inbox'], 'inbox', [it.here('Re: Plan')!.id]]);
    await until(() => told().length > 0, 'the page was not told');
    expect(told()).toEqual([row.id]);
    // The sync brings nothing new after that.
    await it.looked();
    expect([told(), pushed.all()]).toEqual([[row.id], [it.here('Re: Plan')!.id]]);
    await events.stop();
  });

  test('an answer to a mail of which nobody has found the copy in Sent yet', async () => {
    await setup(OUT);
    const { db } = it.one.store, now = it.one.now(), maya = it.one.person('u_maya');
    db.prepare("INSERT INTO outgoing (id, person, mailbox, key, draft, revision, kind, state, subject, goes_at, made_at, message_id, sender) VALUES ('o_1', ?, ?, 'k', 'd', 1, 'mail', 'accepted', 'Colours', ?, ?, '<colours@studio.example>', 'maya@studio.example')").run(maya, it.id, now, now);
    db.prepare('INSERT INTO reminders (person, mailbox, outgoing, since, until) VALUES (?, ?, ?, ?, ?)').run(maya, it.id, 'o_1', now - 60_000, now + 86_400_000);
    await it.comes({ subject: 'Re: Colours', answers: ['colours@studio.example'] });
    expect(it.stands('Re: Colours')).toBe('inbox');
  });

  test('what the person has written, also when it comes back over a list', async () => {
    it = await world('labels'); await it.live();
    await it.make({ subject: 'Note' }, OUT);
    await it.comes({ subject: 'Note', from: { name: 'Maya', email: 'maya@studio.example' } }); await it.comes({ subject: 'Note of Bea' });
    expect([it.stands('Note').split(' ')[0], it.stands('Note of Bea')]).toEqual(['inbox', 'archive']);
    expect((await it.maya.ask('tryRule', { params: { id: it.id }, in: { when: { subject: 'Note' }, then: OUT } })).body.count).toBe(1);
  });

  test('mail in a thread that somebody has taken over, or is writing in', async () => {
    await setup();
    await it.one.signIn('u_hanne'); it.one.share(it.id, 'u_hanne', 'reply');
    const hanne = await it.one.signIn('u_hanne'), { thread } = it.here('Plan')!;
    await it.act('Plan', { do: 'own', person: 'u_hanne' });
    await answer('Re: Plan, taken');
    await it.act('Plan', { do: 'own', person: null });
    await answer('Re: Plan, free');
    await hanne.ask('writing', { params: { id: thread }, in: { on: true } });
    await answer('Re: Plan, writing');
    await hanne.ask('writing', { params: { id: thread }, in: { on: false } });
    const { body: draft } = await it.maya.ask('newDraft', { in: { key: randomUUID(), mode: 'reply', mailbox: it.id, thread, answers: it.here('Plan')!.id, html: '<p>Yes</p>' } });
    await answer('Re: Plan, draft');
    await it.maya.ask('dropDraft', { params: { id: draft.id } });
    await answer('Re: Plan, over');
    expect(['taken', 'free', 'writing', 'draft', 'over'].map((one) => it.stands(`Re: Plan, ${one}`))).toEqual(['inbox star', 'archive read star', 'inbox star', 'inbox star', 'archive read star']);
  });

  test('a mail that a rule files wakes no thread that sleeps, and what a person chose for a thread holds', async () => {
    await setup(OUT);
    await it.act('Plan', { do: 'snooze', until: it.one.now() + 86_400_000 });
    await answer();
    expect(it.row('Plan')!.places).toEqual(['snoozed', 'archive']);
    await it.make({ subject: 'Mine' }, { place: 'rest' });
    await it.comes({ subject: 'Mine', from: INES, messageId: 'mine@x.example' });
    await it.act('Mine', { do: 'group', group: 'needs' });
    await it.comes({ subject: 'Re: Mine', from: INES, answers: ['mine@x.example'] });
    expect(it.row('Mine')).toMatchObject({ group: 'needs', why: 'You moved it here' });
  });
});

/** A mail with a small file. */
function withFile(subject: string): Uint8Array {
  return new TextEncoder().encode([`From: Bea Oduya <bea@northwind.example>`, 'To: maya@studio.example', `Subject: ${subject}`, `Message-ID: <${randomUUID()}@made-up.example>`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'See the file.', '--b', 'Content-Type: application/pdf; name="plan.pdf"', 'Content-Disposition: attachment; filename="plan.pdf"', 'Content-Transfer-Encoding: base64', '', 'JVBERi0xLjQK', '--b--', ''].join('\r\n'));
}
function invitation(subject: string, method: 'REQUEST' | 'CANCEL'): Uint8Array {
  return new TextEncoder().encode([`From: Bea Oduya <bea@northwind.example>`, 'To: maya@studio.example', `Subject: ${subject}`, `Message-ID: <${randomUUID()}@made-up.example>`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', `Content-Type: text/calendar; method=${method}; charset=utf-8`, '',
    'BEGIN:VCALENDAR', 'VERSION:2.0', `METHOD:${method}`, 'BEGIN:VEVENT', `UID:${randomUUID()}`, 'DTSTAMP:20270101T100000Z', 'DTSTART:20270201T120000Z', 'DTEND:20270201T130000Z', `SUMMARY:${subject}`, 'ORGANIZER;CN=Bea Oduya:mailto:bea@northwind.example', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:maya@studio.example', ...(method === 'CANCEL' ? ['STATUS:CANCELLED'] : []), 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
}
