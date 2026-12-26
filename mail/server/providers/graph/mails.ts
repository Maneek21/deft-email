/** Mails as Microsoft gives them, and as the rest of the server knows them. https://learn.microsoft.com/en-us/graph/api/resources/message and https://learn.microsoft.com/en-us/graph/outlook-get-mime-message */
import { NotNow, SignedOut, SlowDown, type Ref, type RemoteMessage } from '../provider.ts';
import { isGone, isTrouble, No, part, pool, type Api } from './api.ts';
import type { Folders, State } from './folders.ts';
import { Broken, TooLong } from './line.ts';
import type { Rank } from './meter.ts';

export type Person = { emailAddress?: { name?: string; address?: string } };
export type Mail = {
  id: string; parentFolderId?: string; isRead?: boolean; isDraft?: boolean; flag?: { flagStatus?: string }; receivedDateTime?: string; createdDateTime?: string; lastModifiedDateTime?: string; changeKey?: string;
  internetMessageId?: string; internetMessageHeaders?: { name: string; value: string }[]; subject?: string; from?: Person; toRecipients?: Person[]; ccRecipients?: Person[]; sentDateTime?: string;
  singleValueExtendedProperties?: { id: string; value: string }[]; '@removed'?: { reason?: string };
};
/** How a mail stands and when it came. */
export const MARKS = 'id,parentFolderId,isRead,isDraft,flag,receivedDateTime,createdDateTime';
const HEAD = `${MARKS},subject,from,toRecipients,ccRecipients,sentDateTime,internetMessageId,internetMessageHeaders`;
/** PidTagMessageSize: https://learn.microsoft.com/en-us/office/client-developer/outlook/mapi/pidtagmessagesize-canonical-property. The size stands nowhere else. */
const SIZE = 'Integer 0x0E08';

const MB = 1024 * 1024;
/** Of several mails, one that is larger than this comes with its head, and all of them together hold about so much memory. */
const LARGE = 6 * MB, HELD = 16 * MB;
/** The same for mails that are asked for by their refs: the sync asks for no more than this together when it knows how large they are. */
export const BY_REF = 12 * MB;
/** A single one that somebody opens. Microsoft lets no mail be larger than 150 MB. */
export const LARGEST_ONE = 210 * MB;
/** So many run at the same time: one place stays free for whoever waits in front of the screen (meter.ts). */
export const AT_ONCE = 3;

/** A ref is Microsoft's own id of the mail, the kind that stays the same when it is moved: https://learn.microsoft.com/en-us/graph/outlook-immutable-id. Nothing else gets into an address. */
export const isId = (ref: Ref): boolean => /^[\w+/=-]{1,500}$/.test(ref);
export const timeOf = ({ receivedDateTime, createdDateTime }: Mail): number => { const at = Date.parse(receivedDateTime ?? createdDateTime ?? ''); return Number.isFinite(at) ? at : 0; };
/** Whether an answer says all that is needed to know how the mail stands. Of a change Microsoft may say only what has changed. */
export const isWhole = (mail: Mail): boolean => mail.parentFolderId !== undefined && mail.isRead !== undefined && mail.isDraft !== undefined && mail.flag !== undefined && mail.receivedDateTime !== undefined;

const line = (name: string, value: string | undefined) => (value ? `${name}: ${value.replace(/[\r\n]+[ \t]*/g, ' ')}\r\n` : '');
const people = (all: Person[] = []) => all.flatMap(({ emailAddress: { name = '', address } = {} }) => (address ? [name && name !== address ? `"${name.replace(/["\\]/g, '')}" <${address}>` : address] : [])).join(', ');
/** The head from what Microsoft read in it. Our own mail has no lines of its way there, so it is put together. It is as good as the mail itself only for looking. */
export function headOf(mail: Mail): Uint8Array {
  const all = mail.internetMessageHeaders ?? [], has = new Set(all.map((one) => one.name.toLowerCase())), at = Date.parse(mail.sentDateTime ?? '');
  const more: [string, string | undefined][] = [['Message-ID', mail.internetMessageId], ['Date', Number.isFinite(at) ? new Date(at).toUTCString().replace('GMT', '+0000') : undefined], ['From', mail.from && people([mail.from])], ['To', people(mail.toRecipients)], ['Cc', people(mail.ccRecipients)], ['Subject', mail.subject]];
  return new TextEncoder().encode(`${all.map((one) => line(one.name, one.value)).join('')}${more.map(([name, value]) => (has.has(name.toLowerCase()) ? '' : line(name, value))).join('')}\r\n`);
}
const NOTHING = new Uint8Array(0);
/** Threads are made from the lines of the mails, as over IMAP: Microsoft does not say how it makes its own numbers of conversations, and people write that one changes when somebody else answers. */
const remote = (id: string, at: number, state: State, raw: Uint8Array | null, headers: Uint8Array | null, size: number): RemoteMessage => ({ ref: id, threadRef: null, ...state, at, raw, headers, size });
/** Only how it stands. Whoever has the mail already learns that from it, and whoever has not fetches the rest. */
export const marksOnly = (mail: Mail, state: State): RemoteMessage => remote(mail.id, timeOf(mail), state, null, NOTHING, 0);

export const marks = (api: Api, id: string, rank: Rank, signal: AbortSignal): Promise<Mail> => api.ask<Mail>({ path: `messages/${part(id)}`, query: { $select: MARKS } }, rank, signal);
/** The bytes. A mail on its way to us is written anew by Microsoft each time; its head and what it holds stay the same. */
const value = async (api: Api, id: string, most: number, rank: Rank, signal: AbortSignal): Promise<Uint8Array> => { const { body } = await api.bytes({ path: `messages/${part(id)}/$value`, most }, rank, signal); if (!body.length) throw new No('odd-answer', 'We could not read what Microsoft answered.', 'It is tried again by itself.', 502); return new Uint8Array(body.buffer, body.byteOffset, body.byteLength); };
/** Its true head, without the text behind it. */
export const headBytes = async (api: Api, id: string, rank: Rank, signal: AbortSignal): Promise<Uint8Array> => { const { body } = await api.bytes({ path: `messages/${part(id)}/$value`, onlyHead: true, most: MB }, rank, signal); return new Uint8Array(body.buffer, body.byteOffset, body.byteLength); };
const sizeOf = async (api: Api, id: string, rank: Rank, signal: AbortSignal, atLeast: number): Promise<number> => {
  try { const it = await api.ask<Mail>({ path: `messages/${part(id)}`, query: { $select: 'id', $expand: `singleValueExtendedProperties($filter=id eq '${SIZE}')` } }, rank, signal); return Math.max(atLeast, Number(it.singleValueExtendedProperties?.[0]?.value) || 0); }
  catch (error) { if (signal.aborted || !(error instanceof No)) throw error; return atLeast; }
};

/** What Microsoft says is about this one mail, or about nothing: not that it is gone. */
const isSick = (error: unknown) => error instanceof TooLong || error instanceof No;
const isFinal = (error: unknown, signal: AbortSignal) => signal.aborted || error instanceof SignedOut || error instanceof SlowDown || !(isSick(error) || error instanceof Broken);
export const notNow = (): NotNow => new NotNow('Microsoft has trouble with this mail right now.', 'It is still there. Open it again in a few minutes.');
/** Microsoft gave neither the mail nor its head, and why. */
class Unsaid { readonly why: unknown; constructor(why: unknown) { this.why = why; } }

/** Whole, or with its head. Null: it is gone, or lies where nobody sees it. `known`: how it stands, when that was just said. Of a mail without a head nobody could say which one it is, so its marks alone do not count as an answer. */
async function one(api: Api, folders: Folders, id: string, rank: Rank, most: number, signal: AbortSignal, known?: Mail): Promise<RemoteMessage | null | Unsaid> {
  let why: unknown, mail = known, state = known ? folders.stateOf(known) : null;
  try {
    // Nobody has just said how it stands, or its folder is not there any more.
    if (!state) { mail = await marks(api, id, rank, signal); state = folders.stateOf(mail); }
    // A folder that was made since the folders were read.
    if (!state && mail && !mail.isDraft && !folders.of(mail.parentFolderId)) { await folders.now(rank, signal); state = folders.stateOf(mail); }
    if (!state || !mail) return null;
    const at = timeOf(mail);
    if (most > 0) try { const raw = await value(api, id, most, rank, signal); return remote(id, at, state, raw, null, raw.length); } catch (error) { if (isGone(error)) return null; if (isFinal(error, signal)) throw error; why = error; }
    // Too large to come along now, or its text does not come. Its head does.
    if (!isTrouble(why)) try { const head = await headBytes(api, id, rank, signal); return remote(id, at, state, null, head, await sizeOf(api, id, rank, signal, why instanceof TooLong ? most : 0)); } catch (error) { if (isGone(error)) return null; if (isFinal(error, signal)) throw error; why ??= error; }
    const said = await api.ask<Mail>({ path: `messages/${part(id)}`, query: { $select: HEAD } }, rank, signal);
    // Only its text does not come, and not because of the mail: then it can come in a while.
    return { ...remote(id, at, folders.stateOf(said) ?? state, null, headOf(said), 0), ...(isTrouble(why) ? { notNow: { text: notNow().text, fix: notNow().fix } } : {}) };
  } catch (error) { if (isGone(error)) return null; if (isFinal(error, signal)) throw error; return new Unsaid(why ?? error); }
}
/** One alone, for somebody who opens it. */
export async function whole(api: Api, folders: Folders, id: string, rank: Rank, signal: AbortSignal): Promise<RemoteMessage | null> {
  const mail = await one(api, folders, id, rank, LARGEST_ONE, signal);
  if (mail instanceof Unsaid) throw mail.why instanceof Broken ? mail.why : notNow();
  return mail;
}
/** Its bytes and nothing less. */
export async function bytes(api: Api, id: string, signal: AbortSignal): Promise<Uint8Array | null> {
  try { return await value(api, id, LARGEST_ONE, 'person', signal); } catch (error) { if (isGone(error)) return null; throw error instanceof No ? notNow() : error; }
}

/** So many mails are asked for to know whether Microsoft answers about mail at all. All of them can not be sick. */
const ASKED = 5;
/** Whether Microsoft answers about other mail right now: then what it does not say is about these ones. */
export async function answers(api: Api, not: Iterable<string>, rank: Rank, signal: AbortSignal): Promise<boolean> {
  const these = new Set(not);
  try {
    const { value: some = [] } = await api.ask<{ value?: Mail[] }>({ path: 'messages', query: { $select: 'id', $top: 50 } }, rank, signal);
    for (const { id } of some.filter((it) => !these.has(it.id)).slice(0, ASKED)) try { await api.ask({ path: `messages/${part(id)}`, query: { $select: HEAD } }, rank, signal); return true; } catch (error) { if (isGone(error)) return true; if (isFinal(error, signal)) throw error; }
    return false;
  } catch (error) { if (isFinal(error, signal)) throw error; return false; }
}

/** `later`: Microsoft says nothing about these right now, though it answers about others. `broke`: it answers about no mail any more, and what is behind `done` was not asked for. */
export type Got = { messages: RemoteMessage[]; done: number; later: string[]; gone: string[]; broke?: unknown };
/**
 * Several mails at the same time, in their order. `enough`: asked after each few of them whether to stop, with the bytes that are held. Without it all of them come, and when there is no room any more the rest comes with the head.
 * What one mail does not give stops no other. When nothing at all is answered it throws, and nobody has got anywhere.
 */
export async function several(api: Api, folders: Folders, all: { id: string; known?: Mail }[], rank: Rank, signal: AbortSignal, enough?: (done: number, bytes: number) => boolean, large = LARGE): Promise<Got> {
  const messages: RemoteMessage[] = [], later: string[] = [], gone: string[] = [];
  let bytes = 0, done = 0;
  while (done < all.length && !(done > 0 && enough?.(done, bytes))) {
    const some = all.slice(done, done + (rank === 'person' ? AT_ONCE + 1 : AT_ONCE)), got = await pool(some, some.length, (it) => one(api, folders, it.id, rank, bytes >= 2 * HELD ? 0 : large, signal, it.known)), unsaid: { id: string; why: unknown }[] = [];
    got.forEach((mail, i) => { const { id } = some[i]!; if (mail instanceof Unsaid) unsaid.push({ id, why: mail.why }); else if (mail) { messages.push(mail); bytes += mail.raw?.length ?? 0; } else gone.push(id); });
    if (unsaid.length === some.length && !await answers(api, [...later, ...some.map((it) => it.id)], rank, signal)) { if (!done) throw unsaid[0]!.why; return { messages, done, later, gone, broke: unsaid[0]!.why }; }
    later.push(...unsaid.map(({ id }) => id));
    done += some.length;
  }
  return { messages, done, later, gone };
}
/** What `several` holds at the most before it is put away. */
export const isFull = (bytes: number): boolean => bytes >= HELD;

/** How these mails stand now. Null: it is not there any more. `later`: nothing was said about these, though Microsoft answers about others. */
export async function standing(api: Api, ids: string[], rank: Rank, signal: AbortSignal): Promise<{ known: Map<string, Mail | null>; later: string[] }> {
  const known = new Map<string, Mail | null>(), later: string[] = [];
  let why: unknown;
  await pool(ids, AT_ONCE, async (id) => {
    try { known.set(id, await marks(api, id, rank, signal)); }
    catch (error) { if (isGone(error)) known.set(id, null); else if (isFinal(error, signal)) throw error; else { why = error; later.push(id); } }
  });
  if (later.length && !known.size && !await answers(api, later, rank, signal)) throw why;
  return { known, later };
}
