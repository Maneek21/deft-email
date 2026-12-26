/**
 * Google's drafts. A draft keeps its id, and the mail in it is a new one after every change (https://developers.google.com/workspace/gmail/api/guides/drafts).
 * So a ref names both: `draft:<id>:<mail>`. The first finds it again, also after somebody went on with it in Gmail. The second says which version it is, and only that one is written over or taken away.
 */
import { nothingPut, SignedOut, SlowDown, type Ref } from '../provider.ts';
import { Gone } from '../imap/words.ts';
import { isGone, No, type Api, type Query } from './api.ts';
import { Broken } from './line.ts';
import { PATIENCE } from './meter.ts';
import { bytesOf, getting, hex, isId, list, notNow, type Mail } from './mails.ts';
import { DRAFT, headers, MESSAGE_ID, OPERATION, ORIGINAL, type Heads } from './heads.ts';

type Draft = { id: string; message: Mail };
const refOf = ({ id, message }: Draft): Ref => `draft:${id}:${message.id}`;
const parse = (ref: Ref): { id: string; mail: string } | null => { const [, id, mail] = /^draft:([\w-]{1,64}):([\w-]{1,64})$/.exec(ref) ?? []; return id ? { id, mail: mail! } : null; };
const MOST = 100 * 1024 * 1024;
/** So many of the newest drafts are looked through for one of ours. */
const NEWEST = 100;
const bare = (id: string | undefined) => (id ?? '').replace(/[<>\s]/g, '');
/** Google was not asked, or said no: surely nothing was done. After anything else nobody knows: an answer that was lost or can not be read, and a Google that is not well or did not wait for all of the question (408). */
const isNotDone = (error: unknown): boolean => error instanceof SignedOut || error instanceof SlowDown || (error instanceof Broken && !error.left) || (error instanceof No && error.status < 500 && error.status !== 408);
/** So often a draft that is to go is looked at again, when it could not go at once. */
const LOOKS = 4;
/** What can stand in a search without meaning something else. */
const isSearched = (id: string) => /^[^\s"(){}]+$/.test(id);

export class Drafts {
  readonly #api: Api; readonly #heads: Heads;
  constructor(api: Api, heads: Heads) { this.#api = api; this.#heads = heads; }

  /** As it lies there now, also when it was changed in Gmail. The ref says which version that is. */
  async read(ref: Ref, signal: AbortSignal): Promise<{ ref: Ref; raw: Uint8Array } | null> {
    const it = parse(ref);
    if (!it) return null;
    try { const draft = await this.#api.ask<Draft>({ is: 'raw', path: `drafts/${it.id}`, query: { format: 'raw' }, most: MOST }, 'person', signal); return { ref: refOf({ id: it.id, message: draft.message }), raw: bytesOf(draft.message.raw ?? '') }; }
    catch (error) { if (isGone(error)) return null; throw error; }
  }
  /** Writes over the version that is named. One that was changed in Gmail since, sent or deleted is `Gone`, and nothing is written. When the answer does not come, whoever keeps the copies looks for it (`find`): only they know which of that name is another one. An answer lies in its conversation, as the mail does later. */
  async save(before: Ref | null, mime: Uint8Array, threadRef: string | null, signal: AbortSignal): Promise<Ref> {
    const thread = threadRef === null ? '' : hex(threadRef);
    /** The conversation can be gone there. The draft is an answer all the same. */
    const inThread = async (work: (threadId: string | null) => Promise<Draft>): Promise<Ref> => {
      const draft = !thread || !isId(thread) ? await work(null) : await work(thread).catch((error: unknown) => { if (isGone(error)) return work(null); throw error; });
      this.#heads.know(draft.message.id, headers(mime));
      return refOf(draft);
    };
    const over = (id: string) => inThread((threadId) => this.#api.ask<Draft>({ is: 'changeDraft', method: 'PUT', path: `drafts/${id}`, mail: { raw: mime, draft: true, threadId }, fresh: true }, 'person', signal));
    if (before !== null) { const it = parse(before); if (it && await this.#isStill(it, signal)) return over(it.id); throw new Gone(); }
    return inThread((threadId) => this.#api.ask<Draft>({ is: 'newDraft', method: 'POST', path: 'drafts', mail: { raw: mime, draft: true, threadId }, single: true }, 'person', signal)).catch((error: unknown) => { throw isNotDone(error) ? nothingPut(error) : error; });
  }
  /** Whether exactly this version lies there. Every change makes a new mail in it. Null: there is no such draft any more. */
  async #isStill({ id, mail }: { id: string; mail: string }, signal: AbortSignal): Promise<boolean | null> {
    try { const { message } = await this.#api.ask<Draft>({ is: 'minimal', path: `drafts/${id}`, query: { format: 'minimal' } }, 'person', signal); return message.id === mail; }
    catch (error) { if (isGone(error)) return null; throw error; }
  }

  async drop(ref: Ref, signal: AbortSignal): Promise<'dropped' | 'changed' | 'gone'> {
    for (let round = 0; ; round++) {
      const it = parse(ref), still = it && await this.#isStill(it, signal);
      if (still === null) return 'gone';
      if (!still) return 'changed';
      // When it is not there now, somebody may have sent it in this moment, or an earlier try has taken it away and its answer was lost. Nobody can tell the two apart here, so it is only called gone.
      try { await this.#api.ask({ is: 'dropDraft', method: 'DELETE', path: `drafts/${it!.id}`, fresh: true }, 'person', signal); return 'dropped'; }
      catch (error) {
        if (isGone(error)) return 'gone';
        // Google wants us to wait a little, or the line broke. The next look waits its turn, and says whether it is still the same.
        if (signal.aborted || round >= LOOKS - 1 || !(error instanceof Broken || (error instanceof SlowDown && error.waitMs <= PATIENCE))) throw error;
      }
    }
  }
  /** Gmail does not search for headers of ours. So it is looked for by the Message-IDs it can have, and then in the heads of the newest drafts, each read once. */
  async find(draft: string, messageIds: string[], signal: AbortSignal, except: Ref[] = []): Promise<Ref | null> {
    if (!draft) return null;
    const list = async (query: Query, most: number) => (await this.#api.ask<{ drafts?: Draft[] }>({ is: 'drafts', path: 'drafts', query: { maxResults: most, ...query } }, 'person', signal)).drafts ?? [];
    const ids = [...new Set(messageIds.map(bare))].filter(isSearched), lists = [...ids.map((id) => () => list({ q: `rfc822msgid:${id}` }, 10)), () => list({}, NEWEST)];
    const looked = new Set(except.map((ref) => parse(ref)?.id)), fits: Draft[] = [];
    let unsaid = false;
    for (const [at, next] of lists.entries()) {
      // One that was found by its name is the copy. All the others are not looked at then.
      if (at === lists.length - 1 && fits.length) break;
      const some = (await next()).filter((one) => !looked.has(one.id)), heads = await this.#heads.of(some.map((one) => one.message.id), signal);
      for (const one of some) { looked.add(one.id); if (heads.found.get(one.message.id)?.get(DRAFT) === draft) fits.push(one); }
      // One that Google says nothing about stops nobody, unless it has the very name that is looked for.
      unsaid ||= at < lists.length - 1 && heads.unsaid.length > 0;
    }
    if (!fits.length && unsaid) throw notNow();
    // The newest: the ids of mails grow with time only by custom, so it is asked.
    if (fits.length > 1) { const at = new Map((await this.#api.many<Mail>(fits.map((one) => getting(one.message.id, 'minimal')), 'person', signal)).flatMap((one) => (one instanceof No ? [] : [[one.id, Number(one.internalDate)]]))); fits.sort((a, b) => (at.get(b.message.id) ?? 0) - (at.get(a.message.id) ?? 0)); }
    return fits[0] ? refOf(fits[0]) : null;
  }
}

export type Wanted = { operation: string; messageId: string } | { draft: string; elsewhere?: true };
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** So many mails in Sent are looked at one by one, the newest first. When they do not reach back to the time from which it could be sent, nobody can say that it is not there. */
const LOOKED = 200;
/**
 * Our own mail in Sent. Google may write a Message-ID of its own into what we send and put ours beside it, so three things show that it is ours: the mark of our operation, our Message-ID, and the one that Google kept.
 * Gmail searches only for the Message-ID a mail has now. When that finds nothing, the heads of what was sent since then are looked at.
 */
export async function findSent(api: Api, heads: Heads, what: Wanted, since: number, signal: AbortSignal): Promise<{ is: 'found'; ref: Ref } | { is: 'absent' } | { is: 'cannot-tell' }> {
  const fits = (head: Map<string, string> | undefined) => !!head && ('messageId' in what ? (!!what.operation && head.get(OPERATION) === what.operation) || (!!bare(what.messageId) && [MESSAGE_ID, ORIGINAL].some((name) => bare(head.get(name)) === bare(what.messageId))) : !!what.draft && head.get(DRAFT) === what.draft && !(what.elsewhere && head.get(OPERATION)));
  /** Google says nothing about a mail that could be the one. The others are looked at all the same. */
  let unsaid = false;
  const look = async (ids: string[]) => { const all = await heads.of(ids, signal); unsaid ||= all.unsaid.length > 0; return ids.find((id) => fits(all.found.get(id))); };
  const id = 'messageId' in what ? bare(what.messageId) : '';
  if (isSearched(id)) { const found = await look(await list(api, { labelIds: 'SENT', q: `rfc822msgid:${id}`, maxResults: 10 }, 'person', signal, 10)); if (found) return { is: 'found', ref: found }; }
  // A day more: the search may count in the time zone of another place.
  const some = await list(api, { labelIds: 'SENT', q: `after:${Math.floor(Math.max(0, since - DAY) / 1000)}`, maxResults: LOOKED + 1 }, 'person', signal, LOOKED + 1);
  for (let at = 0; at < Math.min(LOOKED, some.length); at += 25) { const found = await look(some.slice(at, Math.min(LOOKED, at + 25))); if (found) return { is: 'found', ref: found }; }
  const reaches = async () => { const [last] = await api.many<Mail>([getting(some[LOOKED - 1]!, 'minimal')], 'person', signal); return last !== undefined && !(last instanceof No) && Number(last.internalDate) < since - HOUR; };
  return { is: unsaid || (some.length > LOOKED && !await reaches()) ? 'cannot-tell' : 'absent' };
}
