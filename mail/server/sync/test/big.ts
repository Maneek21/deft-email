/** A large made-up mailbox behind the provider contract, quick enough for a hundred thousand mails. Every call takes `delay` more, like a mail server far away. */
import type { MailProvider, Ref, RemoteChange, RemoteMessage } from '../../providers/provider.ts';
import { fakeMailboxes, type FakeMailbox } from '../../providers/fake/index.ts';
import type { Place } from '../../../shared/types.ts';

const WORDS = 'sample order price shipment meeting contract invoice paper colour weight delivery question thanks tomorrow studio print proof finish matte quote'.split(' ');
export function numbers(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

export class BigMailbox {
  readonly mails: RemoteMessage[] = []; readonly #byRef = new Map<Ref, RemoteMessage>(); readonly #log: RemoteChange[] = [];
  delay: number; calls = 0; busy = 0; most = 0; readonly #wakes = new Set<() => void>(); readonly email: string;
  constructor(email: string, count: number, { delay = 50, size = 0, seed = 1 }: { delay?: number; size?: number; seed?: number } = {}) {
    this.email = email; this.delay = delay;
    const next = numbers(seed), some = (most: number) => Math.floor(next() * most), talks: string[] = [], fill = size ? `\r\n${'x'.repeat(76)}`.repeat(Math.ceil(size / 78)) : '';
    for (let i = 0; i < count; i++) {
      // Four of ten mails begin a thread, the others answer a recent one.
      const talk = talks.length && next() < 0.6 ? talks[talks.length - 1 - some(Math.min(200, talks.length))]! : (talks.push(`t${i}`), talks.at(-1)!), person = some(3000), sent = next() < 0.25;
      this.#add({ i, talk, at: Date.now() - (count - i) * 60_000, place: sent ? 'sent' : next() < 0.3 ? 'inbox' : 'archive', unread: next() < 0.1, starred: next() < 0.02, from: sent ? this.email : `person${person}@northwind.example`, to: sent ? `person${person}@northwind.example` : this.email,
        subject: `${WORDS[some(20)]} ${WORDS[some(20)]} ${some(1000)}`, text: `${Array.from({ length: 40 + some(100) }, () => WORDS[some(20)]).join(' ')}${next() < 0.2 ? '?' : '.'}${fill}` });
    }
  }
  #add({ i, talk, at, place, unread, starred, from, to, subject, text }: { i: number; talk: string; at: number; place: Place; unread: boolean; starred: boolean; from: string; to: string; subject: string; text: string }): RemoteMessage {
    const raw = Buffer.from(`Message-ID: <${i}.${this.email}>\r\nDate: ${new Date(at).toUTCString()}\r\nFrom: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\n${text}\r\n`);
    const mail: RemoteMessage = { ref: `r${i}`, threadRef: talk, place, labels: [], unread, starred, at, raw, headers: null, size: raw.length };
    this.mails.push(mail); this.#byRef.set(mail.ref, mail);
    return mail;
  }
  /** One more mail comes in. */
  arrive(subject: string): void { this.#log.push({ is: 'new', message: this.#add({ i: this.mails.length, talk: `new${this.mails.length}`, at: Date.now(), place: 'inbox', unread: true, starred: false, from: 'ines@northwind.example', to: this.email, subject, text: 'It has just come in.' }) }); for (const wake of this.#wakes) wake(); }
  open(): MailProvider {
    const wait = async <T>(work: () => T): Promise<T> => { this.calls++; this.most = Math.max(this.most, ++this.busy); try { await new Promise((done) => setTimeout(done, this.delay)); return work(); } finally { this.busy--; } }, never = async () => { throw new Error('not here'); };
    // Fresh bytes for each answer, as they would come over a line.
    const over = (mail: RemoteMessage): RemoteMessage => ({ ...mail, raw: new Uint8Array(mail.raw!) });
    return {
      kind: 'fake', can: { labels: true, searchAll: true }, filesSent: true,
      check: () => wait(() => ({ email: this.email, sendAs: [{ name: 'Maya', email: this.email }], labels: [] })),
      page: (cursor, limit) => wait(() => { const end = cursor === null ? this.mails.length : Number(cursor), from = Math.max(0, end - limit); return { messages: this.mails.slice(from, end).reverse().map(over), cursor: from ? String(from) : null, total: this.mails.length }; }),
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
