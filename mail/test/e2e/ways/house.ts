/** Two mailboxes on real mail servers: Dovecot and Postfix on this machine, behind the few handles that a journey uses of a made-up mailbox. What lies there is read from the disk, as the servers left it. */
import { execFileSync } from 'node:child_process';
import { chownSync, mkdirSync, readdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mime, type FakeMail, type FakeMailbox } from '../../../server/providers/fake/index.ts';
import { fakeSmtp, type FakeSmtp } from '../../../server/providers/imap/test/fake-smtp.ts';
import { HOST, mailServers, realServers, type Mail } from '../../../server/providers/imap/test/rig.ts';

export { realServers };
type Lies = Pick<ReturnType<FakeMailbox['mails']>[number], 'messageId' | 'place' | 'labels' | 'unread' | 'starred' | 'raw'>;
/** What a journey needs of a mailbox, made up or real. */
export type Box = { readonly options: { email: string }; readonly went: { operation: string; to: string[]; wire: Uint8Array }[]; readonly behaviour: FakeMailbox['behaviour']; deliver(mail?: FakeMail): unknown; mails(): Lies[] };

const PLACES: Record<string, Lies['place']> = { '': 'inbox', Sent: 'sent', Archive: 'archive', Junk: 'spam', Trash: 'bin' };
let count = 0;
export class House {
  readonly password: string; readonly servers;
  private readonly mail: Mail; private readonly sink: FakeSmtp; private readonly owner: [number, number];
  private constructor(mail: Mail, sink: FakeSmtp) {
    this.mail = mail; this.sink = sink; this.password = mail.password;
    this.servers = { imap: { host: HOST, port: mail.imaps, tls: 'tls' as const }, smtp: { host: HOST, port: mail.smtps, tls: 'tls' as const } };
    this.owner = [Number(execFileSync('id', ['-u', 'mail'])), Number(execFileSync('id', ['-g', 'mail']))];
  }
  static async open(users: string[]): Promise<House> {
    const sink = await fakeSmtp({ tls: 'starttls' });
    // Another worker can take a port in the moment between looking for a free one and using it.
    for (let tries = 0; ; tries++) try { return new House(await mailServers({ smtp: true, sink: sink.port, users }), sink); } catch (error) { if (tries === 2) throw error; }
  }
  /** The password of a mailbox is changed at its provider, and whoever was signed in with the old one is put out. */
  async change(email: string, password: string): Promise<void> { const file = join(this.mail.dir, 'users'); writeFileSync(file, readFileSync(file, 'utf8').replace(new RegExp(`^${email}:.*$`, 'm'), `${email}:{PLAIN}${password}::::::`)); await this.mail.restart(); }
  async close(): Promise<void> { await this.mail.stop(); await this.sink.close(); }
  private folder(email: string, path: string, ...rest: string[]): string { return join(this.mail.dir, 'home', email.split('@')[0]!, 'mail', path, ...rest); }
  private make(email: string, path: string): void {
    const home = join(this.mail.dir, 'home', email.split('@')[0]!);
    for (const one of [home, join(home, 'mail'), this.folder(email, path), ...['tmp', 'new', 'cur'].map((name) => this.folder(email, path, name))]) { mkdirSync(one, { recursive: true }); chownSync(one, ...this.owner); }
  }
  /** `sent`: this one tells what has left, for all of them. */
  box(email: string, { folders = [] as string[], sent = false } = {}): Box {
    for (const path of ['', ...folders]) this.make(email, path);
    const { sink } = this;
    return {
      options: { email }, behaviour: {} as FakeMailbox['behaviour'],
      get went() { return sent ? sink.taken.map(({ to, body }) => { const wire = Buffer.from(body, 'latin1'); return { operation: /^Message-ID:\s*(\S+)/im.exec(body)?.[1] ?? '', to, wire }; }) : []; },
      deliver: (mail = {}) => {
        const at = mail.at ?? Date.now(), raw = mail.raw ?? mime({ ...mail, at, from: mail.from ?? { name: 'Ines Duarte', email: 'ines@northwind.example' }, to: mail.to ?? [{ name: '', email }] }), name = `${Math.floor(at / 1000)}.M${++count}P${process.pid}.${HOST}`, first = this.folder(email, '', 'tmp', name);
        writeFileSync(first, raw);
        chownSync(first, ...this.owner);
        utimesSync(first, at / 1000, at / 1000);
        renameSync(first, mail.unread === false ? this.folder(email, '', 'cur', `${name}:2,S`) : this.folder(email, '', 'new', name));
      },
      mails: () => {
        const root = this.folder(email, ''), all: Lies[] = [];
        for (const path of ['', ...readdirSync(root, { withFileTypes: true }).filter((one) => one.isDirectory() && !['tmp', 'new', 'cur', 'Drafts'].includes(one.name)).map((one) => one.name)]) for (const part of ['new', 'cur']) for (const file of readdirSync(join(root, path, part))) {
          const marks = /:2,(\w*)$/.exec(file)?.[1] ?? '';
          let raw: Buffer;
          // The server gives a file another name when its marks change.
          try { raw = readFileSync(join(root, path, part, file)); } catch { continue; }
          if (!marks.includes('T')) all.push({ raw, messageId: /^message-id:\s*<([^>]+)>/im.exec(raw.toString('latin1').split(/\r?\n\r?\n/, 1)[0]!)?.[1] ?? null, place: PLACES[path] ?? 'archive', labels: path in PLACES ? [] : [path], unread: !marks.includes('S'), starred: marks.includes('F') });
        }
        return all;
      },
    };
  }
}
