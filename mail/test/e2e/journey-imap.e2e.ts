/**
 * The whole way once more, with real mail servers: Dovecot and Postfix on this machine. Maya connects the mailbox with its password, over the same route as the setup screen.
 * They want to start as root and must be installed; without them this is left out and says so. With REAL_SERVERS=1 it fails instead.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { ImapFlow } from 'imapflow';
import type { Place } from '../../shared/types.ts';
import { fakeSmtp, type FakeSmtp } from '../../server/providers/imap/test/fake-smtp.ts';
import { otherClient } from '../../server/providers/imap/test/other.ts';
import { HOST, mailServers, realServers, testNet, type Mail } from '../../server/providers/imap/test/rig.ts';
import { rig, until, type Rig } from '../help/server.ts';
import { FIRST, journey, SUBJECT, type Outside } from './journey.ts';
import { expect, test } from './site.ts';

test.skip(!realServers && !process.env.REAL_SERVERS, 'Dovecot and Postfix are not installed, or this is not root');
const PLACES: Record<string, Place> = { INBOX: 'inbox', Sent: 'sent', Archive: 'archive', Junk: 'spam', Trash: 'bin' };

let one: Rig, mail: Mail, sink: FakeSmtp, other: ImapFlow;
test.beforeEach(async () => { sink = await fakeSmtp({ tls: 'starttls' }); mail = await mailServers({ smtp: true, sink: sink.port }); other = await otherClient(mail); });
test.afterEach(async () => { await one?.stop(); await other?.logout().catch(() => {}); await mail?.stop(); await sink?.close(); });

/** A second, plain mail program in the same mailbox, and the server that takes what goes out. */
const outside = (): Outside => ({
  async deliver({ subject, text, messageId, answers }) {
    await other.append('INBOX', Buffer.from([`Message-ID: <${messageId}>`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, 'From: Bea Oduya <bea@lanternbooks.example>', `To: ${mail.user}`, `Subject: ${subject}`,
      ...(answers ? [`In-Reply-To: <${answers}>`, `References: <${FIRST}> <${answers}>`] : []), 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text, ''].join('\r\n').replace(/\r?\n/g, '\r\n')));
  },
  async places(id) {
    const found: Place[] = [];
    for (const box of await other.list()) {
      const lock = await other.getMailboxLock(box.path);
      try { await other.noop(); for (const _ of (await other.search({ header: { 'message-id': `<${id}>` } }, { uid: true })) || []) found.push(PLACES[box.path] ?? 'archive'); } finally { lock.release(); }
    }
    return found;
  },
  async went() {
    // Postfix hands on a moment later. Nothing in its queue means that all is handed on.
    await until(() => execFileSync('postqueue', ['-c', join(mail.dir, 'postfix'), '-j'], { stdio: 'pipe' }).length === 0);
    return sink.taken.map((taken) => ({ to: taken.to, wire: Buffer.from(taken.body, 'latin1').toString() }));
  },
});

test('sign in, read, archive, undo, reply, take back, send, and mail that comes by itself: Dovecot and Postfix', async ({ page, browser, site, quiet }, info) => {
  test.setTimeout(90_000);
  const port = 5500 + info.parallelIndex;
  one = await rig({ page: site, config: { port, url: `http://localhost:${port}`, net: testNet() } });
  const world = outside(), maya = await one.signIn('u_maya');
  await one.signIn('u_hanne');
  await world.deliver({ subject: SUBJECT, text: 'Hi Maya,\n\nThe three samples have arrived. The grey one comes out a little warm.\n\nBea', messageId: FIRST });
  const servers = { imap: { host: HOST, port: mail.imaps, tls: 'tls' }, smtp: { host: HOST, port: mail.smtps, tls: 'tls' } }, connect = (password: string) => maya.ask('connect', { in: { kind: 'password', email: mail.user, password, servers } });
  expect((await connect('not this one')).body.error.text).toContain('did not accept this address and password');
  const connected = await connect(mail.password);
  expect(connected.status, JSON.stringify(connected.body)).toBe(200);
  expect(JSON.stringify(connected.body)).not.toContain(mail.password);
  const hanne = one.connect('u_hanne', 'hanne@studio.example');
  hanne.box.deliver({ subject: 'A mail for Hanne', text: 'Only for her.' });
  await one.live(hanne.id);
  await journey({ one, page, browser, outside: world, quiet });
});
