/**
 * What changed since a point. The point is one short text with, for every folder, what we have told about it.
 * With CONDSTORE the server names what changed, with QRESYNC also what is gone. Without them the numbers and flags are compared.
 */
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { ExpungeEvent, FetchMessageObject, ImapFlow } from 'imapflow';
import type { Ref, RemoteChange } from '../provider.ts';
import { openBox } from './lines.ts';
import { entire, find, load, LOOK, refusal, rowsOf, type Room } from './load.ts';
import { readRef, refOf, stateOf, type Box, type Boxes } from './boxes.ts';
import { pack, pieces, unpack, type Uids } from './uids.ts';

/** `n`: everything below this number was told. `m`: the server's change counter. `k`: all numbers, where we must find out ourselves what is gone. `u`, `s`: unread and starred, without CONDSTORE. `h`: there, but not ours to show. `c`: how many. `t`: when labels were last compared, at Gmail without counting. */
type Point = { v: string; n: number; c: number; m?: string; t?: number; k?: string; u?: string; s?: string; h?: string };
/** By the names of the folders. They may be any word, so this is made with `pointsOf` and has nothing of its own. */
export type Points = Record<string, Point>;
export const pointsOf = (all: [string, Point][] = []): Points => Object.assign(Object.create(null) as Points, Object.fromEntries(all));

export function writeState(points: Points): string {
  const text = JSON.stringify(points);
  return text.length < 2000 ? `1${text}` : `2${deflateRawSync(text).toString('base64')}`;
}
export function readState(state: string): Points | null {
  // The point of another way in can be readable too, as a number for instance. It says nothing here.
  try { const all: unknown = JSON.parse(state[0] === '2' ? inflateRawSync(Buffer.from(state.slice(1), 'base64')).toString() : state[0] === '1' ? state.slice(1) : ''); return all && typeof all === 'object' && !Array.isArray(all) ? pointsOf(Object.entries(all as Points)) : null; } catch { return null; }
}

/** Whether the server counts what changes in this folder. */
export const counts = (line: ImapFlow, box: { highestModseq?: bigint | undefined; noModseq?: boolean | undefined }) => line.enabled.has('CONDSTORE') && !!box.highestModseq && !box.noModseq;
/** Whether nothing at all happened in a folder, from its numbers in the list of folders. */
export const untouched = (box: Box, was: Point | undefined) => !!box.status && !!was?.m && was.m === box.status.modseq && was.v === box.status.validity && was.n === box.status.uidNext && was.c === box.status.messages;
/** The same for a server that does not count changes: it can still hide a star, so it is not certain. */
export const looksUntouched = (box: Box, was: Point | undefined) => !!box.status && !!was && !was.m && was.v === box.status.validity && was.n === box.status.uidNext && was.c === box.status.messages && unpack(was.u ?? '').size === box.status.unseen;

/**
 * What was said about messages outside of `changes`: by a page, a comparison, or messages brought by name. The point does not know of it. A mail that a page left out
 * because it was marked as deleted, and that is unmarked before the next look, would otherwise never be mentioned again. Kept only until that next look.
 */
export class Told {
  readonly #of = new Map<string, Map<number, number>>();
  /** `null`: it was left out. `look`: it was said on another line, so it may be older than what the last look saw. The next one names the message again in any case. */
  note(ref: Ref, state: { unread: boolean; starred: boolean } | null, look = false): void {
    const { path, validity, uid } = readRef(ref), key = `${validity}:${path}`, all = this.#of.get(key) ?? this.#of.set(key, new Map()).get(key)!;
    all.set(uid, state ? marksOf(state) + (look ? LOOK_AGAIN : 0) : LEFT_OUT);
  }
  of(path: string, validity: string): ReadonlyMap<number, number> { return new Map(this.#of.get(`${validity}:${path}`)); }
  has(path: string): boolean { return this.paths().includes(path); }
  /** The folders with something that was said. */
  paths(): string[] { return [...this.#of.keys()].map((key) => key.slice(key.indexOf(':') + 1)); }
  forget(path: string): void { for (const key of [...this.#of.keys()]) if (key.slice(key.indexOf(':') + 1) === path) this.#of.delete(key); }
  /** Forgets what a look has dealt with, but not what was said since. */
  done(path: string, validity: string, seen: ReadonlyMap<number, number>): void {
    const all = this.#of.get(`${validity}:${path}`);
    for (const [uid, said] of seen) if (all?.get(uid) === said) all.delete(uid);
    if (!all?.size) this.#of.delete(`${validity}:${path}`);
  }
}
const LEFT_OUT = -1, LOOK_AGAIN = 4;
const marksOf = (state: { unread: boolean; starred: boolean }) => Number(state.unread) + 2 * Number(state.starred);

type Sets = { all: Uids; unread: Uids; starred: Uids; deleted: Uids };
/** Every number below `next`, and those with each mark. */
export async function sets(line: ImapFlow, next: number): Promise<Sets> {
  if (next <= 1) return { all: new Set(), unread: new Set(), starred: new Set(), deleted: new Set() };
  const uid = `1:${next - 1}`;
  return { all: new Set(await find(line, { uid })), unread: new Set(await find(line, { uid, seen: false })), starred: new Set(await find(line, { uid, flagged: true })), deleted: new Set(await find(line, { uid, deleted: true })) };
}
const without = (all: Uids, less: Uids) => new Set([...all].filter((one) => !less.has(one)));
const both = (a: Uids, b: Uids) => new Set([...a].filter((one) => b.has(one)));

/** Gmail's drafts lie in All Mail with a label. */
const draftsIn = async (line: ImapFlow, boxes: Boxes, box: Box, uid: string) => box.role === 'all' && boxes.gmail ? find(line, { uid, gmraw: 'in:draft' }) : [];

/** The point where a folder is right now, as if all of it had been told. */
export async function pointNow(line: ImapFlow, boxes: Boxes, box: Box): Promise<Point> {
  const open = await openBox(line, box.path, { fresh: true }), next = open.uidNext, base = { v: open.validity, n: next, c: open.exists };
  if (boxes.gmail && !counts(line, open)) Object.assign(base, { t: Date.now() });
  if (!open.exists || next <= 1) return counts(line, open) ? { ...base, m: String(open.highestModseq), ...(line.enabled.has('QRESYNC') ? {} : { k: '' }) } : { ...base, k: '', u: '', s: '' };
  const uid = `1:${next - 1}`;
  if (counts(line, open)) {
    const hidden = pack([...await find(line, { uid, deleted: true }), ...await draftsIn(line, boxes, box, uid)]);
    return { ...base, m: String(open.highestModseq), ...(line.enabled.has('QRESYNC') ? {} : { k: pack(await find(line, { uid })) }), ...(hidden ? { h: hidden } : {}) };
  }
  const now = await sets(line, next);
  return { ...base, k: pack(now.all), u: pack(without(now.unread, now.deleted)), s: pack(without(now.starred, now.deleted)), ...(now.deleted.size ? { h: pack(now.deleted) } : {}) };
}

/** How much one answer may carry: this many new messages, and this much of their text. */
export type Budget = Room & { messages: number };
export class Lost extends Error {}
const HOUR = 3_600_000;
/** So many new numbers are looked through for those that brought nothing. A server that leaves out more than that counts in some other way. */
const EMPTY = 10_000;

/** What changed in one folder. Stops when the budget is used up: `more` is then true, and the new point says how far it came. */
export async function scan(line: ImapFlow, boxes: Boxes, box: Box, was: Point | undefined, budget: Budget, told: Told): Promise<{ changes: RemoteChange[]; point: Point; more: boolean; said: ReadonlyMap<number, number> }> {
  const open = await openBox(line, box.path, { fresh: true }), { validity } = open, said = told.of(box.path, validity);
  if (was && was.v !== validity) throw new Lost();
  // A server that was put back to an earlier day counts on from there: what we know would fit other mail.
  if (was && ((open.named && open.uidNext < was.n) || (was.m && open.highestModseq !== undefined && open.highestModseq < BigInt(was.m)))) throw new Lost();
  // Where Gmail does not count, marks say nothing about labels. So everything is compared once an hour, and after that it can also begin to count.
  const blind = boxes.gmail && !!was && was.n > 1 && !was.m;
  if (blind && Date.now() - (was.t ?? 0) >= HOUR) throw new Lost();
  // A server can begin to count between two looks. Then this one is still done the slow way, and the next one by counting.
  const counted = counts(line, open) && !blind, counting = counted && (!was || was.n <= 1 || !!was.m), resync = counting && line.enabled.has('QRESYNC');
  if (was && was.n > 1 && (counting ? !resync && was.k === undefined : was.u === undefined || was.k === undefined)) throw new Lost();
  const from = was?.n ?? 1, next = Math.max(open.uidNext, from), below = `1:${from - 1}`, changes: RemoteChange[] = [];
  const ref = (uid: number) => refOf(box.path, validity, uid);
  const hidden = unpack(was?.h ?? ''), back = new Set<number>(), gone = new Set<number>();
  let known: Uids | null = resync ? null : unpack(was?.k ?? ''), unread = unpack(was?.u ?? ''), starred = unpack(was?.s ?? '');

  /** What a message looks like now, against what was last said about it. */
  const look = (row: FetchMessageObject) => {
    const state = stateOf(boxes, box, row.flags!, row.labels), last = said.get(row.uid);
    if (!state) { if (!hidden.has(row.uid) || (last !== undefined && last !== LEFT_OUT)) changes.push({ is: 'gone', ref: ref(row.uid) }); hidden.add(row.uid); } else if (hidden.delete(row.uid) || last === LEFT_OUT) back.add(row.uid); else changes.push({ is: 'changed', ref: ref(row.uid), ...state });
  };
  if (from > 1 && counting && String(open.highestModseq) !== was!.m) {
    const vanished = (event: ExpungeEvent) => { if (event.path === box.path && event.uid && event.uid < from) gone.add(event.uid); };
    const since = { uid: true, changedSince: BigInt(was!.m!) }, came = new Set<number>(), rest: number[] = [];
    const take = (row: FetchMessageObject) => { if (entire(boxes, row) && row.uid < from) { came.add(row.uid); look(row); } };
    line.on('expunge', vanished);
    try {
      try { for await (const row of line.fetch(below, LOOK, since)) take(row); } catch (error) {
        refusal(error);
        // One of them cannot be given. The numbers alone can, and with them what is gone.
        for await (const row of line.fetch(below, { uid: true }, since)) if (row.uid < from && !came.has(row.uid)) rest.push(row.uid);
      }
    } finally { line.off('expunge', vanished); }
    for (const some of pieces(rest)) for (const row of (await rowsOf(line, boxes, some, LOOK)).values()) look(row);
  }
  if (from > 1 && counting) {
    const again = [...said].filter(([uid, what]) => what >= LOOK_AGAIN && uid < from && !gone.has(uid)).map(([uid]) => uid), there = new Set<number>();
    for (const some of pieces(again)) for (const row of (await rowsOf(line, boxes, some, LOOK)).values()) { there.add(row.uid); look(row); }
    for (const uid of again) if (!there.has(uid)) gone.add(uid);
  }
  if (from > 1 && counting && known && (next !== from || open.exists !== known.size)) {
    const now = new Set(await find(line, { uid: below }));
    for (const uid of known) if (!now.has(uid)) gone.add(uid);
    known = now;
  }
  if (from > 1 && !counting) {
    const now = await sets(line, from), seen = without(now.all, now.deleted), nowUnread = both(now.unread, seen), nowStarred = both(now.starred, seen), differ: number[] = [];
    for (const uid of known!) if (!now.all.has(uid) || (now.deleted.has(uid) && !hidden.has(uid))) gone.add(uid);
    for (const uid of hidden) if (seen.has(uid)) back.add(uid);
    for (const [uid, last] of said) if (uid < from && seen.has(uid) === (last === LEFT_OUT)) (last === LEFT_OUT ? back : gone).add(uid);
    for (const uid of seen) {
      const last = said.get(uid) ?? marksOf({ unread: unread.has(uid), starred: starred.has(uid) });
      if (back.has(uid) || last === marksOf({ unread: nowUnread.has(uid), starred: nowStarred.has(uid) })) continue;
      if (boxes.gmail) { differ.push(uid); continue; }
      const flags = new Set([...(nowUnread.has(uid) ? [] : ['\\Seen']), ...(nowStarred.has(uid) ? ['\\Flagged'] : [])]);
      changes.push({ is: 'changed', ref: ref(uid), ...stateOf(boxes, box, flags)! });
    }
    // At Gmail the marks do not say where a mail is, so its labels are asked for with them.
    for (const some of pieces(differ)) for (const row of (await rowsOf(line, boxes, some, LOOK)).values()) { const state = stateOf(boxes, box, row.flags!, row.labels); if (state) changes.push({ is: 'changed', ref: ref(row.uid), ...state }); }
    hidden.clear();
    for (const uid of now.deleted) hidden.add(uid);
    known = now.all; unread = nowUnread; starred = nowStarred;
  }
  const shown = (uid: number) => (said.get(uid) ?? LEFT_OUT) !== LEFT_OUT;
  for (const uid of gone) if (!hidden.has(uid) || !counting || shown(uid)) changes.push({ is: 'gone', ref: ref(uid) });
  if (counting) for (const uid of gone) hidden.delete(uid);

  // New messages, and those that were marked as deleted and are not any more.
  const fresh = next > from ? await find(line, { uid: `${from}:${next - 1}` }) : [], wanted = [...back, ...fresh];
  const take = wanted.slice(0, Math.max(budget.messages, back.size)), more = take.length < wanted.length, arrived = await load(line, boxes, box, take, budget, (_, uid) => hidden.add(uid));
  budget.messages -= take.length;
  for (const message of arrived) {
    const { uid } = readRef(message.ref);
    if (message.unread) unread.add(uid); else unread.delete(uid);
    if (message.starred) starred.add(uid); else starred.delete(uid);
  }
  for (const uid of take) known?.add(uid);
  const upTo = more ? (take.at(-1) !== undefined && take.length > back.size ? take.at(-1)! + 1 : from) : next, rest = wanted.length - take.length;
  // It came after the last point and left again before this look, or is marked as deleted, and somebody can know it all the same: a page showed it, or we put it there. After a restart nobody remembers which, so every number that brought nothing is named.
  const here = new Set(arrived.map((message) => readRef(message.ref).uid)), few = upTo - from <= EMPTY;
  for (const uid of few ? Array.from({ length: upTo - from }, (_, i) => from + i) : said.keys()) if (uid >= from && uid < upTo && (few || shown(uid)) && !here.has(uid)) changes.push({ is: 'gone', ref: ref(uid) });
  const point: Point = { v: validity, n: upTo, c: open.exists - rest };
  if (counted) point.m = String(open.highestModseq); else Object.assign(point, { u: pack(unread), s: pack(starred) });
  if (boxes.gmail && !counted) point.t = was?.t ?? Date.now();
  if (known) point.k = pack(known);
  if (hidden.size) point.h = pack(hidden);
  // Somebody can take the mark of a deleted mail off while we look. It was brought last, so what was seen of it before that is over.
  const seen = changes.filter((one) => one.is === 'new' || !here.has(readRef(one.ref).uid));
  return { changes: [...arrived.map((message): RemoteChange => ({ is: 'new', message })), ...seen], point, more, said: new Map([...said].filter(([uid]) => uid < upTo)) };
}
