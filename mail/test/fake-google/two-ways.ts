/** One mailbox at Gmail that can be entered in two ways: by the API of the made-up Google, and over IMAP and SMTP with an app password. */
import { hurry } from '../../server/providers/gmail/test/world.ts';
import { decimal } from '../../server/providers/gmail/mails.ts';
import { fakeImap, type FakeImap, type Letter } from '../../server/providers/imap/test/fake-imap.ts';
import { fakeSmtp, type FakeSmtp } from '../../server/providers/imap/test/fake-smtp.ts';
import { testNet } from '../../server/providers/imap/test/rig.ts';
import { rig, until, type Page } from '../help/server.ts';
import { startFakeGoogle, type GoogleMailbox } from './index.ts';

const LABELS: Record<string, string> = { INBOX: '\\Inbox', SENT: '\\Sent', IMPORTANT: '\\Important' };
export type OverImap = { imap: FakeImap; smtp: FakeSmtp; letters: Map<string, Letter>; servers: object; close(): Promise<void> };
/** The mail of this mailbox as Gmail shows it over IMAP, with the ids that Google has for it. */
export async function overImap(box: GoogleMailbox, labels = box.labels.map((label) => label.name)): Promise<OverImap> {
  const imap = await fakeImap(labels), smtp = await fakeSmtp(), letters = new Map<string, Letter>(), name = (id: string) => box.labels.find((label) => label.id === id)?.name, door = (port: number) => ({ host: 'smtp.gmail.com', port, tls: 'tls' });
  for (const mail of box.mails().reverse()) {
    const letter = imap.add(Buffer.from(mail.raw), { at: new Date(mail.at), thread: decimal(mail.threadRef), area: mail.place === 'spam' ? 'spam' : mail.place === 'bin' ? 'bin' : 'all', flags: [...(mail.unread ? [] : ['\\Seen']), ...(mail.starred ? ['\\Flagged'] : [])], labels: mail.all.flatMap((label) => LABELS[label] ?? name(label) ?? []) });
    letter.id = decimal(mail.ref);
    letters.set(mail.ref, letter);
  }
  return { imap, smtp, letters, servers: { imap: door(imap.port), smtp: door(smtp.port) }, close: async () => { await imap.close(); await smtp.close(); } };
}

export type TwoWays = Awaited<ReturnType<typeof twoWays>>;
/** A whole server, Maya signed in, and her mailbox. `one.way` is the IMAP side once `password` has begun it. */
export async function twoWays(email: string) {
  hurry(email);
  const google = await startFakeGoogle(), box = google.account(email, 'Maya Lindqvist', ['Suppliers', 'Money']);
  google.behaviour.counts = false;
  // Every name leads to this machine, where both ways into the same mailbox are made up. By its name we know that the server is Gmail's.
  const one = await rig({ config: { google: google.config, net: { ...testNet(), lookup: async () => [{ address: '127.0.0.1', family: 4 }], allowPrivate: ['smtp.gmail.com'] } } });
  const it: { maya: Page; way: OverImap | null; id: string } = { maya: await one.signIn('u_maya'), way: null, id: '' };
  const ask = async (...asked: Parameters<Page['ask']>) => { const { status, body } = await it.maya.ask(...asked); if (status !== 200) throw Object.assign(new Error(JSON.stringify(body)), { status, body }); return body; };
  const begin = async (page = it.maya): Promise<string> => (await page.ask(it.id ? 'reconnect' : 'connect', { ...(it.id ? { params: { id: it.id } } : {}), in: { kind: 'google', browser: page.browser } })).body.goTo;
  const finish = async (goTo: string, as = email, page = it.maya) => { const back = await google.agree(goTo, as); return page.ask('connectFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: page.browser } }); };
  const file = () => one.store.mail(it.id);
  return Object.assign(it, {
    one, google, box, ask, begin, finish, file,
    /** In with Google, for the first time or in place of the password. */
    async byGoogle() { const { status, body } = await finish(await begin()); if (status !== 200) throw new Error(JSON.stringify(body)); it.id = body.mailbox.id; },
    /** In with an app password. What lies at Google right now is what IMAP shows. */
    async byPassword(more: object = {}) {
      await it.way?.close();
      it.way = await overImap(box);
      const given = { kind: 'password', email, password: 'abcd efgh ijkl mnop', servers: { ...it.way.servers, ...more } }, { status, body } = await it.maya.ask(it.id ? 'reconnect' : 'connect', { ...(it.id ? { params: { id: it.id } } : {}), in: given });
      if (status === 200) it.id = body.mailbox.id;
      return { status, body };
    },
    live: () => until(() => one.store.mailbox(it.id)!.health.state === 'live' && file().state<{ over: boolean }>('fill')?.over && (file().state<number>('compare') ?? 0) === (file().state<number>('compared') ?? 0), 'it was not filled or compared'),
    /** Every mail with all that a person sees of it, the names of its labels, and the thread it stands in. */
    picture: () => { const names = new Map(file().labels().map((label) => [label.id, label.name])); return file().refs().map((ref) => { const mail = file().byRef(ref)!; return [mail.messageId, mail.id, mail.thread, mail.place, mail.unread, mail.starred, mail.labels.map((label) => names.get(label)).sort().join()]; }).sort(); },
    stop: async () => { await one.stop(); await google.stop(); await it.way?.close(); },
  });
}
