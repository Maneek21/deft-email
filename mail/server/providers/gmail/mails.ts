/** Mails as Google gives them, and as the rest of the server knows them. https://developers.google.com/workspace/gmail/api/guides/labels, reference users.messages */
import type { Place } from '../../../shared/types.ts';
import { NotNow, SignedOut, SlowDown, type Ref, type RemoteMessage } from '../provider.ts';
import { isGone, No, type Api, type Call, type Query } from './api.ts';
import { Broken, TooLong } from './line.ts';
import type { Rank } from './meter.ts';

export type Mail = { id: string; threadId: string; labelIds?: string[]; internalDate?: string; sizeEstimate?: number; raw?: string; payload?: { headers?: { name: string; value: string }[] } };
export type State = { place: Exclude<Place, 'snoozed'>; labels: string[]; unread: boolean; starred: boolean };

const MB = 1024 * 1024;
/** Of several mails, one that is larger than this comes with its head, and all of them together hold about so much memory. */
const LARGE = 6 * MB, HELD = 16 * MB;
/** The same for mails that are asked for by their refs: the sync asks for no more than this together when it knows how large they are. */
export const BY_REF = 12 * MB;
/** A single one that somebody opens. */
export const LARGEST_ONE = 100 * MB;
/** So many run at the same time. Google refuses "too many concurrent requests" and does not say how many that is. */
const AT_ONCE = 6;
/** Written as bytes in letters, with a few words around it. */
const inJson = (bytes: number) => Math.ceil(bytes / 3) * 4 + 64 * 1024;

/** Google's own labels are in capitals: INBOX, CATEGORY_SOCIAL. Those a person made are not. */
const isOwn = (id: string) => !/^[A-Z][A-Z_]*$/.test(id);
/** What is no mail for us: drafts, which have a way of their own, and old chats. IMAP does not show them either. */
export const isHidden = (labels: readonly string[]) => labels.includes('DRAFT') || labels.includes('CHAT');
/** Where a mail is and how it looks. The same as Gmail over IMAP: the bin and spam first, then the inbox, then Sent, and what is nowhere is in the archive. */
export const stateOf = (labels: readonly string[]): State => ({
  place: labels.includes('TRASH') ? 'bin' : labels.includes('SPAM') ? 'spam' : labels.includes('INBOX') ? 'inbox' : labels.includes('SENT') ? 'sent' : 'archive',
  labels: labels.filter(isOwn).sort(), unread: labels.includes('UNREAD'), starred: labels.includes('STARRED'),
});

/** IMAP says the number of a thread in ten digits and the API in sixteen, and it is the same number (https://developers.google.com/gmail/imap/imap-extensions). We keep the way of IMAP, so a thread stays one when the way in changes. */
export const decimal = (id: string): string => (/^[0-9a-f]{1,16}$/.test(id) ? BigInt(`0x${id}`).toString() : id);
export const hex = (id: string): string => (/^\d{1,20}$/.test(id) ? BigInt(id).toString(16) : id);
/** A ref is Google's id of the mail, which stays the same for as long as the mail is there. Nothing else gets into an address. */
export const isId = (ref: Ref): boolean => /^[\w-]{1,64}$/.test(ref);

export const bytesOf = (raw: string): Uint8Array => { const all = Buffer.from(raw, 'base64url'); return new Uint8Array(all.buffer, all.byteOffset, all.byteLength); };
/** The head from what Google read in it. It is as good as the mail itself only for looking. */
const headOf = ({ payload }: Mail) => new TextEncoder().encode(`${(payload?.headers ?? []).map(({ name, value }) => `${name}: ${value.replace(/[\r\n]+[ \t]*/g, ' ')}\r\n`).join('')}\r\n`);
function remote(mail: Mail): RemoteMessage {
  const raw = mail.raw === undefined ? null : bytesOf(mail.raw);
  if (raw && !raw.length) throw new No('odd-answer', 'We could not read what Google answered.', 'It is tried again by itself.', 502);
  return { ref: mail.id, threadRef: decimal(mail.threadId), ...stateOf(mail.labelIds ?? []), at: Number(mail.internalDate ?? 0), raw, headers: raw ? null : headOf(mail), size: raw?.length ?? mail.sizeEstimate ?? 0 };
}
export const getting = (id: string, format: 'raw' | 'metadata' | 'minimal', more: Partial<Call> & { headers?: string[] } = {}): Call => {
  const { headers, ...rest } = more;
  return { is: format === 'raw' ? 'raw' : 'minimal', path: `messages/${encodeURIComponent(id)}`, query: { format, ...(headers ? { metadataHeaders: headers } : {}) }, ...rest };
};

/** What Google says is about this one mail, or about nothing: not that it is gone. */
const isSick = (error: unknown) => error instanceof TooLong || (error instanceof No && error.status >= 400);
/** Google is not well, or the line broke. Nothing of that is about the mail. */
const isTrouble = (error: unknown) => error instanceof Broken || (error instanceof No && error.status >= 500);
const isFinal = (error: unknown, signal: AbortSignal) => signal.aborted || error instanceof SignedOut || error instanceof SlowDown || !(isSick(error) || error instanceof Broken);
export const notNow = (): NotNow => new NotNow('Google has trouble with this mail right now.', 'It is still there. Open it again in a few minutes.');
/** Google gave neither the mail nor its head, and why. */
class Unsaid { readonly why: unknown; constructor(why: unknown) { this.why = why; } }

/** Whole, or with its head. Null: it is gone, or its labels hide it. Of a mail without a head nobody could say which one it is, so its labels alone do not count as an answer. */
async function one(api: Api, id: string, rank: Rank, most: number, signal: AbortSignal): Promise<RemoteMessage | null | Unsaid> {
  let why: unknown;
  for (const format of most > 0 ? ['raw', 'metadata', 'minimal'] as const : ['metadata', 'minimal'] as const) {
    try {
      const mail = await api.ask<Mail>(getting(id, format, { most: format === 'raw' ? inJson(most) : 2 * MB }), rank, signal);
      if (isHidden(mail.labelIds ?? [])) return null;
      // Only its text does not come, and not because of the mail: then it can come in a while.
      if (format !== 'minimal') return { ...remote(mail), ...(isTrouble(why) ? { notNow: { text: notNow().text, fix: notNow().fix } } : {}) };
    } catch (error) {
      if (isGone(error)) return null;
      if (isFinal(error, signal)) throw error;
      why ??= error;
      // A line that breaks at the head too says nothing about this mail.
      if (format !== 'raw' && error instanceof Broken) break;
    }
  }
  return new Unsaid(why);
}
/** One alone, for somebody who opens it. */
export async function whole(api: Api, id: string, rank: Rank, signal: AbortSignal): Promise<RemoteMessage | null> {
  const mail = await one(api, id, rank, LARGEST_ONE, signal);
  if (mail instanceof Unsaid) throw mail.why instanceof Broken ? mail.why : notNow();
  return mail;
}
/** Its bytes and nothing less. */
export async function bytes(api: Api, id: string, signal: AbortSignal): Promise<Uint8Array | null> {
  try { const mail = await api.ask<Mail>(getting(id, 'raw', { most: inJson(LARGEST_ONE) }), 'person', signal); return isHidden(mail.labelIds ?? []) ? null : remote(mail).raw; }
  catch (error) { if (isGone(error)) return null; throw error instanceof No ? notNow() : error; }
}

/** So many mails are asked for to know whether Google answers about mail at all. All of them can not be sick. */
const ASKED = 5;
/** Whether Google answers about other mail right now: then what it does not say is about these ones. It is asked for no less than their heads, because a mail without its head counts as unsaid (`one`). */
export async function answers(api: Api, not: Iterable<string>, rank: Rank, signal: AbortSignal): Promise<boolean> {
  const these = new Set(not);
  try {
    const others = (await list(api, { maxResults: 100 }, rank, signal, 100)).filter((id) => !these.has(id)), some = others.filter((_, at) => at % Math.ceil(others.length / ASKED) === 0);
    return (await api.many<Mail>(some.map((id) => getting(id, 'metadata')), rank, signal)).some((it) => !(it instanceof No) || isGone(it));
  } catch (error) { if (isFinal(error, signal)) throw error; return false; }
}

/** `later`: Google says nothing about these right now, though it answers about others. `broke`: it answers about no mail any more, and what is behind `done` was not asked for. */
export type Got = { messages: RemoteMessage[]; done: number; later: string[]; broke?: unknown };
/**
 * Several mails at the same time, in their order. `enough`: asked after each few of them whether to stop, with the bytes that are held. Without it all of them come, and when there is no room any more the rest comes with the head.
 * What one mail does not give stops no other. When nothing at all is answered it throws, and nobody has got anywhere.
 */
export async function several(api: Api, ids: string[], rank: Rank, signal: AbortSignal, enough?: (done: number, bytes: number) => boolean, large = LARGE): Promise<Got> {
  const messages: RemoteMessage[] = [], later: string[] = [];
  let bytes = 0, done = 0;
  while (done < ids.length && !(done > 0 && enough?.(done, bytes))) {
    const headOnly = bytes >= 2 * HELD || large === 0;
    const some = ids.slice(done, done + (headOnly ? 50 : AT_ONCE)), unsaid: { id: string; why: unknown }[] = [];
    if (headOnly) {
      try {
        const all = await api.many<Mail>(some.map((id) => getting(id, 'metadata')), rank, signal);
        all.forEach((it, i) => {
          if (it instanceof No) { if (!isGone(it)) unsaid.push({ id: some[i]!, why: it }); }
          else if (!isHidden(it.labelIds ?? [])) messages.push(remote(it));
        });
      } catch (error) {
        if (isFinal(error, signal)) throw error;
        if (!done) throw error;
        return { messages, done, later, broke: error };
      }
    } else {
      const all = await Promise.allSettled(some.map((id) => one(api, id, rank, large, signal)));
      const wrong = all.flatMap((it) => (it.status === 'rejected' ? [it.reason as unknown] : []));
      if (wrong.length) throw wrong.find((error) => error instanceof SignedOut) ?? wrong[0];
      all.forEach((it, i) => {
        const mail = (it as PromiseFulfilledResult<RemoteMessage | null | Unsaid>).value;
        if (mail instanceof Unsaid) unsaid.push({ id: some[i]!, why: mail.why }); else if (mail) { messages.push(mail); bytes += mail.raw?.length ?? 0; }
      });
    }
    if (unsaid.length === some.length && !await answers(api, [...later, ...some], rank, signal)) { if (!done) throw unsaid[0]!.why; return { messages, done, later, broke: unsaid[0]!.why }; }
    later.push(...unsaid.map(({ id }) => id));
    done += some.length;
  }
  return { messages, done, later };
}
/** What `several` holds at the most before it is put away. */
export const isFull = (bytes: number): boolean => bytes >= HELD;

/** Every page of a list of mails, as ids. */
export async function list(api: Api, query: Query, rank: Rank, signal: AbortSignal, most = Infinity): Promise<string[]> {
  const ids: string[] = [];
  for (let pageToken: string | undefined; ;) {
    const page = await api.ask<{ messages?: { id: string }[]; nextPageToken?: string }>({ is: 'list', path: 'messages', query: { includeSpamTrash: true, maxResults: Math.min(500, most - ids.length), ...query, pageToken } }, rank, signal);
    for (const { id } of page.messages ?? []) ids.push(id);
    if (!page.nextPageToken || ids.length >= most) return ids;
    pageToken = page.nextPageToken;
  }
}
type Told = { message: { id: string }; labelIds?: string[] };
/** The ids in all the pages of the history since a point, for what happened to them. `lost`: the labels that some mail had taken off. */
async function since(api: Api, startHistoryId: string, historyTypes: string[], rank: Rank, signal: AbortSignal): Promise<{ deleted: Set<string>; labelled: Set<string>; lost: Set<string> }> {
  const deleted = new Set<string>(), labelled = new Set<string>(), lost = new Set<string>();
  for (let pageToken: string | undefined; ;) {
    const page = await api.ask<{ history?: { messagesDeleted?: Told[]; labelsAdded?: Told[]; labelsRemoved?: Told[] }[]; nextPageToken?: string }>({ is: 'history', path: 'history', query: { startHistoryId, historyTypes, maxResults: 500, pageToken }, most: 16 * MB }, rank, signal);
    for (const it of page.history ?? []) {
      for (const { message } of it.messagesDeleted ?? []) deleted.add(message.id);
      for (const { message } of [...it.labelsAdded ?? [], ...it.labelsRemoved ?? []]) labelled.add(message.id);
      for (const { labelIds = [] } of it.labelsRemoved ?? []) for (const label of labelIds) lost.add(label);
    }
    if (!page.nextPageToken) return { deleted, labelled, lost };
    pageToken = page.nextPageToken;
  }
}
const pointNow = async (api: Api, rank: Rank, signal: AbortSignal): Promise<string> => (await api.ask<{ historyId: string }>({ is: 'profile', path: 'profile' }, rank, signal)).historyId;
/** Which of Google's hidden labels this mailbox has. */
const hidden = async (api: Api, rank: Rank, signal: AbortSignal): Promise<string[]> => (await api.ask<{ labels?: { id: string }[] }>({ is: 'labels', path: 'labels' }, rank, signal)).labels?.flatMap(({ id }) => (isHidden([id]) ? [id] : [])) ?? [];
async function listEach(labels: readonly string[], run: (label: string) => Promise<string[]>): Promise<[string, string[]][]> {
  const out: [string, string[]][] = [];
  for (let i = 0; i < labels.length; i += AT_ONCE) {
    const chunk = labels.slice(i, i + AT_ONCE);
    const got = await Promise.all(chunk.map(async (label): Promise<[string, string[]]> => [label, await run(label)]));
    out.push(...got);
  }
  return out;
}
/**
 * Every mail that is there, the newest first. The pages of a list are made while others change the mailbox: when a mail is deleted for good in between, another one can fall between two pages.
 * The history tells whether that happened. Then it is listed again, and what any of the lists has counts.
 */
export async function everything(api: Api, rank: Rank, signal: AbortSignal): Promise<string[]> {
  const found = new Set<string>(), gone = new Set<string>(), not = new Set<string>();
  let ids: string[] = [];
  for (let round = 0; round < 4; round++) {
    const began = await pointNow(api, rank, signal);
    const hiddenLabels = await hidden(api, rank, signal);
    for (const [, hiddenIds] of await listEach(hiddenLabels, (label) => list(api, { labelIds: label }, rank, signal))) for (const id of hiddenIds) not.add(id);
    ids = await list(api, {}, rank, signal);
    for (const id of ids) found.add(id);
    const { deleted } = await since(api, began, ['messageDeleted'], rank, signal);
    for (const id of deleted) gone.add(id);
    if (!deleted.size) break;
  }
  const last = new Set(ids);
  return [...ids, ...[...found].filter((id) => !last.has(id))].filter((id) => !gone.has(id) && !not.has(id));
}
/**
 * How every mail stands, out of one list for each label: that costs a little for each five hundred, and not something for each mail. When a mail loses a label between two pages of its list, or is deleted, all behind it move up,
 * and one that nobody touched can fall between the two. So that list is made again, and a mail that nobody touched has a label when any of its lists has it. One that was touched itself can stand in two lists or in none:
 * the history names it, and it is asked how it stands now. Null: it was deleted meanwhile.
 */
export async function states(api: Api, rank: Rank, signal: AbortSignal): Promise<Map<string, string[] | null>> {
  const first = await pointNow(api, rank, signal), { labels = [] } = await api.ask<{ labels?: { id: string }[] }>({ is: 'labels', path: 'labels' }, rank, signal), all = new Map<string, string[] | null>();
  const counts = labels.map(({ id }) => id).filter((label) => isOwn(label) || ['INBOX', 'SENT', 'SPAM', 'TRASH', 'UNREAD', 'STARRED'].includes(label)), lists = new Map(counts.map((label) => [label, new Set<string>()]));
  for (let round = 0, due = counts; due.length && round < 4; round++) {
    const began = round ? await pointNow(api, rank, signal) : first;
    for (const [label, labelIds] of await listEach(due, (one) => list(api, { labelIds: one }, rank, signal))) for (const id of labelIds) lists.get(label)!.add(id);
    const { deleted, lost } = await since(api, began, ['labelRemoved', 'messageDeleted'], rank, signal);
    due = deleted.size ? counts : counts.filter((label) => lost.has(label));
  }
  for (const [label, ids] of lists) for (const id of ids) { const there = all.get(id); if (there) there.push(label); else all.set(id, [label]); }
  const { deleted, labelled } = await since(api, first, ['labelAdded', 'labelRemoved', 'messageDeleted'], rank, signal), again = [...labelled].filter((id) => !deleted.has(id));
  // What Google says nothing about now stays as the lists have it. It is told once more with the changes, whose point is older than all of this.
  (await api.many<Mail>(again.map((id) => getting(id, 'minimal')), rank, signal)).forEach((it, i) => { if (!(it instanceof No)) all.set(again[i]!, it.labelIds ?? []); else if (isGone(it)) all.set(again[i]!, null); });
  for (const id of deleted) all.set(id, null);
  return all;
}
