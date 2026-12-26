/**
 * Changing messages: marks, labels and places. Groups go in one command. When the server refuses a group, each one is tried alone, so that one bad message does not stop the rest.
 * Doing it twice is harmless. Before a move we write down what we need to find the messages again: when the line breaks in the middle, the next try looks first.
 * A server also goes on with a mark of a line that was cut, and can come to it after a newer one. So a mark is only set where nothing has changed since we looked, when the server counts changes.
 * A server goes on with a move when nobody hears it any more. It makes the new copy first and takes the old one away after that, and a slow one can do either long after we looked.
 */
import { createHash } from 'node:crypto';
import type { FetchMessageObject, ImapFlow } from 'imapflow';
import type { Change, ChangeResult, Ref } from '../provider.ts';
import { boxFor, readBoxes, readRef, refOf, stateOf, type Box, type Boxes } from './boxes.ts';
import { counts } from './changes.ts';
import { openBox, Shut, sure, type Open } from './lines.ts';
import { bring, find, LOOK, refusal, rowsOf, time } from './load.ts';
import { pack, pieces } from './uids.ts';
import { Gone, Trouble } from './words.ts';

/** What is known of a message to tell it from others: its Message-ID, its time and its size. `id` is null when it has none. What the server did not say is undefined, and 0 for the time. */
type Looks = { id: string | null | undefined; at: number; size: number | undefined };
/** Where a message was to go, from which number on it can be there, and how to know it. `tries`: how often the server was told, the last time `at`. It is forgotten when the move is refused. */
/** `copied`: the server has said that the copy is there. `given`: the move was given up, and the person has heard so. */
type Mark = { path: string; validity: string; from: number; print: string; looks: Looks; tries: number; at: number; copied?: true; given?: true };
/**
 * Mails that are alike and went to one folder: `ours` are the places we know, and `sure` those of them where the words are the right ones, or nobody else can be there. `guess`: one for each mail whose place can be the one of another, because nobody could
 * compare the words. Its true place is below this number, where the folder ended then. A server that was told more than once can still do an earlier move, and then there is a second copy: at most `more` of them.
 */
type Late = { mark: Mark; ours: Set<Ref>; sure: Set<Ref>; guess: number[]; more: number };
/** After this long no server goes on with something it was told on a line that is gone. */
const LONG = 10 * 60_000;
/** So long it stays written down that a move began. It must be there for the next try, however long a server lets us wait until then. */
const HELD = 24 * 60 * 60_000;
/** So many moves are kept in mind. */
const MOST = 20_000;
/** What this process knows about its own moves. Never needed for safety, only so that an old ref still leads to the same message. */
export class Moves {
  readonly #to = new Map<Ref, Ref>();
  readonly #begun = new Map<Ref, Mark>();
  /** The same by what the mails are and where they go: those that are alike stand together. */
  readonly #alike = new Map<string, Set<Ref>>();
  readonly #late = new Map<string, Late>();
  follow(ref: Ref): Ref { let now = ref; for (let i = 0; i < 20; i++) { const next = this.#to.get(now); if (!next) break; now = next; } return now; }
  done(ref: Ref, now: Ref, guess?: number): void {
    const mark = this.begun(ref), was = mark ? this.#went(mark) : null;
    this.forget(ref);
    // Also one of which not all is known (its print is empty): its place is its own, whoever it is like.
    if (mark) {
      const old = was && fresh(was) ? was : null, more = mark.tries - 1;
      // A second copy has a higher number than every one of those the server was told of more than once.
      const from = !old?.more ? mark.from : more ? Math.min(mark.from, old.mark.from) : old.mark.from;
      keep(this.#late, keyOf(mark), { mark: { ...mark, from }, ours: new Set([...was?.ours ?? [], now]), sure: new Set([...was?.sure ?? [], ...(guess === undefined ? [now] : [])]), guess: [...was?.guess ?? [], ...(guess === undefined ? [] : [guess])], more: (old?.more ?? 0) + more });
    }
    if (ref === now) return;
    this.#to.delete(now);
    keep(this.#to, ref, now);
  }
  begin(ref: Ref, mark: Omit<Mark, 'tries' | 'at' | 'copied' | 'given'>): void {
    const was = this.#held(ref), again = was?.path === mark.path && was.validity === mark.validity ? was : null;
    this.forget(ref);
    for (const old of this.#begun.size >= MOST ? [this.#begun.keys().next().value!] : []) this.forget(old);
    const key = keyOf(mark), some = this.#alike.get(key);
    if (some) some.add(ref); else this.#alike.set(key, new Set([ref]));
    this.#begun.set(ref, { ...mark, from: Math.min(mark.from, again?.from ?? mark.from), tries: (again?.tries ?? 0) + 1, at: Date.now(), ...(again?.copied ? { copied: true } : {}) });
  }
  /** The server has said that the copy is there. */
  copied(ref: Ref): void { const mark = this.begun(ref); if (mark) mark.copied = true; }
  /** The server is told to take the copy away again. Until it has answered, nobody knows whether it is still there. Says whether that was sure before. */
  doubt(ref: Ref): boolean { const mark = this.#held(ref), was = !!mark?.copied; if (mark) delete mark.copied; return was; }
  /** The copy that a try had made is gone again. When there was no other try, nothing more can come of it. Else the one that nobody heard of can still come, so it stays written down like a move that was given up. */
  takenBack(ref: Ref): void { const mark = this.#held(ref); if (mark && --mark.tries > 0) { delete mark.copied; mark.given = true; } else this.forget(ref); }
  /**
   * The move did not work, and nothing finishes it by itself any more: a star that somebody sets later must not take the mail away. But its copy may lie there all the same, because the server said so or gave no answer to an
   * earlier try, or nobody knows how far it went (`unknown`). So it stays written down for whoever asks for the same move again (`again`).
   */
  giveUp(ref: Ref, unknown = false): void { const mark = this.#held(ref); if (mark && (unknown || mark.copied || mark.given || mark.tries > 1)) mark.given = true; else this.forget(ref); }
  /** Whether this very move was given up before. From now on it goes on. */
  again(ref: Ref, path: string, validity: string): boolean { const mark = this.#held(ref); if (!mark?.given || mark.path !== path || mark.validity !== validity) return false; delete mark.given; return true; }
  /** What is known of the mails that are alike and went to this folder, for as long as it stays written down that a move began, and longer while one that is alike has not come to an end. */
  #went(mark: Mark): Late | null { const key = keyOf(mark), one = this.#late.get(key); return one && (Date.now() - one.mark.at < HELD || this.#near(one.mark).length) ? one : null; }
  /** Those that began to go to the same folder and are alike, or can be, as far as anybody knows. */
  #near(mark: Mark): Ref[] {
    const some = mark.print ? [keyOf(mark), keyOf({ ...mark, print: '' })].flatMap((key) => [...this.#alike.get(key) ?? []]) : [...this.#begun.keys()];
    return some.filter((ref) => { const one = this.#held(ref); return one && one.path === mark.path && one.validity === mark.validity && fits(one.looks, mark.looks, false); });
  }
  /** The same for those that have come there. */
  #came(mark: Mark): Late[] {
    const some = mark.print ? [mark, { ...mark, print: '' }] : [...this.#late.values()].map((one) => one.mark).filter((one) => one.path === mark.path && one.validity === mark.validity);
    return some.flatMap((one) => this.#went(one) ?? []);
  }
  /** Where mails lie that are alike with one of these, or can be, as far as we have put them there. None of these places is that of another one. `sure`: without those that are a guess. */
  places(marks: Iterable<Mark>, sure = false): Set<Ref> { return new Set([...new Map([...marks].map((mark) => [keyOf(mark), mark])).values()].flatMap((mark) => this.#came(mark)).flatMap((went) => [...sure ? went.sure : went.ours])); }
  /** How many others that are alike can lie there too, at a place that nobody knows: those we only guessed, and those that were begun, whatever came of it. A server can move one long after it said no, or nothing. */
  others(mark: Mark, but: ReadonlySet<Ref>): number { return this.#came(mark).filter((one) => fits(one.mark.looks, mark.looks, false)).flatMap((one) => one.guess).filter((below) => below > mark.from).length + this.#near(mark).filter((ref) => !but.has(ref)).length; }
  /** Whether another mail that is alike in all that is written down goes to the same folder too, or went there a moment ago. Then only the words of the two tell which one is there. */
  alike(ref: Ref): boolean {
    const mark = this.begun(ref);
    if (!mark?.print || this.#went(mark)) return !!mark?.print;
    return this.others(mark, new Set([ref])) > 0;
  }
  #held(ref: Ref): Mark | undefined { const mark = this.#begun.get(ref); return mark && Date.now() - mark.at < HELD ? mark : undefined; }
  begun(ref: Ref): Mark | undefined { const mark = this.#held(ref); return mark?.given ? undefined : mark; }
  /** Those of which a second copy can still come. While one that is alike is on its way there, on another line perhaps, or was given up and can still come, its new copy is no second one. */
  late(): Late[] {
    for (const [key, one] of this.#late) if (!this.#went(one.mark)) this.#late.delete(key);
    return [...this.#late.values()].filter((one) => one.mark.print && one.more > 0 && fresh(one) && !this.#near(one.mark).length);
  }
  forget(ref: Ref): void {
    const mark = this.#begun.get(ref), key = mark && keyOf(mark), some = key && this.#alike.get(key);
    this.#begun.delete(ref);
    if (some && some.delete(ref) && !some.size) this.#alike.delete(key!);
  }
}
const fresh = (one: Late) => Date.now() - one.mark.at < LONG, keyOf = (mark: Pick<Mark, 'validity' | 'path' | 'print'>) => `${mark.validity}:${mark.path}:${mark.print}`;
function keep<T>(map: Map<string, T>, ref: string, value: T): void { map.delete(ref); map.set(ref, value); if (map.size > MOST) map.delete(map.keys().next().value!); }

const looksOf = (row: FetchMessageObject): Looks => ({ id: row.headers && (/^message-id:\s*(\S+)/im.exec(row.headers.toString('latin1').replace(/\r\n[ \t]+/g, ' '))?.[1] ?? null), at: time(row), size: row.size });
/** What makes a message that one and no other. Without a Message-ID two different ones can be alike in the rest, so it is like none. Nothing also when the server did not say all of it. */
const print = (row: FetchMessageObject) => { const { id, at, size } = looksOf(row); return id && at && size !== undefined ? `${id}|${at}|${size}` : ''; };
/** Whether two can be the same message, or alike: nothing that is known speaks against it. `sure`: and enough speaks for it, for whoever takes one of them away. */
function fits(a: Looks, b: Looks, sure: boolean): boolean {
  const id = a.id !== undefined && b.id !== undefined, at = a.at > 0 && b.at > 0, size = a.size !== undefined && b.size !== undefined;
  if ((id && a.id !== b.id) || (at && a.at !== b.at) || (size && a.size !== b.size)) return false;
  return !sure || (id && a.id !== null) || (at && size);
}
const PRINT = { uid: true, size: true, internalDate: true, headers: ['message-id'] };
/** Those of the open folder that are still the very mails they were (`looks`). Another folder can have the name and the number of the one before by now, and then the numbers of its mails say nothing. */
async function theSame(line: ImapFlow, boxes: Boxes, uids: number[], looks: ReadonlyMap<number, Looks>, sure: boolean): Promise<number[]> {
  const left: number[] = [];
  for (const some of pieces(uids)) if ((await find(line, { uid: pack(some) })).length) for (const row of (await rowsOf(line, boxes, some, { ...LOOK, ...PRINT })).values()) if (looks.has(row.uid) && fits(looksOf(row), looks.get(row.uid)!, sure)) left.push(row.uid);
  return left;
}

/**
 * Runs a command for all, or for each one alone when the server refuses all. Gives back the refused ones with its words. Where there is no room nobody is tried alone.
 * A server also refuses all when one of them has just gone. So it is looked first which are left (`rest`), and those are tried together. `done` hears of those the server said yes to.
 */
async function each(line: ImapFlow, uids: number[], work: (range: string) => Promise<unknown>, rest = (some: number[]) => find(line, { uid: pack(some) }), done: (uid: number) => void = () => {}): Promise<Map<number, Trouble>> {
  const failed = new Map<number, Trouble>();
  for (const some of pieces(uids)) {
    try { await sure(line, () => work(pack(some))); some.forEach(done); } catch (error) {
      if (!(error instanceof Trouble) || !['refused', 'not-kept', 'full'].includes(error.code)) throw error;
      const left = error.code !== 'refused' ? some : await rest(some);
      if (left.length === some.length && (some.length === 1 || error.code !== 'refused')) { for (const uid of some) failed.set(uid, error); continue; }
      for (const group of left.length < some.length ? [left] : left.map((uid) => [uid])) for (const [one, no] of await each(line, group, work, rest, done)) failed.set(one, no);
    }
  }
  return failed;
}

/** Puts messages of the open folder into another one and says where each is now. */
async function move(line: ImapFlow, boxes: Boxes, from: Box, open: Open, rows: Map<number, FetchMessageObject>, to: Box, moves: Moves): Promise<{ now: Map<number, Ref>; failed: Map<number, Trouble> }> {
  const now = new Map<number, Ref>(), all = [...rows.keys()], looks = new Map([...rows].map(([uid, row]) => [uid, looksOf(row)])), ref = (uid: number) => refOf(from.path, open.validity, uid);
  const target = await sure(line, () => line.status(to.path, { uidNext: true, uidValidity: true }));
  const validity = String(target.uidValidity ?? 0), next = target.uidNext ?? 1;
  const atomic = line.capabilities.has('MOVE'), taken = new Map<number, number>(), copied = new Set<number>();
  let again = false;
  /** What must still be moved after a no. A server that moves can have made the copies and not have let the old ones go: that is finished first. */
  const rest = async (some: number[], finish = atomic) => {
    again = true;
    if (finish) await finishMoves(line, boxes, some.map(ref), moves);
    const back = await openBox(line, from.path, { write: true });
    return back.validity === open.validity ? (await theSame(line, boxes, some, looks, false)).filter((uid) => moves.follow(ref(uid)) === ref(uid)) : [];
  };
  // Asked for once more after it was given up: what the server did then counts first.
  // The folder is opened anew for that, so all of them are looked at once more.
  const before = all.filter((uid) => moves.again(ref(uid), to.path, validity)), here = before.length ? new Set(await rest(all, true)) : null;
  for (const uid of before) if (!here!.has(uid)) { const there = moves.follow(ref(uid)); if (there !== ref(uid)) now.set(uid, there); }
  const uids = here ? all.filter((uid) => here.has(uid)) : all;
  for (const uid of uids) moves.begin(ref(uid), { path: to.path, validity, from: next, print: print(rows.get(uid)!), looks: looks.get(uid)! });
  const failed = await each(line, uids, async (range) => {
    const answer = atomic ? await line.messageMove(range, to.path, { uid: true }) : await line.messageCopy(range, to.path, { uid: true });
    if (answer && answer.uidMap && String(answer.uidValidity) === validity) for (const [old, uid] of answer.uidMap) taken.set(old, uid);
    return answer;
  }, rest, (uid) => { copied.add(uid); moves.copied(ref(uid)); });
  const moved = uids.filter((uid) => !failed.has(uid)), old: number[] = [];
  // Only what was surely copied goes. After a no the folder was opened anew, and another program can have made it anew before that: then the same numbers are other mail.
  if (!atomic && copied.size && (!again || await stillOpen(line, from.path, open.validity))) old.push(...(again ? await theSame(line, boxes, [...copied], looks, true) : copied));
  // Dovecot can name the copies, say that it moved the mail, and let the old one lie when another program was at it in the same moment. So it is looked after. At Gmail it is one mail in two places.
  if (atomic && !boxes.gmail && taken.size && await stillOpen(line, from.path, open.validity)) old.push(...await theSame(line, boxes, moved.filter((uid) => taken.has(uid)), looks, true));
  const stay = await takeOut(line, old);
  for (const uid of moved) { const there = moves.follow(ref(uid)); if (taken.has(uid)) now.set(uid, refOf(to.path, validity, taken.get(uid)!)); else if (there !== ref(uid)) now.set(uid, there); }
  const marks = new Map(moved.flatMap((uid) => { const mark = now.has(uid) ? undefined : moves.begun(ref(uid)); return mark ? [[uid, mark] as const] : []; })), guess = new Map<number, number>();
  if (marks.size) for (const [uid, there] of await look(line, boxes, to.path, marks, moves.places(marks.values()), moves, ref, guess)) now.set(uid, there);
  // A server that names no numbers has not said which copy is that of one that stays. Its words say it, and without them nothing goes again.
  const unsure = [...stay.keys()].filter((uid) => !taken.has(uid) && moves.begun(ref(uid)));
  if (unsure.length) {
    const said = await stillOpen(line, from.path, open.validity) ? await texts(line, boxes, unsure) : new Map<number, string>();
    const here = new Map(unsure.map((uid) => [ref(uid), moves.begun(ref(uid))!])), found = await lookByWords(line, boxes, to.path, here, said, moves, new Set(here.keys()));
    for (const uid of unsure) {
      const there = found.get(ref(uid)), was = now.get(uid);
      if (there) { for (const [other, one] of now) if (one === there) { if (was) now.set(other, was); else now.delete(other); } now.set(uid, there); } else now.delete(uid);
    }
  }
  // What the server does not let go is still at its old place, so its copy goes again. Another program can have made the new place anew meanwhile: then the same numbers are other mail, and all of it stays.
  const copies = new Map([...stay.keys()].flatMap((uid) => { const there = now.get(uid), copy = there && readRef(there); return copy && copy.path === to.path && copy.validity === validity ? [[copy.uid, { ref: ref(uid), looks: looks.get(uid)! }] as const] : []; }));
  if (copies.size && await stillOpen(line, to.path, validity)) await takeBack(line, boxes, copies, moves);
  for (const [uid, error] of stay) { now.delete(uid); failed.set(uid, error); }
  // What is in neither list left this folder, and nobody can say where to: someone else took it at the same moment, or it can not be seen at the new place yet. It is looked for once more at the end.
  for (const uid of uids) { const there = now.get(uid); if (there) moves.done(ref(uid), there, guess.get(uid)); else if (failed.has(uid)) moves.giveUp(ref(uid)); }
  return { now, failed };
}

/**
 * Takes copies out of the open folder again, because the mails must stay at their old place. The line can break after the server has done it. So from the first word on nobody counts on such a copy: the only one
 * there can be that of another mail, which has left its old place already.
 */
async function takeBack(line: ImapFlow, boxes: Boxes, copies: ReadonlyMap<number, { ref: Ref; looks: Looks }>, moves: Moves): Promise<void> {
  const out = await theSame(line, boxes, [...copies.keys()], new Map([...copies].map(([uid, one]) => [uid, one.looks])), true), were = out.filter((uid) => moves.doubt(copies.get(uid)!.ref));
  const left = await takeOut(line, out);
  for (const uid of out) if (!left.has(uid)) moves.takenBack(copies.get(uid)!.ref); else if (were.includes(uid)) moves.copied(copies.get(uid)!.ref);
}

/** Opens a folder for writing, and says whether it is the one with this number. */
const stillOpen = (line: ImapFlow, path: string, validity: string): Promise<boolean> => openBox(line, path, { write: true }).then((open) => open.validity === validity, (error) => { if (error instanceof Shut) return false; throw error; });

type Shown = { validity: string; uidNext: number; of: Map<string, number[]>; all: Map<number, Looks> };
/** The messages of a folder that can be one of these, by what they are, and `all` that came since. The folder is open after it. */
async function prints(line: ImapFlow, boxes: Boxes, path: string, marks: Mark[]): Promise<Shown> {
  const { validity, uidNext } = await openBox(line, path, { fresh: true }), of = new Map<string, number[]>(), all = new Map<number, Looks>(), from = Math.min(...marks.map((one) => one.from));
  if (from < uidNext && marks.some((one) => one.validity === validity)) for (const some of pieces(await find(line, { uid: `${from}:${uidNext - 1}` }))) {
    for (const row of (await rowsOf(line, boxes, some, { ...LOOK, ...PRINT })).values()) { const key = print(row); if (row.flags!.has('\\Deleted')) continue; all.set(row.uid, looksOf(row)); if (key) of.set(key, [...(of.get(key) ?? []), row.uid].sort((a, b) => a - b)); }
  }
  return { validity, uidNext, of, all };
}
/** Where this mail can lie among them. One of which not all is known, or that has no Message-ID, can be any that nothing speaks against: then only the words tell. */
const placesFor = (mark: Mark, { of, all }: Shown): number[] => (mark.print ? of.get(mark.print) ?? [] : [...all].filter(([, looks]) => fits(looks, mark.looks, false)).map(([uid]) => uid)).filter((uid) => uid >= mark.from).sort((a, b) => a - b);
/**
 * Finds messages that have left their old place by what was written down before they were moved. Several can be alike in all of it and still be different mails. `known`: places that belong to others. `guess` hears of those that are
 * alike with others (`moves`) and can have been given the place of another one: when not all that is there says the same, or somebody else can have a part in it.
 */
async function look<K>(line: ImapFlow, boxes: Boxes, path: string, marks: Map<K, Mark>, known: ReadonlySet<Ref>, moves: Moves, refOfKey: (key: K) => Ref, guess: Map<K, number>): Promise<Map<K, Ref>> {
  const found = new Map<K, Ref>(), { validity, uidNext, of } = await prints(line, boxes, path, [...marks.values()]);
  for (const alike of Map.groupBy([...marks].filter(([, mark]) => mark.validity === validity), ([, mark]) => mark.print).values()) {
    const free = (of.get(alike[0]![1].print) ?? []).filter((uid) => !known.has(refOf(path, validity, uid))), there = [...free];
    for (const [key, mark] of alike) { const at = there.findIndex((uid) => uid >= mark.from); if (at >= 0) found.set(key, refOf(path, validity, there.splice(at, 1)[0]!)); }
    const some = alike.filter(([key]) => found.has(key) && moves.alike(refOfKey(key)));
    if (!some.length) continue;
    const one = free.length >= alike.length && !moves.others({ ...alike[0]![1], from: Math.min(...alike.map(([, mark]) => mark.from)) }, new Set(alike.map(([key]) => refOfKey(key)))) && await texts(line, boxes, free).then((said) => said.size === free.length && new Set(said.values()).size === 1);
    if (!one) for (const [key] of some) guess.set(key, uidNext);
  }
  return found;
}

/** Everything that these messages of the open folder say, as a short mark. Those the server does not hand out are left out. */
async function texts(line: ImapFlow, boxes: Boxes, uids: number[]): Promise<Map<number, string>> {
  const all = new Map<number, string>();
  for (const some of pieces(uids, 50)) await bring(line, boxes, some, { uid: true, source: true }, (row) => { all.set(row.uid, createHash('sha256').update(row.source!).digest('base64')); });
  return all;
}
/**
 * The same for mails that are alike with others and can still be read at their old place: which one lies where their words say (`said`), letter for letter. One whose words nobody can read is not found: it is moved once more, and
 * never taken away for another one. Those that are `marked` as deleted have left already, so they come first, and then those whose copy is surely there. Others that are alike can lie there too, with words that nobody knows: those in `moves` that are none of
 * these `refs`, and those of them that have `gone`. Any place can be theirs. So one that still stands at its old place needs one more copy of its words than there are others, unless the server has
 * said that its copy is there.
 */
async function lookByWords(line: ImapFlow, boxes: Boxes, path: string, marks: Map<Ref, Mark>, said: ReadonlyMap<number, string>, moves: Moves, refs: ReadonlySet<Ref>, marked: (ref: Ref) => boolean = () => false, gone: Mark[] = []): Promise<Map<Ref, Ref>> {
  const found = new Map<Ref, Ref>();
  if (!marks.size) return found;
  const shown = await prints(line, boxes, path, [...marks.values()]), { validity } = shown, mine = [...marks].filter(([, mark]) => mark.validity === validity), sure = moves.places(marks.values(), true);
  const of = new Map(mine.map(([ref, mark]) => [ref, placesFor(mark, shown).filter((uid) => !sure.has(refOf(path, validity, uid)))]));
  const there = await texts(line, boxes, [...new Set([...of.values()].flat())]), from = Math.min(...mine.map(([, mark]) => mark.from)), mute = [...gone, ...mine.filter(([ref]) => !said.has(readRef(ref).uid)).map(([, mark]) => mark)];
  const surely = ([ref, mark]: [Ref, Mark]) => (marked(ref) ? 2 : mark.copied ? 1 : 0);
  for (const [ref, mark] of mine.sort((a, b) => surely(b) - surely(a))) {
    const words = said.get(readRef(ref).uid), some = words === undefined ? [] : of.get(ref)!.filter((uid) => there.get(uid) === words);
    if (!some.length || (!surely([ref, mark]) && some.length <= moves.others({ ...mark, from }, refs) + mute.filter((one) => fits(one.looks, mark.looks, false)).length)) continue;
    found.set(ref, refOf(path, validity, some[0]!));
    there.delete(some[0]!);
  }
  return found;
}
/** What the first ones say: ours, wherever they lie now, also when we have moved them on to another folder since. What is nowhere, or can not be read, is not among them. */
async function firstOnes(line: ImapFlow, boxes: Boxes, ours: Iterable<Ref>, mark: Mark): Promise<Set<string>> {
  const all = new Set<string>();
  for (const { path, validity, uid } of [...ours].map(readRef)) {
    const open = await openBox(line, path).catch((error) => { if (error instanceof Shut) return null; throw error; });
    if (open?.validity !== validity) continue;
    const row = (await rowsOf(line, boxes, [uid], { ...LOOK, ...PRINT })).get(uid);
    if (row && print(row) === mark.print && !row.flags!.has('\\Deleted')) for (const text of (await texts(line, boxes, [uid])).values()) all.add(text);
  }
  return all;
}
/**
 * Takes away the second copies that a server made of what it was told twice. It can make one long after we have moved the first one on to another folder. One goes only while the first one lies beside it or where we put it after that,
 * and says the very same: somebody else can have taken the first one away and brought it back since, and then it is the only one, or have put another mail there that is only alike.
 */
export async function dropSecond(line: ImapFlow, boxes: Boxes, moves: Moves): Promise<void> {
  for (const [path, some] of Map.groupBy(moves.late(), (one) => one.mark.path)) try {
    const { validity, of } = await prints(line, boxes, path, some.map((one) => one.mark));
    for (const one of some) {
      const there = one.mark.validity === validity ? (of.get(one.mark.print) ?? []).filter((uid) => uid >= one.mark.from) : [];
      // One that we moved away and back is ours too, wherever its name leads to now.
      const led = (refs: Iterable<Ref>) => new Set([...refs].flatMap((ref) => [ref, moves.follow(ref)])), ours = led(one.ours), taken = () => led(moves.places([one.mark])), known = taken(), others = there.filter((uid) => !known.has(refOf(path, validity, uid)));
      const first = others.length ? await firstOnes(line, boxes, ours, one.mark) : null;
      if (!first?.size) continue;
      // Made anew by another program since we looked: then these numbers are other mail. And of those that say the same, as many stay as there are mails whose place is a guess.
      if (!await stillOpen(line, path, validity)) break;
      const said = await texts(line, boxes, others), same = Map.groupBy(others.filter((uid) => first.has(said.get(uid) ?? '')), (uid) => said.get(uid)!);
      const second = [...same.values()].flatMap((uids) => uids.slice(0, Math.max(0, uids.length - one.guess.length))).slice(0, one.more);
      // Meanwhile one that is alike can have begun to come back to this folder, on the other line. Then what we saw can be its only copy, also when it has come by now.
      const now = taken();
      if (!moves.late().includes(one) || second.some((uid) => now.has(refOf(path, validity, uid)))) continue;
      await remove(line, second);
      one.more -= second.length;
    }
  } catch (error) {
    if (!(error instanceof Trouble) || ['line', 'not-reached'].includes(error.code)) throw error;
    // The folder is gone, or the server does not let us. One that only does not open now is looked into again.
    if (!(error instanceof Shut) || error.certain) for (const one of some) one.more = 0;
  }
}

/**
 * Takes messages out of the open folder, and only these. Without UIDPLUS they are only marked as deleted, and so not shown any more: a plain EXPUNGE would take everything others have marked.
 * Gives back those the server does not let go. One that it marks and does not take out is gone for us.
 */
async function takeOut(line: ImapFlow, uids: number[]): Promise<Map<number, Trouble>> {
  const stay = await each(line, uids, (range) => line.capabilities.has('UIDPLUS') ? line.messageDelete(range, { uid: true }) : line.messageFlagsAdd(range, ['\\Deleted'], { uid: true }));
  if (stay.size) for (const uid of await find(line, { uid: pack(stay.keys()), deleted: true })) stay.delete(uid);
  return stay;
}
/** The same, where a no is an error. */
export async function remove(line: ImapFlow, uids: number[]): Promise<void> { for (const no of (await takeOut(line, uids)).values()) throw no; }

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

/** Sets a mark or takes it off (RFC 7162, 3.1.3). Where something has changed since we looked it is looked at again, and what is still not as wanted has its turn once more. Gives back the refused ones. */
async function flag(line: ImapFlow, { path, validity }: { path: string; validity: string }, first: Open, uids: number[], name: '\\Seen' | '\\Flagged', on: boolean): Promise<Map<number, Trouble>> {
  const failed = new Map<number, Trouble>(), not = name === '\\Seen' ? { seen: !on } : { flagged: !on };
  let some = uids, open = first;
  // Somebody else can change the same mails again and again. After a few rounds it is done whatever has changed.
  for (let round = 0; some.length; round++) {
    const how = { uid: true, ...(round < 3 && counts(line, open) ? { unchangedSince: open.highestModseq! } : {}) }, left: number[] = [];
    for (const [uid, error] of await each(line, some, (range) => (on ? line.messageFlagsAdd(range, [name], how) : line.messageFlagsRemove(range, [name], how)))) failed.set(uid, error);
    if (!('unchangedSince' in how)) break;
    for (const part of pieces(some.filter((uid) => !failed.has(uid)))) left.push(...await find(line, { uid: pack(part), ...not }));
    some = left;
    if (!some.length) break;
    open = await openBox(line, path, { write: true, fresh: true });
    if (open.validity !== validity) { for (const uid of some) failed.set(uid, new Gone()); break; }
  }
  return failed;
}

/** Applies one change. `told` holds the answers so far, also when the line breaks: then the next try does the rest. `refused`: those the server itself said no to. It can say so only because of what it keeps for this line. */
export async function apply(line: ImapFlow, boxes: Boxes, refs: Ref[], change: Change, moves: Moves, told: Map<Ref, ChangeResult>, refused: Set<Ref>, say: (ref: Ref, state: { unread: boolean; starred: boolean }) => void): Promise<void> {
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
    const all = [...uids.keys()], done = (uid: number, now: Ref | null) => { for (const ref of uids.get(uid)!) told.set(ref, { ref, newRef: now && now !== ref ? now : null, ok: true, text: null }); };
    const no = (uid: number, error: Trouble) => { for (const ref of uids.get(uid)!) { told.set(ref, { ref, newRef: null, ok: false, text: error.text }); if (error.code === 'refused' || error instanceof Shut) refused.add(ref); } };
    const box = boxes.list.find((one) => one.path === path);
    let open: Open;
    try {
      if (!box) throw new Shut(path, true);
      open = await openBox(line, path, { write: true });
    } catch (error) {
      if (!(error instanceof Shut) && !(error instanceof Trouble && error.code === 'read-only')) throw error;
      for (const uid of all) if (error instanceof Shut && error.certain) uids.get(uid)!.forEach(gone); else no(uid, error);
      continue;
    }
    if (open.validity !== validity) { for (const uid of all) uids.get(uid)!.forEach(gone); continue; }
    const rows = new Map<number, FetchMessageObject>();
    for (const some of pieces(all)) for (const [uid, row] of await rowsOf(line, boxes, some, { ...LOOK, ...PRINT })) if (stateOf(boxes, box, row.flags!, row.labels)) rows.set(uid, row);
    for (const uid of all) if (!rows.has(uid)) uids.get(uid)!.forEach(gone);

    const failed = new Map<number, Trouble>();
    const mark = async (which: (row: FetchMessageObject) => boolean, work: (range: string) => Promise<unknown>) => {
      const some = [...rows].filter(([uid, row]) => !failed.has(uid) && which(row)).map(([uid]) => uid);
      for (const [uid, error] of await each(line, some, work)) failed.set(uid, error);
    };
    for (const [name, on] of [['\\Seen', change.unread === undefined ? undefined : !change.unread], ['\\Flagged', change.starred]] as const) {
      if (on === undefined) continue;
      for (const [uid, error] of await flag(line, { path, validity }, open, [...rows].filter(([uid, row]) => !failed.has(uid) && row.flags!.has(name) !== on).map(([uid]) => uid), name, on)) failed.set(uid, error);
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
        for (const [uid, error] of result.failed) failed.set(uid, error);
      }
    } catch (error) {
      if (!(error instanceof Trouble) || ['line', 'not-reached'].includes(error.code)) throw error;
      for (const uid of rows.keys()) failed.set(uid, error);
      now.clear();
    }
    let patient = true;
    for (const [uid, there] of now) {
      const { flags, emailId } = rows.get(uid)!;
      let ref: Ref | null = there;
      // Gmail: out of the bin or of spam a mail goes to the inbox, and may still be found by its place there. We name it only by its place in All Mail. When it is not shown there yet it has no name, and the next look finds it.
      if (boxes.gmail && !boxes.shown.some((one) => one.path === readRef(there).path)) {
        ref = await inAllMail(line, boxes, emailId, patient).catch((error) => { refusal(error); return null; });
        if (ref) moves.done(there, ref); else { patient = false; done(uid, null); continue; }
      }
      say(ref, { unread: change.unread ?? !flags!.has('\\Seen'), starred: change.starred ?? flags!.has('\\Flagged') });
      done(uid, ref);
    }
    for (const [uid, error] of failed) no(uid, error);
    for (const uid of rows.keys()) if (!now.has(uid) && !failed.has(uid)) uids.get(uid)!.forEach(gone);
  }
  // The server can end an earlier try right now, after we looked for it, and a no in the middle can come after some have moved. Then the mail is not gone: it is where it was to go. With the rest it is over.
  const left = waiting.map((ref) => ({ ref, was: moves.follow(ref) })).filter(({ ref, was }) => !told.get(ref)!.ok && moves.begun(was));
  try { await finishMoves(line, boxes, left.map((one) => one.was), moves); } catch (error) { refusal(error); } finally { for (const { was } of left) if (moves.begun(was)) moves.giveUp(was, true); }
  const ended = left.filter(({ ref, was }) => moves.follow(ref) !== was).map((one) => one.ref);
  for (const ref of ended) told.delete(ref);
  if (ended.length) await apply(line, boxes, ended, change, moves, told, refused, say);
}

/**
 * Moves that began and had no answer, or a no. What is at the new place now is noted as moved, and what is still at the old one goes. What is only at its old place stays written down: whoever asked
 * moves it again, and the server can end the first try at any moment. At Gmail a mail that is at its old place was not moved: there it is one mail and never two.
 */
async function finishMoves(line: ImapFlow, boxes: Boxes, refs: Ref[], moves: Moves): Promise<void> {
  const open = refs.filter((ref) => moves.begun(ref));
  const bySource = Map.groupBy(open, (ref) => { const { path, validity } = readRef(ref); return `${validity}:${path}`; });
  for (const some of bySource.values()) {
    const { path, validity } = readRef(some[0]!), targets = new Set(some.map((ref) => moves.begun(ref)!.path)), /** One that only does not open now is no folder without mail: then nobody knows, and all of it is tried again. */ quietly = <T>(nothing: T) => (error: unknown) => { if (error instanceof Shut && error.certain) return nothing; throw error; };
    const opens = async (at: string) => (await openBox(line, at, { write: true, fresh: true }).catch(quietly(null)))?.validity === validity;
    /** Opens the folder they were in. Another program can have given it another name in the middle of the move: then it is the one with the same number, and never the one they went to: two folders can have the same. */
    const back = async () => {
      if (await opens(path)) return true;
      for (const box of (await readBoxes(line, true)).shown) if (box.path !== path && !targets.has(box.path) && box.status?.validity === validity && await opens(box.path)) return true;
      return false;
    };
    /** Those that are still there. On some servers two folders have the same number, so each one must be that very mail. `sure`: for whoever takes it away. `marked`: as deleted, by us before the line broke. Nobody sees them any more, so they have left. */
    const still = async (sure: boolean) => {
      const left = new Set<number>(), marked = new Set<number>(), uids = some.map((ref) => readRef(ref).uid), marks = new Map(some.map((ref) => [readRef(ref).uid, moves.begun(ref)!]));
      if (await back()) for (const row of (await rowsOf(line, boxes, uids, { ...LOOK, ...PRINT })).values()) if (marks.has(row.uid) && fits(looksOf(row), marks.get(row.uid)!.looks, sure)) (row.flags!.has('\\Deleted') ? marked : left).add(row.uid);
      return { left, marked };
    };
    const goals = Map.groupBy(some, (ref) => moves.begun(ref)!.path), marks = (refs: Iterable<Ref>) => new Map([...refs].map((ref) => [ref, moves.begun(ref)!] as const)), none = quietly(new Map<Ref, Ref>());
    const uidOf = (ref: Ref) => readRef(ref).uid, near = new Set<Ref>(), arrived = new Map<Ref, Ref>(), guess = new Map<Ref, number>();
    for (const [to, group] of goals) { const shown = await prints(line, boxes, to, [...marks(group).values()]).catch(quietly(null)); for (const ref of group) if (shown && placesFor(moves.begun(ref)!, shown).length) near.add(ref); }
    // Nothing like them is there, so all of them are as they were.
    if (!near.size) continue;
    const { left: there, marked } = await still(false);
    // What can still be read at the old place goes only when its very words are at the new one.
    const stands = new Set([...near].filter((ref) => !boxes.gmail && (there.has(uidOf(ref)) || marked.has(uidOf(ref))))), said = await texts(line, boxes, [...stands].map(uidOf));
    for (const [to, group] of goals) {
      const here = new Set(group.filter((ref) => stands.has(ref) && (there.has(uidOf(ref)) || said.has(uidOf(ref))))), rest = marks(group.filter((ref) => !there.has(uidOf(ref)) && !here.has(ref)));
      const words = await lookByWords(line, boxes, to, marks(here), said, moves, new Set(group), (ref) => marked.has(uidOf(ref)), [...rest.values()]).catch(none);
      const found = rest.size ? await look(line, boxes, to, rest, new Set([...words.values(), ...moves.places(rest.values())]), moves, (ref) => ref, guess).catch(none) : [];
      for (const [ref, now] of [...words, ...found]) arrived.set(ref, now);
    }
    // The old one goes first and only then the move counts as done: if the line breaks here, the next try finds everything as it was.
    // Another folder can stand there by now, also with the same number. So in the one that is open for writing each of them is looked at once more.
    const old = [...arrived.keys()].map((ref) => readRef(ref).uid).filter((uid) => there.has(uid) || marked.has(uid)), now = old.length ? await still(true) : null;
    const stay = await takeOut(line, old.filter((uid) => now!.left.has(uid) || now!.marked.has(uid)));
    // What the server does not let go is at its old place as before. So its copy goes again, as after a move whose answer was heard. Then it is moved once more, and whoever asked hears why that does not work.
    const again = [...arrived].filter(([ref]) => stay.has(readRef(ref).uid));
    for (const [to, group] of Map.groupBy(again, ([, now]) => readRef(now).path)) {
      const copies = new Map(group.map(([ref, now]) => [readRef(now).uid, { ref, looks: moves.begun(ref)!.looks }]));
      if (await stillOpen(line, to, readRef(group[0]![1]).validity)) await takeBack(line, boxes, copies, moves);
    }
    for (const [ref] of again) arrived.delete(ref);
    for (const [ref, now] of arrived) moves.done(ref, now, guess.get(ref));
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
