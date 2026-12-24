/** Connecting a mailbox with its password, through the whole server, against small mail servers. */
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

test('a server in a private network is refused in words, except when the owner of this server allows it', async () => {
  const { status, body } = await connect({ email: 'other@home.example', servers: { imap: { host: 'inside.example', port: imap.port, tls: 'tls' }, smtp: { host: 'inside.example', port: smtp.port, tls: 'tls' } } });
  expect([status, body.error.code]).toEqual([400, 'private-host']);
});
