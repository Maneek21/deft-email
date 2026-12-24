/**
 * The mailbox from the newest backwards. The first page asks only for the last days, so that it comes at once.
 * For the rest one short list with the time of every message is made. It holds numbers only, never mail.
 * The cursor is the last message that was given, so filling goes on where it was, also in another process.
 */
import type { RemoteMessage } from '../provider.ts';
import { readBoxes, readRef, type Box, type Boxes } from './boxes.ts';
import type { Told } from './changes.ts';
import { openBox, Shut, type Lines } from './lines.ts';
import { bring, find, load, refusal, time, type Room } from './load.ts';
import { pieces } from './uids.ts';
import type { FetchMessageObject, ImapFlow } from 'imapflow';

type Key = { at: number; path: string; uid: number };
/** Newest first. Where the time is the same the folder and the number decide, so that the order never changes. */
const order = (a: Key, b: Key) => b.at - a.at || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || b.uid - a.uid;
const toCursor = (key: Key) => `${key.at}:${key.uid}:${key.path}`;
const fromCursor = (cursor: string): Key => { const [, at, uid, path] = /^(\d+):(\d+):(.+)$/s.exec(cursor) ?? []; if (!path) throw new Error('not a cursor'); return { at: Number(at), uid: Number(uid), path }; };

/** All messages with their times. Three plain numbers for each. */
type Index = { paths: string[]; at: Float64Array; uid: Uint32Array; path: Uint16Array };
const DAY = 86_400_000, FIRST: Room = { whole: 256 * 1024, budget: 6 * 1024 * 1024 }, LATER: Room = { whole: 8 * 1024 * 1024, budget: 32 * 1024 * 1024 };

/** A folder that went away in the meantime has no mail. One that does not open for another reason stops us: its mail must not be forgotten. */
export async function ifThere<T>(nothing: T, work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (error) { if (error instanceof Shut && error.certain) return nothing; throw error; }
}

/** The times of these messages of the open folder, or of all. One whose time the server does not say counts as the oldest: it must not be forgotten. */
async function times(line: ImapFlow, boxes: Boxes, box: Box, uids?: number[]): Promise<Key[]> {
  const out = new Map<number, Key>(), query = { uid: true, internalDate: true }, take = (row: FetchMessageObject) => { if (row.internalDate) out.set(row.uid, { at: time(row), path: box.path, uid: row.uid }); };
  if (!uids) {
    try { for await (const row of line.fetch('1:*', query, { uid: true })) take(row); } catch (error) { refusal(error); }
    uids = (await find(line, { all: true })).filter((uid) => !out.has(uid));
  }
  for (const some of pieces(uids, 1000)) for (const uid of await bring(line, boxes, some, query, take)) out.set(uid, { at: 0, path: box.path, uid });
  return [...out.values()];
}

export class Fill {
  readonly #lines: Lines;
  readonly #told: Told;
  #index: Index | null = null;
  #forget: NodeJS.Timeout | undefined;
  constructor(lines: Lines, told: Told) { this.#lines = lines; this.#told = told; }

  async page(cursor: string | null, limit: number, signal: AbortSignal): Promise<{ messages: RemoteMessage[]; cursor: string | null; total: number | null }> {
    return this.#lines.use('back', signal, async (line) => {
      const boxes = await readBoxes(line, true), open = line.mailbox ? line.mailbox.exists : 0, total = boxes.shown.reduce((sum, box) => sum + (box.status?.messages ?? open), 0);
      let keys: Key[] | null = null, after: Key | null = null, last = false;
      if (cursor === null) { this.drop(); if (total > 2000) keys = await this.#recent(line, boxes, limit); } else after = fromCursor(cursor);
      if (!keys) {
        const index = this.#index ??= await this.#list(line, boxes);
        clearTimeout(this.#forget);
        this.#forget = setTimeout(() => this.drop(), 10 * 60_000).unref();
        const start = after ? position(index, after) : 0;
        keys = Array.from({ length: Math.min(limit, index.at.length - start) }, (_, i) => key(index, start + i));
        last = start + keys.length >= index.at.length;
        if (last) this.drop();
      }
      const messages = new Map<string, RemoteMessage>(), room = { ...(cursor === null ? FIRST : LATER) };
      for (const box of boxes.shown) {
        const uids = keys.filter((one) => one.path === box.path).map((one) => one.uid);
        if (uids.length) for (const message of await ifThere([], () => load(line, boxes, box, uids, room, (ref) => this.#told.note(ref, null)))) { messages.set(`${readRef(message.ref).uid}:${box.path}`, message); this.#told.note(message.ref, message); }
      }
      return { messages: keys.map((one) => messages.get(`${one.uid}:${one.path}`)).filter((one) => one !== undefined), cursor: last || !keys.length ? null : toCursor(keys.at(-1)!), total };
    });
  }
  drop(): void { clearTimeout(this.#forget); this.#index = null; }

  /** The newest ones by asking for the last days only, or null when there are too few of them. */
  async #recent(line: ImapFlow, boxes: Boxes, limit: number): Promise<Key[] | null> {
    const full = boxes.shown.filter((box) => box.status?.messages !== 0), now = Date.now();
    for (const days of [7, 60]) {
      // Servers compare days in their own time zone, so we ask for two more and count only what is certain.
      const since = new Date(now - (days + 2) * DAY), sure = now - days * DAY, keys: Key[] = [];
      for (const box of full) {
        const uids = await ifThere([], async () => { await openBox(line, box.path); return find(line, { since }); });
        for (const one of await times(line, boxes, box, uids)) keys.push(one);
      }
      const newest = keys.filter((one) => one.at >= sure).sort(order).slice(0, limit);
      if (newest.length === limit) return newest;
    }
    return null;
  }

  async #list(line: ImapFlow, boxes: Boxes): Promise<Index> {
    const all: Key[] = [];
    for (const box of boxes.shown) if (box.status?.messages !== 0) {
      for (const one of await ifThere([], async () => { await openBox(line, box.path); return times(line, boxes, box); })) all.push(one);
    }
    all.sort(order);
    const paths = boxes.shown.map((box) => box.path), at = new Map(paths.map((path, i) => [path, i]));
    return { paths, at: Float64Array.from(all, (one) => one.at), uid: Uint32Array.from(all, (one) => one.uid), path: Uint16Array.from(all, (one) => at.get(one.path)!) };
  }
}

const key = (index: Index, i: number): Key => ({ at: index.at[i]!, uid: index.uid[i]!, path: index.paths[index.path[i]!]! });
/** The first one after this one. */
function position(index: Index, after: Key): number {
  let low = 0, high = index.at.length;
  while (low < high) { const middle = (low + high) >> 1; if (order(key(index, middle), after) <= 0) low = middle + 1; else high = middle; }
  return low;
}
