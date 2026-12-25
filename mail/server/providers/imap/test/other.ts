/** The other side of the tests: a plain second mail program that changes the mailbox and tells the truth about it, and a mirror that follows our provider like the server does. */
import { ImapFlow } from 'imapflow';
import type { MailProvider, Ref, RemoteMessage } from '../../provider.ts';
import { ImapProvider, type Settings } from '../provider.ts';
import { certificates, HOST, testNet, type Mail } from './rig.ts';

export const settings = (mail: Mail, more: Partial<Settings> = {}): Settings => ({
  email: mail.user, name: 'Ana', user: mail.user, password: mail.password, net: testNet(),
  imap: { host: HOST, port: mail.imaps, tls: 'tls' }, smtp: { host: HOST, port: mail.smtps, tls: 'tls' }, ...more,
});
export const provide = (mail: Mail, more: Partial<Settings> = {}) => new ImapProvider(settings(mail, more));

export async function otherClient(mail: Mail): Promise<ImapFlow> {
  const line = new ImapFlow({ host: '127.0.0.1', port: mail.imaps, secure: true, servername: HOST, tls: { ca: certificates().ca, servername: HOST }, auth: { user: mail.user, pass: mail.password }, logger: false, disableAutoIdle: true });
  line.on('error', () => {});
  await line.connect();
  return line;
}

let count = 0;
export const mime = (id: string | number, more: { size?: number; headers?: string; subject?: string; body?: string } = {}) => Buffer.from([
  `From: Ben <ben@far.example>`, `To: Ana <ana@home.example>`, `Subject: ${more.subject ?? `Letter ${id}`}`, `Message-ID: <${id}@far.example>`, `Date: ${new Date(Date.UTC(2026, 0, 1)).toUTCString()}`,
  ...(more.headers ? [more.headers] : []), 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', more.body ?? `This is letter ${id}.`, ...(more.size ? ['x'.repeat(70).concat('\r\n').repeat(Math.ceil(more.size / 72))] : []), '',
].join('\r\n'));
export const nextId = () => `m${++count}`;

export type Line = { place: string; labels: string; unread: boolean; starred: boolean };
const PLACE: Record<string, string> = { INBOX: 'inbox', Sent: 'sent', Archive: 'archive', Junk: 'spam', Trash: 'bin' };
/** Every message on the server, by its Message-ID, as a person would see it. */
export async function truth(line: ImapFlow): Promise<Map<string, Line>> {
  const all = new Map<string, Line>();
  for (const box of await line.list()) {
    if (box.path === 'Drafts' || box.flags.has('\\Noselect')) continue;
    const lock = await line.getMailboxLock(box.path, { readOnly: true });
    try {
      await line.noop();
      if (!line.mailbox || !line.mailbox.exists) continue;
      for await (const row of line.fetch('1:*', { uid: true, flags: true, envelope: true })) {
        if (row.flags!.has('\\Deleted')) continue;
        const id = row.envelope!.messageId!;
        all.set(all.has(id) ? `${id} twice` : id, { place: PLACE[box.path] ?? 'archive', labels: PLACE[box.path] ? '' : box.path, unread: !row.flags!.has('\\Seen'), starred: row.flags!.has('\\Flagged') });
      }
    } finally { lock.release(); }
  }
  return all;
}

export const messageId = (message: RemoteMessage) => /^message-id:\s*(\S+)/im.exec(Buffer.from(message.raw ?? message.headers!).toString('latin1'))![1]!;

export class Mirror {
  readonly refs = new Map<Ref, Line & { id: string }>();
  readonly provider: MailProvider;
  state: string | null = null;
  cursor: string | null = null;
  filled = false;
  lost = 0;
  /** What came while everything was compared. */
  #came = new Set<Ref>();
  readonly #signal = new AbortController().signal;
  constructor(provider: MailProvider) { this.provider = provider; }

  #put(message: RemoteMessage): void {
    this.#came.add(message.ref);
    this.refs.set(message.ref, { id: messageId(message), place: message.place, labels: message.labels.join(), unread: message.unread, starred: message.starred });
  }
  async begin(): Promise<void> { this.state = (await this.provider.changes(null, this.#signal)).state; }
  /** One page. True when there are more. */
  async fill(limit: number): Promise<boolean> {
    const page = await this.provider.page(this.cursor, limit, this.#signal);
    for (const message of page.messages) this.#put(message);
    this.cursor = page.cursor;
    this.filled = page.cursor === null;
    return !this.filled;
  }
  async follow(): Promise<void> {
    for (;;) {
      const next = await this.provider.changes(this.state, this.#signal);
      if (next.lost) { this.lost++; await this.compare(); }
      for (const change of next.changes) {
        if (change.is === 'new') this.#put(change.message);
        else if (change.is === 'gone') this.refs.delete(change.ref);
        else { const row = this.refs.get(change.ref); if (row) Object.assign(row, { place: change.place, labels: change.labels.join(), unread: change.unread, starred: change.starred }); }
      }
      this.state = next.state;
      if (!next.more) return;
    }
  }
  /** After a gap: everything is compared, and what is missing is brought. A page can bring something meanwhile that was marked as deleted when it was listed: that stays. */
  async compare(): Promise<void> {
    const there = new Set<Ref>(), missing: Ref[] = [];
    this.#came = new Set();
    for await (const some of this.provider.all(this.#signal)) {
      for (const one of some) {
        there.add(one.ref);
        const row = this.refs.get(one.ref);
        if (row) Object.assign(row, { place: one.place, labels: one.labels.join(), unread: one.unread, starred: one.starred }); else missing.push(one.ref);
      }
    }
    for (const ref of this.refs.keys()) if (!there.has(ref) && !this.#came.has(ref)) this.refs.delete(ref);
    for (let i = 0; i < missing.length; i += 100) for (const message of await this.provider.get(missing.slice(i, i + 100), this.#signal)) this.#put(message);
  }
  /** The same shape as `truth`. A message that is here twice is a mistake and shows as one. */
  view(): Map<string, Line> {
    const all = new Map<string, Line>();
    for (const { id, ...row } of this.refs.values()) all.set(all.has(id) ? `${id} twice` : id, row);
    return all;
  }
}
export const sorted = (view: Map<string, Line>) => [...view].map(([id, one]) => `${id} ${one.place} ${one.labels} ${one.unread ? 'unread' : 'read'}${one.starred ? ' starred' : ''}`).sort();
