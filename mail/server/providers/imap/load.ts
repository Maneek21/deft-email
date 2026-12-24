/** Bringing messages over: whole when they are of a normal size, only their headers when they are big. */
import type { FetchMessageObject, FetchQueryObject, ImapFlow } from 'imapflow';
import type { Ref, RemoteMessage } from '../provider.ts';
import { openBox, sure } from './lines.ts';
import { refOf, stateOf, type Box, type Boxes } from './boxes.ts';
import { pack, pieces } from './uids.ts';

export const LOOK: FetchQueryObject = { uid: true, flags: true, labels: true };
/** While it answers, a server may also tell what someone else just did. Such a line has the marks but not the labels or the size: it is no answer to us, and the change comes again later. */
export const entire = (boxes: Boxes, row: FetchMessageObject): boolean => !!row.flags && (!boxes.gmail || !!row.labels);
/** `whole`: messages up to this size come whole. `budget` counts down over several calls; what no longer fits comes with its headers. */
export type Room = { whole: number; budget: number };

const time = (row: FetchMessageObject) => { const at = row.internalDate instanceof Date ? row.internalDate.getTime() : Date.parse(row.internalDate ?? ''); return Number.isFinite(at) && at > 0 ? at : 0; };

/** Messages of one folder, in the order asked for. What is gone is left out, and so is what is marked as deleted or is a draft: that is named to `leaveOut`. */
export async function load(line: ImapFlow, boxes: Boxes, box: Box, uids: number[], room: Room, leaveOut: (ref: Ref, uid: number) => void): Promise<RemoteMessage[]> {
  const { validity } = await openBox(line, box.path), found = new Map<number, RemoteMessage>();
  for (const some of pieces(uids)) {
    const wanted = new Set(some), whole: number[] = [], top: number[] = [];
    for await (const row of line.fetch(pack(some), { ...LOOK, size: true, internalDate: true, threadId: true }, { uid: true })) {
      if (!wanted.has(row.uid) || !entire(boxes, row) || row.size === undefined) continue;
      const state = stateOf(boxes, box, row.flags!, row.labels), size = row.size;
      if (!state) { leaveOut(refOf(box.path, validity, row.uid), row.uid); continue; }
      found.set(row.uid, { ref: refOf(box.path, validity, row.uid), threadRef: row.threadId ?? null, ...state, at: time(row), raw: null, headers: null, size });
      if (size <= room.whole && size <= room.budget) { whole.push(row.uid); room.budget -= size; } else top.push(row.uid);
    }
    for (const [which, query] of [[whole, { uid: true, source: true }], [top, { uid: true, headers: true }]] as const) {
      if (!which.length) continue;
      for await (const row of line.fetch(pack(which), query, { uid: true })) {
        const message = found.get(row.uid);
        if (!message) continue;
        if (row.source) message.raw = row.source;
        if (row.headers) message.headers = row.headers;
      }
    }
  }
  return uids.map((uid) => found.get(uid)).filter((one): one is RemoteMessage => !!one && (one.raw !== null || one.headers !== null));
}

/** The numbers in the open folder that match. An answer that cannot be read whole is an error, never an empty list. */
export async function find(line: ImapFlow, query: Parameters<ImapFlow['search']>[0]): Promise<number[]> {
  return sure(line, await line.search(query, { uid: true, strict: true }));
}
