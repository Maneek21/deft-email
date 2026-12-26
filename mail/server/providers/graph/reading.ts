/**
 * The mailbox from the newest backwards, and what has changed since. Both rest on one list of everything (walk.ts), so they stand in one place.
 *
 * Microsoft tells the changes of each folder for itself (https://learn.microsoft.com/en-us/graph/api/message-delta), so a mail that moves is told as gone in one of them and as new in the other, at two times or only once. That
 * something was said about a mail is therefore all that is taken from there, when there is any doubt: how it stands is asked then, by its name, which stays the same in every folder. So nothing depends on the order of two answers,
 * or on both folders being asked.
 *
 * How often: a look comes every 25 seconds, 24 of them in the ten minutes in which Microsoft allows 10,000 questions. Each asks for the numbers of all folders, and then for the changes of up to twenty of them: at the most
 * a twentieth of that. With more folders those go first whose numbers have changed, and the others have their turn within some minutes.
 */
import { randomUUID } from 'node:crypto';
import type { Ref, RemoteChange, RemoteMessage } from '../provider.ts';
import { isGone, isLost, pool, type Api } from './api.ts';
import type { Folder, Folders, State } from './folders.ts';
import { isFull, isWhole, MARKS, several, standing, timeOf, type Mail } from './mails.ts';
import { deltaOf, FIRST, isBefore, Walk, type Delta, type Place, type Point } from './walk.ts';

const SECOND = 1000, MINUTE = 60 * SECOND;
/** So long the first screen waits for the list of everything. After that it comes without it. */
export const PATIENCE = { ms: 1500 }, SCREEN = 3 * SECOND;
/** An answer ends after so long, so that what people do gets its turn. */
const LONG = 8 * SECOND;
/** So many folders are asked in one look, and so many changes of each. After so many new mails an answer ends. */
const FOLDERS = 20, TOGETHER = 100, NEW = 100;
/** A mail that came this long before the last look can still be a new one: the two clocks differ, and Microsoft says that a change can take a while to show. */
const LATE = 15 * MINUTE;
/** A point is good for a long time, but not for ever: Microsoft keeps only so many of them for a mailbox. Where nothing happens it is written down anew this often. */
const FRESH = 60 * MINUTE;

/** What is written down: for each folder its point and what the folder is. `open`: they are not known yet, and `by` is the reader that is finding them. */
type Kept = { v: 1; by: string; at: number; points: Record<string, Point>; /** How often something was told while it is open. */ open?: number };
type Changes = { changes: RemoteChange[]; state: string; more: boolean; lost: boolean; later: Ref[]; labels?: true };
type Page = { messages: RemoteMessage[]; cursor: string | null; total: number | null; later: Ref[] };

const parse = (state: string): Kept | null => { try { const it = JSON.parse(state) as Kept; return it.v === 1 && it.points && typeof it.points === 'object' ? it : null; } catch { return null; } };
const placeOf = (cursor: string): Place | null => { const [, at, id] = /^(\d{1,16}) (\S+)$/.exec(cursor) ?? []; return id ? { at: Number(at), id } : null; };
/** A name in few bytes: a large mailbox has a hundred thousand of them. Two that are the same by chance are no matter for a life. */
function short(text: string): number {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const sign = text.charCodeAt(i); a = Math.imul(a ^ sign, 2654435761); b = Math.imul(b ^ sign, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}
const look = (one: State): string => JSON.stringify([one.place, one.labels, one.unread, one.starred]);

export class Reading {
  readonly #api: Api; readonly #folders: Folders;
  /** Whose knowledge this is. What another one has given nobody here remembers. */
  readonly #by = randomUUID();
  #walk: Walk | null = null; /** Begun by the first question for a point, and not used by the filling yet. */ #early = false; /** Begun because the points were lost, and not given to anybody yet. */ #forAll = false;
  /** What was given before the list was there, and how it stood. */
  #given = new Map<Ref, string>();
  /** How far the filling has come, and when it last asked. */
  #reached: Place | null = null; #filledAt = 0;
  /** The numbers of the folders when they were last asked, whose turn it is, and when their points were written down. */
  readonly #counts = new Map<string, string>(); readonly #renewed = new Map<string, number>(); readonly #quiet = new Map<string, number>(); #turn = 0;
  /** All mail that was given, by its short name. Of such a one only how it stands is news. */
  readonly #known = new Set<number>();
  /** Folders in which mail was said to lie, and of which nothing is written down yet. When one of them goes, somebody has to know that it was there. */
  #into = new Set<string>();
  /** What was remembered while the last answer was made, for each of the two questions, and the state or the cursor that came with it. */
  #undo: (() => void)[] = []; #told: { next: string; undo: (() => void)[] } | null = null; #paged: { from: string | null; next: string | null; undo: (() => void)[] } | null = null;
  constructor(api: Api, folders: Folders) { this.#api = api; this.#folders = folders; }
  drop(): void { this.#walk = null; this.#given.clear(); this.#known.clear(); }

  /** We changed this one ourselves. The list from before that must not say otherwise when the filling comes by it. */
  did(mail: Mail): void { this.#walk?.correct(mail.id, this.#folders.stateOf(mail), mail.parentFolderId); }

  /** Whoever asks once more from the same point did not write the last answer down. Then it was not given, and all of it comes again. */
  #back(undo: (() => void)[]): void { for (const one of undo.reverse()) one(); }
  async #remembering<T>(work: () => Promise<T>): Promise<{ answer: T; undo: (() => void)[] }> { const undo = this.#undo = []; try { return { answer: await work(), undo }; } catch (error) { this.#back(undo); throw error; } }
  #learn(ref: Ref): void { const name = short(ref); if (!this.#known.has(name)) { this.#known.add(name); this.#undo.push(() => { this.#known.delete(name); }); } }
  #forget(ref: Ref): void { const name = short(ref); if (this.#known.delete(name)) this.#undo.push(() => { this.#known.add(name); }); }
  #give(ref: Ref, how: string): void { const was = this.#given.get(ref), all = this.#given; all.set(ref, how); this.#undo.push(() => { if (was === undefined) all.delete(ref); else all.set(ref, was); }); }
  #tellWalk(ref: Ref, state: State | null, at: number, whole: boolean): void { const back = this.#walk?.note(ref, state, at, whole); if (back) this.#undo.push(back); }

  #write(points: Record<string, Point> | null, at = this.#api.now(), open = 1): string { return JSON.stringify({ v: 1, by: this.#by, at: Math.floor(at), points: points ?? {}, ...(points ? {} : { open }) } satisfies Kept); }
  #beginning(id: string): Point { return [this.#api.pathOf({ path: deltaOf(id), query: FIRST }), this.#folders.of(id)?.role ?? 'folder']; }
  /** Each folder in which something was said to lie gets a point too: its beginning, when there is no other. */
  #withInto(points: Record<string, Point>): Record<string, Point> {
    for (const id of this.#into) points[id] ??= this.#beginning(id);
    const into = this.#into;
    this.#into = new Set(); this.#undo.push(() => { for (const id of into) this.#into.add(id); });
    return points;
  }
  /** How these mails stand now, with the folders they lie in. */
  async #ask(ids: string[], signal: AbortSignal) { const it = await standing(this.#api, ids, 'news', signal); await this.#know([...it.known.values()], signal); return it; }
  /** A mail can lie in a folder that is newer than our list of them. */
  async #know(mails: (Mail | null)[], signal: AbortSignal): Promise<void> { if (mails.some((mail) => mail?.parentFolderId !== undefined && !this.#folders.of(mail.parentFolderId))) await this.#folders.now('news', signal); }
  #until(ms: number): () => boolean { const end = this.#api.time.now() + ms; return () => this.#api.time.now() >= end; }

  // ── The mailbox ───────────────────────────────────────────────
  async page(cursor: string | null, limit: number, signal: AbortSignal): Promise<Page> {
    const last = this.#paged;
    this.#paged = null;
    if (last && cursor !== last.next) { this.#back(last.undo); if (cursor !== last.from) this.#walk = null; }
    const { answer, undo } = await this.#remembering(() => this.#page(cursor, limit, signal));
    this.#paged = { from: cursor, next: answer.cursor, undo };
    return answer;
  }
  async #page(cursor: string | null, limit: number, signal: AbortSignal): Promise<Page> {
    const api = this.#api, most = Math.max(1, limit), until = this.#until(LONG);
    this.#filledAt = api.time.now();
    if (cursor === null) {
      // The list from a moment ago is as good as a new one.
      if (!(this.#walk && this.#early)) this.#walk = new Walk();
      this.#early = false; this.#reached = null; this.#given.clear();
      if (!await this.#walk.go(api, this.#folders, 'person', signal, this.#until(PATIENCE.ms))) return this.#newest(most, signal);
    }
    const from = cursor === null ? null : placeOf(cursor);
    if (!this.#walk) {
      // After a stop: whatever stands before this place was given by the one before us, or told as new.
      this.#walk = new Walk(); this.#reached = from; this.#given.clear();
    }
    const walk = this.#walk, before = { passed: walk.passed, reached: this.#reached };
    this.#undo.push(() => { walk.passed = before.passed; this.#reached = before.reached; });
    // While the list grows, others have their turn.
    if (!await walk.go(api, this.#folders, 'fill', signal, until)) return { messages: [], cursor, total: this.#total(), later: [] };
    if (from && walk.passed === 0 && !this.#given.size) for (const id of walk.order) { const item = walk.items.get(id); if (item && isBefore(from, item)) break; if (item) item.told = true; }

    const wanted: { id: string; at: number }[] = [];
    let at = walk.passed;
    for (; at < walk.order.length && wanted.length < most; at++) { const item = walk.items.get(walk.order[at]!); if (item && !item.told && !this.#given.has(item.id)) wanted.push({ id: item.id, at }); }
    const got = await several(api, this.#folders, wanted.map(({ id }) => { const item = walk.items.get(id)!; return { id, known: this.#asMail(id, item.at, item.state) }; }), 'fill', signal, (_, bytes) => isFull(bytes) || until());
    walk.passed = got.done < wanted.length ? wanted[got.done]!.at : at;
    for (const { id } of wanted.slice(0, got.done)) { const item = walk.items.get(id)!; item.told = true; this.#undo.push(() => { item.told = false; }); }
    for (const { ref, place, labels } of got.messages) { this.#learn(ref); const folder = labels[0] ?? this.#folders.shown.find((one) => one.role !== 'folder' && this.#folders.stateOf({ parentFolderId: one.id })?.place === place)?.id; if (folder) this.#into.add(folder); }
    const last = walk.items.get(wanted[got.done - 1]?.id ?? ''), over = walk.passed >= walk.order.length;
    if (last && (!this.#reached || isBefore(this.#reached, last))) this.#reached = { at: last.at, id: last.id };
    return { messages: got.messages, cursor: over ? null : this.#reached ? `${this.#reached.at} ${this.#reached.id}` : cursor, total: walk.items.size, later: got.later };
  }
  #total(): number { return this.#folders.shown.reduce((sum, one) => sum + one.total, 0); }
  /** What the list says about a mail, in the words of Microsoft. */
  #asMail(id: string, at: number, state: State): Mail {
    const folder = this.#folders.shown.find((one) => (state.labels.length ? one.id === state.labels[0] : one.role !== 'folder' && this.#folders.stateOf({ parentFolderId: one.id })?.place === state.place));
    return { id, ...(folder ? { parentFolderId: folder.id } : {}), isRead: !state.unread, isDraft: false, flag: { flagStatus: state.starred ? 'flagged' : 'notFlagged' }, receivedDateTime: new Date(at).toISOString() };
  }
  /** The first page of a large mailbox, out of one short question. */
  async #newest(most: number, signal: AbortSignal): Promise<Page> {
    const { value: all = [] } = await this.#api.ask<{ value?: Mail[] }>({ path: 'messages', query: { $select: MARKS, $orderby: 'receivedDateTime desc', $top: most } }, 'person', signal);
    const some = all.filter((mail) => this.#folders.stateOf(mail)).sort((a, b) => (isBefore({ at: timeOf(a), id: a.id }, { at: timeOf(b), id: b.id }) ? -1 : 1)), until = this.#until(SCREEN), got = await several(this.#api, this.#folders, some.map((known) => ({ id: known.id, known })), 'person', signal, (_, bytes) => isFull(bytes) || until());
    for (const mail of some.slice(0, got.done)) { this.#give(mail.id, look(this.#folders.stateOf(mail)!)); this.#learn(mail.id); }
    const last = some[got.done - 1];
    this.#reached = last ? { at: timeOf(last), id: last.id } : { at: Number.MAX_SAFE_INTEGER, id: '-' };
    return { messages: got.messages, cursor: `${this.#reached.at} ${this.#reached.id}`, total: this.#total(), later: got.later };
  }

  /** Everything that is there now, for finding what a gap has hidden. */
  async *all(signal: AbortSignal): AsyncGenerator<{ ref: Ref; place: State['place']; labels: string[]; unread: boolean; starred: boolean }[]> {
    if (!(this.#walk && this.#forAll)) { this.#walk = new Walk(); this.#given.clear(); }
    const walk = this.#walk;
    while (!await walk.go(this.#api, this.#folders, 'fill', signal, this.#until(LONG)));
    this.#forAll = false; this.#early = false; this.#filledAt = this.#api.time.now();
    const lists = new Map<string, Ref[]>(this.#folders.shown.map((one) => [one.role === 'folder' ? one.id : one.role, []])), keyOf = ({ place, labels }: State) => labels[0] ?? place;
    for (const id of walk.order) { const item = walk.items.get(id); if (!item) continue; item.told = true; this.#known.add(short(id)); const key = keyOf(item.state), row = lists.get(key) ?? []; row.push(id); lists.set(key, row); }
    for (const ids of lists.values()) for (let at = 0; at < ids.length; at += 1000) yield ids.slice(at, at + 1000).flatMap((ref) => { const item = walk.items.get(ref); return item ? [{ ref, ...item.state }] : []; });
  }

  // ── What has changed ──────────────────────────────────────────
  async changes(state: string | null, signal: AbortSignal): Promise<Changes> {
    if (this.#told && state !== this.#told.next) this.#back(this.#told.undo);
    this.#told = null;
    const { answer, undo } = await this.#remembering(() => this.#changes(state, signal));
    this.#told = { next: answer.state, undo };
    return this.#folders.areOthers ? { ...answer, labels: true } : answer;
  }
  async #changes(state: string | null, signal: AbortSignal): Promise<Changes> {
    if (state === null) {
      this.#walk = new Walk(); this.#early = true; this.#given.clear(); this.#known.clear(); this.#into.clear(); this.#reached = null;
      const known = await this.#walk.go(this.#api, this.#folders, 'person', signal, this.#until(PATIENCE.ms));
      return { changes: [], state: this.#write(known ? Object.fromEntries(this.#walk.points) : null), more: false, lost: false, later: [] };
    }
    const kept = parse(state);
    if (!kept || (kept.open && (kept.by !== this.#by || !this.#walk))) return this.#lost();
    return kept.open ? this.#settle(kept, signal) : this.#since(kept, signal);
  }
  /** Nobody can say what has happened to the mail that is here already. Everything is listed anew, and with it come new points. */
  #lost(): Changes { this.#walk = new Walk(); this.#forAll = true; this.#early = false; this.#given.clear(); this.#known.clear(); this.#into.clear(); return { changes: [], state: this.#write(null), more: false, lost: true, later: [] }; }

  /** The list of everything is being made. New mail does not wait for its end, and at its end it is looked what became of the mail that was given before. */
  async #settle(kept: Kept, signal: AbortSignal): Promise<Changes> {
    const walk = this.#walk!;
    if (!await walk.go(this.#api, this.#folders, 'news', signal, this.#until(LONG))) {
      const { value: some = [] } = await this.#api.ask<{ value?: Mail[] }>({ path: 'messages', query: { $select: MARKS, $filter: `receivedDateTime ge ${new Date(kept.at - LATE).toISOString()}`, $orderby: 'receivedDateTime desc', $top: 50 } }, 'news', signal);
      const fresh = some.filter((mail) => this.#folders.stateOf(mail) && !this.#given.has(mail.id) && !walk.items.get(mail.id)?.told), got = await this.#fetch(fresh, signal);
      for (const mail of fresh) this.#give(mail.id, look(this.#folders.stateOf(mail)!));
      return { changes: got.messages.map((message) => ({ is: 'new', message })), state: this.#write(null, kept.at, kept.open! + Number(fresh.length > 0)), more: false, lost: false, later: got.later };
    }
    const changes: RemoteChange[] = [], missing: string[] = [];
    const given = this.#given, passAt = (item: { told: boolean }) => { const { told } = item; item.told = true; this.#undo.push(() => { item.told = told; }); };
    for (const [ref, was] of given) { const item = walk.items.get(ref); if (!item) missing.push(ref); else { passAt(item); if (look(item.state) !== was) changes.push({ is: 'changed', ref, ...item.state }); } }
    const now = await this.#ask(missing, signal);
    // What came while the list was made stands before the place that the filling has reached, so that one does not come by it any more.
    const passed: Mail[] = [];
    if (this.#reached) for (const id of walk.order) { const item = walk.items.get(id); if (item && !isBefore(item, this.#reached)) break; if (item && !item.told) passed.push(this.#asMail(id, item.at, item.state)); }
    const got = await this.#fetch(passed.slice(0, NEW), signal);
    for (const message of got.messages) changes.push({ is: 'new', message });
    const told = await this.#tell([...now.known, ...passed.slice(NEW).map((mail): [Ref, Mail] => [mail.id, mail])], signal, true);
    changes.push(...told.changes);
    for (const mail of passed) { const item = walk.items.get(mail.id); if (item) passAt(item); }
    this.#given = new Map(); this.#undo.push(() => { this.#given = given; });
    return { changes, state: this.#write(this.#withInto(Object.fromEntries(walk.points)), kept.at), more: true, lost: false, later: [...got.later, ...now.later, ...told.later] };
  }
  /**
   * How these mails stand, as changes. One that nobody was given can be an old one that was brought back, or that has moved to where a person sees it. So it comes with its head, and its text follows. `now`: also when the filling
   * would still come by it.
   */
  async #tell(all: [Ref, Mail | null][], signal: AbortSignal, now = false): Promise<{ changes: RemoteChange[]; later: Ref[] }> {
    const changes: RemoteChange[] = [], strange: Mail[] = [];
    for (const [ref, mail] of all) {
      const state = mail && this.#folders.stateOf(mail), item = this.#walk?.items.get(ref), comes = !now && item !== undefined && !item.told;
      if (state && !comes && !this.#known.has(short(ref))) { strange.push(mail); continue; }
      this.#tellWalk(ref, state, mail ? timeOf(mail) : 0, false);
      if (state) this.#into.add(mail.parentFolderId!); else this.#forget(ref);
      changes.push(state ? { is: 'changed', ref, ...state } : { is: 'gone', ref });
    }
    const got = await this.#fetch(strange, signal, 0);
    for (const message of got.messages) changes.push({ is: 'new', message });
    for (const ref of got.gone) changes.push({ is: 'gone', ref });
    return { changes, later: got.later };
  }
  async #fetch(some: Mail[], signal: AbortSignal, large?: number) {
    const got = await several(this.#api, this.#folders, some.map((known) => ({ id: known.id, known })), 'news', signal, undefined, large);
    // It answers no more in the middle of it: then nothing of it counts, and the same is asked for once more.
    if (got.broke) throw got.broke;
    for (const mail of some) if (mail.parentFolderId !== undefined && this.#folders.stateOf(mail)) this.#into.add(mail.parentFolderId);
    for (const { ref, place, labels, unread, starred, at } of got.messages) { this.#tellWalk(ref, { place, labels, unread, starred }, at, true); this.#learn(ref); }
    for (const ref of got.gone) { this.#tellWalk(ref, null, 0, false); this.#forget(ref); }
    return got;
  }

  async #since(kept: Kept, signal: AbortSignal): Promise<Changes> {
    const api = this.#api, folders = this.#folders, began = api.now(), shown = await folders.now('news', signal), points: Record<string, Point> = {}, moved: string[] = [];
    if (this.#walk?.done && !this.#forAll && api.time.now() - this.#filledAt > 10 * MINUTE) this.#walk = null;
    for (const [id, point] of Object.entries(kept.points)) {
      const role = folders.of(id)?.role;
      if (role === point[1]) points[id] = point;
      // It is gone, or nobody sees it any more, and nobody says which mails were in it.
      else if (role === undefined || role === 'hidden') return this.#lost();
      // Its mail stands elsewhere now without a word about any of them. So all of the folder is told once, from its beginning and before the others.
      else { points[id] = this.#beginning(id); this.#counts.delete(id); moved.push(point[0]); }
    }
    const due = this.#due(shown, points), answers = await pool(due, 3, async (folder) => {
      const point = points[folder.id];
      try { return { folder, page: await api.ask<Delta>({ path: deltaOf(folder.id), query: FIRST, page: TOGETHER, most: 16 * 1024 * 1024, ...(point ? { link: point[0] } : {}) }, 'news', signal) }; }
      catch (error) { if (isLost(error)) return 'lost'; if (isGone(error)) return null; throw error; }
    });
    // Microsoft no longer knows one of the points.
    if (answers.includes('lost')) return this.#lost();
    // What was deleted out of such a folder before it moved is not in it any more. Only its old point tells that.
    const out: Mail[] = [], many = (all: Mail[]) => all.length > 5 * NEW;
    try { for (const link of moved) out.push(...await api.list<Mail>({ path: '', link, page: TOGETHER }, 'news', signal, many)); } catch (error) { if (isLost(error) || isGone(error)) return this.#lost(); throw error; }
    if (many(out)) return this.#lost();

    // Whole answers are worked off, the inbox first, until there is enough for one time.
    const entries: { folder: Folder; mails: Mail[]; next: Point; more: boolean }[] = [];
    let count = 0, more = false;
    for (const answer of answers) {
      if (!answer || answer === 'lost') continue;
      const { folder, page } = answer, mails = page.value ?? [], next = page['@odata.nextLink'], end = page['@odata.deltaLink'];
      // One that moved is told from its beginning the next time again, and its old point is needed until then: a mail of it can be deleted in between.
      if (count && count + mails.length > NEW) { more = true; const old = kept.points[folder.id]; if (old) points[folder.id] = old; continue; }
      count += mails.length; more ||= next !== undefined;
      entries.push({ folder, mails, next: [api.linkTo((next ?? end)!), folder.role], more: next !== undefined });
    }
    const seen = new Map<string, Mail>(), doubt = new Set<string>();
    for (const mail of out) if (mail['@removed']) { doubt.add(mail.id); seen.set(mail.id, mail); }
    for (const { mails } of entries) for (const mail of mails) { if (seen.has(mail.id) || mail['@removed'] || !isWhole(mail)) doubt.add(mail.id); seen.set(mail.id, mail); }
    await this.#know([...seen.values()], signal);
    const asked = await this.#ask([...doubt], signal), later = new Set(asked.later), fresh: Mail[] = [], others: [string, Mail | null][] = [];
    for (const [id, told] of seen) {
      if (later.has(id)) continue;
      const mail = doubt.has(id) ? asked.known.get(id) ?? null : told, state = mail && folders.stateOf(mail);
      if (mail && state && !this.#known.has(short(id)) && Math.max(timeOf(mail), Date.parse(mail.createdDateTime ?? '') || 0) >= kept.at - LATE) fresh.push(mail); else others.push([id, mail]);
    }
    const got = await this.#fetch(fresh, signal), changes: RemoteChange[] = got.messages.map((message) => ({ is: 'new', message }));
    for (const ref of got.gone) changes.push({ is: 'gone', ref });
    const told = await this.#tell(others, signal);
    changes.push(...told.changes);

    for (const { folder, mails, next, more: goesOn } of entries) {
      const counted = `${folder.total}/${folder.unread}`, old = points[folder.id];
      // The numbers have changed and the changes do not say why yet: it is asked again the next time.
      const was = this.#counts.get(folder.id), empty = !mails.length && was !== undefined && was !== counted ? (this.#quiet.get(folder.id) ?? 0) + 1 : 0;
      if (empty) this.#quiet.set(folder.id, empty); else this.#quiet.delete(folder.id);
      if (!goesOn && (!empty || empty > 3)) this.#counts.set(folder.id, counted);
      // Where nothing has happened the old point says the same, and nothing has to be written.
      if (old && !mails.length && !goesOn && api.time.now() - (this.#renewed.get(folder.id) ?? 0) < FRESH) continue;
      points[folder.id] = next; this.#renewed.set(folder.id, api.time.now());
    }
    this.#withInto(points);
    const same = JSON.stringify(points) === JSON.stringify(kept.points);
    return { changes, state: this.#write(points, same && began - kept.at < FRESH ? kept.at : began), more, lost: false, later: [...later, ...got.later, ...told.later] };
  }
  /** Which folders are asked this time. After a start all of them are, because nobody knows what their numbers were. */
  #due(shown: Folder[], points: Record<string, Point>): Folder[] {
    if (shown.length <= FOLDERS) return shown;
    const some = shown.filter((one) => !this.#counts.has(one.id)), changed = shown.filter((one) => !some.includes(one) && (one.role === 'inbox' || one.role === 'sent' || !points[one.id] || this.#counts.get(one.id) !== `${one.total}/${one.unread}`)).slice(0, FOLDERS - 5);
    some.push(...changed);
    const others = shown.filter((one) => !some.includes(one));
    for (let i = 0; i < others.length && some.length < FOLDERS; i++) some.push(others[this.#turn++ % others.length]!);
    return some;
  }
}
