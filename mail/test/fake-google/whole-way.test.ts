/** One whole way with a mailbox at Google: connected, filled, read, starred, archived, answered, sent, searched, signed out at Google and in again, and changed to an app password and back. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { hurry } from '../../server/providers/gmail/test/world.ts';
import { decimal } from '../../server/providers/gmail/mails.ts';
import { fakeImap, type FakeImap, type Letter } from '../../server/providers/imap/test/fake-imap.ts';
import { fakeSmtp, type FakeSmtp } from '../../server/providers/imap/test/fake-smtp.ts';
import { testNet } from '../../server/providers/imap/test/rig.ts';
import { QUIET } from '../../server/send/copies.ts';
import { PAUSE } from '../../server/sync/keep.ts';
import { rig, until, type Page, type Rig } from '../help/server.ts';
import { startFakeGoogle, type FakeGoogle, type GoogleMailbox } from './index.ts';

const EMAIL = 'maya@studio.example', INES = 'ines@northwind.example', MINUTE = 60_000;
let one: Rig, google: FakeGoogle, box: GoogleMailbox, maya: Page, imap: FakeImap | undefined, smtp: FakeSmtp | undefined;
beforeEach(async () => {
  PAUSE.ms = 20; QUIET.ms = 30;
  hurry(EMAIL);
  google = await startFakeGoogle();
  google.behaviour.counts = false;
  box = google.account(EMAIL, 'Maya Lindqvist', ['Suppliers', 'Money']);
  // Every name leads to this machine, where both ways into the same mailbox are made up. By its name we know that the server is Gmail's.
  one = await rig({ config: { google: google.config, net: { ...testNet(), lookup: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivate: ['smtp.gmail.com'] } } });
  maya = await one.signIn('u_maya');
});
afterEach(async () => { await one.stop(); await google.stop(); await imap?.close(); await smtp?.close(); imap = smtp = undefined; });

const ask = async (...it: Parameters<Page['ask']>) => { const { status, body } = await maya.ask(...it); expect(status, JSON.stringify(body)).toBe(200); return body; };
const signIn = async (id?: string) => {
  const given = { kind: 'google', browser: maya.browser }, { goTo } = id ? await ask('reconnect', { params: { id }, in: given }) : await ask('connect', { in: given }), back = await google.agree(goTo, EMAIL);
  return (await ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: maya.browser } })).mailbox;
};
const list = async (where: string, more = {}) => (await ask('threads', { in: { where, ...more } })).threads as { id: string; subject: string; version: number; labels: string[]; starred: boolean }[];
const by = async (where: string, subject: string) => (await list(where)).find((row) => row.subject === subject);
const act = async (where: string, subject: string, what: object) => { const row = (await by(where, subject))!; expect(row, `${subject} in ${where}`).toBeDefined(); await ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row.id, seen: row.version }], ...what } }); return row.id; };
const there = (subject: string) => box.mails().find((mail) => Buffer.from(mail.raw).toString('latin1').includes(`Subject: ${subject}\r\n`))!;
const live = (id: string) => until(() => one.store.mailbox(id)!.health.state === 'live' && one.store.mail(id).state<{ over: boolean }>('fill')?.over, 'it did not fill');

test('connected, filled, read, starred, archived, labelled, answered, searched, signed out and in again', async () => {
  for (let i = 0; i < 120; i++) box.deliver({ subject: `Letter ${i}`, at: Date.now() - (i + 10) * MINUTE });
  box.deliver({ subject: 'Which paper?', messageId: 'paper@northwind.example', text: 'The grey one or the white one?', at: Date.now() - MINUTE });
  const { id } = await signIn();
  await live(id);
  expect((await ask('threads', { in: { where: 'inbox' } })).total).toBe(121);

  const paper = await act('inbox', 'Which paper?', { do: 'star', star: true });
  await act('inbox', 'Which paper?', { do: 'read', read: true });
  await act('inbox', 'Letter 3', { do: 'move', to: 'archive' });
  await act('inbox', 'Letter 4', { do: 'move', to: 'bin' });
  await act('inbox', 'Letter 5', { do: 'label', label: one.store.labels(id).find((label) => label.name === 'Money')!.id, on: true });
  await until(() => there('Which paper?').starred && !there('Which paper?').unread && there('Letter 3').place === 'archive' && there('Letter 4').place === 'bin' && there('Letter 5').labels.length === 1, 'Google did not hear it');

  const [message] = (await ask('thread', { params: { id: paper } })).messages, draft = await ask('newDraft', { in: { mode: 'reply', mailbox: id, thread: paper, answers: message.id, key: crypto.randomUUID(), html: '<p>The grey one.</p>' } });
  await until(() => box.drafts.size === 1, 'no copy of the draft came to Google');
  await ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID() } });
  one.clock.ahead += MINUTE;
  one.deps.inside.emit('outgoing', id);
  await until(() => box.went.length === 1, 'the answer did not go');
  expect(box.went[0]).toMatchObject({ to: [INES] });
  await until(async () => { const { messages } = await ask('thread', { params: { id: paper } }); return messages.length === 2 && messages[1].outgoing.state === 'accepted' && one.store.mail(id).message(messages[1].id)?.place === 'sent'; }, 'its copy did not come into the thread');
  expect(there('Re: Which paper?').threadRef).toBe(there('Which paper?').threadRef);
  await until(() => box.drafts.size === 0, 'the copy of the draft is still at Google');

  expect((await ask('search', { in: { q: 'grey white' } })).hits.map((hit: { thread: { id: string } }) => hit.thread.id)).toEqual([paper]);

  // The person takes the permission away at Google.
  google.takeAway(EMAIL);
  await ask('checkNow', { params: { id } });
  await until(() => one.store.mailbox(id)!.health.state === 'signed-out', 'it did not notice');
  await act('inbox', 'Letter 7', { do: 'move', to: 'archive' });
  box.deliver({ subject: 'While you were away' });
  expect((await signIn(id)).id).toBe(id);
  await until(async () => there('Letter 7').place === 'archive' && await by('inbox', 'While you were away'), 'it did not go on');
  expect(box.went).toHaveLength(1);
});

test('a lost answer is unsure for a moment, and what lies in Sent says that it went, also under a Message-ID of Google’s own', async () => {
  google.behaviour.ownMessageIds = true;
  google.behaviour.loseSendAnswer = true;
  const { id } = await signIn();
  await live(id);
  const draft = await ask('newDraft', { in: { mode: 'new', mailbox: id, key: crypto.randomUUID(), subject: 'Once', to: [{ name: '', email: INES }], html: '<p>Hello</p>' } });
  await ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID() } });
  one.clock.ahead += MINUTE;
  one.deps.inside.emit('outgoing', id);
  await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE state = 'accepted'").get(), 'it stayed unsure');
  await new Promise((done) => setTimeout(done, 300));
  expect(box.went).toHaveLength(1);
});

/** The same mail in the other way in: Gmail over IMAP, with the ids that Google has for it. */
const LABELS: Record<string, string> = { INBOX: '\\Inbox', SENT: '\\Sent', IMPORTANT: '\\Important' };
async function overImap(): Promise<Map<string, Letter>> {
  imap = await fakeImap(['Suppliers', 'Money']); smtp = await fakeSmtp();
  const letters = new Map<string, Letter>(), name = (id: string) => box.labels.find((label) => label.id === id)?.name;
  for (const mail of box.mails().reverse()) {
    const letter = imap.add(Buffer.from(mail.raw), { at: new Date(mail.at), thread: decimal(mail.threadRef), area: mail.place === 'spam' ? 'spam' : mail.place === 'bin' ? 'bin' : 'all', flags: [...(mail.unread ? [] : ['\\Seen']), ...(mail.starred ? ['\\Flagged'] : [])], labels: mail.all.flatMap((label) => LABELS[label] ?? name(label) ?? []) });
    letter.id = decimal(mail.ref);
    letters.set(mail.ref, letter);
  }
  return letters;
}
const servers = () => ({ imap: { host: 'smtp.gmail.com', port: imap!.port, tls: 'tls' }, smtp: { host: 'smtp.gmail.com', port: smtp!.port, tls: 'tls' } });
const byPassword = { kind: 'password', email: EMAIL, password: 'abcd efgh ijkl mnop' };
/** Everything that is here, with what hangs on it. */
const picture = (id: string) => {
  const file = one.store.mail(id), all = (sql: string) => one.store.db.prepare(sql).all();
  return {
    mails: file.refs().map((ref) => { const mail = file.byRef(ref)!; return [mail.messageId, mail.id, mail.thread, mail.place, mail.unread, mail.starred, mail.whole, mail.labels.map((label) => file.labels().find((it) => it.id === label)?.name).sort()]; }).sort(),
    snoozes: all('SELECT message, until FROM snoozes'), groups: all('SELECT thread, grp FROM groups'), notes: all('SELECT thread, text FROM notes'), links: all('SELECT thread, title FROM links'), drafts: all('SELECT id, thread, answers FROM drafts'),
  };
};

test('from an app password to Google and back: nothing is fetched twice, and everything that hangs on a mail stays', async () => {
  const money = box.labels[1]!.id, at = Date.now();
  for (let i = 0; i < 40; i++) box.deliver({ subject: `Letter ${i}`, messageId: `m${i}`, at: at - (i + 1) * MINUTE, place: i % 9 === 8 ? 'bin' : i % 7 === 6 ? 'spam' : i % 5 === 4 ? 'archive' : 'inbox', unread: i % 2 === 0, starred: i % 11 === 0, labels: i % 6 === 0 ? [money] : [] });
  box.deliver({ subject: 'Re: Letter 1', messageId: 'answer', answers: ['m1'], place: 'sent', at });
  box.copy(there('Letter 2').ref);
  await overImap();
  const { mailbox: { id } } = await ask('connect', { in: { ...byPassword, servers: servers() } });
  await live(id);
  expect(one.store.mailbox(id)!.kind).toBe('imap');
  const snoozed = await act('inbox', 'Letter 0', { do: 'snooze', until: Date.now() + 86_400_000 }), noted = (await by('inbox', 'Letter 1'))!.id;
  await act('inbox', 'Letter 3', { do: 'group', group: 'needs' });
  await ask('addNote', { params: { id: noted }, in: { key: crypto.randomUUID(), text: 'Ask Jonas', mentions: [] } });
  await ask('changeLabel', { params: { id: one.store.labels(id).find((label) => label.name === 'Money')!.id }, in: { color: '#3b7a57' } });
  await ask('newDraft', { in: { mode: 'reply', mailbox: id, thread: noted, answers: (await ask('thread', { params: { id: noted } })).messages[0].id, key: crypto.randomUUID(), html: '<p>Not finished</p>' } });
  await until(() => one.store.db.prepare('SELECT mark FROM draft_copies').pluck().get(), 'no copy of the draft over IMAP');
  // The same copy, as the API shows it.
  const copied = imap!.letters.find((letter) => letter.labels.has('\\Draft'))!, draft = box.newDraft(copied.raw, Date.now());
  const before = picture(id);
  expect(before.mails).toHaveLength(42);

  // A label is put on that the old way in never hears of: Google has to hear it by the name it has there.
  imap!.script = ({ name, cut }) => { if (name !== 'UID STORE') return false; cut(); return true; };
  await act('archive', 'Letter 4', { do: 'label', label: one.store.labels(id).find((label) => label.name === 'Money')!.id, on: true });
  const raws = () => box.calls.filter((call) => call.units === 60).length, fetched = raws();
  expect(await signIn(id)).toMatchObject({ id, kind: 'gmail', email: EMAIL });
  await until(() => there('Letter 4').labels.includes(money), 'what waited was not told to Google');
  await until(() => one.store.mail(id).state('compared') === one.store.mail(id).state('compare') && one.store.mailbox(id)!.health.state === 'live', 'it was not compared');
  // The copy of the draft is looked at. No mail is fetched.
  expect(raws() - fetched).toBeLessThanOrEqual(1);
  const now = picture(id);
  expect(now.mails.filter((mail) => mail[0] !== 'm4')).toEqual(before.mails.filter((mail) => mail[0] !== 'm4'));
  expect({ ...now, mails: [] }).toEqual({ ...before, mails: [] });
  expect(one.store.mail(id).refs().sort()).toEqual(box.mails().map((mail) => mail.ref).sort());
  expect(one.store.labels(id).find((label) => label.name === 'Money')!.color).toBe('#3b7a57');
  expect(box.drafts.size).toBe(1);
  await until(() => (one.store.db.prepare('SELECT ref FROM draft_copies').pluck().get() as string | null)?.includes(draft), 'the copy of the draft was not found');

  // New mail goes into the thread it belongs to, and what a person does is told to Google.
  box.deliver({ subject: 'Re: Letter 1', messageId: 'third', threadId: there('Letter 1').threadRef, text: 'No name of an older mail in it', answers: [] });
  await ask('checkNow', { params: { id } });
  await until(async () => (await ask('thread', { params: { id: noted } })).messages.length === 3, 'the answer began a thread of its own');
  await act('snoozed', 'Letter 0', { do: 'move', to: 'inbox' });

  // And back. The permission is given back to Google.
  await imap!.close(); await smtp!.close();
  await overImap();
  const again = picture(id), heard = imap!.heard.length;
  expect((await ask('reconnect', { params: { id }, in: { ...byPassword, servers: servers() } })).mailbox).toMatchObject({ id, kind: 'imap' });
  await until(() => one.store.mail(id).state('compared') === one.store.mail(id).state('compare') && one.store.mailbox(id)!.health.state === 'live', 'it was not compared');
  expect(imap!.heard.slice(heard).filter((line) => /FETCH .*BODY(\.PEEK)?\[\]/.test(line))).toEqual([]);
  expect(picture(id).mails).toEqual(again.mails);
  await until(() => !google.letsIn(EMAIL), 'the permission was not given back');
  expect((await list('inbox')).some((row) => row.id === snoozed)).toBe(true);
});

test('when the old password does not work any more, every mail is found again by what is in it', async () => {
  for (let i = 0; i < 12; i++) box.deliver({ subject: `Letter ${i}`, messageId: `m${i}`, at: Date.now() - (i + 1) * MINUTE });
  await overImap();
  const { mailbox: { id } } = await ask('connect', { in: { ...byPassword, servers: servers() } });
  await live(id);
  await act('inbox', 'Letter 0', { do: 'snooze', until: Date.now() + 86_400_000 });
  await ask('addNote', { params: { id: (await by('inbox', 'Letter 1'))!.id }, in: { key: crypto.randomUUID(), text: 'Ask Jonas', mentions: [] } });
  await until(() => !one.store.db.prepare('SELECT 1 FROM wishes').get(), 'not everything was told');
  const before = picture(id);
  imap!.login = 'NO [AUTHENTICATIONFAILED] Invalid credentials'; imap!.cutAll();
  await signIn(id);
  await until(() => one.store.mail(id).state('compared') === one.store.mail(id).state('compare') && one.store.mailbox(id)!.health.state === 'live', 'it was not compared');
  expect(picture(id)).toEqual(before);
  expect(one.store.mail(id).refs().sort()).toEqual(box.mails().map((mail) => mail.ref).sort());
});

test('a mailbox that is not at Gmail does not change to Google', async () => {
  const made = one.connect('u_maya', 'maya@home.example');
  expect(await maya.ask('reconnect', { params: { id: made.id }, in: { kind: 'google', browser: maya.browser } })).toMatchObject({ status: 409, body: { error: { code: 'other-way' } } });
});
