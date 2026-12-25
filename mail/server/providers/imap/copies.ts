/** Our own mail on the server: the copy in Sent, and drafts. We always look before we put something there. */
import { createHash } from 'node:crypto';
import type { ImapFlow } from 'imapflow';
import { isNo, type FrozenMail, type Ref } from '../provider.ts';
import { boxFor, readRef, refOf, type Box, type Boxes } from './boxes.ts';
import { openBox, Shut, sure } from './lines.ts';
import { bring, find, LOOK, refusal, rowsOf, time } from './load.ts';
import { pack, pieces } from './uids.ts';
import { inAllMail, remove } from './write.ts';
import { Gone, Trouble } from './words.ts';

/** The headers that the send slice writes into every mail of ours (`server/content/build.ts`). */
export const OPERATION = 'x-deft-mail-operation', DRAFT = 'x-deft-mail-draft';
const HEADERS = ['message-id', OPERATION, DRAFT], DAY = 86_400_000;

function headersOf(bytes: Uint8Array): Map<string, string> {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 256 * 1024)).toString('latin1'), end = text.search(/\r?\n\r?\n/);
  const lines = (end < 0 ? text : text.slice(0, end)).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/);
  return new Map(lines.map((line) => { const at = line.indexOf(':'); return [line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()] as const; }).reverse());
}

const bare = (id: string | undefined) => (id ?? '').replace(/[<>\s]/g, '');
export type Wanted = { operation: string; messageId: string } | { draft: string; elsewhere?: true };
/** Whether these headers are those of the mail we look for. */
function fits(headers: Map<string, string>, wanted: Wanted): boolean {
  if (!('messageId' in wanted)) return !!wanted.draft && headers.get(DRAFT) === wanted.draft && !(wanted.elsewhere && headers.get(OPERATION));
  return (!!wanted.operation && headers.get(OPERATION) === wanted.operation) || (!!bare(wanted.messageId) && bare(headers.get('message-id')) === bare(wanted.messageId));
}

type Found = { uid: number; validity: string; emailId: string | undefined };
/** The clock of the server can be behind ours by this much. */
const CLOCKS = 10 * 60_000;
/**
 * Looks through a folder ourselves: not every server can search for headers it does not know. The newest that fits. `ids`: its Message-IDs, to find it also when the server gave the copy another time.
 * Some mail may be there that the server does not hand out. When its own search names one of those by its Message-ID, it is the one (`blind`). Of the others nobody can tell, except that a mail that lay there before ours was
 * written (`from`) is another one. Then the answer is that nobody knows, and not that there is none.
 */
async function lookIn(line: ImapFlow, boxes: Boxes, box: Box, is: (headers: Map<string, string>) => boolean, since: number, ids: string[] = [], from = since, blind = true, except: Ref[] = []): Promise<Found | 'nobody-knows' | null> {
  const open = await openBox(line, box.path, { fresh: true });
  if (!open.exists) return null;
  const uids = new Set(await find(line, { since: new Date(Math.max(since - 2 * DAY, 0)) })), named = new Set<number>(), hidden: number[] = [];
  for (const id of ids.filter(Boolean)) for (const uid of (await line.search({ header: { 'message-id': id } }, { uid: true })) || []) named.add(uid);
  for (const uid of named) uids.add(uid);
  for (const uid of uids) if (except.includes(refOf(box.path, open.validity, uid))) uids.delete(uid);
  let best: Found | null = null;
  for (const some of pieces([...uids].sort((a, b) => b - a), 500)) {
    hidden.push(...await bring(line, boxes, some, { ...LOOK, headers: HEADERS }, (row) => {
      if (!row.flags!.has('\\Deleted') && row.uid > (best?.uid ?? 0) && is(headersOf(row.headers!))) best = { uid: row.uid, validity: open.validity, emailId: row.emailId };
    }).catch((error: unknown) => { refusal(error); return some; }));
    if (best) return best;
  }
  const left = hidden.length && blind ? await find(line, { uid: pack(hidden), deleted: false }) : [], its = left.filter((uid) => named.has(uid)).at(-1);
  if (its !== undefined) return { uid: its, validity: open.validity, emailId: (await rowsOf(line, boxes, [its], LOOK)).get(its)?.emailId };
  const old = new Set<number>();
  if (left.length) await bring(line, boxes, left, { uid: true, internalDate: true }, (row) => { if (time(row) < from - CLOCKS) old.add(row.uid); });
  return left.some((uid) => !old.has(uid)) ? 'nobody-knows' : null;
}

export async function findSent(line: ImapFlow, boxes: Boxes, wanted: Wanted, since: number, from = since): Promise<{ is: 'found'; ref: Ref } | { is: 'absent' } | { is: 'cannot-tell' }> {
  const sent = boxes.list.find((one) => one.role === 'sent');
  if (!sent) return { is: 'cannot-tell' };
  try {
    const found = await lookIn(line, boxes, sent, (headers) => fits(headers, wanted), since, 'messageId' in wanted ? [bare(wanted.messageId)] : [], from);
    if (!found) return { is: 'absent' };
    if (found === 'nobody-knows') return { is: 'cannot-tell' };
    const ref = boxes.gmail ? await inAllMail(line, boxes, found.emailId) : refOf(sent.path, found.validity, found.uid);
    return ref ? { is: 'found', ref } : { is: 'cannot-tell' };
  } catch (error) {
    if (error instanceof Shut || (error instanceof Trouble && error.code === 'refused')) return { is: 'cannot-tell' };
    throw error;
  }
}

const notShown = () => new Trouble('not-shown', 'The copy is there, but your mail server does not show it yet.', 'It is looked for again by itself.');
/** Puts a message into a folder and says where it is. A server that names no number for it (APPENDUID) must show it with our headers. No number is guessed. */
async function put(line: ImapFlow, boxes: Boxes, box: Box, mime: Uint8Array, flags: string[], at: Date, /** Whether it may lie there by now, also when nobody heard of it. */ may = { be: false }): Promise<Ref> {
  may.be = true;
  const answer = await sure(line, () => line.append(box.path, Buffer.from(mime.buffer, mime.byteOffset, mime.byteLength), flags, at)).catch((error: unknown) => {
    // A no of the server. Every other end is that of the line, and says nothing.
    may.be = !isNo(error) && !/^(NO|BAD)$/.test((error as { responseStatus?: string }).responseStatus ?? '');
    throw error;
  });
  if (answer.uid && answer.uidValidity) return refOf(box.path, String(answer.uidValidity), answer.uid);
  const own = headersOf(mime), same = (theirs: Map<string, string>) => HEADERS.some((name) => own.has(name)) && HEADERS.every((name) => own.get(name) === theirs.get(name));
  const found = await lookIn(line, boxes, box, same, at.getTime(), [bare(own.get('message-id'))], at.getTime(), false);
  if (!found || found === 'nobody-knows') throw notShown();
  return refOf(box.path, found.validity, found.uid);
}

/** When it was written, by its own Date. */
export const dateOf = (mail: FrozenMail): number => { const at = Date.parse(headersOf(mail.copy).get('date') ?? ''); return Number.isFinite(at) ? at : Date.now(); };

export async function fileCopy(line: ImapFlow, boxes: Boxes, mail: FrozenMail): Promise<Ref> {
  const at = dateOf(mail), sent = await boxFor(line, boxes, 'sent'), there = await findSent(line, boxes, mail, Math.min(at, Date.now() - 2 * DAY), at);
  if (there.is === 'found') return there.ref;
  // Not being able to look is no reason to put a second one there.
  if (there.is === 'cannot-tell') throw new Trouble('refused', 'We could not look into your Sent folder.', 'It is tried again by itself.');
  const ref = await put(line, boxes, sent, mail.copy, ['\\Seen'], new Date(at));
  if (!boxes.gmail) return ref;
  const now = await findSent(line, boxes, mail, at);
  if (now.is !== 'found') throw notShown();
  return now.ref;
}

/**
 * The new copy first, then the old one goes. If the line breaks between the two there are two for a while, never none.
 * What goes is the one before, because a mail never changes at its place, and copies that a broken line left behind: those hold byte for byte what was written here (`wrote`). A copy that was edited in another program stays,
 * whatever its headers say. After a restart nobody remembers what was written; then whoever keeps the copies finds what was left behind (`findDraft`).
 * When the one before is `Gone`, somebody changed, sent or deleted it, also while ours was on its way. Then ours goes again.
 */
export async function saveDraft(line: ImapFlow, boxes: Boxes, before: Ref | null, mime: Uint8Array, wrote: Set<string>, may = { be: false }): Promise<Ref> {
  if (before !== null && !await isDraft(line, boxes, before)) throw new Gone();
  if (wrote.size > 200) wrote.clear();
  wrote.add(markOf(mime));
  const drafts = await boxFor(line, boxes, 'drafts'), ref = await put(line, boxes, drafts, mime, ['\\Draft', '\\Seen'], new Date(), may), { uid, validity } = readRef(ref);
  const own = headersOf(mime), id = own.get(DRAFT), was = before ? parse(before) : null, open = await openBox(line, drafts.path, { write: true, fresh: true });
  if (open.validity !== validity || !id) return ref;
  const known = was && was.path === drafts.path && was.validity === validity ? was.uid : 0;
  if (before !== null && !await isUnmarked(line, known)) { await remove(line, [uid]); throw new Gone(); }
  const old = new Set([known, ...(await line.search({ header: { [DRAFT]: id } }, { uid: true })) || []].filter((one) => one > 0 && one < uid)), gone: number[] = [], perhaps: number[] = [];
  for (const some of pieces([...old])) await bring(line, boxes, some, { uid: true, headers: HEADERS }, (row) => {
    const theirs = headersOf(row.headers!);
    if (theirs.get(DRAFT) !== id) return;
    if (row.uid === known) gone.push(row.uid); else if (bare(theirs.get('message-id')) === bare(own.get('message-id'))) perhaps.push(row.uid);
  });
  for (const one of perhaps) { const row = await line.fetchOne(String(one), { uid: true, source: true }, { uid: true }); if (row && row.source && wrote.has(markOf(row.source))) gone.push(one); }
  await remove(line, gone);
  return ref;
}
const markOf = (mime: Uint8Array) => createHash('sha256').update(mime).digest('base64');
const parse = (ref: Ref) => { try { return readRef(ref); } catch { return null; } };
const draftsOf = (boxes: Boxes) => boxes.list.find((one) => one.role === 'drafts');

/** Whether a mail lies there. Many programs only mark a draft as deleted once they have changed or sent it, and leave it until the folder is cleared. */
const isUnmarked = async (line: ImapFlow, uid: number): Promise<boolean> => uid > 0 && (await find(line, { uid: String(uid), deleted: false })).length > 0;
/** Whether this place in Drafts still holds its draft. */
export async function isDraft(line: ImapFlow, boxes: Boxes, ref: Ref): Promise<boolean> {
  const was = parse(ref), drafts = draftsOf(boxes);
  return !!was && !!drafts && was.path === drafts.path && (await openBox(line, drafts.path, { fresh: true })).validity === was.validity && isUnmarked(line, was.uid);
}

/** Null when nobody can tell, too: another program can not open and send what the server does not hand out. */
export async function findDraft(line: ImapFlow, boxes: Boxes, draft: string, ids: string[], except: Ref[] = []): Promise<Ref | null> {
  const drafts = draftsOf(boxes), found = drafts && draft ? await lookIn(line, boxes, drafts, (headers) => headers.get(DRAFT) === draft, 0, ids.map(bare), 0, true, except) : null;
  return found && found !== 'nobody-knows' ? refOf(drafts!.path, found.validity, found.uid) : null;
}

/** The line can break after it was taken away and before we heard it. The next try finds nothing there and says so: by then somebody else can have sent it as well. */
export async function dropDraft(line: ImapFlow, boxes: Boxes, ref: Ref): Promise<'dropped' | 'gone'> {
  if (!await isDraft(line, boxes, ref)) return 'gone';
  const { path, uid, validity } = readRef(ref), ours: number[] = [];
  // Another program can have made the folder anew since we looked. Then the same number is another draft.
  if ((await openBox(line, path, { write: true })).validity !== validity) return 'gone';
  // One that the server does not hand out is known by its number: what lies there never changes.
  ours.push(...await bring(line, boxes, [uid], { uid: true, headers: HEADERS }, (row) => { if (headersOf(row.headers!).get(DRAFT)) ours.push(row.uid); }));
  await remove(line, ours);
  return ours.length ? 'dropped' : 'gone';
}
