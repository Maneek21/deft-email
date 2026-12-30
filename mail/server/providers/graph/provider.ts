/** A mailbox at Microsoft over Graph. What Microsoft's language is made of stands in the files beside this one; here is only who does what. */
import type { Address } from '../../../shared/types.ts';
import type { Net } from '../imap/net.ts';
import { Gone } from '../imap/words.ts';
import type { Change, ChangeResult, FrozenMail, MailProvider, Ref, RemoteMessage, SendResult } from '../provider.ts';
import { Api, No } from './api.ts';
import { apply } from './apply.ts';
import * as away from './away.ts';
import { Drafts } from './drafts.ts';
import { Folders } from './folders.ts';
import { Line } from './line.ts';
import { BY_REF, bytes, isId, LARGEST_ONE, notNow, several, whole } from './mails.ts';
import { meterOf, type Meter } from './meter.ts';
import { Outbox } from './outbox.ts';
import { Reading } from './reading.ts';
import { search } from './search.ts';
import { findSent, LARGEST, send, type Wanted } from './send.ts';
import { Key, type Client, type SignIn } from './sign-in.ts';

export type Settings = { email: string; signIn: SignIn; client: Client; net: Net; /** Writes a newer sign-in down. */ keep(signIn: SignIn): void; /** For tests: another count, and with it another clock. */ meter?: Meter };
type Me = { displayName?: string | null; mail?: string | null; userPrincipalName?: string | null; proxyAddresses?: string[] };

export class GraphProvider implements MailProvider {
  readonly kind = 'graph' as const;
  readonly can = { labels: false, searchAll: true };
  readonly filesSent = true;
  readonly away: MailProvider['away'] = { read: (signal, two) => away.read(this.#api, signal, two), set: (one, signal, two) => away.set(this.#api, one, signal, two) };
  /** Known after `check`, when Microsoft says it. */
  largest: number | null = null;
  readonly #email: string; readonly #line: Line; readonly #key: Key; readonly #api: Api; readonly #folders: Folders; readonly #reading: Reading; readonly #outbox: Outbox; readonly #drafts: Drafts; readonly #meter: Meter; #closed = false;

  constructor({ email, signIn, client, net, keep, meter = meterOf(email) }: Settings) {
    this.#email = email;
    this.#meter = meter;
    this.#meter.retain();
    this.#line = new Line(net, client.at);
    this.#key = new Key(this.#line, client, signIn, keep, meter.time.now);
    this.#api = new Api(this.#line, this.#key, meter);
    this.#folders = new Folders(this.#api);
    this.#reading = new Reading(this.#api, this.#folders);
    this.#outbox = new Outbox(this.#api);
    this.#drafts = new Drafts(this.#api, this.#folders, this.#outbox);
  }

  async check(signal: AbortSignal) {
    // First alone: when the sign-in is over, one question is enough to know it.
    const sendAs = await this.#sendAs(signal);
    const [, largest] = await Promise.all([this.#folders.now('person', signal), this.#limit(sendAs[0]!.email, signal)]);
    this.largest = largest;
    return { email: sendAs[0]!.email, sendAs, labels: this.#folders.give() };
  }
  /** The main address first, then the others of the mailbox: https://learn.microsoft.com/en-us/graph/api/resources/user. Personal accounts have no list of them there. */
  async #sendAs(signal: AbortSignal): Promise<Address[]> {
    const ask = (fields: string) => this.#api.ask<Me>({ path: '', query: { $select: fields } }, 'person', signal), few = 'displayName,mail,userPrincipalName';
    const me = await ask(`${few},proxyAddresses`).catch((error: unknown) => { if (error instanceof No && error.status === 400) return ask(few); throw error; });
    const others = (me.proxyAddresses ?? []).flatMap((one) => { const [, how, email] = /^(smtp):\s*(\S+@\S+)$/i.exec(one) ?? []; return email ? [{ email, main: how === 'SMTP' }] : []; });
    const main = me.mail || others.find((one) => one.main)?.email || me.userPrincipalName, name = me.displayName ?? '';
    if (!main?.includes('@')) throw new No('no-address', 'Microsoft does not say which address this mailbox has.', 'Try again in a minute.', 502);
    // The address of the company at Microsoft itself (…​.onmicrosoft.com) is one that nobody writes from.
    const all = [main, ...others.map((one) => one.email)].filter((email, at, list) => list.findIndex((other) => other.toLowerCase() === email.toLowerCase()) === at && (at === 0 || !/\.onmicrosoft\.com$/i.test(email)));
    return all.map((email) => ({ name, email }));
  }
  /** What the mailbox takes at the most: https://learn.microsoft.com/en-us/graph/api/resources/mailtips. It is only a help for whoever writes, so no answer stands in no way. */
  async #limit(email: string, signal: AbortSignal): Promise<number | null> {
    try {
      const { value } = await this.#api.ask<{ value?: { maxMessageSize?: number }[] }>({ method: 'POST', path: 'getMailTips', json: { EmailAddresses: [email], MailTipsOptions: 'maxMessageSize' } }, 'person', signal), size = value?.[0]?.maxMessageSize;
      return typeof size === 'number' && size >= 1024 * 1024 ? Math.min(size, LARGEST) : null;
    } catch (error) { if (signal.aborted) throw error; return this.largest; }
  }
  /** Over the line that is open. */
  async labels(signal: AbortSignal) { await this.#folders.now('person', signal); return this.#folders.give(); }

  /** The server asks on its clock. `watch` is left out: Microsoft calls only a public address with a certificate (https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks), and most of these servers have none. */
  changes(state: string | null, signal: AbortSignal) { return this.#reading.changes(state, signal); }
  page(cursor: string | null, limit: number, signal: AbortSignal) { return this.#reading.page(cursor, limit, signal); }
  all(signal: AbortSignal) { return this.#reading.all(signal); }

  async get(refs: Ref[], signal: AbortSignal, later?: Set<Ref>): Promise<RemoteMessage[]> {
    const ids = [...new Set(refs.filter(isId))];
    if (!ids.length) return [];
    await this.#folders.known('person', signal);
    // One alone is what somebody opens: it comes whole, and before everything else.
    if (refs.length === 1 && !later) { const mail = await whole(this.#api, this.#folders, ids[0]!, 'person', signal); return mail ? [mail] : []; }
    const got = await several(this.#api, this.#folders, ids.map((id) => ({ id })), refs.length === 1 ? 'person' : 'fill', signal, undefined, refs.length === 1 ? LARGEST_ONE : BY_REF), not = [...got.later, ...ids.slice(got.done)];
    if (not.length && !later) throw notNow();
    for (const id of not) later!.add(id);
    return got.messages;
  }
  async raw(ref: Ref, signal: AbortSignal): Promise<Uint8Array> {
    const raw = isId(ref) ? await bytes(this.#api, ref, signal) : null;
    if (!raw) throw new Gone();
    return raw;
  }

  apply(refs: Ref[], change: Change, signal: AbortSignal): Promise<ChangeResult[]> { return apply(this.#api, this.#folders, refs, change, signal, (mail) => { this.#reading.did(mail); }); }
  send(mail: FrozenMail, signal: AbortSignal): Promise<SendResult> { return send({ api: this.#api, folders: this.#folders, outbox: this.#outbox, sendAs: (stop) => this.#sendAs(stop), largest: this.largest }, mail, signal); }
  get rests(): number { return this.#api.rests; }
  findSent(what: Wanted, since: number, signal: AbortSignal) { return findSent(this.#api, this.#outbox, what, since, signal); }
  /** Its conversation is made by Microsoft out of what the draft answers. */
  saveDraft(before: Ref | null, mime: Uint8Array, signal: AbortSignal): Promise<Ref> { return this.#drafts.save(before, mime, signal); }
  readDraft(ref: Ref, signal: AbortSignal) { return this.#drafts.read(ref, signal); }
  dropDraft(ref: Ref, signal: AbortSignal) { return this.#drafts.drop(ref, signal); }
  findDraft(draft: string, signal: AbortSignal, messageIds: string[] = [], except: Ref[] = []): Promise<Ref | null> { return this.#drafts.find(draft, messageIds, signal, except); }

  makeLabel(name: string, signal: AbortSignal) { return this.#folders.make(name, signal); }
  renameLabel(ref: string, name: string, signal: AbortSignal) { return this.#folders.rename(ref, name, signal); }
  dropLabel(ref: string, signal: AbortSignal) { return this.#folders.drop(ref, signal); }
  search(query: string, limit: number, signal: AbortSignal): Promise<Ref[]> { return search(this.#api, this.#folders, this.#email, query, limit, signal); }

  async close(): Promise<void> { this.#reading.drop(); await this.#key.close(); this.#line.close(); if (!this.#closed) { this.#closed = true; this.#meter.release(); } }
}
