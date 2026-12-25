/** Bringing messages over: whole when they are of a normal size, only their headers when they are big. A message the server cannot give stops only itself. */
import type { FetchMessageObject, FetchQueryObject, ImapFlow, SearchObject } from 'imapflow';
import type { Ref, RemoteMessage } from '../provider.ts';
import { alive, openBox, Shut, sure } from './lines.ts';
import { refOf, stateOf, type Box, type Boxes } from './boxes.ts';
import { suspectsOf } from './suspects.ts';
import { pack, pieces } from './uids.ts';
import { inWords, refused, Trouble } from './words.ts';

export const LOOK: FetchQueryObject = { uid: true, flags: true, labels: true };
/** While it answers, a server may also tell what someone else just did. Such a line has the marks but not the labels or the size: it is no answer to us, and the change comes again later. */
export const entire = (boxes: Boxes, row: FetchMessageObject): boolean => !!row.flags && (!boxes.gmail || !!row.labels);
/** `whole`: messages up to this size come whole. `budget` counts down over several calls; what no longer fits comes with its headers. */
export type Room = { whole: number; budget: number };

export const time = (row: FetchMessageObject) => { const at = row.internalDate instanceof Date ? row.internalDate.getTime() : Date.parse(row.internalDate ?? ''); return Number.isFinite(at) && at > 0 ? at : 0; };

/** Passes over a clear no of the server. A busy server and a line that broke are something else. */
export function refusal(error: unknown): Trouble { const words = inWords(error, 'imap', ''); if (words instanceof Trouble && words.code === 'refused') return words; throw error; }

/** One question about one message, as `Suspects` knows it. */
const keyOf = (line: ImapFlow, query: FetchQueryObject, uid: number) => { const box = line.mailbox || undefined; return `${Object.entries(query).map(([what, how]) => (Array.isArray(how) ? `${what}(${how.join()})` : what)).join()} ${refOf(box?.path ?? '', String(box?.uidValidity ?? 0), uid)}`; };
/** One FETCH in the open folder. A clear no is given back. When the line breaks in it, it stays known what was asked for. */
async function ask(line: ImapFlow, uids: readonly number[], query: FetchQueryObject, take: (row: FetchMessageObject) => void): Promise<Trouble | undefined> {
  const suspects = suspectsOf(line);
  let no: Trouble | undefined;
  suspects.asking(line, uids.map((uid) => keyOf(line, query, uid)));
  try { for await (const row of line.fetch(pack(uids), query, { uid: true })) take(row); } catch (error) { if (alive(line)) suspects.answered(line); no = refusal(error); }
  suspects.answered(line);
  return no;
}

/**
 * A FETCH in the open folder that goes on past a message the server cannot give. What came is kept, and what is missing is asked for one by one.
 * Gives back the numbers that are there and did not come. When not one came, and no other message does, of this folder or of another one, it is the server and not the message: that is an error.
 */
export async function bring(line: ImapFlow, boxes: Boxes, uids: readonly number[], query: FetchQueryObject, take: (row: FetchMessageObject) => void): Promise<number[]> {
  const missing = new Set(uids), all = new Set(uids), suspects = suspectsOf(line), key = (uid: number) => keyOf(line, query, uid), none = () => missing.size === all.size;
  let no: Trouble | undefined, came = false;
  const has = (row: FetchMessageObject) => (!query.flags || entire(boxes, row)) && (!query.size || row.size !== undefined) && (!query.internalDate || !!row.internalDate) && (!query.source || !!row.source) && (!query.headers || !!row.headers);
  const mine = async (some: readonly number[]) => { no = await ask(line, some, query, (row) => { if (has(row) && missing.delete(row.uid)) { suspects.came(line, key(row.uid)); take(row); } }) ?? no; };
  /** Whether another message comes, one of the three newest. Of its text a few letters are enough. A folder can hold nothing but damaged mail, so one of another folder is asked for too, of three at the most. */
  const other = async () => {
    const one = async (uid: number) => { const what = query.source ? { ...query, source: { maxLength: 100 } } : query; if (!came && !suspects.hopeless(keyOf(line, what, uid))) await ask(line, [uid], what, (row) => { came ||= row.uid === uid && has(row); }); };
    const some = came ? [] : (await find(line, { all: true })).filter((uid) => !all.has(uid)).slice(-3);
    came ||= !some.length && uids.length === 1;
    for (const uid of some.reverse()) await one(uid);
    const here = line.mailbox || null;
    if (came || !here) return came;
    // Whoever asked goes on in this folder, also after a no in another one: there the same numbers are other mail.
    const back = async () => { if ((await openBox(line, here.path, { write: !here.readOnly })).validity !== String(here.uidValidity ?? 0)) throw new Trouble('reset', 'This folder was made new by the mail server.', 'It is read again by itself.'); };
    let tried = 0;
    try { for (const box of boxes.shown) if (!came && tried < 3 && box.path !== here.path && box.status?.messages !== 0) {
      const there = await openBox(line, box.path).catch((error) => { if (error instanceof Shut) return null; throw error; }), uid = there?.exists ? (await find(line, { all: true })).at(-1) : undefined;
      if (uid !== undefined) { tried++; await one(uid); }
    } } catch (error) { if (alive(line)) await back(); throw error; }
    await back();
    return came;
  };
  for (const [size, some] of Map.groupBy(uids.filter((uid) => !suspects.hopeless(key(uid))), (uid) => suspects.group(key(uid)))) for (const group of size === Infinity ? [some] : pieces(some, size)) await mine(group);
  if (!missing.size) return [];
  const there = await find(line, { uid: pack(missing) });
  for (const [i, uid] of there.entries()) {
    if (uids.length > 1 && !suspects.hopeless(key(uid))) await mine([uid]);
    // A server that gives nothing at all is not asked hundreds of times, and what was held against its messages is forgotten.
    if (none() && (i === 9 || i === there.length - 1 || suspects.hopeless(key(uid))) && !await other()) { suspects.forget(); throw no ?? refused(undefined); }
  }
  return there.filter((uid) => missing.has(uid));
}

/** What the server says about each of these messages. About one that it cannot give it is asked for each thing alone, and SEARCH knows the marks too. What is gone is left out. */
export async function rowsOf(line: ImapFlow, boxes: Boxes, uids: readonly number[], query: FetchQueryObject): Promise<Map<number, FetchMessageObject>> {
  const rows = new Map<number, FetchMessageObject>();
  for (const uid of await bring(line, boxes, uids, query, (row) => { rows.set(row.uid, row); })) {
    const row = { uid } as FetchMessageObject, is = async (one: SearchObject) => (await find(line, { uid: String(uid), ...one })).length > 0;
    for (const part of [LOOK, { uid: true, internalDate: true }, { uid: true, size: true }, { uid: true, threadId: true }, ...(Array.isArray(query.headers) ? [{ uid: true, headers: query.headers }] : [])]) {
      if (suspectsOf(line).hopeless(keyOf(line, part, uid))) continue;
      const came: FetchMessageObject[] = [];
      // It counts only when the line has lived through it: a server can begin its answer and then cut the line.
      await ask(line, [uid], part, (one) => { if (one.uid === uid) came.push(one); });
      if (came.length) suspectsOf(line).came(line, keyOf(line, part, uid));
      Object.assign(row, ...came);
    }
    if (!row.flags) row.flags = new Set([...(await is({ seen: true }) ? ['\\Seen'] : []), ...(await is({ flagged: true }) ? ['\\Flagged'] : []), ...(await is({ deleted: true }) ? ['\\Deleted'] : [])]);
    if (boxes.gmail && !row.labels) row.labels = new Set([...(await is({ gmraw: 'in:inbox' }) ? ['\\Inbox'] : []), ...(await is({ gmraw: 'in:sent' }) ? ['\\Sent'] : []), ...(await is({ gmraw: 'in:draft' }) ? ['\\Draft'] : [])]);
    rows.set(uid, row);
  }
  return rows;
}

/**
 * Messages of one folder, in the order asked for. What is gone is left out, and so is what is marked as deleted or is a draft: that is named to `leaveOut`.
 * One whose text does not come has its head. One whose head does not come either has what is known, and an empty head.
 */
export async function load(line: ImapFlow, boxes: Boxes, box: Box, uids: number[], room: Room, leaveOut: (ref: Ref, uid: number) => void): Promise<RemoteMessage[]> {
  const { validity } = await openBox(line, box.path), found = new Map<number, RemoteMessage>();
  for (const some of pieces(uids)) {
    const whole: number[] = [], top: number[] = [];
    for (const [uid, row] of await rowsOf(line, boxes, some, { ...LOOK, size: true, internalDate: true, threadId: true })) {
      const state = stateOf(boxes, box, row.flags!, row.labels), { size = 0 } = row;
      if (!state) { leaveOut(refOf(box.path, validity, uid), uid); continue; }
      found.set(uid, { ref: refOf(box.path, validity, uid), threadRef: row.threadId ?? null, ...state, at: time(row), raw: null, headers: null, size });
      if (row.size !== undefined && size <= room.whole && size <= room.budget) { whole.push(uid); room.budget -= size; } else top.push(uid);
    }
    top.push(...await bring(line, boxes, whole, { uid: true, source: true }, (row) => { found.get(row.uid)!.raw = row.source!; }));
    for (const uid of await bring(line, boxes, top, { uid: true, headers: true }, (row) => { found.get(row.uid)!.headers = row.headers!; })) found.get(uid)!.headers = new Uint8Array();
  }
  return uids.map((uid) => found.get(uid)).filter((one): one is RemoteMessage => !!one && (one.raw !== null || one.headers !== null));
}

/** The numbers in the open folder that match. An answer that cannot be read whole is an error, never an empty list. */
export async function find(line: ImapFlow, query: SearchObject): Promise<number[]> {
  return sure(line, () => line.search(query, { uid: true, strict: true }));
}
