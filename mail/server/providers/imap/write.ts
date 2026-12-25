/**
 * Changing messages: marks, labels and places. Groups go in one command. When the server refuses a group, each one is tried alone, so that one bad message does not stop the rest.
 * Doing it twice is harmless. Before a move we write down what we need to find the messages again: when the line breaks in the middle, the next try looks first.
 */
import type { FetchMessageObject, ImapFlow } from 'imapflow';
import type { Change, ChangeResult, Ref } from '../provider.ts';
import { boxFor, readRef, refOf, stateOf, type Box, type Boxes } from './boxes.ts';
import { openBox, Shut, sure, type Open } from './lines.ts';
import { find, LOOK, refusal, rowsOf, time } from './load.ts';
import { pack, pieces } from './uids.ts';
import { Gone, Trouble } from './words.ts';

/** Where a message was to go, from which number on it can be there, and how to know it. It is forgotten when the move is refused. */
type Mark = { path: string; validity: string; from: number; print: string };
/** What this process knows about its own moves. Never needed for safety, only so that an old ref still leads to the same message. */
export class Moves {
  readonly #to = new Map<Ref, Ref>();
  readonly #begun = new Map<Ref, Mark>();
  follow(ref: Ref): Ref { let now = ref; for (let i = 0; i < 20; i++) { const next = this.#to.get(now); if (!next) break; now = next; } return now; }
  done(ref: Ref, now: Ref): void { this.#begun.delete(ref); if (ref === now) return; this.#to.delete(now); keep(this.#to, ref, now); }
  begin(ref: Ref, mark: Mark): void { keep(this.#begun, ref, mark); }
  begun(ref: Ref): Mark | undefined { return this.#begun.get(ref); }
  forget(ref: Ref): void { this.#begun.delete(ref); }
}
function keep<T>(map: Map<Ref, T>, ref: Ref, value: T): void { map.delete(ref); map.set(ref, value); if (map.size > 20_000) map.delete(map.keys().next().value!); }

/** What makes a message that one and no other: its Message-ID, its time and its size. */
const print = (row: FetchMessageObject) => {
  const id = /^message-id:\s*(\S+)/im.exec((row.headers ?? Buffer.alloc(0)).toString('latin1').replace(/\r\n[ \t]+/g, ' '))?.[1];
  return `${id ?? ''}|${time(row)}|${row.size}`;
};
const PRINT = { uid: true, size: true, internalDate: true, headers: ['message-id'] };

/**
 * Runs a command for all, or for each one alone when the server refuses all. Gives back the refused ones with its words. Where there is no room nobody is tried alone.
 * A server also refuses all when one of them has just gone. So it is looked first which are left, and those are tried together.
 */
async function each(line: ImapFlow, uids: number[], work: (range: string) => Promise<unknown>): Promise<Map<number, string>> {
  const failed = new Map<number, string>();
  for (const some of pieces(uids)) {
    try { await sure(line, () => work(pack(some))); } catch (error) {
      if (!(error instanceof Trouble) || (error.code !== 'refused' && error.code !== 'full')) throw error;
      const left = error.code === 'full' ? some : await find(line, { uid: pack(some) });
      if (left.length === some.length && (some.length === 1 || error.code === 'full')) { for (const uid of some) failed.set(uid, error.text); continue; }
      for (const group of left.length < some.length ? [left] : left.map((uid) => [uid])) for (const [one, text] of await each(line, group, work)) failed.set(one, text);
    }
  }
  return failed;
}

/** Puts messages of the open folder into another one and says where each is now. */
async function move(line: ImapFlow, boxes: Boxes, from: Box, open: Open, rows: Map<number, FetchMessageObject>, to: Box, moves: Moves): Promise<{ now: Map<number, Ref>; failed: Map<number, string> }> {
  const now = new Map<number, Ref>(), uids = [...rows.keys()], ref = (uid: number) => refOf(from.path, open.validity, uid);
  const target = await sure(line, () => line.status(to.path, { uidNext: true, uidValidity: true }));
  const validity = String(target.uidValidity ?? 0), next = target.uidNext ?? 1;
  for (const [uid, row] of rows) moves.begin(ref(uid), { path: to.path, validity, from: next, print: print(row) });
  const taken = new Map<number, number>();
  const failed = await each(line, uids, async (range) => {
    const answer = line.capabilities.has('MOVE') ? await line.messageMove(range, to.path, { uid: true }) : await line.messageCopy(range, to.path, { uid: true });
    if (answer && answer.uidMap && String(answer.uidValidity) === validity) for (const [old, uid] of answer.uidMap) taken.set(old, uid);
    return answer;
  });
  const moved = uids.filter((uid) => !failed.has(uid));
  if (!line.capabilities.has('MOVE')) await remove(line, moved);
  for (const uid of moved) if (taken.has(uid)) now.set(uid, refOf(to.path, validity, taken.get(uid)!));
  const unknown = moved.filter((uid) => !now.has(uid));
  if (unknown.length) {
    const marks = new Map(unknown.map((uid) => [uid, moves.begun(ref(uid))!]));
    for (const [uid, there] of await look(line, boxes, to.path, marks)) now.set(uid, there);
  }
  // What is in neither list left this folder, and nobody can say where to: someone else took it at the same moment.
  for (const uid of uids) { const there = now.get(uid); if (there) moves.done(ref(uid), there); else moves.forget(ref(uid)); }
  return { now, failed };
}

/** Finds messages by what was written down before they were moved. */
async function look<K>(line: ImapFlow, boxes: Boxes, path: string, marks: Map<K, Mark>): Promise<Map<K, Ref>> {
  const found = new Map<K, Ref>();
  if (!marks.size) return found;
  const open = await openBox(line, path, { fresh: true }), from = Math.min(...[...marks.values()].map((one) => one.from));
  if ([...marks.values()].some((one) => one.validity !== open.validity) || from >= open.uidNext) return found;
  const there = new Map<string, number[]>();
  for (const some of pieces(await find(line, { uid: `${from}:${open.uidNext - 1}` }))) for (const row of (await rowsOf(line, boxes, some, PRINT)).values()) { const key = print(row); there.set(key, [...(there.get(key) ?? []), row.uid]); }
  for (const [key, mark] of marks) { const uid = there.get(mark.print)?.shift(); if (uid) found.set(key, refOf(path, open.validity, uid)); }
  return found;
}

/** Takes messages out of the open folder, and only these. Without UIDPLUS they are only marked as deleted, and so not shown any more: a plain EXPUNGE would take everything others have marked. */
export async function remove(line: ImapFlow, uids: number[]): Promise<void> {
  const whole = line.capabilities.has('UIDPLUS');
  for (const some of pieces(uids)) await sure(line, () => whole ? line.messageDelete(pack(some), { uid: true }) : line.messageFlagsAdd(pack(some), ['\\Deleted'], { uid: true }));
}

/** Where a message must go, or null when it can stay. */
async function goal(line: ImapFlow, boxes: Boxes, box: Box, change: Change): Promise<Box | null> {
  const { place, addLabels = [], removeLabels = [] } = change;
  const to = (role: 'inbox' | 'archive' | 'spam' | 'bin' | 'sent' | 'all') => box.role === role ? null : boxFor(line, boxes, role);
  if (place === 'bin' || place === 'spam') return to(place);
  if (boxes.gmail) return place && box.role !== 'all' ? to(place === 'inbox' ? 'inbox' : 'all') : null;
  const folder = addLabels.at(-1);
  if (folder !== undefined) {
    const there = boxes.list.find((one) => one.path === folder);
    if (!there) throw new Trouble('no-folder', 'This folder is not there any more.', 'Choose another folder.');
    return there.path === box.path ? null : there;
  }
  const leaves = box.role === 'folder' && removeLabels.includes(box.path);
  if (place === 'inbox' || place === 'sent') return to(place);
  if (place === 'archive') return box.role === 'folder' && !leaves ? null : to('archive');
  return leaves ? to('inbox') : null;
}

/** Applies one change. `told` holds the answers so far, also when the line breaks: then the next try does the rest. */
export async function apply(line: ImapFlow, boxes: Boxes, refs: Ref[], change: Change, moves: Moves, told: Map<Ref, ChangeResult>, say: (ref: Ref, state: { unread: boolean; starred: boolean }) => void): Promise<void> {
  const gone = (ref: Ref) => told.set(ref, { ref, newRef: null, ok: false, text: new Gone().text });
  const groups = new Map<string, { path: string; validity: string; uids: Map<number, Ref[]> }>();
  const add = (ref: Ref, where: Ref) => {
    let at: ReturnType<typeof readRef>;
    try { at = readRef(where); } catch { gone(ref); return; }
    const key = `${at.validity}:${at.path}`, group = groups.get(key) ?? groups.set(key, { ...at, uids: new Map() }).get(key)!;
    group.uids.set(at.uid, [...(group.uids.get(at.uid) ?? []), ref]);
  };
  const waiting = [...new Set(refs)].filter((ref) => !told.has(ref));
  await finishMoves(line, boxes, waiting.map((ref) => moves.follow(ref)), moves);
  for (const ref of waiting) add(ref, moves.follow(ref));

  for (const { path, validity, uids } of groups.values()) {
    const all = [...uids.keys()], tell = (uid: number, ok: boolean, now: Ref, text: string | null) => { for (const ref of uids.get(uid)!) told.set(ref, { ref, newRef: ok && now && now !== ref ? now : null, ok, text }); };
    const box = boxes.list.find((one) => one.path === path);
    let open: Open;
    try {
      if (!box) throw new Shut(path, true);
      open = await openBox(line, path, { write: true });
    } catch (error) {
      if (!(error instanceof Shut) && !(error instanceof Trouble && error.code === 'read-only')) throw error;
      for (const uid of all) for (const ref of uids.get(uid)!) if (error instanceof Shut && error.certain) gone(ref); else told.set(ref, { ref, newRef: null, ok: false, text: error.text });
      continue;
    }
    if (open.validity !== validity) { for (const uid of all) uids.get(uid)!.forEach(gone); continue; }
    const rows = new Map<number, FetchMessageObject>();
    for (const some of pieces(all)) for (const [uid, row] of await rowsOf(line, boxes, some, { ...LOOK, ...PRINT })) if (stateOf(boxes, box, row.flags!, row.labels)) rows.set(uid, row);
    for (const uid of all) if (!rows.has(uid)) uids.get(uid)!.forEach(gone);

    const failed = new Map<number, string>();
    const mark = async (which: (row: FetchMessageObject) => boolean, work: (range: string) => Promise<unknown>) => {
      const some = [...rows].filter(([uid, row]) => !failed.has(uid) && which(row)).map(([uid]) => uid);
      for (const [uid, text] of await each(line, some, work)) failed.set(uid, text);
    };
    for (const [flag, on] of [['\\Seen', change.unread === undefined ? undefined : !change.unread], ['\\Flagged', change.starred]] as const) {
      if (on === undefined) continue;
      await mark((row) => row.flags!.has(flag) !== on, (range) => on ? line.messageFlagsAdd(range, [flag], { uid: true }) : line.messageFlagsRemove(range, [flag], { uid: true }));
    }
    if (boxes.gmail) {
      const has = (row: FetchMessageObject, label: string) => [...row.labels ?? []].some((one) => one.toLowerCase() === label.toLowerCase());
      const store = async (label: string, on: boolean) => mark((row) => has(row, label) !== on, (range) => on ? line.messageFlagsAdd(range, [label], { uid: true, useLabels: true }) : line.messageFlagsRemove(range, [label], { uid: true, useLabels: true }));
      for (const label of change.addLabels ?? []) await store(label, true);
      for (const label of change.removeLabels ?? []) await store(label, false);
      // Our own mail has the label of Sent for good. It goes back there when it leaves the inbox.
      if (box.role === 'all' && (change.place === 'inbox' || change.place === 'archive' || change.place === 'sent')) await store('\\Inbox', change.place === 'inbox');
    }
    for (const uid of failed.keys()) rows.delete(uid);

    let now = new Map<number, Ref>([...rows.keys()].map((uid) => [uid, refOf(path, validity, uid)]));
    try {
      const to = rows.size ? await goal(line, boxes, box, change) : null;
      if (to) {
        const result = await move(line, boxes, box, open, rows, to, moves);
        now = result.now;
        for (const [uid, text] of result.failed) failed.set(uid, text);
      }
    } catch (error) {
      if (!(error instanceof Trouble) || ['line', 'not-reached'].includes(error.code)) throw error;
      for (const uid of rows.keys()) { failed.set(uid, error.text); moves.forget(refOf(path, validity, uid)); }
      now.clear();
    }
    let patient = true;
    for (const [uid, there] of now) {
      const { flags, emailId } = rows.get(uid)!;
      let ref: Ref | null = there;
      // Gmail: out of the bin or of spam a mail goes to the inbox, and may still be found by its place there. We name it only by its place in All Mail. When it is not shown there yet it has no name, and the next look finds it.
      if (boxes.gmail && !boxes.shown.some((one) => one.path === readRef(there).path)) {
        ref = await inAllMail(line, boxes, emailId, patient).catch((error) => { refusal(error); return null; });
        if (ref) moves.done(there, ref); else { patient = false; tell(uid, true, '', null); continue; }
      }
      say(ref, { unread: change.unread ?? !flags!.has('\\Seen'), starred: change.starred ?? flags!.has('\\Flagged') });
      tell(uid, true, ref, null);
    }
    for (const [uid, text] of failed) tell(uid, false, '', text);
    for (const uid of rows.keys()) if (!now.has(uid) && !failed.has(uid)) uids.get(uid)!.forEach(gone);
  }
}

/** Moves that began and never had an answer. What is at the new place now is noted as moved. Where moving is copying and deleting, the old one goes only then. */
async function finishMoves(line: ImapFlow, boxes: Boxes, refs: Ref[], moves: Moves): Promise<void> {
  const open = refs.filter((ref) => moves.begun(ref)), atomic = line.capabilities.has('MOVE');
  const bySource = Map.groupBy(open, (ref) => { const { path, validity } = readRef(ref); return `${validity}:${path}`; });
  for (const some of bySource.values()) {
    const { path, validity } = readRef(some[0]!), quietly = <T>(nothing: T) => (error: unknown) => { if (error instanceof Shut) return nothing; throw error; };
    const still = async () => { const box = await openBox(line, path, { write: true }).catch(quietly(null)); return box?.validity === validity ? new Set(await find(line, { uid: pack(some.map((ref) => readRef(ref).uid)) })) : new Set<number>(); };
    const there = await still(), looking = some.filter((ref) => !atomic || !there.has(readRef(ref).uid)), arrived = new Map<Ref, Ref>();
    for (const [to, group] of Map.groupBy(looking, (ref) => moves.begun(ref)!.path)) {
      const found = await look(line, boxes, to, new Map(group.map((ref) => [ref, moves.begun(ref)!]))).catch(quietly(new Map<Ref, Ref>()));
      for (const [ref, now] of found) arrived.set(ref, now);
    }
    // The old one goes first and only then the move counts as done: if the line breaks here, the next try finds everything as it was.
    const left = [...arrived.keys()].map((ref) => readRef(ref).uid).filter((uid) => there.has(uid));
    if (left.length && (await still()).size) await remove(line, left);
    for (const ref of some) { const now = arrived.get(ref); if (now) moves.done(ref, now); else moves.forget(ref); }
  }
}

/** The name of a mail at Gmail: its place in All Mail. */
export async function inAllMail(line: ImapFlow, boxes: Boxes, emailId: string | undefined, patient = true): Promise<Ref | null> {
  const all = boxes.shown.find((one) => one.role === 'all');
  if (!all || !emailId) return null;
  // Gmail can take a moment to show there what was just moved.
  for (let i = 0; i < (patient ? 4 : 1); i++) {
    if (i) await new Promise((done) => setTimeout(done, 250 * i));
    const open = await openBox(line, all.path, { fresh: true }), [uid] = await find(line, { emailId });
    if (uid) return refOf(all.path, open.validity, uid);
  }
  return null;
}
