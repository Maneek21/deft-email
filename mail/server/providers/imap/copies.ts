/** Our own mail on the server: the copy in Sent, and drafts. We always look before we put something there. */
import type { ImapFlow } from 'imapflow';
import type { FrozenMail, Ref } from '../provider.ts';
import { boxFor, readRef, refOf, type Box, type Boxes } from './boxes.ts';
import { openBox, Shut, sure } from './lines.ts';
import { bring, find, LOOK } from './load.ts';
import { pack, pieces } from './uids.ts';
import { inAllMail, remove } from './write.ts';
import { Trouble } from './words.ts';

/** The headers that the send slice writes into every mail of ours (`server/content/build.ts`). */
export const OPERATION = 'x-deft-mail-operation', DRAFT = 'x-deft-mail-draft';
const HEADERS = ['message-id', OPERATION, DRAFT], DAY = 86_400_000;

function headersOf(bytes: Uint8Array): Map<string, string> {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 256 * 1024)).toString('latin1'), end = text.search(/\r?\n\r?\n/);
  const lines = (end < 0 ? text : text.slice(0, end)).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/);
  return new Map(lines.map((line) => { const at = line.indexOf(':'); return [line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()] as const; }).reverse());
}

const bare = (id: string | undefined) => (id ?? '').replace(/[<>\s]/g, '');
export type Wanted = { operation: string; messageId: string } | { draft: string };
/** Whether these headers are those of the mail we look for. */
function fits(headers: Map<string, string>, wanted: Wanted): boolean {
  if (!('messageId' in wanted)) return !!wanted.draft && headers.get(DRAFT) === wanted.draft;
  return (!!wanted.operation && headers.get(OPERATION) === wanted.operation) || (!!bare(wanted.messageId) && bare(headers.get('message-id')) === bare(wanted.messageId));
}

/** Looks through a folder ourselves: not every server can search for headers it does not know. The newest that fits. */
async function lookIn(line: ImapFlow, boxes: Boxes, box: Box, wanted: Wanted, since: number): Promise<{ uid: number; validity: string; emailId: string | undefined } | null> {
  const open = await openBox(line, box.path, { fresh: true });
  if (!open.exists) return null;
  const uids = new Set(await find(line, { since: new Date(Math.max(since - 2 * DAY, 0)) }));
  // By its id also when the server gave the copy another time.
  if ('messageId' in wanted && bare(wanted.messageId)) for (const uid of (await line.search({ header: { 'message-id': bare(wanted.messageId) } }, { uid: true })) || []) uids.add(uid);
  let best: { uid: number; validity: string; emailId: string | undefined } | null = null;
  for (const some of pieces([...uids].sort((a, b) => b - a), 500)) {
    await bring(line, boxes, some, { ...LOOK, headers: HEADERS }, (row) => {
      if (!row.flags!.has('\\Deleted') && row.uid > (best?.uid ?? 0) && fits(headersOf(row.headers!), wanted)) best = { uid: row.uid, validity: open.validity, emailId: row.emailId };
    });
    if (best) break;
  }
  return best;
}

export async function findSent(line: ImapFlow, boxes: Boxes, wanted: Wanted, since: number): Promise<{ is: 'found'; ref: Ref } | { is: 'absent' } | { is: 'cannot-tell' }> {
  const sent = boxes.list.find((one) => one.role === 'sent');
  if (!sent) return { is: 'cannot-tell' };
  try {
    const found = await lookIn(line, boxes, sent, wanted, since);
    if (!found) return { is: 'absent' };
    const ref = boxes.gmail ? await inAllMail(line, boxes, found.emailId) : refOf(sent.path, found.validity, found.uid);
    return ref ? { is: 'found', ref } : { is: 'cannot-tell' };
  } catch (error) {
    if (error instanceof Shut || (error instanceof Trouble && error.code === 'refused')) return { is: 'cannot-tell' };
    throw error;
  }
}

/** Puts a message into a folder and says where it is. */
async function put(line: ImapFlow, box: Box, mime: Uint8Array, flags: string[], at: Date): Promise<Ref> {
  const answer = await sure(line, () => line.append(box.path, Buffer.from(mime.buffer, mime.byteOffset, mime.byteLength), flags, at));
  if (answer.uid && answer.uidValidity) return refOf(box.path, String(answer.uidValidity), answer.uid);
  const id = headersOf(mime).get('message-id'), open = await openBox(line, box.path, { fresh: true });
  const found = (id ? await find(line, { header: { 'message-id': id } }) : []).at(-1) ?? (open.uidNext > 1 ? open.uidNext - 1 : 0);
  return refOf(box.path, open.validity, found);
}

/** When it was written, by its own Date. */
export const dateOf = (mail: FrozenMail): number => { const at = Date.parse(headersOf(mail.copy).get('date') ?? ''); return Number.isFinite(at) ? at : Date.now(); };

export async function fileCopy(line: ImapFlow, boxes: Boxes, mail: FrozenMail): Promise<Ref> {
  const at = dateOf(mail), sent = await boxFor(line, boxes, 'sent'), there = await findSent(line, boxes, mail, Math.min(at, Date.now() - 2 * DAY));
  if (there.is === 'found') return there.ref;
  // Not being able to look is no reason to put a second one there.
  if (there.is === 'cannot-tell') throw new Trouble('refused', 'We could not look into your Sent folder.', 'It is tried again by itself.');
  const ref = await put(line, sent, mail.copy, ['\\Seen'], new Date(at));
  if (!boxes.gmail) return ref;
  const now = await findSent(line, boxes, mail, at);
  if (now.is !== 'found') throw new Trouble('not-shown', 'The copy is in Sent, but your mail server does not show it yet.', 'It is looked for again by itself.');
  return now.ref;
}

/** The new copy first, then the old one goes. If the line breaks between the two there are two for a while, never none. */
export async function saveDraft(line: ImapFlow, boxes: Boxes, before: Ref | null, mime: Uint8Array): Promise<Ref> {
  const drafts = await boxFor(line, boxes, 'drafts'), ref = await put(line, drafts, mime, ['\\Draft', '\\Seen'], new Date()), { uid, validity } = readRef(ref);
  const old = new Set<number>(), id = headersOf(mime).get(DRAFT), open = await openBox(line, drafts.path, { write: true, fresh: true });
  if (open.validity !== validity) return ref;
  // Older copies of this very draft, also one that a broken line left behind.
  if (id) for (const one of (await line.search({ header: { [DRAFT]: id } }, { uid: true })) || []) if (one < uid) old.add(one);
  if (before) { const was = parse(before); if (was && was.path === drafts.path && was.validity === validity && was.uid < uid) old.add(was.uid); }
  const ours: number[] = [];
  if (old.size) for await (const row of line.fetch(pack(old), { uid: true, headers: HEADERS }, { uid: true })) {
    if (!row.headers || !old.has(row.uid)) continue;
    const theirs = headersOf(row.headers).get(DRAFT);
    if (id === undefined || theirs === id || (theirs === undefined && before && parse(before)?.uid === row.uid)) ours.push(row.uid);
  }
  await remove(line, ours);
  return ref;
}
const parse = (ref: Ref) => { try { return readRef(ref); } catch { return null; } };

export async function dropDraft(line: ImapFlow, boxes: Boxes, ref: Ref): Promise<void> {
  const was = parse(ref), drafts = boxes.list.find((one) => one.role === 'drafts');
  if (!was || !drafts || was.path !== drafts.path) return;
  const open = await openBox(line, drafts.path, { write: true });
  if (open.validity === was.validity && (await find(line, { uid: String(was.uid) })).length) await remove(line, [was.uid]);
}
