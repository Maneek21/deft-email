/** Search and suggestions, through the whole server. */
import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import type { FakeMail } from '../providers/fake/index.ts';
import { PAUSE } from '../sync/keep.ts';
import { PATIENCE } from './find.ts';
import { forProvider, readQuery } from './query.ts';
import { excerpt, fold } from './words.ts';

PAUSE.ms = 20;
const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 24, 12);

describe('what is typed', () => {
  const read = (query: string) => readQuery(query, NOW).map(({ not, is, ...rest }) => `${not ? '-' : ''}${is}${Object.keys(rest).length ? ` ${Object.values(rest).map((one) => (typeof one === 'number' ? new Date(one).toISOString().slice(0, 10) : one)).join(' ')}` : ''}`);
  test.each([
    ['plan', ['words plan false']], ['"spring plan" plan', ['words spring plan true', 'words plan false']], ['from:ana', ['from ana false']], ['From: Ana', ['from Ana false']], ['to:"Ana Prado" -cc:bea', ['to Ana Prado true', '-cc bea false']],
    ['subject:invoice has:file', ['subject invoice false', 'file']], ['has:attachment is:unread is:starred is:read', ['file', 'unread true', 'starred', 'unread false']], ['in:inbox in:trash in:junk in:anywhere', ['place inbox', 'place bin', 'place spam', 'place anywhere']],
    ['label:Clients in:"Print room"', ['label Clients', 'label Print room']], ['before:2026-02-01 after:2025/12/31', ['before 2026-02-01', 'after 2025-12-31']], ['after:2026 before:2026-03 after:24.12.2025', ['after 2026-01-01', 'before 2026-03-01', 'after 2025-12-24']],
    ['older_than:2w newer_than:1m older_than:1y', ['before 2026-12-10', 'after 2026-11-24', 'before 2025-12-24']], ['-draft -"no thanks"', ['-words draft false', '-words no thanks true']], ['“the plan”', ['words the plan true']], ['"open end', ['words open end true']],
    ['with:me -with:"Ada Weber" With:Nobody', ['with me', '-with Ada Weber', 'with Nobody']], ['with:', []], ['with:*', []],
    ['from:', []], ['- -- "" ***', []], ['before:nonsense http://x.example', ['words before:nonsense false', 'words http://x.example false']], ['before:2026-02-31', ['words before:2026-02-31 false']], ['über-groß', ['words über-groß false']],
  ])('%s', (query, terms) => expect(read(query)).toEqual(terms));
  test('the provider is asked for no less than what was typed', () => {
    const ask = (query: string) => forProvider(readQuery(query, NOW));
    expect([ask('plan from:ana -draft is:unread'), ask('"spring plan" to:me after:2026-02-01'), ask('is:unread'), ask('has:file after:2026-01-01'), ask('subject:"the plan"'), ask('with:me')]).toEqual(['plan from:ana', '"spring plan" after:2026-01-31', '', '', 'subject:"the plan"', '']);
  });
  test('the piece of text has the found words between its marks, whatever letters they have', () => {
    expect(excerpt('Hello. The Crème brûlée is ready, and the creme too.', [{ text: 'creme', exact: false }])).toBe('Hello. The \u0001Crème\u0002 brûlée is ready, and the \u0001creme\u0002 too.');
    const long = `${'before '.repeat(40)}the planning of it ${'after '.repeat(60)}`, found = excerpt(long, [{ text: 'plan', exact: false }])!;
    expect(found).toMatch(/^… (before )+the \u0001planning\u0002 of it (after )+…$/);
    expect(found.length).toBeLessThan(200);
    expect([excerpt('planning', [{ text: 'plan', exact: true }]), excerpt('the plan, B', [{ text: 'plan b', exact: true }]), excerpt('nothing', [{ text: '***', exact: false }])]).toEqual([null, 'the \u0001plan, B\u0002', null]);
    for (const text of ['İstanbul ẞ', '한국어 메일', 'a\u0301b', '👩‍👩‍👧 x']) expect(fold(text).length).toBe(text.length);
  });
});

describe('in a mailbox', () => {
  let one: Rig, maya: Page, id: string, box: ReturnType<Rig['connect']>['box'];
  const ines = { name: 'Ines Duarte', email: 'ines@northwind.example' }, bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, zoe = { name: 'Zoë Ängström', email: 'zoe@far.example' }, me = { name: 'Maya', email: 'maya@studio.example' };
  const mails: FakeMail[] = [
    { subject: 'Spring list', from: ines, text: 'The plan for the spring list is attached. See page four.', at: NOW - 40 * DAY, messageId: 's1@x.example' },
    { subject: 'Re: Spring list', from: me, to: [ines], place: 'sent', text: 'I like the plan. Bea should read it.', at: NOW - 39 * DAY, messageId: 's2@x.example', answers: ['s1@x.example'] },
    { subject: 'Printing', from: bea, to: [me], cc: [ines], text: 'Spring comes, and the list grows. No planning today.', at: NOW - 10 * DAY, unread: false, starred: true },
    { subject: 'Größe der Muster', from: zoe, text: 'Die Crème-Farbe ist da.', at: NOW - 9 * DAY, place: 'archive', labels: ['L1'] },
    { subject: 'Win the spring plan', from: { name: 'Lucky', email: 'lucky@spam.example' }, text: 'spring plan spring plan', at: NOW - 8 * DAY, place: 'spam' },
    { subject: 'Weekly', from: { name: 'The Weekly Sheet', email: 'editor@weeklysheet.example' }, text: 'All about spring.', at: NOW - 7 * DAY, headers: { 'List-Unsubscribe': '<https://weeklysheet.example/leave>' } },
    { subject: 'With a file', from: bea, at: NOW - 6 * DAY, raw: Buffer.from(['Message-ID: <f1@x.example>', 'From: Bea Oduya <bea@lanternbooks.example>', 'To: maya@studio.example', 'Subject: With a file', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'Here it is.', '--b', 'Content-Type: application/pdf; name="harbour-map.pdf"', 'Content-Disposition: attachment; filename="harbour-map.pdf"', '', 'x', '--b--', ''].join('\r\n')) },
  ];
  beforeAll(async () => {
    one = await rig();
    one.clock.ahead = NOW - Date.now();
    maya = await one.signIn('u_maya');
    ({ id, box } = one.connect('u_maya', 'maya@studio.example', { style: 'labels', labels: [{ ref: 'L1', name: 'Clients/North', color: null }] }));
    for (const mail of mails) box.deliver(mail);
    await one.live(id);
  });
  afterAll(async () => { await one.stop(); });
  const search = async (q: string, more: object = {}) => { const { status, body } = await maya.ask('search', { in: { q, ...more } }); expect(status, JSON.stringify(body)).toBe(200); return body as { hits: { thread: { subject: string }; message: string; text: string }[]; cursor: string | null; more: string }; };
  const subjects = async (q: string) => (await search(q)).hits.map((hit) => hit.thread.subject);

  test.each<[string, string[]]>([
    ['spring', ['Weekly', 'Printing', 'Spring list']], ['spring plan', ['Printing', 'Spring list']], ['"spring list"', ['Spring list']], ['plan -printing', ['Spring list']], ['from:ines', ['Spring list']], ['from:bea@lanternbooks.example', ['With a file', 'Printing']], ['from:duarte', ['Spring list']],
    ['to:ines', ['Spring list']], ['to:me', ['With a file', 'Weekly', 'Größe der Muster', 'Printing', 'Spring list']], ['cc:ines', ['Printing']], ['from:me', ['Spring list']], ['subject:spring', ['Spring list']], ['has:file', ['With a file']], ['has:file from:ines', []], ['harbour', ['With a file']],
    ['is:unread spring', ['Weekly', 'Spring list']], ['is:read', ['Printing', 'Spring list']], ['is:starred', ['Printing']], ['in:spam', ['Win the spring plan']], ['in:anywhere "spring plan"', ['Win the spring plan']], ['in:archive', ['Größe der Muster']], ['in:sent plan', ['Spring list']],
    ['label:north', ['Größe der Muster']], ['label:"Clients/North"', ['Größe der Muster']], ['in:clients-north', ['Größe der Muster']], ['label:nowhere', []], ['-label:north spring', ['Weekly', 'Printing', 'Spring list']], ['creme', ['Größe der Muster']], ['angstrom', ['Größe der Muster']], ['GRÖSSE', []], ['größe', ['Größe der Muster']],
    ['spring before:2026-12-01', ['Spring list']], ['spring after:2026-12-10', ['Weekly', 'Printing']], ['spring newer_than:8d', ['Weekly']], ['older_than:1m', ['Spring list']], ['-is:unread -is:starred', ['Spring list']], ['-from:ines -from:me -has:file spring', ['Weekly', 'Printing']], ['nothing like this', []], ['"', []],
  ])('%s', async (query, right) => expect(await subjects(query)).toEqual(right));

  test('a hit names the mail and shows where the words are', async () => {
    const { hits, more } = await search('plan');
    expect(hits.map((hit) => hit.text)).toEqual(['Spring comes, and the list grows. No \u0001planning\u0002 today.', 'I like the \u0001plan\u0002. Bea should read it.']);
    expect([one.store.mail(id).message(hits[1]!.message)!.messageId, more]).toEqual(['s2@x.example', 'no']);
    expect((await search('harbour')).hits[0]!.text).toBe('\u0001harbour\u0002-map.pdf');
  });

  test('pages do not overlap, over several mailboxes, and other people’s mail is not in them', async () => {
    const second = one.connect('u_maya', 'maya@second.example', { style: 'folders' }), other = one.connect('u_maya', 'maya@third.example');
    for (let i = 0; i < 60; i++) for (const it of [second, other]) it.box.deliver({ subject: `Pile ${it.id} ${i}`, text: 'heap of sand', from: { name: 'Pile', email: 'pile@sand.example' }, at: NOW - 100 * DAY - (i % 30) * 1000, messageId: `${it.id}${i}@x.example`, answers: i >= 50 ? [`${it.id}${i - 50}@x.example`] : [] });
    await one.live(second.id); await one.live(other.id);
    const seen: string[] = [];
    let cursor: string | null = null, pages = 0;
    do { const page: Awaited<ReturnType<typeof search>> = await search('sand', cursor ? { cursor } : {}); seen.push(...page.hits.map((hit) => hit.thread.subject)); cursor = page.cursor; pages++; } while (cursor);
    expect([seen.length, new Set(seen).size, pages]).toEqual([100, 100, 2]);
    expect((await search('sand', { mailbox: second.id })).hits.length).toBe(50);
    const hanne = await one.signIn('u_hanne');
    expect((await hanne.ask('search', { in: { q: 'sand' } })).body.hits).toEqual([]);
    expect((await hanne.ask('search', { in: { q: 'sand', mailbox: id } })).status).toBe(404);
  });

  test('words of every alphabet are found, as they stand and by their beginning', async () => {
    const far = one.connect('u_maya', 'maya@far.example', { style: 'folders' }), words: [string, string][] = [['Новый план для ёлки', 'новый'], ['', 'ёлки'], ['회의 메일을 보냅니다', '메일'], ['', '회의'], ['ガイド ブック', 'ガイド'], ['Καλημέρα Ελλάδα', 'ελλάδα'], ['مرحبا أحمد', 'أحمد'], ['हिन्दी में पत्र', 'हिन्दी'], ['Łódź i żółw', 'żółw'], ['会议 计划', '会议']];
    for (const [text] of words) if (text) far.box.deliver({ subject: text, text: `${text}.`, from: { name: 'Letters', email: 'letters@abc.example' } });
    await one.live(far.id);
    let subject = '';
    for (const [text, word] of words) { subject = text || subject; const { hits } = await search(word, { mailbox: far.id }); expect([word, hits.map((hit) => hit.thread.subject)]).toEqual([word, [subject]]); expect(hits[0]!.text, word).toContain('\u0001'); }
  });

  test('what takes too long comes in pieces, and nothing is left out', async () => {
    const large = one.connect('u_maya', 'maya@large.example', { style: 'folders' });
    for (let i = 0; i < 400; i++) large.box.deliver({ subject: `Row ${i}`, text: 'rows', at: NOW - 200 * DAY + i * 1000, from: { name: 'Pile', email: 'pile@sand.example' }, cc: i % 150 === 7 ? [{ name: '', email: 'maya@large.example' }] : [], to: [{ name: '', email: 'all@large.example' }] });
    await one.live(large.id);
    PATIENCE.ms = 1;
    const seen: string[] = [];
    let cursor: string | null = null, pages = 0;
    do { const page: Awaited<ReturnType<typeof search>> = await search('cc:me', { mailbox: large.id, ...(cursor ? { cursor } : {}) }); seen.push(...page.hits.map((hit) => hit.thread.subject)); cursor = page.cursor; pages++; } while (cursor && pages < 3000);
    PATIENCE.ms = 2000;
    expect(seen).toEqual(['Row 307', 'Row 157', 'Row 7']);
    expect(pages).toBeGreaterThan(2);
    expect((await search('cc:me', { mailbox: large.id }))).toMatchObject({ hits: { length: 3 }, cursor: null });
    one.store.removeMailbox(large.id);
  });

  test('people are suggested from mail between persons, the ones written to first, never from lists or spam', async () => {
    const people = async (q: string) => (await maya.ask('people', { in: { q } })).body.people as { name: string; email: string; count: number; team: boolean }[];
    expect((await people('')).map((it) => it.email)).toEqual(expect.arrayContaining(['ines@northwind.example', 'bea@lanternbooks.example', 'zoe@far.example']));
    expect((await people('')).map((it) => it.email).filter((email) => /weekly|spam|studio/.test(email))).toEqual([]);
    expect([await people('weekly'), await people('lucky')]).toEqual([[], []]);
    expect(await people('ine')).toEqual([{ name: 'Ines Duarte', email: 'ines@northwind.example', count: 2, team: false }]);
    expect((await people('angs')).map((it) => it.name)).toEqual(['Zoë Ängström']);
    expect((await people('lantern')).map((it) => [it.name, it.count])).toEqual([['Bea Oduya', 2]]);
    // Out of spam it counts, and back in it does not.
    const mail = box.mails('spam')[0]!;
    box.elsewhere(mail.ref, { place: 'inbox' });
    await until(async () => (await people('lucky')).length === 1);
    box.elsewhere(mail.ref, { place: 'spam' });
    await until(async () => (await people('lucky')).length === 0);
    box.deliver({ subject: 'Hello', from: { name: 'Jonas Weber', email: 'jonas@studio.example' } });
    await until(async () => (await people('jon'))[0]?.team === true);
    // What goes away takes its count with it.
    box.removeElsewhere(box.mails().find((it) => Buffer.from(it.raw).toString().includes('jonas@studio.example'))!.ref);
    await until(async () => (await people('jon')).length === 0);
  });

  test('one damaged mailbox file does not stop the others', async () => {
    const sick = one.connect('u_maya', 'maya@sick.example', { style: 'folders' });
    for (let i = 0; i < 300; i++) sick.box.deliver({ subject: `Mail ${i}`, text: 'word '.repeat(400) + i, from: { name: `Person ${i}`, email: `person${i}@far.example` } });
    await one.live(sick.id);
    const ask = async () => { const { status, body } = await maya.ask('people', { in: { q: 'ine' } }); return [status, body.people?.map((it: { email: string }) => it.email)]; }, right = await ask(), { db } = one.store.mail(sick.id);
    expect(right).toEqual([200, ['ines@northwind.example']]);
    db.pragma('wal_checkpoint(TRUNCATE)');
    const bytes = readFileSync(db.name), disk = openSync(db.name, 'r+');
    for (let at = 2 * 4096; at < bytes.length; at += 4096) writeSync(disk, Buffer.alloc(500, 0xa5), 0, 500, at + 50);
    closeSync(disk);
    db.pragma('shrink_memory');
    expect(await ask()).toEqual(right);
    await until(() => one.lines.some((line) => line.includes('was damaged')), 'nobody noticed');
    await one.live(sick.id);
    one.store.removeMailbox(sick.id);
  });

  test('while a mailbox fills, the provider is asked too, and what it finds is here when the page asks again', async () => {
    const slow = one.connect('u_maya', 'maya@slow.example', { style: 'folders' });
    for (let i = 0; i < 700; i++) slow.box.deliver({ subject: `Old ${i}`, text: i === 0 ? 'the needle' : 'hay', at: NOW - (900 - i) * DAY });
    slow.box.behaviour.slowMs = 40;
    one.deps.inside.emit('mailbox', slow.id);
    await until(() => one.store.mail(slow.id).refs().length >= 50);
    const events = await maya.listen(one.deps.events.newest()), first = await search('needle', { mailbox: slow.id });
    expect(first).toMatchObject({ hits: [], more: 'asking-provider' });
    for (;;) { const { event } = (await events.next())!; if (event.is === 'threads' && event.rows.some((row) => row.subject === 'Old 0')) break; }
    await events.stop();
    expect(one.store.mailbox(slow.id)!.health.state).toBe('filling');
    const found = await until(async () => { const answer = await search('needle', { mailbox: slow.id }); return answer.more === 'no' && answer; });
    expect(found.hits.map((hit) => [hit.thread.subject, hit.text])).toEqual([['Old 0', 'the \u0001needle\u0002']]);
    slow.box.behaviour.slowMs = 0;
    await until(() => one.store.mailbox(slow.id)!.health.state === 'live');
    expect(one.store.mail(slow.id).refs().length).toBe(700);
    expect((await search('needle', { mailbox: slow.id })).more).toBe('no');
  });

  test('when the provider could not be asked, that is said, and whoever looks again asks again', async () => {
    const away = one.connect('u_maya', 'maya@away.example', { style: 'folders' });
    for (let i = 0; i < 700; i++) away.box.deliver({ subject: `Old ${i}`, text: i === 0 ? 'the thimble' : 'hay', at: NOW - (900 - i) * DAY });
    away.box.behaviour.slowMs = 40;
    one.deps.inside.emit('mailbox', away.id);
    await until(() => one.store.mail(away.id).refs().length >= 50);
    const provider = one.deps.providers.of(away.id), ask = provider.search!.bind(provider);
    provider.search = async () => { throw new Error('No answer'); };
    const more = async () => (await search('thimble', { mailbox: away.id })).more;
    expect(await more()).toBe('asking-provider');
    await until(async () => (await more()) === 'provider-away');
    provider.search = ask;
    const found = await until(async () => { const answer = await search('thimble', { mailbox: away.id }); return answer.more === 'no' && answer; });
    expect(found.hits.map((hit) => hit.thread.subject)).toEqual(['Old 0']);
    away.box.behaviour.slowMs = 0;
    await until(() => one.store.mailbox(away.id)!.health.state === 'live');
  });
});
