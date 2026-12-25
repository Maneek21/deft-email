/**
 * Google's drafts. A draft keeps its id, and the mail in it is a new one after every change (https://developers.google.com/workspace/gmail/api/guides/drafts).
 * So a ref names both: `draft:<id>:<mail>`. The first finds it again, also after somebody went on with it in Gmail. The second says whether that has happened.
 */
import { Gone } from '../imap/words.ts';
import type { Ref } from '../provider.ts';
import { isGone, No, type Api, type Query } from './api.ts';
import { bytesOf, getting, hex, isId, list, type Mail } from './mails.ts';
import { DRAFT, headers, MESSAGE_ID, OPERATION, ORIGINAL, type Heads } from './heads.ts';

type Draft = { id: string; message: Mail };
const refOf = ({ id, message }: Draft): Ref => `draft:${id}:${message.id}`;
const parse = (ref: Ref): { id: string; mail: string } | null => { const [, id, mail] = /^draft:([\w-]{1,64}):([\w-]{1,64})$/.exec(ref) ?? []; return id ? { id, mail: mail! } : null; };
export const isDraft = (ref: Ref): boolean => parse(ref) !== null;
const MOST = 100 * 1024 * 1024;
/** So many of the newest drafts are looked through for one of ours. */
const NEWEST = 100;
const bare = (id: string | undefined) => (id ?? '').replace(/[<>\s]/g, '');
/** What can stand in a search without meaning something else. */
const isSearched = (id: string) => /^[^\s"(){}]+$/.test(id);

export class Drafts {
  readonly #api: Api; readonly #heads: Heads;
  /** The mail that was last read out of a draft. What somebody changed in it is known to whoever asked. */
  readonly #read = new Map<string, string>();
  /** Drafts of which nobody knows whether Google has made them: the answer did not come. */
  readonly #begun = new Set<string>();
  constructor(api: Api, heads: Heads) { this.#api = api; this.#heads = heads; }

  /** As it lies there now, also when it was changed in Gmail. */
  async raw(ref: Ref, signal: AbortSignal): Promise<Uint8Array> {
    const it = parse(ref);
    if (!it) throw new Gone();
    try {
      const { message } = await this.#api.ask<Draft>({ is: 'raw', path: `drafts/${it.id}`, query: { format: 'raw' }, most: MOST }, 'person', signal);
      this.#read.set(it.id, message.id);
      return bytesOf(message.raw ?? '');
    } catch (error) { if (isGone(error)) throw new Gone(); throw error; }
  }
  /** Writes over the copy we know. One that was changed in Gmail and that nobody here has read stays as it is, and ours gets a place of its own beside it. An answer lies in its conversation, as the mail does later. */
  async save(before: Ref | null, mime: Uint8Array, threadRef: string | null, signal: AbortSignal): Promise<Ref> {
    const it = before ? parse(before) : null, name = headers(mime).get(DRAFT) ?? '', thread = threadRef === null ? '' : hex(threadRef);
    /** The conversation can be gone there. The draft is an answer all the same. */
    const inThread = async (work: (threadId: string | null) => Promise<Draft>): Promise<Ref> => {
      const draft = !thread || !isId(thread) ? await work(null) : await work(thread).catch((error: unknown) => { if (isGone(error)) return work(null); throw error; });
      this.#read.delete(draft.id);
      this.#heads.know(draft.message.id, headers(mime));
      return refOf(draft);
    };
    const over = (id: string) => inThread((threadId) => this.#api.ask<Draft>({ is: 'changeDraft', method: 'PUT', path: `drafts/${id}`, mail: { raw: mime, draft: true, threadId } }, 'person', signal));
    if (it && await this.#isOurs(it, signal) === true) return over(it.id);
    // An earlier try may have made it, and only its answer was lost.
    const made = this.#begun.has(name) ? parse(await this.find(name, [headers(mime).get(MESSAGE_ID) ?? ''], signal) ?? '') : null;
    if (made && made.id !== it?.id) return over(made.id);
    this.#begun.add(name);
    const ref = await inThread((threadId) => this.#api.ask<Draft>({ is: 'newDraft', method: 'POST', path: 'drafts', mail: { raw: mime, draft: true, threadId }, single: true }, 'person', signal));
    this.#begun.delete(name);
    return ref;
  }
  /** Whether it is still the one we wrote or read last. Every change makes a new mail in it. Null: there is no such draft any more. */
  async #isOurs({ id, mail }: { id: string; mail: string }, signal: AbortSignal): Promise<boolean | null> {
    try { const { message } = await this.#api.ask<Draft>({ is: 'minimal', path: `drafts/${id}`, query: { format: 'minimal' } }, 'person', signal); return message.id === mail || message.id === this.#read.get(id); }
    catch (error) { if (isGone(error)) return null; throw error; }
  }

  async drop(ref: Ref, signal: AbortSignal): Promise<'dropped' | 'changed' | 'gone'> {
    const it = parse(ref), ours = it && await this.#isOurs(it, signal);
    if (ours === null) return 'gone';
    if (!ours) return 'changed';
    try { await this.#api.ask({ is: 'dropDraft', method: 'DELETE', path: `drafts/${it!.id}` }, 'person', signal); return 'dropped'; } catch (error) { if (isGone(error)) return 'gone'; throw error; }
  }
  /** Gmail does not search for headers of ours. So it is looked for by the Message-IDs it can have, and then in the heads of the newest drafts, each read once. */
  async find(draft: string, messageIds: string[], signal: AbortSignal): Promise<Ref | null> {
    if (!draft) return null;
    const list = async (query: Query, most: number) => (await this.#api.ask<{ drafts?: Draft[] }>({ is: 'drafts', path: 'drafts', query: { maxResults: most, ...query } }, 'person', signal)).drafts ?? [];
    const ids = [...new Set(messageIds.map(bare))].filter(isSearched), lists = [...ids.map((id) => () => list({ q: `rfc822msgid:${id}` }, 10)), () => list({}, NEWEST)];
    const looked = new Set<string>(), fits: Draft[] = [];
    for (const [at, next] of lists.entries()) {
      // One that was found by its name is the copy. All the others are not looked at then.
      if (at === lists.length - 1 && fits.length) break;
      const some = (await next()).filter((one) => !looked.has(one.id)), heads = await this.#heads.of(some.map((one) => one.message.id), signal);
      for (const one of some) { looked.add(one.id); if (heads.get(one.message.id)?.get(DRAFT) === draft) fits.push(one); }
    }
    // The newest: the ids of mails grow with time only by custom, so it is asked.
    if (fits.length > 1) { const at = new Map((await this.#api.many<Mail>(fits.map((one) => getting(one.message.id, 'minimal')), 'person', signal)).flatMap((one) => (one instanceof No ? [] : [[one.id, Number(one.internalDate)]]))); fits.sort((a, b) => (at.get(b.message.id) ?? 0) - (at.get(a.message.id) ?? 0)); }
    return fits[0] ? refOf(fits[0]) : null;
  }
}

export type Wanted = { operation: string; messageId: string } | { draft: string };
const DAY = 86_400_000;
/** So many mails in Sent are looked at one by one. After that nobody can say that it is not there. */
const LOOKED = 200;
/**
 * Our own mail in Sent. Google may write a Message-ID of its own into what we send and put ours beside it, so three things show that it is ours: the mark of our operation, our Message-ID, and the one that Google kept.
 * Gmail searches only for the Message-ID a mail has now. When that finds nothing, the heads of what was sent since then are looked at.
 */
export async function findSent(api: Api, heads: Heads, what: Wanted, since: number, signal: AbortSignal): Promise<{ is: 'found'; ref: Ref } | { is: 'absent' } | { is: 'cannot-tell' }> {
  const fits = (head: Map<string, string> | undefined) => !!head && ('messageId' in what ? (!!what.operation && head.get(OPERATION) === what.operation) || (!!bare(what.messageId) && [MESSAGE_ID, ORIGINAL].some((name) => bare(head.get(name)) === bare(what.messageId))) : !!what.draft && head.get(DRAFT) === what.draft);
  const look = async (ids: string[]) => { const all = await heads.of(ids, signal); return ids.find((id) => fits(all.get(id))); };
  const id = 'messageId' in what ? bare(what.messageId) : '';
  if (isSearched(id)) { const found = await look(await list(api, { labelIds: 'SENT', q: `rfc822msgid:${id}`, maxResults: 10 }, 'person', signal, 10)); if (found) return { is: 'found', ref: found }; }
  // A day more: the search may count in the time zone of another place.
  const some = await list(api, { labelIds: 'SENT', q: `after:${Math.floor(Math.max(0, since - DAY) / 1000)}`, maxResults: LOOKED + 1 }, 'person', signal, LOOKED + 1);
  for (let at = 0; at < Math.min(LOOKED, some.length); at += 25) { const found = await look(some.slice(at, Math.min(LOOKED, at + 25))); if (found) return { is: 'found', ref: found }; }
  return { is: some.length > LOOKED ? 'cannot-tell' : 'absent' };
}
