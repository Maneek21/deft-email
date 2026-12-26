/** Out of office: what the provider has is what the page shows, and it is asked for the permission only when somebody wants to change it. With the made-up mailbox, the made-up Google and the made-up Microsoft. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Away, Mailbox } from '../../shared/types.ts';
import { startFakeGoogle, type FakeGoogle, type GoogleMailbox } from '../../test/fake-google/index.ts';
import { startFakeMicrosoft, type FakeMicrosoft, type MicrosoftMailbox } from '../../test/fake-microsoft/index.ts';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { hurry } from '../providers/graph/test/world.ts';
import { answersAt } from '../providers/known.ts';
import { PAUSE } from '../sync/keep.ts';
import { asHtml, wordsIn } from './words.ts';

const DAY = 86_400_000, HOUR = 3_600_000, EMAIL = 'maya@studio.example';
let one!: Rig, maya: Page, id: string;
const soon = PAUSE.ms, words: Away = { on: true, from: null, until: null, text: 'I am away.\n\nBack on Monday.', outside: null, who: 'everybody' };
beforeEach(() => { PAUSE.ms = 20; });
afterEach(async () => { await one?.stop(); PAUSE.ms = soon; });
const read = async (page = maya) => (await page.ask('away', { params: { id } })).body;
const set = (away: Partial<Away> = {}, page = maya) => page.ask('setAway', { params: { id }, in: { ...words, ...away } });
const line = async (page = maya): Promise<Mailbox['away']> => (await page.ask('me')).body.mailboxes.find((box: Mailbox) => box.id === id)?.away;

test('words go to a provider that keeps HTML and come back the same, and nothing of a sheet or a script with them', () => {
  for (const text of ['One line', 'Two\nlines', 'A gap\n\nand <b>signs</b> & more', '']) expect(wordsIn(asHtml(text))).toBe(text);
  expect(wordsIn('<html><head><style>p{color:red}</style></head><body><p>I am away.</p><p>Back <b>soon</b>.</p><script>x()</script></body></html>')).toBe('I am away.\n\nBack soon.');
});
test('a mailbox with a password: the page of the provider, where the setup knows it', () => {
  expect([answersAt('imap.gmail.com'), answersAt('imap.fastmail.com').provider, answersAt('imap.mail.me.com').provider, answersAt('imap.mail.yahoo.com').provider, answersAt('imappro.zoho.eu'), answersAt('mail.studio.example')])
    .toEqual([{ provider: 'Gmail', url: 'https://support.google.com/mail/answer/25922' }, 'Fastmail', 'iCloud', 'Yahoo', { provider: 'Zoho Mail', url: 'https://mail.zoho.eu' }, { provider: '', url: null }]);
});

describe('any mailbox', () => {
  let box: ReturnType<Rig['connect']>['box'];
  beforeEach(async () => { one = await rig(); maya = await one.signIn('u_maya'); ({ box, id } = one.connect('u_maya', EMAIL)); await one.live(id); });
  test('it is set, everybody who reads the mailbox hears until when, and it is switched off', async () => {
    one.share(id, 'u_jonas', 'read');
    const jonas = await one.signIn('u_jonas'), until_ = one.now() + 3 * DAY, events = await jonas.listen(one.deps.events.newest());
    expect([await line(), (await set({ until: until_ })).body, box.away]).toEqual([undefined, { at: 'here', provider: 'your provider', url: null, needs: false, two: false, away: { ...words, until: until_ } }, { ...words, until: until_ }]);
    expect([await line(), await line(jonas)]).toEqual([{ from: null, until: until_ }, { from: null, until: until_ }]);
    await until(() => events.heard.some(({ event }) => event.is === 'mailbox' && event.mailbox.away?.until === until_), 'nobody heard of it');
    expect([(await jonas.ask('away', { params: { id } })).status, (await set({}, jonas)).status]).toEqual([404, 404]);
    await set({ on: false });
    expect([await line(), box.away.on]).toEqual([undefined, false]);
    await events.stop();
  });
  test('what somebody sets elsewhere shows by itself, at the latest after an hour', async () => {
    box.away = { ...words, until: one.now() + 2 * DAY };
    one.clock.ahead += HOUR + 60_000;
    one.deps.inside.emit('check', id);
    await until(() => line(), 'it did not show');
    // And when the window opens it is asked for at once.
    box.away.on = false;
    expect([(await read()).away.on, await line()]).toEqual([false, undefined]);
  });
  test('an answer from before somebody has set it is not noted, and whoever has lost the mailbox meanwhile does not get the words', async () => {
    one.share(id, 'u_jonas', 'manage');
    const jonas = await one.signIn('u_jonas'), away = one.deps.providers.of(id).away!, real = away.read;
    let open = () => {}, asked = 0;
    const hold = () => { const gate = new Promise<void>((go) => { open = go; }), before = asked; away.read = async (signal) => { const now = await real(signal); asked++; away.read = real; await gate; return now; }; return () => until(() => asked > before, 'nobody asked'); };
    await set();
    let slow = hold();
    const old = read();
    await slow(); await set({ on: false }); open();
    // The window shows what is there now, because the next press goes on from it.
    expect([(await old).away.on, await line()]).toEqual([false, undefined]);
    slow = hold();
    const theirs = jonas.ask('away', { params: { id } });
    await slow(); one.store.db.prepare("DELETE FROM access WHERE person = (SELECT id FROM people WHERE person = 'u_jonas')").run(); open();
    const { status, body } = await theirs;
    expect([status, JSON.stringify(body)]).toEqual([404, expect.not.stringContaining('Monday')]);
  });
  test('without words, with an end before the beginning or in the past it is not set', async () => {
    const no = async (away: Partial<Away>) => (await set(away)).body.error?.code;
    expect([await no({ text: ' ' }), await no({ until: one.now() - 1 }), await no({ from: one.now() + 2 * DAY, until: one.now() + DAY }), box.calls.setAway]).toEqual(['no-text', 'no-days', 'no-days', undefined]);
    box.behaviour.awayAsks = true;
    expect(await no({})).toBe('needs-away');
  });
});

describe('at Google', () => {
  let google: FakeGoogle, box: GoogleMailbox;
  const finish = async (goTo: string, how: Parameters<FakeGoogle['agree']>[2] = {}) => { const back = await google.agree(goTo, EMAIL, how); return maya.ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } }); };
  const allow = async () => (await maya.ask('reconnect', { params: { id }, in: { kind: 'google', browser: maya.browser, alsoFor: 'away' } })).body.goTo as string;
  beforeEach(async () => {
    google = await startFakeGoogle(); box = google.account(EMAIL, 'Maya Lindqvist');
    one = await rig({ config: { google: google.config } }); maya = await one.signIn('u_maya');
    const { goTo } = (await maya.ask('connect', { in: { kind: 'google', browser: maya.browser } })).body;
    expect(new URL(goTo).searchParams.get('scope')).not.toContain('settings');
    id = (await finish(goTo)).body.mailbox.id;
    await until(() => one.store.mailbox(id)!.health.state === 'live', 'it did not fill');
  });
  afterEach(() => google.stop());

  test('it is read with the permission that is there, and the other one is asked for when somebody saves', async () => {
    box.vacation = { enableAutoReply: true, responseSubject: 'Away', responseBodyHtml: '<div>I am <b>away</b>.</div>', restrictToDomain: true, endTime: String(one.now() + DAY) };
    expect((await read()).away).toEqual({ on: true, from: null, until: Number(box.vacation.endTime), text: 'I am away.', outside: null, who: 'team' });
    const no = await set();
    expect([no.status, no.body.error.code, one.store.mailbox(id)!.health.state]).toEqual([409, 'needs-away', 'live']);
    // They go to Google and take the box away: the mailbox goes on, and it is asked for again.
    expect((await finish(await allow(), { without: ['https://www.googleapis.com/auth/gmail.settings.basic'] })).status).toBe(200);
    expect((await set()).body.error.code).toBe('needs-away');
    const goTo = await allow();
    expect(new URL(goTo).searchParams.get('scope')!.split(' ')).toEqual(['openid', 'email', 'https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/gmail.settings.basic']);
    expect((await finish(goTo)).status).toBe(200);
    // Words that say the same keep their looks, the subject stays, and so does what only Google can be told.
    const { away } = await read();
    await set({ ...away, until: null });
    expect(box.vacation).toEqual({ enableAutoReply: true, responseSubject: 'Away', responseBodyHtml: '<div>I am <b>away</b>.</div>', restrictToDomain: true });
    const [from, until_] = [one.now() + DAY, one.now() + 3 * DAY];
    expect((await set({ from, until: until_, who: 'known' })).body.away).toEqual({ ...words, from, until: until_, who: 'known' });
    expect(box.vacation).toEqual({ enableAutoReply: true, responseSubject: 'Away', responseBodyPlainText: words.text, restrictToContacts: true, startTime: String(from), endTime: String(until_) });
    google.old();
    expect((await set({ on: false })).body.away.on).toBe(false);
  });
});

describe('at Microsoft', () => {
  let microsoft: FakeMicrosoft, box: MicrosoftMailbox;
  const go = async (goTo: string, as: string, how: Parameters<FakeMicrosoft['agree']>[2] = {}) => { const back = await microsoft.agree(goTo, as, how); return maya.ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } }); };
  const begin = async (email = EMAIL, personal = false) => {
    hurry(email);
    microsoft = await startFakeMicrosoft(); box = microsoft.account(email, 'Maya Lindqvist', { personal });
    one = await rig({ config: { microsoft: microsoft.config } }); maya = await one.signIn('u_maya');
    const { goTo } = (await maya.ask('connect', { in: { kind: 'microsoft', browser: maya.browser } })).body;
    expect(new URL(goTo).searchParams.get('scope')).not.toContain('MailboxSettings');
    id = (await go(goTo, email)).body.mailbox.id;
    await until(() => one.store.mailbox(id)!.health.state === 'live', 'it did not fill');
  };
  const allow = async (email = EMAIL, how: Parameters<FakeMicrosoft['agree']>[2] = {}) => go((await maya.ask('reconnect', { params: { id }, in: { kind: 'microsoft', browser: maya.browser, alsoFor: 'away' } })).body.goTo, email, how);
  afterEach(() => microsoft.stop());

  test('nobody knows what is set there before the person has allowed it, and mail comes in all the same', async () => {
    await begin();
    expect(await read()).toEqual({ at: 'here', provider: 'Microsoft', url: null, needs: true, two: true, away: null });
    expect((await set()).body.error.code).toBe('needs-away');
    expect(one.store.mailbox(id)!.health.state).toBe('live');
    // Without a yes to this one thing the rest goes on.
    expect((await allow(EMAIL, { without: ['MailboxSettings.ReadWrite'] })).status).toBe(200);
    expect((await read()).needs).toBe(true);
    expect((await allow()).status).toBe(200);
    // Set in Outlook, by the clock of a company in New York, with other words for people outside.
    Object.assign(box.replies, { status: 'scheduled', externalAudience: 'contactsOnly', internalReplyMessage: '<html><body><p>Ask <i>Jonas</i>.</p></body></html>', externalReplyMessage: 'I am away.', scheduledStartDateTime: { dateTime: '2027-01-04T09:00:00.0000000', timeZone: 'Eastern Standard Time' }, scheduledEndDateTime: { dateTime: '2027-01-08T17:00:00.0000000', timeZone: 'Eastern Standard Time' } });
    expect((await read()).away).toEqual({ on: true, from: Date.parse('2027-01-04T14:00:00Z'), until: Date.parse('2027-01-08T22:00:00Z'), text: 'Ask Jonas.', outside: 'I am away.', who: 'known' });
    const until_ = Math.floor(one.now() / 1000) * 1000 + 9 * DAY;
    expect((await set({ text: 'Ask Jonas.', outside: 'Back <soon>.', until: until_, who: 'everybody' })).body.away).toMatchObject({ on: true, until: until_, text: 'Ask Jonas.', outside: 'Back <soon>.', who: 'everybody' });
    expect(box.replies).toMatchObject({ status: 'scheduled', externalAudience: 'all', internalReplyMessage: '<html>\n<body>\n<p>Ask <i>Jonas</i>.</p>\n</body>\n</html>\n', scheduledEndDateTime: { timeZone: 'UTC' } });
    // A token lives for an hour. The next one is asked for with the same permissions, and so is the one after a restart.
    microsoft.old();
    expect((await set({ until: null })).body.away).toMatchObject({ on: true, from: null, until: null });
    await one.restart(); const { session, server } = maya; maya = one.page(session); maya.server = server; microsoft.old();
    expect((await set({ on: false })).body.away.on).toBe(false);
    expect(box.replies.status).toBe('disabled');
    expect((await set({ from: one.now() + DAY, until: null })).body.error).toMatchObject({ text: 'Microsoft wants to know until when, too.' });
  });
  test('nothing is said for people outside: it stays so, and what stands there and is not used stays there too', async () => {
    await begin(); await allow();
    Object.assign(box.replies, { status: 'alwaysEnabled', externalAudience: 'all', internalReplyMessage: 'Ask Jonas.', externalReplyMessage: '' });
    const { away } = await read();
    expect(away).toMatchObject({ on: true, text: 'Ask Jonas.', outside: '' });
    expect((await set({ ...away, text: 'Ask Ines.' })).body.away).toMatchObject({ text: 'Ask Ines.', outside: '' });
    expect([wordsIn(box.replies.internalReplyMessage), wordsIn(box.replies.externalReplyMessage)]).toEqual(['Ask Ines.', '']);
    // Switched off, all of it stays as it is, whatever the page says beside that.
    const was = { ...box.replies };
    expect((await set({ on: false, text: 'Other words', outside: 'More of them', who: 'known' })).body.away.on).toBe(false);
    expect(box.replies).toEqual({ ...was, status: 'disabled' });
    Object.assign(box.replies, { externalAudience: 'none', externalReplyMessage: 'For later.' });
    expect((await set({ text: 'Ask Bea.', outside: null, who: 'team' })).body.away).toMatchObject({ text: 'Ask Bea.', outside: 'For later.', who: 'team' });
    expect(box.replies.externalReplyMessage).toBe('For later.');
  });
  test('words for people outside only: those in the company get none, also after it was switched off and on again', async () => {
    await begin(); await allow();
    Object.assign(box.replies, { status: 'alwaysEnabled', externalAudience: 'all', internalReplyMessage: '', externalReplyMessage: 'Write to the office.' });
    const { away } = await read();
    expect(away).toMatchObject({ on: true, text: '', outside: 'Write to the office.' });
    await set({ ...away, on: false });
    expect((await set(away)).body.away).toMatchObject({ on: true, text: '', outside: 'Write to the office.' });
    expect([wordsIn(box.replies.internalReplyMessage), wordsIn(box.replies.externalReplyMessage)]).toEqual(['', 'Write to the office.']);
  });
  test('a personal account has no company, so it has one text', async () => {
    await begin('maya.private@outlook.example', true);
    await allow('maya.private@outlook.example');
    expect((await set({ text: 'Away' })).body).toMatchObject({ two: false, away: { text: 'Away', outside: null } });
    expect((await set({ text: ' ', outside: 'Away' })).body.error.code).toBe('no-text');
    expect([wordsIn(box.replies.internalReplyMessage), wordsIn(box.replies.externalReplyMessage)]).toEqual(['Away', 'Away']);
    // Outlook has written only the one that goes out.
    Object.assign(box.replies, { internalReplyMessage: '', externalReplyMessage: 'Back soon' });
    expect((await read()).away).toMatchObject({ text: 'Back soon', outside: null });
    Object.assign(box.replies, { internalReplyMessage: 'From long ago', externalReplyMessage: 'Back soon' });
    expect((await read()).away).toMatchObject({ text: 'Back soon', outside: null });
  });
});
