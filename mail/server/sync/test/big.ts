/** A large made-up mailbox behind the provider contract, quick enough for a hundred thousand mails. Every call takes `delay` more, like a mail server far away. */
import { randomBytes } from 'node:crypto';
import type { MailProvider, Ref, RemoteChange, RemoteMessage } from '../../providers/provider.ts';
import { fakeMailboxes, type FakeMailbox } from '../../providers/fake/index.ts';
import type { Place } from '../../../shared/types.ts';

const WORDS = 'sample order price shipment meeting contract invoice paper colour weight delivery question thanks tomorrow studio print proof finish matte quote'.split(' ');
export function numbers(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

export class BigMailbox {
  readonly mails: RemoteMessage[] = []; readonly #byRef = new Map<Ref, RemoteMessage>(); readonly #log: RemoteChange[] = [];
  delay: number; /** Pages that are asked for right now. */ pages = 0; readonly #wakes = new Set<() => void>(); readonly email: string;
  constructor(email: string, count: number, { delay = 50, size = 0, seed = 1 }: { delay?: number; /** Of the file in each mail. */ size?: number; seed?: number } = {}) {
    this.email = email; this.delay = delay;
    const next = numbers(seed), some = (most: number) => Math.floor(next() * most), talks: string[] = [];
    for (let i = 0; i < count; i++) {
      // Four of ten mails begin a thread, the others answer a recent one.
      const talk = talks.length && next() < 0.6 ? talks[talks.length - 1 - some(Math.min(200, talks.length))]! : (talks.push(`t${i}`), talks.at(-1)!), person = some(3000), sent = next() < 0.25;
      this.#add({ i, talk, at: Date.now() - (count - i) * 60_000, place: sent ? 'sent' : next() < 0.3 ? 'inbox' : 'archive', unread: next() < 0.1, starred: next() < 0.02, from: sent ? this.email : `person${person}@northwind.example`, to: sent ? `person${person}@northwind.example` : this.email,
        subject: `${WORDS[some(20)]} ${WORDS[some(20)]} ${some(1000)}`, text: `${Array.from({ length: 40 + some(100) }, () => WORDS[some(20)]).join(' ')}${next() < 0.2 ? '?' : '.'}`, size });
    }
  }
  #add({ i, talk, at, place, unread, starred, from, to, subject, text, size = 0 }: { i: number; talk: string; at: number; place: Place; unread: boolean; starred: boolean; from: string; to: string; subject: string; text: string; size?: number }): RemoteMessage {
    const raw = Buffer.from(`Message-ID: <${i}.${this.email}>\r\nDate: ${new Date(at).toUTCString()}\r\nFrom: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\n${size ? `Content-Type: multipart/mixed; boundary="part"\r\n\r\n--part\r\n` : ''}Content-Type: text/plain\r\n\r\n${text}\r\n${size ? `--part\r\nContent-Type: application/pdf; name="plan ${i}.pdf"\r\nContent-Disposition: attachment\r\nContent-Transfer-Encoding: base64\r\n\r\n${randomBytes(Math.ceil(size * 0.73)).toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n--part--\r\n` : ''}`);
    const mail: RemoteMessage = { ref: `r${i}`, threadRef: talk, place, labels: [], unread, starred, at, raw, headers: null, size: raw.length };
    this.mails.push(mail); this.#byRef.set(mail.ref, mail);
    return mail;
  }
  /** The same mail as in another one, with the same bytes. */
  take(other: BigMailbox): void { for (const mail of other.mails) { const mine = { ...mail }; this.mails.push(mine); this.#byRef.set(mine.ref, mine); } }
  /** One more mail comes in. */
  arrive(subject: string): void { this.#log.push({ is: 'new', message: this.#add({ i: this.mails.length, talk: `new${this.mails.length}`, at: Date.now(), place: 'inbox', unread: true, starred: false, from: 'ines@northwind.example', to: this.email, subject, text: 'It has just come in.' }) }); for (const wake of this.#wakes) wake(); }
  open(): MailProvider {
    const wait = async <T>(work: () => T): Promise<T> => { await new Promise((done) => setTimeout(done, this.delay)); return work(); }, never = async () => { throw new Error('not here'); };
    // Fresh bytes for each answer, as they would come over a line.
    const over = (mail: RemoteMessage): RemoteMessage => ({ ...mail, raw: new Uint8Array(mail.raw!) });
    return {
      kind: 'fake', can: { labels: true, searchAll: true }, filesSent: true,
      check: () => wait(() => ({ email: this.email, sendAs: [{ name: 'Maya', email: this.email }], labels: [] })),
      page: (cursor, limit) => { this.pages++; return wait(() => { const end = cursor === null ? this.mails.length : Number(cursor), from = Math.max(0, end - limit); return { messages: this.mails.slice(from, end).reverse().map(over), cursor: from ? String(from) : null, total: this.mails.length }; }).finally(() => { this.pages--; }); },
      changes: (state) => wait(() => ({ changes: state === null ? [] : this.#log.slice(Number(state)), state: String(this.#log.length), more: false, lost: false })),
      watch: async (wake, signal) => { this.#wakes.add(wake); await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true })); this.#wakes.delete(wake); },
      async *all() { yield []; }, get: (refs) => wait(() => refs.flatMap((ref) => { const mail = this.#byRef.get(ref); return mail ? [over(mail)] : []; })), raw: (ref) => wait(() => this.#byRef.get(ref)!.raw!),
      apply: (refs, change) => wait(() => refs.map((ref) => { const mail = this.#byRef.get(ref); if (mail) Object.assign(mail, { ...(change.place ? { place: change.place } : {}), ...(change.unread !== undefined ? { unread: change.unread } : {}), ...(change.starred !== undefined ? { starred: change.starred } : {}) }); return { ref, newRef: null, ok: Boolean(mail), text: null }; })),
      send: never, findSent: never, search: () => wait(() => []), close: async () => {},
    };
  }
  /** So that the server finds it like any other made-up mailbox. */
  hang(): this { fakeMailboxes.set(this.email, this as unknown as FakeMailbox); return this; }
}
export const share = (took: number[], part: number): number => took.toSorted((a, b) => a - b)[Math.min(took.length - 1, Math.floor(took.length * part))]!;
export const show = (name: string, took: number[]): string => `${name}: half under ${share(took, 0.5).toFixed(1)} ms, 95 of 100 under ${share(took, 0.95).toFixed(1)} ms, worst ${share(took, 1).toFixed(1)} ms`;
