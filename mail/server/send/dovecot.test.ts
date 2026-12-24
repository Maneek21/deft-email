/** Drafts, files and sending with real mail servers behind them. Only where Dovecot and Postfix are installed and this is root; otherwise it is left out and says so. */
import type { ImapFlow } from 'imapflow';
import { afterEach, describe, expect, test } from 'vitest';
import type { Outgoing } from '../../shared/types.ts';
import { rig, until, type Rig } from '../../test/help/server.ts';
import { readMail } from '../content/index.ts';
import { fakeSmtp, type FakeSmtp } from '../providers/imap/test/fake-smtp.ts';
import { otherClient } from '../providers/imap/test/other.ts';
import { HOST, mailServers, realServers, testNet, type Mail } from '../providers/imap/test/rig.ts';
import { QUIET } from './copies.ts';

let one: Rig | undefined, mail: Mail | undefined, sink: FakeSmtp | undefined, other: ImapFlow | undefined;
afterEach(async () => { QUIET.ms = 4000; await one?.stop(); await other?.logout().catch(() => {}); await mail?.stop(); await sink?.close(); });

describe.skipIf(!realServers)('with real mail servers', () => {
  test('a draft lies in Drafts, goes out with its file, lies in Sent once, and those with a clear no are asked for again', { timeout: 60_000 }, async () => {
    QUIET.ms = 100;
    sink = await fakeSmtp({ tls: 'starttls' }); mail = await mailServers({ smtp: true, sink: sink.port }); other = await otherClient(mail);
    one = await rig({ config: { net: testNet() } });
    const maya = await one.signIn('u_maya'), servers = { imap: { host: HOST, port: mail.imaps, tls: 'tls' }, smtp: { host: HOST, port: mail.smtps, tls: 'tls' } };
    const box = (await maya.ask('connect', { in: { kind: 'password', email: mail.user, password: mail.password, servers } })).body.mailbox.id as string;
    await one.live(box);
    /** What another mail program finds in a folder. */
    const inside = async (path: string) => {
      const found: { uid: number; read: ReturnType<typeof readMail> }[] = [], lock = await other!.getMailboxLock(path);
      try { await other!.noop(); if (other!.mailbox && other!.mailbox.exists) for await (const row of other!.fetch('1:*', { uid: true, source: true, flags: true })) if (!row.flags!.has('\\Deleted')) found.push({ uid: row.uid, read: readMail(row.source!) }); } finally { lock.release(); }
      return found;
    };
    const drafts = async () => (await maya.ask('drafts')).body.drafts, marked = () => one!.store.db.prepare('SELECT mark IS NOT NULL FROM draft_copies').pluck().get() === 1;
    const draft = (await maya.ask('newDraft', { in: { mode: 'new', mailbox: box, key: crypto.randomUUID(), subject: 'Größe', html: '<p>First words.</p>', to: [{ name: 'Ben', email: 'ben@far.example' }], bcc: [{ name: '', email: 'gone@no.example' }] } })).body;
    await until(async () => (await inside('Drafts'))[0]?.read.text === 'First words.' && marked());
    await maya.ask('addFile', { params: { id: draft.id }, body: new Uint8Array(200_000).fill(7), headers: { 'X-File-Name': 'film.bin', 'Content-Type': 'application/octet-stream' } });
    await maya.ask('saveDraft', { params: { id: draft.id }, in: { revision: 2, html: '<p>Better words.</p>' } });
    const copy = await until(async () => { const all = await inside('Drafts'); return all[0]?.read.text === 'Better words.' && all.length === 1 && marked() && all; });
    expect(copy[0]!.read).toMatchObject({ subject: 'Größe', bcc: [{ email: 'gone@no.example' }], files: [{ name: 'film.bin', size: 200_000 }], draft: draft.id, operation: null });
    // Looked at again and again, a copy that nobody touched is no change.
    for (let round = 0; round < 3; round++) { one.deps.inside.emit('check', box); await new Promise((done) => setTimeout(done, 100)); }
    expect((await drafts()).map((it: { revision: number }) => it.revision)).toEqual([3]);

    const state = (id: string, wanted: string) => until(async () => (await maya.ask('outgoing')).body.outgoing.find((it: Outgoing) => it.id === id)?.state === wanted, `it did not become ${wanted}`, 20_000);
    const { id } = (await maya.ask('send', { params: { id: draft.id }, in: { revision: 3, key: crypto.randomUUID() } })).body;
    one.clock.ahead += 11_000;
    one.deps.inside.emit('outgoing', box);
    await state(id, 'partly');
    await until(() => one!.store.db.prepare('SELECT copy FROM outgoing WHERE id = ?').pluck().get(id) === 'filed', 'no copy was filed', 20_000);
    expect([(await inside('Sent')).map((it) => it.read.operation), (await inside('Drafts')).length]).toEqual([[id], 0]);
    await until(() => sink!.taken.length === 1);
    expect([sink.taken[0]!.to, sink.taken[0]!.body.includes('no.example')]).toEqual([['ben@far.example'], false]);

    // Once more for the one with a clear no. It is a clear no again, and the draft that comes back is only for them.
    const again = (await maya.ask('settle', { params: { id }, in: { key: crypto.randomUUID(), say: 'send-again' } })).body.outgoing;
    one.clock.ahead += 11_000;
    one.deps.inside.emit('outgoing', box);
    await state(again.id, 'refused');
    expect((await drafts()).map((it: { to: unknown[]; bcc: { email: string }[] }) => [it.to, it.bcc.map((who) => who.email)])).toEqual([[[], ['gone@no.example']]]);
    expect(sink.taken.length).toBe(1);

    // Its copy was deleted in the other program: ours stays.
    await until(async () => (await inside('Drafts')).length === 1 && marked());
    const [there] = await inside('Drafts'), lock = await other.getMailboxLock('Drafts');
    await other.messageDelete(String(there!.uid), { uid: true });
    lock.release();
    one.deps.inside.emit('check', box);
    await until(() => one!.store.db.prepare('SELECT ref IS NULL FROM draft_copies').pluck().get() === 1);
    expect((await drafts()).length).toBe(1);
  });
});
