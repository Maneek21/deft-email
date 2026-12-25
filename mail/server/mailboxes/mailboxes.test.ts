/** Connecting a mailbox with its password, through the whole server, against small mail servers. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { fakeImap } from '../providers/imap/test/fake-imap.ts';
import { fakeSmtp, type FakeSmtp } from '../providers/imap/test/fake-smtp.ts';
import { HOST, testNet } from '../providers/imap/test/rig.ts';
import { mime } from '../providers/imap/test/other.ts';

let one: Rig, maya: Page, imap: Awaited<ReturnType<typeof fakeImap>>, smtp: FakeSmtp;
beforeAll(async () => { imap = await fakeImap(); smtp = await fakeSmtp(); one = await rig({ config: { net: testNet() } }); maya = await one.signIn('u_maya'); });
afterAll(async () => { await one.stop(); await imap.close(); await smtp.close(); });
const connect = (more: object = {}) => maya.ask('connect', { in: { kind: 'password', email: 'maya@home.example', password: 'abcd efgh', servers: { imap: { host: HOST, port: imap.port, tls: 'tls' }, smtp: { host: HOST, port: smtp.port, tls: 'tls' } }, ...more } });

test('a password that does not work is said at once, and nothing is kept', async () => {
  imap.login = 'NO [AUTHENTICATIONFAILED] Invalid credentials';
  smtp.plan.auth = '535 5.7.8 no';
  const { status, body } = await connect();
  expect([status, body.error.code]).toEqual([400, 'signed-out']);
  expect(body.error).toMatchObject({ text: expect.stringContaining('did not accept'), fix: expect.stringMatching(/\w/) });
  expect((await maya.ask('me')).body.mailboxes).toEqual([]);
  imap.login = null; delete smtp.plan.auth;
});

test('a mailbox comes in, the page is told, and its password never comes out', async () => {
  for (let i = 0; i < 3; i++) imap.add(mime(`in-${i}`), { labels: ['\\Inbox'] });
  const events = await maya.listen(one.deps.events.newest()), { status, body } = await connect({ name: 'Home' });
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body.mailbox).toMatchObject({ kind: 'imap', name: 'Home', email: 'maya@home.example', mine: true, shared: false, sendAs: [{ email: 'maya@home.example', from: 'provider' }] });
  expect((await events.next())!.event).toMatchObject({ is: 'mailbox', mailbox: { id: body.mailbox.id } });
  await until(async () => (await maya.ask('threads', { in: { where: 'inbox' } })).body.total === 3, 'the mail did not come in');
  expect(JSON.stringify([body, (await maya.ask('me')).body])).not.toContain('abcd');
  // Somebody else has nothing of it.
  expect((await (await one.signIn('u_hanne')).ask('me')).body.mailboxes).toEqual([]);
  expect((await connect()).body.error.code).toBe('have-it');
  await events.stop();
});

test('the largest mail the server takes is known from the start, and each person hears what they may do', async () => {
  smtp.plan.size = 12 * 1024 * 1024;
  const { body } = await connect({ email: 'size@home.example' });
  expect(body.mailbox).toMatchObject({ largest: 12 * 1024 * 1024, cannotSend: null, may: 'manage' });
  delete smtp.plan.size;
  const jonas = await one.signIn('u_jonas'), { id } = body.mailbox, seen = async () => (await jonas.ask('me')).body.mailboxes.find((it: { id: string }) => it.id === id);
  for (const may of ['read', 'sort', 'reply', 'manage'] as const) { one.share(id, 'u_jonas', may); expect((await seen()).may).toBe(may); }
  // Who may manage it sees who is blocked, and takes somebody off.
  const block = async (email: string, on: boolean) => (await jonas.ask('block', { params: { id }, in: { email, on } })).body.blocked, list = () => jonas.ask('blocked', { params: { id } });
  await block('Loud@shop.example', true);
  one.clock.ahead += 1000;
  expect(await block('spam@shop.example', true)).toEqual(['spam@shop.example', 'loud@shop.example']);
  expect(await block('loud@SHOP.example', false)).toEqual(['spam@shop.example']);
  expect((await list()).body).toEqual({ blocked: ['spam@shop.example'] });
  one.share(id, 'u_jonas', 'reply');
  expect((await list()).status).toBe(404);
  one.store.db.prepare('DELETE FROM mailboxes WHERE id = ?').run(id);
});

test('a server in a private network is refused in words, except when the owner of this server allows it', async () => {
  const { status, body } = await connect({ email: 'other@home.example', servers: { imap: { host: 'inside.example', port: imap.port, tls: 'tls' }, smtp: { host: 'inside.example', port: smtp.port, tls: 'tls' } } });
  expect([status, body.error.code]).toEqual([400, 'private-host']);
});

const box = async () => (await maya.ask('me')).body.mailboxes.find((one_: { email: string }) => one_.email === 'maya@home.example');
test('a new password for the same mailbox keeps everything, and asks for no servers again', async () => {
  const { id } = await box(), rows = async () => (await maya.ask('threads', { in: { where: 'inbox', mailbox: id } })).body.threads.map((row: { id: string }) => row.id).sort(), before = await rows();
  await maya.ask('changeMailbox', { params: { id }, in: { name: 'Home sweet home', signature: 'Maya' } });
  await maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: before[0], seen: one.store.mail(id).row(before[0])!.version }], do: 'snooze', until: Date.now() + 86_400_000 } });
  imap.login = 'NO [AUTHENTICATIONFAILED] Invalid credentials';
  imap.cutAll();
  one.deps.inside.emit('check', id);
  await until(async () => (await box()).health.state === 'signed-out', 'it did not say that it is signed out');
  expect((await box()).health).toMatchObject({ text: expect.stringMatching(/\w/), fix: expect.stringMatching(/\w/) });
  const again = (more: object = {}) => maya.ask('reconnect', { params: { id }, in: { kind: 'password', email: 'maya@home.example', password: 'new one', ...more } });
  expect((await again()).body.error).toMatchObject({ code: 'signed-out', fix: expect.stringMatching(/\w/) });
  expect((await again({ email: 'somebody@else.example' })).body.error).toEqual({ code: 'another-mailbox', text: 'This is the mailbox of maya@home.example, not of somebody@else.example.', fix: 'Sign in as maya@home.example, or connect the other one as a new mailbox.' });
  imap.login = null;
  imap.add(mime('meanwhile'), { labels: ['\\Inbox'] });
  const { status, body } = await again();
  expect([status, body.mailbox.id, body.mailbox.name, body.mailbox.signature]).toEqual([200, id, 'Home sweet home', 'Maya']);
  await until(async () => (await rows()).length === 3 && (await box()).health.state === 'live', 'it did not go on');
  expect((await maya.ask('threads', { in: { where: 'snoozed', mailbox: id } })).body.threads.map((row: { id: string }) => row.id)).toEqual([before[0]]);
  expect(JSON.stringify(body)).not.toContain('new one');
});

test('what is known about an address is said before anything is typed, and only ways that work here are offered', async () => {
  const guess = async (email: string) => (await maya.ask('guess', { in: { email } })), at = (domain: string) => `${'x'.repeat(3)}@${domain}`;
  expect((await guess(at('gmail.com'))).body).toMatchObject({ provider: 'Gmail', way: 'password', servers: { imap: { host: 'imap.gmail.com', port: 993, tls: 'tls' }, smtp: { host: 'smtp.gmail.com', port: 465, tls: 'tls' } }, steps: expect.arrayContaining([expect.objectContaining({ url: expect.stringContaining('https://') })]) });
  expect((await guess(at('outlook.com'))).body).toMatchObject({ way: 'microsoft', steps: [{ text: expect.stringContaining('Ask the person who runs this server') }] });
  expect((await guess('not an address')).body.error).toMatchObject({ code: 'bad-address', fix: 'Write it like ana@studio.example.' });
  expect((await maya.ask('connect', { in: { kind: 'google', browser: maya.browser } })).body.error).toMatchObject({ code: 'not-built', fix: expect.stringContaining('app password') });
});

test('addresses to send from are added by hand where the provider has no list, and count as ours from then on', async () => {
  const made = one.connect('u_maya', 'maya@one.example', { style: 'folders' }), { id } = made, add = (email: string, name = 'Maya') => maya.ask('addSendAs', { params: { id }, in: { address: { name, email } } });
  made.box.deliver({ subject: 'To myself', from: { name: 'Maya', email: 'old@maya.example' }, text: 'Can you read this?' });
  await one.live(id);
  expect(one.store.mail(id).list({ list: 'inbox', limit: 1 })[0]).toMatchObject({ group: 'needs', people: [{ me: false }] });
  expect((await add('Old@Maya.example')).body.sendAs).toEqual([{ name: 'Maya Lindqvist', email: 'maya@one.example', from: 'provider' }, { name: 'Maya', email: 'Old@Maya.example', from: 'person' }]);
  expect(one.store.mail(id).list({ list: 'inbox', limit: 1 })[0]).toMatchObject({ group: 'waiting', people: [{ me: true }] });
  expect([(await add('old@maya.example')).body.error.code, (await add('nonsense')).body.error.code]).toEqual(['have-it', 'bad-address']);
  const drop = (email: string) => maya.ask('dropSendAs', { params: { id, email } });
  expect((await drop('maya@one.example')).body.error.code).toBe('provider-decides');
  expect((await drop('old@maya.example')).body.sendAs.length).toBe(1);
  expect(one.store.mail(id).list({ list: 'inbox', limit: 1 })[0]).toMatchObject({ group: 'needs', people: [{ me: false }] });
  // Once more changes nothing.
  expect((await drop('old@maya.example')).body.sendAs.length).toBe(1);
  const listed = one.connect('u_maya', 'maya@two.example', { sendAs: [{ name: 'Maya', email: 'maya@two.example' }, { name: 'Studio', email: 'hello@two.example' }] });
  await one.live(listed.id);
  expect((await maya.ask('addSendAs', { params: { id: listed.id }, in: { address: { name: '', email: 'new@two.example' } } })).body.error.code).toBe('provider-decides');
});

test.each(['labels', 'folders'] as const)('%s are made, renamed, coloured and deleted at the provider and here', async (style) => {
  const made = one.connect('u_maya', `maya@${style}.example`, { style }), { id, box: there } = made, names = () => there.options.labels.map((label) => label.name);
  there.deliver({ subject: 'Inside' });
  await one.live(id);
  const events = await maya.listen(one.deps.events.newest()), make = async (name: string, color: string | null = null) => (await maya.ask('makeLabel', { params: { id }, in: { name, color } })).body;
  const plans = await make('  Plans '), again = await make('plans');
  expect(plans).toMatchObject({ mailbox: id, kind: style === 'labels' ? 'label' : 'folder', name: 'Plans', color: null, unread: 0 });
  expect([again.id, names()]).toEqual([plans.id, ['Plans']]);
  expect((await events.next())!.event).toMatchObject({ is: 'labels', mailbox: id, labels: [{ name: 'Plans' }] });
  await events.stop();
  const change = async (what: object) => (await maya.ask('changeLabel', { params: { id: plans.id }, in: what })).body;
  expect(await change({ color: '#00aa88' })).toMatchObject({ id: plans.id, color: '#00aa88' });
  expect(await change({ name: 'Plans 2027' })).toMatchObject({ name: 'Plans 2027', color: '#00aa88' });
  await make('Other');
  expect((await change({ name: 'other' })).error).toEqual({ code: 'taken', text: `There is a ${style === 'labels' ? 'label' : 'folder'} with this name already.`, fix: 'Choose another name.' });
  expect(names()).toEqual(['Plans 2027', 'Other']);
  const [row] = one.store.mail(id).list({ list: 'inbox', limit: 1 });
  await maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: row!.id, seen: row!.version }], do: 'label', label: plans.id, on: true } });
  await until(() => there.mails()[0]!.labels.length === 1);
  expect((await maya.ask('me')).body.labels.find((label: { id: string }) => label.id === plans.id)).toMatchObject({ unread: 1 });
  const dropped = await maya.ask('dropLabel', { params: { id: plans.id } });
  if (style === 'folders') expect([dropped.status, dropped.body.error]).toEqual([409, { code: 'not-empty', text: 'There are 1 mails in this folder.', fix: 'Move the mail somewhere else first.' }]);
  else {
    expect(dropped.body).toEqual({ ok: true });
    expect([names(), one.store.mail(id).row(row!.id)!.labels, one.store.labels(id).map((label) => label.name)]).toEqual([['Other'], [], ['Other']]);
    await until(() => there.mails()[0]!.labels.length === 0);
  }
  expect((await maya.ask('dropLabel', { params: { id: `${id}.lnowhere` } })).status).toBe(404);
});

test('a label that is made in another program is noticed when mail comes with it', async () => {
  const { id, box: there } = one.connect('u_maya', 'maya@elsewhere.example', { style: 'labels' });
  await one.live(id);
  there.options.labels.push({ ref: 'new', name: 'Made elsewhere', color: null });
  there.deliver({ subject: 'With it', labels: ['new'] });
  await until(() => one.store.labels(id).some((label) => label.name === 'Made elsewhere' && label.unread === 1));
});

test('a mailbox is not removed while mail is on its way, and then everybody who could open it is told', async () => {
  const { id, box: there } = one.connect('u_maya', 'maya@gone.example');
  there.deliver({ subject: 'Stays at the provider' });
  await one.live(id);
  const jonas = await one.signIn('u_jonas');
  one.share(id, 'u_jonas', 'read');
  const draft = await maya.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox: id, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject: 'Later', html: '<p>Hi</p>', from: 'maya@gone.example' } });
  const sent = await maya.ask('send', { params: { id: draft.body.id }, in: { revision: draft.body.revision, key: crypto.randomUUID(), at: Date.now() + 86_400_000 } });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  expect((await maya.ask('removeMailbox', { params: { id } })).body.error).toEqual({ code: 'on-its-way', text: 'A mail is still on its way out of this mailbox.', fix: 'Wait until it has gone, or take it back.' });
  await maya.ask('takeBack', { params: { id: sent.body.id } });
  const heard = await Promise.all([maya, jonas].map((page) => page.listen(one.deps.events.newest())));
  expect((await jonas.ask('removeMailbox', { params: { id } })).status).toBe(404);
  expect((await maya.ask('removeMailbox', { params: { id } })).body).toEqual({ ok: true });
  for (const events of heard) { expect((await events.next())!.event).toEqual({ is: 'mailbox-gone', id }); await events.stop(); }
  expect([(await maya.ask('me')).body.mailboxes.some((one_: { id: string }) => one_.id === id), there.mails().length]).toEqual([false, 1]);
  expect(existsSync(join(one.config.data, 'mailboxes', `${id}.db`))).toBe(false);
});

test('a folder that is renamed takes the folders in it along, with their colours', async () => {
  const { id, box: there } = one.connect('u_maya', 'maya@nested.example', { style: 'folders', labels: ['Work', 'Work/Plans', 'Workshop'].map((name) => ({ ref: name, name, color: null })) });
  // As on a real server, where the name is the address.
  const open = there.open.bind(there);
  there.open = () => ({ ...open(), renameLabel: async (ref, name) => { for (const label of there.options.labels) if (label.ref === ref || label.ref.startsWith(`${ref}/`)) { label.ref = name + label.ref.slice(ref.length); label.name = label.ref; } return { ref: name, name }; } });
  await one.live(id);
  const named = (name: string) => one.store.labels(id).find((label) => label.name === name)!;
  for (const [name, color] of [['Work', '#111111'], ['Work/Plans', '#222222'], ['Workshop', '#333333']]) await maya.ask('changeLabel', { params: { id: named(name!).id }, in: { color } });
  expect((await maya.ask('changeLabel', { params: { id: named('Work').id }, in: { name: 'Jobs' } })).body).toMatchObject({ name: 'Jobs', color: '#111111' });
  expect(one.store.labels(id).map((label) => [label.name, label.color])).toEqual([['Jobs', '#111111'], ['Jobs/Plans', '#222222'], ['Workshop', '#333333']]);
});
