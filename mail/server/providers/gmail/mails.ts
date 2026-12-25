/** Mails as Google gives them, and as the rest of the server knows them. https://developers.google.com/workspace/gmail/api/guides/labels, reference users.messages */
import type { Place } from '../../../shared/types.ts';
import { SignedOut, SlowDown, type Ref, type RemoteMessage } from '../provider.ts';
import { isGone, No, type Api, type Call, type Query } from './api.ts';
import { Broken, TooLong } from './line.ts';
import type { Rank } from './meter.ts';

export type Mail = { id: string; threadId: string; labelIds?: string[]; internalDate?: string; sizeEstimate?: number; raw?: string; payload?: { headers?: { name: string; value: string }[] } };
export type State = { place: Place; labels: string[]; unread: boolean; starred: boolean };

const MB = 1024 * 1024;
/** Of several mails, one that is larger than this comes with its head, and all of them together hold about so much memory. */
const LARGE = 6 * MB, HELD = 16 * MB;
/** The same for mails that are asked for by their refs: the sync asks for no more than this together when it knows how large they are. */
export const BY_REF = 12 * MB;
/** A single one that somebody opens. */
const LARGEST_ONE = 100 * MB;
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

/** It is this one mail that can not be given, and not Google or the line. */
const isSick = (error: unknown) => error instanceof TooLong || (error instanceof No && error.status >= 400);
/** Whole, or with its head, or at least with what its labels say. Null: it is gone, hidden, or Google can say nothing about it. A line that always breaks at one mail counts as that mail's fault, when the next question about it is answered. */
async function one(api: Api, id: string, rank: Rank, most: number, heard: (bytes: number) => void, signal: AbortSignal): Promise<RemoteMessage | null> {
  for (const format of most > 0 ? ['raw', 'metadata', 'minimal'] as const : ['metadata', 'minimal'] as const) {
    try {
      const mail = await api.ask<Mail>(getting(id, format, format === 'raw' ? { most: inJson(most), heard } : { most: 2 * MB }), rank, signal);
      return isHidden(mail.labelIds ?? []) ? null : remote(mail);
    } catch (error) {
      if (isGone(error)) return null;
      if (signal.aborted || error instanceof SignedOut || error instanceof SlowDown || !(isSick(error) || (format === 'raw' && error instanceof Broken))) throw error;
    }
  }
  return null;
}
export async function whole(api: Api, id: string, rank: Rank, signal: AbortSignal): Promise<RemoteMessage | null> { return one(api, id, rank, LARGEST_ONE, () => {}, signal); }

/**
 * Several mails at the same time, in their order. `enough`: asked after each few of them whether to go on, with the bytes that are held; what is left out is not in `done`.
 * Without it all of them come, and when there is no room any more the rest comes with the head.
 */
export async function several(api: Api, ids: string[], rank: Rank, signal: AbortSignal, enough?: (done: number) => boolean, large = LARGE): Promise<{ messages: RemoteMessage[]; done: number }> {
  const messages: RemoteMessage[] = [];
  let bytes = 0, done = 0;
  while (done < ids.length && !(enough && done > 0 && (bytes >= HELD || enough(done)))) {
    const some = ids.slice(done, done + AT_ONCE), stop = new AbortController(), both = AbortSignal.any([signal, stop.signal]);
    try { for (const mail of await Promise.all(some.map((id) => one(api, id, rank, bytes >= 2 * HELD ? 0 : large, () => {}, both)))) if (mail) { messages.push(mail); bytes += mail.raw?.length ?? 0; } }
    // One that breaks stops the others: nobody waits for them any more.
    catch (error) { stop.abort(error); throw error; }
    done += some.length;
  }
  return { messages, done };
}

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
/** Which of Google's hidden labels this mailbox has. */
const hidden = async (api: Api, rank: Rank, signal: AbortSignal): Promise<string[]> => (await api.ask<{ labels?: { id: string }[] }>({ is: 'labels', path: 'labels' }, rank, signal)).labels?.flatMap(({ id }) => (isHidden([id]) ? [id] : [])) ?? [];
/**
 * Every mail that is there, the newest first. The pages of a list are made while others change the mailbox: when a mail is deleted for good in between, another one can fall between two pages.
 * The history tells whether that happened. Then it is listed again, and what any of the lists has counts.
 */
export async function everything(api: Api, rank: Rank, signal: AbortSignal): Promise<string[]> {
  const found = new Set<string>(), gone = new Set<string>(), not = new Set<string>();
  let ids: string[] = [];
  for (let round = 0; round < 4; round++) {
    const { historyId } = await api.ask<{ historyId: string }>({ is: 'profile', path: 'profile' }, rank, signal);
    for (const label of await hidden(api, rank, signal)) for (const id of await list(api, { labelIds: label }, rank, signal)) not.add(id);
    ids = await list(api, {}, rank, signal);
    for (const id of ids) found.add(id);
    const deleted = await api.ask<{ history?: { messagesDeleted?: { message: { id: string } }[] }[]; nextPageToken?: string }>({ is: 'history', path: 'history', query: { startHistoryId: historyId, historyTypes: 'messageDeleted', maxResults: 500 } }, rank, signal);
    const some = deleted.history?.flatMap((it) => it.messagesDeleted?.map(({ message }) => message.id) ?? []) ?? [];
    for (const id of some) gone.add(id);
    if (!some.length) break;
  }
  const last = new Set(ids);
  return [...ids, ...[...found].filter((id) => !last.has(id))].filter((id) => !gone.has(id) && !not.has(id));
}
/** How every mail stands, out of one list for each label: that costs a little for each five hundred, and not something for each mail. */
export async function states(api: Api, rank: Rank, signal: AbortSignal): Promise<Map<string, string[]>> {
  const { labels = [] } = await api.ask<{ labels?: { id: string }[] }>({ is: 'labels', path: 'labels' }, rank, signal), all = new Map<string, string[]>();
  for (const { id: label } of labels) {
    if (!isOwn(label) && !['INBOX', 'SENT', 'SPAM', 'TRASH', 'UNREAD', 'STARRED'].includes(label)) continue;
    for (const id of await list(api, { labelIds: label }, rank, signal)) { const there = all.get(id); if (there) there.push(label); else all.set(id, [label]); }
  }
  return all;
}
