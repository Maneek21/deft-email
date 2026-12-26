/** Connecting a mailbox with its password, through the whole server, against small mail servers. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { rig, until, type Page, type Rig } from '../../test/help/server.ts';
import { fakeImap } from '../providers/imap/test/fake-imap.ts';
import { fakeSmtp, type FakeSmtp } from '../providers/imap/test/fake-smtp.ts';
import { HOST, testNet } from '../providers/imap/test/rig.ts';
import { mime } from '../providers/imap/test/other.ts';

let one: Rig, maya: Page, imap: Awaited<ReturnType<typeof fakeImap>>, smtp: FakeSmtp;
beforeAll(async () => { imap = await fakeImap(); smtp = await fakeSmtp(); one = await rig({ config: { net: { ...testNet(), lookup: async (host) => (host === 'smtp.gmail.com' ? [{ address: '127.0.0.1', family: 4 }] : testNet().lookup!(host)), allowPrivate: [HOST, 'smtp.gmail.com'] } } }); maya = await one.signIn('u_maya'); });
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

test('signing in again on the same servers keeps the names for reading and for sending, and what is known of the servers', async () => {
  const jonas = await one.signIn('u_jonas'), { id } = (await jonas.ask('connect', { in: { kind: 'password', email: 'jonas@home.example', password: 'x', servers: { imap: { host: HOST, port: imap.port, tls: 'tls' }, smtp: { host: HOST, port: smtp.port, tls: 'tls' } } } })).body.mailbox;
  const kept = () => one.store.signIn(id) as { user: string; smtpUser: string; password: string; filesSent: string }, servers = (more: object = {}) => ({ imap: { host: HOST.toUpperCase(), port: imap.port, tls: 'tls' }, smtp: { host: HOST, port: smtp.port, tls: 'tls' }, ...more });
  // As it is found from an address whose company names two different ones.
  one.store.keepSignIn(id, { ...kept(), user: 'jonas', smtpUser: 'jonas-out', filesSent: 'yes' });
  const again = async (more: object = {}) => { smtp.heard.length = 0; expect((await jonas.ask('reconnect', { params: { id }, in: { kind: 'password', email: 'jonas@home.example', password: 'newer one', ...more } })).status).toBe(200); return { ...kept(), said: smtp.heard.filter((line) => line.startsWith('AUTH PLAIN')).map((line) => Buffer.from(line.split(' ')[2]!, 'base64').toString().split('\0')[1]) }; };
  expect(await again()).toMatchObject({ user: 'jonas', smtpUser: 'jonas-out', said: expect.arrayContaining(['jonas-out']), password: 'newer one', filesSent: 'yes' });
  // The same servers, typed once more.
  expect(await again({ servers: servers() })).toMatchObject({ user: 'jonas', smtpUser: 'jonas-out', said: expect.arrayContaining(['jonas-out']), filesSent: 'yes' });
  // From before there were two names there is only one, and it was used for both.
  one.store.keepSignIn(id, { ...kept(), smtpUser: undefined });
  expect(await again()).toMatchObject({ user: 'jonas', smtpUser: 'jonas', said: expect.arrayContaining(['jonas']) });
  // A name that is typed is meant for both.
  expect(await again({ servers: servers({ user: 'j.jonas' }) })).toMatchObject({ user: 'j.jonas', smtpUser: 'j.jonas', said: expect.arrayContaining(['j.jonas']), filesSent: 'yes' });
  // Of another server nothing is known.
  expect(await again({ servers: servers({ smtp: { host: 'smtp.gmail.com', port: smtp.port, tls: 'tls' } }) })).toMatchObject({ user: 'jonas@home.example', smtpUser: 'jonas@home.example', filesSent: 'maybe' });
  one.store.db.prepare('DELETE FROM mailboxes WHERE id = ?').run(id);
});

test('at Gmail the user name is the address of the mailbox, at the first sign-in and at every new one. Nothing is asked of the server for another one', async () => {
  const jonas = await one.signIn('u_jonas'), email = 'jonas@company.example', at = (host: string, user?: string) => ({ imap: { host, port: imap.port, tls: 'tls' }, smtp: { host, port: smtp.port, tls: 'tls' }, ...(user === undefined ? {} : { user }) }), given = (servers: object) => ({ kind: 'password', email, password: 'abcd efgh', servers });
  /** Other mailboxes sign in here too, so it is asked who did. */
  const heard = [imap, smtp].map((server) => server.heard.length), signedIn = (user: string) => [imap, smtp].map((server, i) => server.heard.slice(heard[i]).some((line) => line.split(/[\s"]+/).some((word) => word === user || Buffer.from(word, 'base64').toString().split('\0')[1] === user))), no = { code: 'another-mailbox', text: `At Gmail the user name is the address of the mailbox, here ${email}, and not somebody@company.example.`, fix: `Leave the user name out, or type ${email} there.` };
  expect(await jonas.ask('connect', { in: given(at('smtp.gmail.com', 'somebody@company.example')) })).toMatchObject({ status: 409, body: { error: no } });
  expect([signedIn('somebody@company.example'), (await jonas.ask('me')).body.mailboxes]).toEqual([[false, false], []]);
  const { status, body } = await jonas.ask('connect', { in: given(at('smtp.gmail.com', 'Jonas@Company.example')) }), { id } = body.mailbox;
  expect(status).toBe(200);
  expect(await jonas.ask('reconnect', { params: { id }, in: given(at('smtp.gmail.com', 'somebody@company.example')) })).toMatchObject({ status: 409, body: { error: no } });
  // A name from before does not stay either.
  one.store.keepSignIn(id, { ...one.store.signIn(id) as object, user: 'somebody@company.example', smtpUser: 'somebody@company.example' });
  expect((await jonas.ask('reconnect', { params: { id }, in: { kind: 'password', email, password: 'abcd efgh' } })).status).toBe(200);
  expect(one.store.signIn(id)).toMatchObject({ user: email, smtpUser: email });
  // Any other server may have names of its own.
  expect((await jonas.ask('reconnect', { params: { id }, in: given(at(HOST, 'somebody')) })).status).toBe(200);
  expect([signedIn('somebody'), signedIn('somebody@company.example')]).toEqual([[true, true], [false, false]]);
  one.store.db.prepare('DELETE FROM mailboxes WHERE id = ?').run(id);
});

test('what is known about an address is said before anything is typed, and only ways that work here are offered', async () => {
  const guess = async (email: string) => (await maya.ask('guess', { in: { email } })), at = (domain: string) => `${'x'.repeat(3)}@${domain}`;
  expect((await guess(at('gmail.com'))).body).toMatchObject({ provider: 'Gmail', way: 'password', servers: { imap: { host: 'imap.gmail.com', port: 993, tls: 'tls' }, smtp: { host: 'smtp.gmail.com', port: 465, tls: 'tls' } }, steps: expect.arrayContaining([expect.objectContaining({ url: expect.stringContaining('https://') })]) });
  expect((await guess(at('outlook.com'))).body).toMatchObject({ way: 'microsoft', steps: [{ text: expect.stringContaining('That app is missing here.') }, { text: expect.stringContaining('You can add it.'), url: expect.stringMatching(/microsoft\.md$/) }] });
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
  expect((await maya.ask('removeMailbox', { params: { id }, in: { sure: 'yes' } })).body).toEqual({ ok: true });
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

describe('what still waits for a folder', () => {
  /** Two mails that somebody puts into the folder while the provider does not answer, and one that lies in it. */
  const waiting = async (name: string) => {
    const { id, box: there } = one.connect('u_maya', `maya@${name}.example`, { style: 'folders', labels: ['Work', 'Other'].map((label) => ({ ref: label, name: label, color: null })) });
    const open = there.open.bind(there), gate = { shut: false };
    there.open = () => {
      const real = open();
      return {
        ...real,
        apply: async (refs, change, signal) => { if (gate.shut) throw new Error('No answer'); return real.apply(refs, change, signal); },
        renameLabel: async (ref, to) => { for (const label of there.options.labels) if (label.ref === ref) Object.assign(label, { ref: to, name: to }); for (const mail of there.mails()) if (mail.labels.includes(ref)) mail.labels = [to]; return { ref: to, name: to }; },
      };
    };
    there.deliver({ subject: 'Goes in', messageId: `goes-in@${name}.example` });
    there.deliver({ subject: 'Was put back', messageId: `put-back@${name}.example` });
    await one.live(id);
    const label = one.store.labels(id).find((it) => it.name === 'Work')!, file = () => one.store.mail(id), row = (subject: string) => file().list({ list: 'all', limit: 9 }).find((it) => it.subject === subject)!;
    const act = async (subject: string, what: object) => { const it = row(subject), { status, body } = await maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: it.id, seen: it.version }], ...what } }); expect(status, JSON.stringify(body)).toBe(200); return body; };
    return { id, there, gate, label, row, act, at: (subject: string) => there.mails().find((mail) => Buffer.from(mail.raw).toString().includes(`Subject: ${subject}`))!, wishes: () => one.store.db.prepare('SELECT change FROM wishes WHERE mailbox = ?').pluck().all(id) as string[] };
  };

  test('goes along when it gets another name', async () => {
    const it = await waiting('renamed');
    it.gate.shut = true;
    await it.act('Goes in', { do: 'label', label: it.label.id, on: true });
    expect(it.wishes()).toEqual([expect.stringContaining('"Work"')]);
    const now = (await maya.ask('changeLabel', { params: { id: it.label.id }, in: { name: 'Jobs' } })).body;
    expect([now.name, it.wishes()]).toEqual(['Jobs', [expect.stringContaining('"Jobs"')]]);
    expect(it.row('Goes in').labels).toEqual([now.id]);
    it.gate.shut = false;
    one.deps.inside.emit('check', it.id);
    await until(() => !it.wishes().length);
    await until(() => it.at('Goes in').labels[0] === 'Jobs');
    expect(it.row('Goes in').labels).toEqual([now.id]);
  });
  test('and so does what an undo would bring back', async () => {
    const it = await waiting('undone');
    await it.act('Was put back', { do: 'label', label: it.label.id, on: true });
    await until(() => it.at('Was put back').labels[0] === 'Work');
    const { id } = await it.act('Was put back', { do: 'move', to: 'inbox' });
    await until(() => it.at('Was put back').place === 'inbox');
    const now = (await maya.ask('changeLabel', { params: { id: it.label.id }, in: { name: 'Jobs' } })).body;
    const { body } = await maya.ask('undo', { params: { id } });
    expect(body.threads.map((one_: { ok: boolean }) => one_.ok), JSON.stringify(body)).toEqual([true]);
    await until(() => !it.wishes().length);
    expect([it.at('Was put back').labels, it.row('Was put back').labels]).toEqual([['Jobs'], [now.id]]);
  });
  test('comes back with the reason when it is deleted', async () => {
    const it = await waiting('deleted');
    it.gate.shut = true;
    await it.act('Goes in', { do: 'label', label: it.label.id, on: true });
    const events = await maya.listen(one.deps.events.newest());
    expect((await maya.ask('dropLabel', { params: { id: it.label.id } })).body).toEqual({ ok: true });
    expect([it.wishes(), it.row('Goes in').labels]).toEqual([[], []]);
    for (;;) { const { event } = (await events.next())!; if (event.is === 'refused') { expect(event.text).toBe('Your mail provider did not do what you did with “Goes in”. The folder Work was deleted before your mail provider heard of this.'); break; } }
    await events.stop();
    it.gate.shut = false;
    one.deps.inside.emit('check', it.id);
    await until(() => it.row('Goes in').places.includes('inbox'));
    expect([it.at('Goes in').place, it.wishes()]).toEqual(['inbox', []]);
  });
});

test('a mailbox full of mail from an address that becomes ours is gone through in pieces, and the last word counts', async () => {
  const { box, id } = one.connect('u_maya', 'maya@many.example', { style: 'folders' }), at = { id, email: 'second@many.example' }, mine = () => one.store.mail(id).refs().filter((ref) => one.store.mail(id).byRef(ref)!.mine).length;
  for (let i = 0; i < 260; i++) box.deliver({ subject: `Letter ${i}`, from: { name: '', email: 'Second@many.example' }, text: 'Can you send me the price?' });
  await one.live(id);
  const before = one.deps.events.newest(), add = () => maya.ask('addSendAs', { params: { id }, in: { address: { name: '', email: at.email } } });
  expect([(await add()).status, mine()]).toEqual([200, 260]);
  expect(one.store.db.prepare("SELECT count(*) FROM events WHERE n > ? AND event LIKE '{\"is\":\"threads\"%'").pluck().get(before)).toBeGreaterThanOrEqual(5);
  expect(one.store.mail(id).list({ list: 'all', group: 'waiting', limit: 300 })).toHaveLength(260);
  await maya.ask('dropSendAs', { params: at });
  expect(mine()).toBe(0);
  // Taken away again while it is still at it.
  const [, gone] = await Promise.all([add(), new Promise((done) => setTimeout(done, 15)).then(() => maya.ask('dropSendAs', { params: at }))]);
  expect([gone.status, mine()]).toEqual([200, 0]);
});

test('before a mailbox goes, it is said what was written here goes with it', async () => {
  const { id } = one.connect('u_maya', 'maya@leaving.example');
  await one.live(id);
  const write = async (subject: string) => (await maya.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox: id, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject, html: '<p>Hi</p>', from: 'maya@leaving.example' } })).body;
  await write('One');
  const remove = async (sure = {}) => { const { status, body } = await maya.ask('removeMailbox', { params: { id }, in: sure }); return [status, body.error?.code ?? body, body.error?.text]; };
  expect(await remove()).toEqual([409, 'has-writing', 'A draft would go with this mailbox.']);
  const two = await write('Two'), sent = await maya.ask('send', { params: { id: two.id }, in: { revision: two.revision, key: crypto.randomUUID(), at: Date.now() + 86_400_000 } });
  one.store.db.prepare("UPDATE outgoing SET state = 'unsure' WHERE id = ?").run(sent.body.id);
  await write('Three');
  expect(await remove()).toEqual([409, 'has-writing', '2 drafts and a mail nobody is sure about would go with this mailbox.']);
  expect(await remove({ sure: 'yes' })).toEqual([200, { ok: true }, undefined]);
});
