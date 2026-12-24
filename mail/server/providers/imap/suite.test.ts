/** The tests that every provider must pass, once with real servers and once with the small ones that can be told to misbehave. */
import { execFileSync, spawnSync } from 'node:child_process';
import type { ImapFlow } from 'imapflow';
import { afterAll, beforeAll, describe } from 'vitest';
import { providerSuite, type Outside, type World } from '../../../test/provider-suite.ts';
import { ImapProvider } from './provider.ts';
import { fakeImap } from './test/fake-imap.ts';
import { fakeSmtp, type FakeSmtp, type Taken } from './test/fake-smtp.ts';
import { otherClient, settings } from './test/other.ts';
import { HOST, mailServers, realServers, testNet, until, type Mail } from './test/rig.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const write = ({ subject, from = 'Ines <ines@northwind.example>', text = 'Hello.', at = Date.now(), messageId = `${crypto.randomUUID()}@made-up.example` }: Outside, to: string) =>
  Buffer.from([`Message-ID: <${messageId}>`, `Date: ${new Date(at).toUTCString()}`, `From: ${from}`, `To: ${to}`, `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text, ''].join('\r\n'));
/** Our server hands a mail on in one piece or several. What was one mail is one mail here. */
const together = (taken: Taken[]) => [...Map.groupBy(taken, (one) => /^message-id: (.*)$/im.exec(one.body)![1])].map(([, some]) => ({ to: some.flatMap((one) => one.to).map((one) => Buffer.from(one, 'latin1').toString()), wire: some[0]!.body }));

describe.skipIf(!realServers)('Dovecot and Postfix', () => {
  let mail: Mail, sink: FakeSmtp, count = 0;
  const users = Array.from({ length: 40 }, (_, i) => `u${i}@home.example`), BOX = { inbox: 'INBOX', sent: 'Sent', archive: 'Archive', spam: 'Junk', bin: 'Trash' };
  beforeAll(async () => { sink = await fakeSmtp({ tls: 'starttls' }); mail = await mailServers({ smtp: true, users, sink: sink.port }); });
  afterAll(async () => { await mail?.stop(); await sink?.close(); });

  providerSuite('IMAP and SMTP', async (): Promise<World> => {
    const user = users[count++]!, other: ImapFlow = await otherClient({ ...mail, user });
    sink.taken.length = 0;
    const deliver = async (one: Outside) => { await other.append(BOX[one.place ?? 'inbox'], write(one, user), one.unread === false ? ['\\Seen'] : [], new Date(one.at ?? Date.now())); };
    const passwords = (password: string) => writeFileSync(join(mail.dir, 'users'), users.map((one) => `${one}:{PLAIN}${one === user ? password : mail.password}::::::\n`).join(''));
    return {
      provider: new ImapProvider({ ...settings({ ...mail, user }), times: { recheck: 0 } }), email: user, people: { good: 'good@far.example', bad: 'bad@no.example' }, deliver,
      deliverTwice: async (one) => { const same = { ...one, at: one.at ?? Date.now() }; await deliver(same); await deliver(same); },
      elsewhere: async (subject, change) => {
        for (const box of await other.list()) {
          const lock = await other.getMailboxLock(box.path);
          try {
            const [uid] = (await other.search({ subject }, { uid: true })) || [];
            if (!uid) continue;
            if (change === 'delete') { await other.messageDelete(String(uid), { uid: true }); return; }
            if (change.unread !== undefined) await (change.unread ? other.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true }) : other.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }));
            if (change.starred !== undefined) await (change.starred ? other.messageFlagsAdd(String(uid), ['\\Flagged'], { uid: true }) : other.messageFlagsRemove(String(uid), ['\\Flagged'], { uid: true }));
            if (change.place) await other.messageMove(String(uid), BOX[change.place], { uid: true });
            return;
          } finally { lock.release(); }
        }
      },
      // Postfix hands on a moment later. Nothing in its queue means that all is handed on.
      went: async () => { await until(() => execFileSync('postqueue', ['-c', join(mail.dir, 'postfix'), '-j'], { stdio: 'pipe' }).length === 0); return together(sink.taken); },
      signOut: async () => { passwords('another'); await until(() => spawnSync('doveadm', ['-c', join(mail.dir, 'dovecot.conf'), 'auth', 'test', user, mail.password]).status !== 0); },
      loseState: async () => { execFileSync('doveadm', ['-c', join(mail.dir, 'dovecot.conf'), 'mailbox', 'update', '-u', user, '--uid-validity', '77777', 'INBOX']); },
      close: async () => { passwords(mail.password); await other.logout().catch(() => {}); },
    };
  });
});

providerSuite('Gmail over IMAP', async (): Promise<World> => {
  const gmail = await fakeImap(), smtp = await fakeSmtp({ people: { 'bad@no.example': '550 5.1.1 no such person' } }), email = 'maya@studio.example';
  // By its name we know Gmail's own server for sending. Here every name leads to this machine.
  const net = { ...testNet(), lookup: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivate: [HOST, 'smtp.gmail.com'] };
  // Gmail puts what we send into Sent by itself, with the hidden people taken out of the text.
  const push = smtp.taken.push.bind(smtp.taken);
  smtp.taken.push = (...some) => { for (const one of some) gmail.add(Buffer.from(one.body, 'latin1'), { labels: ['\\Sent'], flags: ['\\Seen'] }); return push(...some); };
  const LABELS = { inbox: ['\\Inbox'], sent: ['\\Sent'], archive: [], spam: [], bin: [] }, area = (place: string) => place === 'spam' || place === 'bin' ? place : 'all' as const;
  const deliver = async (one: Outside) => { gmail.add(write(one, email), { labels: LABELS[one.place ?? 'inbox'], area: area(one.place ?? 'inbox'), flags: one.unread === false ? ['\\Seen'] : [], at: new Date(one.at ?? Date.now()) }); };
  return {
    provider: new ImapProvider({ email, name: 'Maya', user: email, password: 'abcdefghijklmnop', net, gmail: true, imap: { host: HOST, port: gmail.port, tls: 'tls' }, smtp: { host: 'smtp.gmail.com', port: smtp.port, tls: 'tls' }, times: { send: { before: 3000, answer: 3000 } } }),
    email, people: { good: 'good@far.example', bad: 'bad@no.example' }, deliver,
    deliverTwice: async (one) => { await deliver(one); await deliver(one); },
    elsewhere: async (subject, change) => {
      const letter = gmail.letters.find((one) => one.raw.toString().includes(`Subject: ${subject}\r\n`))!;
      gmail.relabel(letter, () => {
        const set = (all: Set<string>, mark: string, on: boolean | undefined) => { if (on !== undefined) if (on) all.add(mark); else all.delete(mark); };
        if (change === 'delete') { gmail.letters.splice(gmail.letters.indexOf(letter), 1); return; }
        set(letter.flags, '\\Seen', change.unread === undefined ? undefined : !change.unread);
        set(letter.flags, '\\Flagged', change.starred);
        if (change.place) { letter.area = area(change.place); set(letter.labels, '\\Inbox', change.place === 'inbox'); }
      });
    },
    went: async () => together(smtp.taken),
    signOut: async () => { gmail.login = 'NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)'; smtp.plan.auth = '535 5.7.8 no'; gmail.cutAll(); },
    loseState: async () => gmail.renew('[Gmail]/All Mail'),
    loseSendAnswer: async () => { smtp.plan.cut = 'taken-no-answer'; },
    close: async () => { await gmail.close(); await smtp.close(); },
  };
});
