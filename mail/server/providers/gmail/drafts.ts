/**
 * Google's drafts. A draft keeps its id, and the mail in it is a new one after every change (https://developers.google.com/workspace/gmail/api/guides/drafts).
 * So a ref names both: `draft:<id>:<mail>`. The first finds it again, also after somebody went on with it in Gmail. The second says whether that has happened.
 */
import { Gone } from '../imap/words.ts';
import type { Ref } from '../provider.ts';
import { isGone, No, type Api } from './api.ts';
import { bytesOf, getting, list, type Mail } from './mails.ts';
import { DRAFT, headers, HEADERS, MESSAGE_ID, OPERATION, ORIGINAL, type Heads } from './heads.ts';

type Draft = { id: string; message: Mail };
const refOf = ({ id, message }: Draft): Ref => `draft:${id}:${message.id}`;
const parse = (ref: Ref): { id: string; mail: string } | null => { const [, id, mail] = /^draft:([\w-]{1,64}):([\w-]{1,64})$/.exec(ref) ?? []; return id ? { id, mail: mail! } : null; };
export const isDraft = (ref: Ref): boolean => parse(ref) !== null;
const MOST = 100 * 1024 * 1024;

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
  /** Writes over the copy we know. One that was changed in Gmail and that nobody here has read stays as it is, and ours gets a place of its own beside it. */
  async save(before: Ref | null, mime: Uint8Array, signal: AbortSignal): Promise<Ref> {
    const it = before ? parse(before) : null, name = headers(mime).get(DRAFT) ?? '';
    if (it) {
      const there = await this.#api.ask<Draft>({ is: 'minimal', path: `drafts/${it.id}`, query: { format: 'minimal' } }, 'person', signal).catch((error: unknown) => { if (isGone(error)) return null; throw error; });
      if (there && (there.message.id === it.mail || there.message.id === this.#read.get(it.id))) return this.#kept(await this.#put(it.id, mime, signal), mime);
    }
    // An earlier try may have made it, and only its answer was lost.
    const made = this.#begun.has(name) ? parse(await this.find(name, signal) ?? '') : null;
    if (made && made.id !== it?.id) return this.#kept(await this.#put(made.id, mime, signal), mime);
    this.#begun.add(name);
    const draft = await this.#api.ask<Draft>({ is: 'newDraft', method: 'POST', path: 'drafts', mail: { raw: mime, draft: true }, single: true }, 'person', signal);
    this.#begun.delete(name);
    return this.#kept(draft, mime);
  }
  #put(id: string, mime: Uint8Array, signal: AbortSignal): Promise<Draft> { return this.#api.ask<Draft>({ is: 'changeDraft', method: 'PUT', path: `drafts/${id}`, mail: { raw: mime, draft: true } }, 'person', signal); }
  #kept(draft: Draft, mime: Uint8Array): Ref { this.#read.delete(draft.id); this.#heads.know(draft.message.id, headers(mime)); return refOf(draft); }

  async drop(ref: Ref, signal: AbortSignal): Promise<void> {
    const it = parse(ref);
    if (!it) return;
    try {
      const { message } = await this.#api.ask<Draft>({ is: 'minimal', path: `drafts/${it.id}`, query: { format: 'metadata' } }, 'person', signal);
      if (!message.payload?.headers?.some((one) => one.name.toLowerCase() === DRAFT)) return;
      await this.#api.ask({ is: 'dropDraft', method: 'DELETE', path: `drafts/${it.id}` }, 'person', signal);
    } catch (error) { if (!isGone(error)) throw error; }
  }
  /** Gmail does not search for headers of ours, so the heads of all drafts are looked at, each once. */
  async find(draft: string, signal: AbortSignal): Promise<Ref | null> {
    if (!draft) return null;
    const all: Draft[] = [];
    for (let pageToken: string | undefined; ;) {
      const page = await this.#api.ask<{ drafts?: Draft[]; nextPageToken?: string }>({ is: 'drafts', path: 'drafts', query: { maxResults: 500, pageToken } }, 'person', signal);
      all.push(...page.drafts ?? []);
      if (!page.nextPageToken) break;
      pageToken = page.nextPageToken;
    }
    const heads = await this.#heads.of(all.map((one) => one.message.id), signal), fits = all.filter((one) => heads.get(one.message.id)?.get(DRAFT) === draft);
    // The newest: the ids of mails grow with time only by custom, so it is asked.
    if (fits.length > 1) { const at = new Map((await this.#api.many<Mail>(fits.map((one) => getting(one.message.id, 'minimal')), 'person', signal)).flatMap((one) => (one instanceof No ? [] : [[one.id, Number(one.internalDate)]]))); fits.sort((a, b) => (at.get(b.message.id) ?? 0) - (at.get(a.message.id) ?? 0)); }
    return fits[0] ? refOf(fits[0]) : null;
  }
}

export type Wanted = { operation: string; messageId: string } | { draft: string };
const bare = (id: string | undefined) => (id ?? '').replace(/[<>\s]/g, ''), DAY = 86_400_000;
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
  if (id && /^[^\s"(){}]+$/.test(id)) { const found = await look(await list(api, { labelIds: 'SENT', q: `rfc822msgid:${id}`, maxResults: 10 }, 'person', signal, 10)); if (found) return { is: 'found', ref: found }; }
  // A day more: the search may count in the time zone of another place.
  const some = await list(api, { labelIds: 'SENT', q: `after:${Math.floor(Math.max(0, since - DAY) / 1000)}`, maxResults: LOOKED + 1 }, 'person', signal, LOOKED + 1);
  for (let at = 0; at < Math.min(LOOKED, some.length); at += 25) { const found = await look(some.slice(at, Math.min(LOOKED, at + 25))); if (found) return { is: 'found', ref: found }; }
  return { is: some.length > LOOKED ? 'cannot-tell' : 'absent' };
}
export { HEADERS };
