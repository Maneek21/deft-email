/** A mailbox at Google over the Gmail API. What Google's language is made of stands in the files beside this one; here is only who does what. */
import type { Net } from '../imap/net.ts';
import { Gone } from '../imap/words.ts';
import type { Change, ChangeResult, FrozenMail, MailProvider, Ref, RemoteMessage, SendResult } from '../provider.ts';
import { Api } from './api.ts';
import { apply } from './apply.ts';
import * as away from './away.ts';
import { changes } from './changes.ts';
import { Drafts, findSent, type Wanted } from './drafts.ts';
import { Fill } from './fill.ts';
import { Heads } from './heads.ts';
import { drop, labels, make, rename, sendAs } from './labels.ts';
import { Line } from './line.ts';
import { BY_REF, LARGEST_ONE, bytes, everything, isId, notNow, several, stateOf, states, whole } from './mails.ts';
import { meterOf, type Meter } from './meter.ts';
import { search } from './search.ts';
import { send } from './send.ts';
import { Key, type Client, type SignIn } from './sign-in.ts';

export type Settings = { email: string; signIn: SignIn; client: Client; net: Net; /** Writes a newer sign-in down. */ keep(signIn: SignIn): void; /** For tests: another count, and with it another clock. */ meter?: Meter };

export class GmailProvider implements MailProvider {
  readonly kind = 'gmail' as const;
  readonly can = { labels: true, searchAll: true };
  readonly filesSent = true;
  readonly away: MailProvider['away'] = { read: (signal) => away.read(this.#api, signal), set: (one, signal) => away.set(this.#api, one, signal) };
  readonly #line: Line; readonly #key: Key; readonly #api: Api; readonly #fill: Fill; readonly #heads: Heads; readonly #drafts: Drafts; readonly #meter: Meter; #closed = false;

  constructor({ email, signIn, client, net, keep, meter = meterOf(email) }: Settings) {
    this.#meter = meter;
    this.#meter.retain();
    this.#line = new Line(net, client.at);
    this.#key = new Key(this.#line, client, signIn, keep, meter.time.now);
    this.#api = new Api(this.#line, this.#key, meter);
    this.#fill = new Fill(this.#api);
    this.#heads = new Heads(this.#api, email);
    this.#drafts = new Drafts(this.#api, this.#heads);
  }

  async check(signal: AbortSignal) {
    // First alone: when the sign-in is over, one question is enough to know it.
    const { emailAddress } = await this.#api.ask<{ emailAddress: string }>({ is: 'profile', path: 'profile' }, 'person', signal);
    const [addresses, all] = await Promise.all([sendAs(this.#api, signal), labels(this.#api, signal)]);
    return { email: emailAddress, sendAs: addresses, labels: all };
  }

  page(cursor: string | null, limit: number, signal: AbortSignal) { return this.#fill.page(cursor, limit, signal); }
  /**
   * The server asks for this on its clock, once a minute, and that costs two of the six thousand units a minute has. `watch` is left out: Google calls only a public address, over a service of its own that whoever
   * runs this server would have to set up (https://developers.google.com/workspace/gmail/api/guides/push).
   */
  changes(state: string | null, signal: AbortSignal) { return changes(this.#api, state, signal); }
  async *all(signal: AbortSignal) {
    const ids = await everything(this.#api, 'fill', signal), standing = await states(this.#api, 'fill', signal);
    for (let at = 0; at < ids.length; at += 1000) yield ids.slice(at, at + 1000).flatMap((ref) => { const labels = standing.get(ref); return labels === null ? [] : [{ ref, ...stateOf(labels ?? []) }]; });
  }

  async get(refs: Ref[], signal: AbortSignal, later?: Set<Ref>): Promise<RemoteMessage[]> {
    const ids = [...new Set(refs.filter(isId))];
    // One alone is what somebody opens: it comes whole, and before everything else.
    if (refs.length === 1 && !later) { const mail = ids[0] && await whole(this.#api, ids[0], 'person', signal); return mail ? [mail] : []; }
    const got = await several(this.#api, ids, refs.length === 1 ? 'person' : 'fill', signal, undefined, refs.length === 1 ? LARGEST_ONE : BY_REF), not = [...got.later, ...ids.slice(got.done)];
    if (not.length && !later) throw notNow();
    for (const id of not) later!.add(id);
    return got.messages;
  }
  async raw(ref: Ref, signal: AbortSignal): Promise<Uint8Array> {
    if (!isId(ref)) throw new Gone();
    const raw = await bytes(this.#api, ref, signal);
    if (!raw) throw new Gone();
    return raw;
  }

  apply(refs: Ref[], change: Change, signal: AbortSignal): Promise<ChangeResult[]> { return apply(this.#api, refs, change, signal); }
  send(mail: FrozenMail, signal: AbortSignal): Promise<SendResult> { return send(this.#api, (stop) => sendAs(this.#api, stop), mail, signal); }
  get rests(): number { return this.#api.rests; }
  findSent(what: Wanted, since: number, signal: AbortSignal) { return findSent(this.#api, this.#heads, what, since, signal); }
  saveDraft(before: Ref | null, mime: Uint8Array, signal: AbortSignal, threadRef: string | null = null): Promise<Ref> { return this.#drafts.save(before, mime, threadRef, signal); }
  readDraft(ref: Ref, signal: AbortSignal) { return this.#drafts.read(ref, signal); }
  dropDraft(ref: Ref, signal: AbortSignal) { return this.#drafts.drop(ref, signal); }
  findDraft(draft: string, signal: AbortSignal, messageIds: string[] = [], except: Ref[] = []): Promise<Ref | null> { return this.#drafts.find(draft, messageIds, signal, except); }

  makeLabel(name: string, signal: AbortSignal) { return make(this.#api, name, signal); }
  renameLabel(ref: string, name: string, signal: AbortSignal) { return rename(this.#api, ref, name, signal); }
  dropLabel(ref: string, signal: AbortSignal) { return drop(this.#api, ref, signal); }
  search(query: string, limit: number, signal: AbortSignal): Promise<Ref[]> { return search(this.#api, query, limit, signal); }

  async close(): Promise<void> { this.#fill.drop(); await this.#key.close(); this.#line.close(); if (!this.#closed) { this.#closed = true; this.#meter.release(); } }
}
