/** One mail makes one notice for each device, from the mail that comes in to the browser that opens it. */
import { describe, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { GATHER, isQuiet } from './notices.ts';
import { begin, second, on, quiet, got, devices, world, service, one, BEA, OSCAR, MINUTE, HOUR, DAY } from './test/start.ts';

world();

describe.each(['labels', 'folders'] as const)('a mailbox with %s', (style) => {
  test('one mail makes one notice, with who and what about, closed for that browser and signed by this server', async () => {
    const { maya, box, id } = await begin(style), browser = service.browser();
    await one.live(id);
    const { key } = (await maya.ask('deviceKey')).body;
    expect(await on(maya, browser)).toMatchObject({ status: 200, body: { name: 'Chrome on Windows', says: 'who', which: 'all', quiet: null, here: true, saidAt: null } });
    box.deliver({ from: BEA, subject: 'Paper   samples\r\n for you', messageId: 'paper@x.example' });
    const [first] = await got(browser), [row] = one.store.mail(id).list({ list: 'inbox', limit: 9 });
    expect(first!.said).toEqual({ tag: row!.id, title: 'Bea Oduya', body: 'Paper samples for you', threads: [row!.id], needs: one.store.mail(id).counts('inbox').needs.count });
    expect(first!.headers).toMatchObject({ 'content-encoding': 'aes128gcm', ttl: String(4 * 3600), urgency: 'normal' });
    expect(first!.headers.topic).toMatch(/^[\w-]{1,32}$/);
    expect(first!.headers.authorization).toMatch(new RegExp(`^vapid t=[\\w.-]+, k=${key}$`));
    await quiet();
    expect(browser.got.length).toBe(1);
    await until(async () => (await devices(maya))[0]!.saidAt !== null);
  });

  test('a mailbox that fills for the first time says nothing, and neither does mail that is compared anew, comes again, was moved, or lay somewhere for long', async () => {
    const { maya, box, id } = await begin(style), browser = service.browser();
    for (let i = 0; i < 60; i++) box.deliver({ subject: `Old ${i}`, at: Date.now() - i * MINUTE });
    await on(maya, browser);
    await one.live(id);
    await quiet();
    expect(browser.got).toEqual([]);
    const ref = box.deliver({ from: BEA, subject: 'New', messageId: 'new@x.example' });
    await got(browser);
    // Every ref is another one, and the provider has lost what changed since.
    box.resetFolder('inbox');
    one.deps.inside.emit('check', id);
    await until(() => (one.store.mail(id).state<number>('compared') ?? 0) >= 1 && one.store.mail(id).refs().every((it) => box.mails().some((mail) => mail.ref === it)), 'it was not compared');
    // It goes away, and comes back later.
    const now = box.mails().find((mail) => mail.messageId === 'new@x.example')!;
    expect([style, now.ref === ref]).toEqual([style, false]);
    box.removeElsewhere(now.ref);
    await until(() => !one.store.mail(id).byRef(now.ref), 'it is still here');
    const back = box.deliver({ raw: now.raw, at: now.at });
    await until(() => one.store.mail(id).byRef(back), 'it did not come back');
    // The whole file is thrown away and filled again.
    one.store.emptyMailbox(id);
    await one.live(id);
    // Moved here from another folder, after a week.
    box.deliver({ subject: 'From last week', at: Date.now() - 7 * DAY });
    // Read already, our own, or not in the inbox.
    box.deliver({ subject: 'Read', unread: false }); box.deliver({ from: { name: 'Maya', email: 'maya@studio.example' }, subject: 'From me' }); box.deliver({ subject: 'Spam', place: 'spam' }); box.deliver({ subject: 'Filed', place: 'archive' });
    await until(() => one.store.mail(id).refs().length === box.mails().length, 'not all of it is here');
    await quiet();
    expect(browser.got.map((it) => it.said.body)).toEqual(['New']);
    // Nothing of all that waits for a better moment.
    expect(one.store.db.prepare('SELECT count(*) FROM push_mail').pluck().get()).toBe(1);
  });

  test('many at once make one notice, and what comes later makes the next', async () => {
    const { maya, box, id } = await begin(style), browser = service.browser();
    await one.live(id);
    await on(maya, browser);
    // Thirty mails take a busy machine longer than the time in which these tests gather otherwise.
    Object.assign(GATHER, { ms: 500, most: 8000 });
    for (let i = 0; i < 30; i++) box.deliver({ from: i % 2 ? BEA : OSCAR, subject: `Mail ${i}`, at: Date.now() - (30 - i) * 1000 });
    const [first] = await got(browser);
    expect(first!.said).toMatchObject({ title: '30 new threads', body: 'Bea Oduya, Oscar Lind' });
    expect(new Set(first!.said.threads).size).toBe(30);
    await quiet(1200);
    expect(browser.got.length).toBe(1);
    // Two in one thread are one thread.
    box.deliver({ from: BEA, subject: 'A question', messageId: 'q@x.example', at: Date.now() - 1000 }); box.deliver({ from: OSCAR, subject: 'Re: A question', messageId: 'a@x.example', answers: ['q@x.example'] });
    const [, next] = await got(browser, 2);
    expect(next!.said).toMatchObject({ title: 'Oscar Lind', body: 'Re: A question', threads: [next!.said.tag] });
  });
});

test('only that there is mail: neither who nor what stands in it, and one notice stands for all', async () => {
  const { maya, box, id } = await begin(), browser = service.browser();
  await one.live(id);
  await on(maya, browser, { says: 'that' });
  box.deliver({ from: BEA, subject: 'The secret of the grey paper', text: 'Nobody may know.' });
  const [first] = await got(browser);
  expect([first!.said.title, first!.said.body, first!.said.tag, first!.said.threads.length]).toEqual(['New mail', 'Open Email to read it.', 'mail', 1]);
  expect(first!.text).not.toMatch(/Bea|lantern|secret|grey|Nobody/i);
  box.deliver({ from: OSCAR, subject: 'Another' });
  const [, next] = await got(browser, 2);
  // It takes the place of the first, and says so of both.
  expect([next!.said.tag, new Set(next!.said.threads).size]).toEqual(['mail', 2]);
  expect(next!.headers.topic).toBe(first!.headers.topic);
});

test('what needs the person, or everything in the inbox: each device as it was chosen there', async () => {
  const { maya, box, id } = await begin(), needs = service.browser(), all = service.browser('Safari on iPhone');
  await one.live(id);
  await on(maya, needs, { which: 'needs' }); await on(await second(), all);
  box.deliver({ from: { name: 'Shop', email: 'news@shop.example' }, subject: 'Our offers', text: 'Everything must go.', headers: { 'List-Id': '<news.shop.example>', 'List-Unsubscribe': '<mailto:off@shop.example>' } });
  await got(all);
  box.deliver({ from: BEA, subject: 'Can you look at this today?', text: 'Hi Maya,\n\ncould you please tell me by tonight whether the grey one is right?\n\nBea' });
  await got(needs);
  await got(all, 2);
  expect(one.store.mail(id).list({ list: 'inbox', limit: 9 }).map((row) => [row.subject, row.group])).toEqual([['Can you look at this today?', 'needs'], ['Our offers', 'rest']]);
  expect([needs, all].map((browser) => browser.got.map((it) => it.said.body))).toEqual([['Can you look at this today?'], ['Our offers', 'Can you look at this today?']]);
  // The number for the icon.
  expect(needs.got[0]!.said.needs).toBe(1);
});

test('a mail that lies in two mailboxes of the person is one mail, and one that is read before it is said is none', async () => {
  const { maya, box, id } = await begin('folders'), browser = service.browser(), other = one.connect('u_maya', 'hello@studio.example', { style: 'folders' });
  await one.live(id); await one.live(other.id);
  await on(maya, browser);
  const ref = box.deliver({ from: BEA, subject: 'For both', messageId: 'both@x.example', at: Date.now() });
  await got(browser);
  const twin = other.box.deliver({ raw: box.mails().find((mail) => mail.ref === ref)!.raw });
  await until(() => one.store.mail(other.id).byRef(twin));
  await quiet();
  expect(browser.got.length).toBe(1);
  GATHER.ms = 500;
  try {
    const now = box.deliver({ from: OSCAR, subject: 'Read at once' });
    await until(() => one.store.mail(id).byRef(now));
    box.elsewhere(now, { unread: false });
    await until(() => !one.store.mail(id).byRef(now)!.unread);
    await quiet(1000);
  } finally { GATHER.ms = 60; }
  expect(browser.got.length).toBe(1);
});

test('of a mail in two mailboxes the copy counts that needs the person, whichever comes first, and it is told once', async () => {
  const { maya, box, id } = await begin('folders'), needs = service.browser(), all = service.browser('Safari on iPhone'), team = one.connect('u_maya', 'hello@studio.example', { style: 'folders' });
  await one.live(id); await one.live(team.id);
  await on(maya, needs, { which: 'needs' }); await on(await second(), all);
  const mail = (subject: string) => ({ from: BEA, to: [{ name: '', email: 'maya@studio.example' }], cc: [{ name: '', email: 'hello@studio.example' }], subject, text: 'Hi,\n\ncould you please tell me by tonight whether the grey one is right?\n\nBea', messageId: `${subject.toLowerCase()}@x.example`, at: Date.now() });
  const ref = team.box.deliver(mail('First')), { raw } = team.box.mails().find((it) => it.ref === ref)!;
  await got(all);
  await quiet();
  expect(needs.got).toEqual([]);
  box.deliver({ raw });
  await got(needs);
  await quiet();
  expect([needs, all].map((browser) => browser.got.map((it) => it.said.body))).toEqual([['First'], ['First']]);
  // Both in the same moment.
  GATHER.ms = 500;
  const next = team.box.deliver(mail('Second')), twin = box.deliver({ raw: team.box.mails().find((it) => it.ref === next)!.raw });
  await until(() => one.store.mail(id).byRef(twin) && one.store.mail(team.id).byRef(next));
  await got(needs, 2); await got(all, 2);
  await quiet(1200);
  const { thread } = one.store.mail(id).byRef(twin)!;
  expect([needs, all].map((browser) => browser.got.slice(1).map((it) => [it.said.body, it.said.threads]))).toEqual([[['Second', [thread]]], [['Second', [thread]]]]);
});

test('a mail that was told is not told again when its mailbox is gone and it comes into another one, and its notice goes with the mailbox', async () => {
  const { maya, box, id } = await begin('folders'), browser = service.browser(), other = one.connect('u_maya', 'hello@studio.example', { style: 'folders' });
  await one.live(id); await one.live(other.id);
  await on(maya, browser, { clears: true });
  const ref = box.deliver({ from: BEA, subject: 'For both', messageId: 'both@x.example', at: Date.now() }), { raw } = box.mails().find((mail) => mail.ref === ref)!, [first] = await got(browser);
  expect((await maya.ask('removeMailbox', { params: { id } })).status).toBe(200);
  one.deps.inside.emit('said');
  expect((await got(browser, 2))[1]!.said.clear).toEqual([first!.said.tag]);
  const twin = other.box.deliver({ raw });
  await until(() => one.store.mail(other.id).byRef(twin));
  await quiet();
  expect(browser.got.length).toBe(2);
});

test('a mail without its head is not told, also when that comes later, because somebody has opened the thread', async () => {
  const { maya, box, id } = await begin(), browser = service.browser();
  await one.live(id);
  await on(maya, browser);
  box.behaviour.keepsBack = { words: 'Subject: Dark', marks: true };
  const dark = box.deliver({ from: BEA, subject: 'Dark one' });
  await until(() => one.store.mail(id).byRef(dark));
  await quiet();
  expect(browser.got).toEqual([]);
  box.behaviour.keepsBack = null;
  await maya.ask('thread', { params: { id: one.store.mail(id).byRef(dark)!.thread } });
  await quiet();
  expect([one.store.mail(id).byRef(dark)!.subject, browser.got]).toEqual(['Dark one', []]);
});

describe('quiet hours', () => {
  test('are those of the clock where the device is, also over midnight', () => {
    const night = { from: '22:00', to: '07:00', zone: 'Europe/Berlin' }, noon = { from: '12:00', to: '13:30', zone: 'Asia/Kolkata' }, at = (text: string) => Date.parse(text);
    // Berlin is an hour ahead in winter and two in summer.
    for (const [time, is] of [['2026-12-08T20:59:00Z', false], ['2026-12-08T21:00:00Z', true], ['2026-12-09T05:59:00Z', true], ['2026-12-09T06:00:00Z', false], ['2026-07-08T20:00:00Z', true], ['2026-07-09T05:00:00Z', false]] as const) expect([time, isQuiet(night, at(time))]).toEqual([time, is]);
    for (const [time, is] of [['2026-12-08T06:29:00Z', false], ['2026-12-08T06:30:00Z', true], ['2026-12-08T08:00:00Z', false]] as const) expect([time, isQuiet(noon, at(time))]).toEqual([time, is]);
    expect([isQuiet(null, 0), isQuiet({ ...night, zone: 'Moon/Base' }, at('2026-12-08T23:00:00Z'))]).toEqual([false, false]);
  });
  test('nothing is said in them, and one notice afterwards tells of what is still unread', async () => {
    const { maya, box, id } = await begin(), browser = service.browser();
    await one.live(id);
    const now = new Date(one.now()), hour = (plus: number) => `${String((now.getUTCHours() + plus + 24) % 24).padStart(2, '0')}:00`;
    await on(maya, browser, { quiet: { from: hour(-1), to: hour(2), zone: 'UTC' } });
    const read = box.deliver({ from: BEA, subject: 'Read in the night' });
    box.deliver({ from: BEA, subject: 'One', at: Date.now() - 1000 }); box.deliver({ from: OSCAR, subject: 'Two' });
    await until(() => one.store.mail(id).byRef(read));
    await quiet();
    expect(browser.got).toEqual([]);
    box.elsewhere(read, { unread: false });
    await until(() => !one.store.mail(id).byRef(read)!.unread);
    one.clock.ahead += 3 * HOUR;
    one.deps.inside.emit('said');
    expect((await got(browser))[0]!.said).toMatchObject({ title: '2 new threads', body: 'Oscar Lind, Bea Oduya' });
    await quiet();
    expect(browser.got.length).toBe(1);
  });
  test('hours that are none, and a zone nobody knows, are refused', async () => {
    const { maya } = await begin(), say = async (more: object) => (await on(maya, service.browser(), more)).body.error?.code;
    expect(await say({ quiet: { from: '07:00', to: '07:00', zone: 'UTC' } })).toBe('no-hours');
    expect(await say({ quiet: { from: '07:00', to: '08:00', zone: 'Moon/Base' } })).toBe('not-understood');
    expect(await say({ quiet: { from: '7', to: '25:00', zone: 'UTC' } })).toBe('not-understood');
  });
});
