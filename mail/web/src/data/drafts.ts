/**
 * What the person writes. Every change is on this device at once and on the server a moment later. The editor calls `write`;
 * it never waits for anything here.
 *
 * Several tabs of one browser share one store. Each draft of the server is one record in it, and a tab that writes into it must have seen what lies there
 * (`keepWriting` in copy.ts). When it has not, its words get a record of their own beside the first, and the person chooses.
 */
import type { Draft } from '../../../shared/types.ts';
import { load, Trouble, type Ask } from './client.ts';
import type { Put } from './copy.ts';
import type { Name, Out } from './routes.ts';
import { firstOf, hear, named, nobodys, rev, same, type Body, type Writing } from './versions.ts';

export type { Body, Writing } from './versions.ts';
export type DraftHost = {
  /** Never answers when the session has ended meanwhile. */
  call: <K extends Name>(name: K, ask: Ask<K>) => Promise<Out<K>>;
  /** Writes down what this tab holds, and says what lay there. See `keepWriting`. */
  keep: (one: Writing, saw: string | undefined, aside: string, from: string, own: boolean) => Promise<Put>;
  /** It was sent, or the server does not have it any more. */
  forget: (id: string, mark: string | undefined) => void;
  /** Lays what the server says under what lies in the store. */
  hear: (draft: Draft) => Promise<Writing | null>;
  throw: (one: Writing, until: number) => Promise<void>; bring: (one: Writing, from: string) => Promise<void>;
  /** The time to undo is over. False: somebody goes on with it, or needs this draft of the server. */
  end: (id: string, draft: string | null, other: boolean) => Promise<boolean | null>;
  /** Shows what other tabs have written since. */
  look: () => void;
  /** Its files rest while it is thrown away, and go on when it is back. */
  rest: (id: string, on: boolean) => void;
  /** It has another name: the draft that waits to be sent and the files that go up belong to that one now. */
  renamed: (from: string, to: string) => void;
  /** The words of this tab have become another version. What this tab does with them goes along. */
  parted: (from: string, to: string) => void;
  /** This tab, and all that are open now. Null: this browser cannot say it. */
  tab: string; open: () => Promise<ReadonlySet<string> | null>;
  /** Whether a mail of this draft is on its way or has gone. */
  went: (draft: string) => boolean;
  /** Whether it left from here as a mail, and nobody can say yet what became of it. */
  leaves: (id: string) => boolean;
  /** Files of it are still on their way. `others`: the open tabs, and what was added in another one of them does not count. */
  busy: (id: string, others?: ReadonlySet<string> | null) => boolean;
  /** The store has taken some words. */
  took: () => void;
  /** How long it waits for the next key before it saves, and how long before what the browser did not keep is tried again. */
  gap: number; retry: number; server: () => string; now: () => number; up: () => boolean; /** Whether the server waits for Deft, and with a word: that it does or does not. */ away: (is?: boolean) => boolean; changed: () => void; say: (text: string, fix?: string | null, /** The draft it speaks of. */ draft?: string) => void;
};
export const MAY_HAVE_GONE = 'This may have gone out already. Look in Sent before you send it.', HAS_GONE = 'This has gone out already, from another place. Look in Sent before you send it.';
/** For so long a draft that was thrown away can come back. */
const LONGEST = 10_000;
/** Whoever still knows a draft by an older name is led to it. */
class Led extends Map<string, Writing> {
  readonly names = new Map<string, string>();
  /** Every name it had from this one on, also when it is not here any more. */
  every(id: string): string[] { const all = [id]; for (let next = this.names.get(id); next !== undefined && !all.includes(next); next = this.names.get(next)) all.push(next); return all; }
  /** The one it is here under, or the last one when it is not here. */
  now(id: string): string { const all = this.every(id); return all.find((one) => super.has(one)) ?? all.at(-1)!; }
  /** What is here leads nowhere else, also when it has gone. */
  override set(id: string, one: Writing) { this.names.delete(id); return super.set(id, one); }
  override get(id: string) { return super.get(this.now(id)); }
  override has(id: string) { return super.has(this.now(id)); }
}
type Thrown = { one: Writing; timer: ReturnType<typeof setTimeout> | undefined; /** Another page threw it away. */ other: boolean };

export class Drafts {
  readonly all = new Led();
  readonly host: DraftHost;
  private timers = new Map<string, { due: number; timer: ReturnType<typeof setTimeout> }>();
  saving = new Map<string, Promise<'saved' | 'two' | 'gone'>>();
  /** When each draft of the server was last told or left, counted in steps of `clock`, and whether it was there. */
  private last = new Map<string, { at: number; here: boolean }>();
  private clock = 0;
  /** The server did not take the last save, and why. */
  troubled = new Set<string>();
  /** This device could not keep it either. */
  private loose = new Set<string>();
  /** Taken up from a tab that was closed, and not in the store yet. */
  private found = new Set<string>();
  private again: ReturnType<typeof setTimeout> | undefined;
  /** The mark of what this tab last saw in the store, and the name a second version would get. */
  saw = new Map<string, string | undefined>();
  private asides = new Map<string, string>();
  /** The last write of each draft that is on its way to the store. */
  keeping = new Map<string, Promise<void>>();
  /** What the server said of a draft while other words are written here. */
  news = new Map<string, Draft>();
  partings: [string, string][] = [];
  /** The place in the page where a draft is written. It stays the same when the draft gets another name. */
  private seats = new Map<string, string>();
  /** Goes up when the session ends. What was begun before it writes nothing any more. */
  life = 0;
  /** The mail may not be shown right now, and neither may what was written. It is kept. */
  locked = false;
  constructor(host: DraftHost) { this.host = host; }

  lock() { this.locked = true; for (const one of [...this.all.values()]) if (!one.unsaved) this.leave(one.id); }
  /** Newest first. */
  list() { return this.locked ? [] : [...this.all.values()].sort((a, b) => b.at - a.at); }
  private open_(one: Writing) { return one.unsaved || this.host.busy(one.id); }
  /** What the server does not have yet, by its ids here. */
  unsaved(): string[] { return [...this.all.values()].filter((one) => this.open_(one)).map((one) => one.id); }
  unsent() { return this.unsaved().length; }
  /** Written in this tab, or begun in it. What other tabs wrote lies in the store. */
  isMine(id: string) { const one = this.all.get(id); return Boolean(one && (this.own(one) || this.host.busy(id))); }
  /** What is kept nowhere but in this page. */
  atRisk(): string[] { return [...this.all.values()].filter((one) => one.unsaved && this.loose.has(one.id)).map((one) => one.id); }
  /** How the writing is kept: by the server, on its way there, only on this device, or not at all beyond this page. */
  state(id: string): 'saved' | 'saving' | 'here' | 'not' {
    const one = this.all.get(id);
    if (!one) return 'not';
    if (!one.unsaved) return 'saved';
    return this.host.up() && !(this.host.away() && this.troubled.has(one.id)) ? (this.troubled.has(one.id) ? 'not' : 'saving') : this.loose.has(one.id) ? 'not' : 'here';
  }
  seat(id: string) { const now = this.all.now(id); return this.seats.get(now) ?? this.all.get(now)?.key ?? now; }
  /** Other versions of the same draft: somebody wrote in it in two places. Each names the first one. */
  twins(id: string): Writing[] {
    const mine = this.all.get(id), first = mine && firstOf(mine);
    return first ? [...this.all.values()].filter((x) => x.id !== mine.id && firstOf(x) === first) : [];
  }
  /** A picture that was taken out of the text again is not part of the mail. */
  tidy(id: string) { const body = this.all.get(id)?.body, files = body?.files?.filter((one) => !one.inline || body.html?.includes(`mail-file:${one.id}`)); if (files && files.length < body!.files!.length) this.write(id, { files }); }
  ofThread(thread: string) { return this.locked ? undefined : [...this.all.values()].find((one) => one.body.thread === thread); }
  /**
   * The one here that goes by this id or this key. An old name can lead to one that was begun anew, after a restore or because this one had gone out: when the server has a draft for each they are two, and whoever knows the new one by that name stays with it.
   * That one can also have been thrown away a moment ago. It keeps its seat for when it is back, and this one gets another.
   */
  private that(id: string, key: string, draft: Draft | null): Writing | undefined {
    const led = this.all.get(id) ?? this.all.get(key), tossed = !led && [id, key].some((name) => { const now = this.all.now(name), other = this.thrown.get(now)?.one; return other !== undefined && now !== id && other.key !== key; });
    if (!tossed && (!led?.draft || !draft || led.draft.id === draft.id)) return led;
    if (led) this.host.parted(led.id, led.id);
    this.seats.set(id, crypto.randomUUID());
    return undefined;
  }
  byDraft(id: string) { return [...this.all.values()].find((one) => one.draft?.id === id); }
  /** Words of this tab. Those of a tab that was closed are, too, until the store has them: nobody else has them. */
  private own(one: Writing) { return one.unsaved && (one.by === this.host.tab || this.found.has(one.id)); }

  // ── On this device ──────────────────────────────────────────────
  put(one: Writing, from = one.id): Promise<void> {
    const saw = this.saw.get(from);
    if (from !== one.id) this.rename(from, one.id);
    this.all.set(one.id, one);
    if (one.key !== one.id) this.all.names.set(one.key, one.id);
    if (one.draft) this.last.set(one.draft.id, { at: ++this.clock, here: true });
    const kept = this.keep(one, from, saw);
    this.host.changed();
    return kept;
  }
  private rename(from: string, to: string) {
    this.seats.set(to, this.seat(from));
    this.all.delete(from); this.all.names.set(from, to);
    for (const all of [this.timers, this.saving, this.saw, this.keeping, this.asides, this.back] as Map<string, unknown>[]) if (all.has(from)) { all.set(to, all.get(from)); all.delete(from); }
    for (const all of [this.troubled, this.loose, this.found]) if (all.delete(from)) all.add(to);
    for (const [id, one] of this.all) if (one.of === from) this.all.set(id, { ...one, of: to });
    this.host.renamed(from, to);
  }
  private keep(one: Writing, from = one.id, saw = this.saw.get(one.id)): Promise<void> {
    // The same name for every write until it is known: two writes in a row do not make two versions.
    const { life } = this, aside = this.asides.get(one.id) ?? crypto.randomUUID();
    this.asides.set(one.id, aside);
    const run = this.host.keep(one, saw, aside, from, this.own(one)).then((put) => { if (life === this.life) this.kept(one, put); });
    this.keeping.set(one.id, run);
    void run.finally(() => { for (const [id, other] of this.keeping) if (other === run) this.keeping.delete(id); if (life === this.life) this.host.took(); });
    return run;
  }
  private kept(one: Writing, put: Put) {
    const now = this.all.get(one.id), still = now?.at === one.at;
    // After a restore it was begun anew meanwhile, and that has an answer of its own.
    if (!now || now.key !== one.key) return;
    if (put.is !== 'not' || !now.unsaved) this.found.delete(now.id);
    if (put.is === 'not') {
      // It stays in this page, and is tried again until the browser takes it.
      if (now.unsaved && !this.loose.has(now.id)) { this.loose.add(now.id); this.host.changed(); }
      clearTimeout(this.again);
      if (this.loose.size) this.again = setTimeout(() => { for (const id of this.loose) { const x = this.all.get(id); if (x?.unsaved) void this.keep(x); else this.loose.delete(id); } }, this.host.retry);
      return;
    }
    if (this.loose.delete(now.id)) this.host.changed();
    // Another tab has sent it or thrown it away, and nobody has written in it here since.
    if (put.is === 'gone') { if (still || !this.own(now)) this.leave(now.id); return; }
    if (put.is === 'two') { if (!this.all.has(put.other.id)) this.part(now, { ...(still ? put.other : { ...now, id: put.other.id, key: put.other.key, asked: false, draft: null, going: undefined, of: put.other.of }) }, put.one, put.other.mark); return; }
    // Something newer lies there. What was typed meanwhile has not seen it, and says so with its next write.
    if (put.is === 'taken' && !still && this.own(now)) return;
    this.saw.set(now.id, put.one.mark);
    if (put.one.id !== now.id) this.rename(now.id, put.one.id);
    const { id } = put.one;
    if (put.is === 'taken') { this.all.set(id, put.one); this.host.changed(); return; }
    // The server has heard more of it by now than this tab knew.
    if (rev(put.one) > rev(now)) { this.all.set(id, { ...now, id, asked: true, draft: put.one.draft, ...(still ? { body: put.one.body } : {}) }); this.host.changed(); }
    else if (id !== now.id) this.all.set(id, { ...now, id });
  }
  /** The words of this tab go on as `other`, and the draft they were in is `first` again. `saw`: the mark of what this tab knows to lie in the store where `other` goes. */
  private part(mine: Writing, other: Writing, first: Writing | null, saw?: string) {
    const { id } = mine;
    this.asides.delete(id);
    this.seats.set(other.id, this.seat(id)); this.seats.set(id, crypto.randomUUID());
    this.partings.push([id, other.id]);
    this.notSoon(id); this.troubled.delete(id);
    if (this.found.delete(id)) this.found.add(other.id);
    if (first) { if (first.id !== id) this.rename(id, first.id); this.all.set(first.id, first); this.saw.set(first.id, first.mark); } else this.all.delete(id);
    this.all.set(other.id, other); this.saw.set(other.id, saw);
    void this.keep(other);
    this.host.parted(first?.id ?? id, other.id);
    this.soon(other.id);
    this.host.changed();
    this.host.say('This draft was also changed somewhere else. Both are kept in Drafts.', 'Choose one, then send it.', other.id);
  }

  /** From the store of this browser, at the start. */
  recall(kept: Writing[]) {
    for (const one of kept) {
      if (one.thrown !== undefined) {
        // The page where it was thrown away is gone, or its time to undo runs there.
        const { thrown, ...rest } = one;
        this.toss(rest, Math.max(0, Math.min(LONGEST, thrown - this.host.now())), true);
        continue;
      }
      const id = one.draft?.id ?? one.id, here = this.all.get(id);
      if (here && here.id !== one.id && !one.unsaved) { this.host.forget(one.id, undefined); continue; }
      this.all.set(id, { ...one, id }); this.saw.set(id, one.mark);
      if (one.key !== id) this.all.names.set(one.key, id);
      if (id !== one.id) { this.all.names.set(one.id, id); void this.keep(this.all.get(id)!, one.id, one.mark); }
    }
  }
  /** What this tab is still bringing into the store, also what that did not take until now. */
  pending(): Writing[] { return [...this.all.values()].filter((one) => one.unsaved && (this.keeping.has(one.id) || this.loose.has(one.id))); }
  /** Words of a tab that was closed before the store had them. When somebody else has written there since, they are another version. What the same tab has written after them is newer. */
  late(one: Writing): Promise<void> {
    const there = this.all.get(one.id) ?? this.all.get(one.key);
    if ((there && (there.mark === one.mark || nobodys(one) || (there.by === one.by && there.at >= one.at))) || this.leaving.has(one.key)) return Promise.resolve();
    const now = there?.draft ? hear(one, there.draft, one.server) : one;
    if (there && ((there.unsaved && there.by !== one.by) || rev(now) < rev(there))) { const key = crypto.randomUUID(), { draft: _, going: __, ...words } = one; this.found.add(key); return this.put({ ...words, id: key, key, asked: false, draft: null, of: firstOf(there) }); }
    this.found.add(there?.id ?? one.id);
    // The server gave the draft its id in the last moment of that tab, and the store does not know it yet: it lies there under its old name, and these are its words.
    return this.put(there?.draft ? { ...now, id: there.id } : one, there?.id);
  }
  /** What the other tabs have written since. Nothing that was written in this one is replaced. */
  look(there: Writing[]) {
    for (const one of there) {
      const here = this.that(one.id, one.key, one.draft);
      if (this.thrown.has(one.id) || (one.draft && this.leaving.has(one.draft.id)) || (here && this.own(here))) continue;
      if (one.thrown !== undefined) { if (here && !this.back.has(here.id)) this.leave(here.id); continue; }
      if (here && here.mark === one.mark && here.unsaved === one.unsaved && rev(here) >= rev(one)) continue;
      if (here && rev(here) > rev(one) && !one.unsaved) continue;
      if (here && here.id !== one.id) this.rename(here.id, one.id);
      this.all.set(one.id, one); this.saw.set(one.id, one.mark);
      if (one.key !== one.id) this.all.names.set(one.key, one.id);
    }
    const names = new Set(there.flatMap((one) => [one.id, one.key]));
    // Written in another tab, and gone from there: it was sent or thrown away. The server can have told its id here before that tab has written it down.
    for (const one of [...this.all.values()]) if (one.unsaved && !this.own(one) && !names.has(one.id) && !names.has(one.key) && !this.loose.has(one.id) && !this.keeping.has(one.id)) this.leave(one.id);
    this.host.changed();
  }

  /** Starts a draft, or changes one. Gives back its id. */
  write(id: string | null, change: Partial<Body> & Pick<Body, 'mode' | 'mailbox'>): string;
  write(id: string, change: Partial<Body>): string;
  write(id: string | null, change: Partial<Body>): string {
    // Never the same moment twice: a save under way tells by it whether something was written since.
    const old = id === null ? undefined : this.all.get(id), at = Math.max(this.host.now(), (old?.at ?? 0) + 1), by = this.host.tab, mark = `${by} ${at}`;
    if (id !== null && !old) return id;
    const key = crypto.randomUUID(), one: Writing = old
      ? { ...old, body: { ...old.body, ...change }, unsaved: true, at, by, mark, server: old.unsaved ? old.server : this.host.server() }
      : { id: key, key, asked: false, draft: null, body: change as Body, unsaved: true, server: this.host.server(), at, mayHaveGone: null, by, mark, ...(change.mode !== 'new' ? { start: change as Body } : {}) };
    void this.put(one);
    this.soon(one.id);
    return one.id;
  }
  /** An answer was turned into another kind, and begins anew from here. */
  begins(id: string, start: Body) { const one = this.all.get(id); if (one) void this.put({ ...one, start }); }
  /** A file that went up belongs to the draft now, under the name the server gave it. */
  arrived(id: string, up: string, file: Draft['files'][number]) {
    const one = this.all.get(id);
    if (!one) return;
    const names = { ...one.names, [up]: file.id }, { files = [], html } = one.body;
    this.all.set(one.id, { ...one, names });
    this.write(one.id, { files: [...files.filter((x) => x.id !== file.id), file], ...(html ? { html: named(html, names) } : {}) });
  }

  // ── To the server ───────────────────────────────────────────────
  /** Saves a moment later. Whoever types on does not put it off: what was written in the last second is on the server in the next. */
  private soon(id: string, wait = this.host.gap) {
    const due = Date.now() + wait, before = this.timers.get(id);
    if (before && before.due <= due) return;
    clearTimeout(before?.timer);
    const one = { due, timer: setTimeout(() => { for (const [name, other] of this.timers) if (other === one) this.timers.delete(name); void this.saveSoon(id); }, wait) };
    this.timers.set(id, one);
  }
  private async saveSoon(id: string) {
    const { life } = this, one = this.all.get(id);
    if (!one?.unsaved || !this.host.up()) return;
    // What another open tab wrote, that tab saves. When it is closed, this one does.
    if (one.by !== undefined && one.by !== this.host.tab && (await this.host.open())?.has(one.by)) { if (life === this.life) { this.host.look(); this.soon(one.id, this.host.retry); } return; }
    if (life !== this.life || !this.host.up()) return;
    try { await this.save(id); } catch (error) { if (!(error instanceof Trouble)) throw error; if (error.passing && !error.silent && this.all.get(id)?.unsaved) this.soon(this.all.now(id), 10_000); }
  }
  notSoon(id: string) { clearTimeout(this.timers.get(id)?.timer); this.timers.delete(id); }
  /** The line is back: everything that is only here goes to the server. */
  saveAll() { for (const one of this.all.values()) if (one.unsaved) this.soon(one.id, 0); }

  /** `two`: there is another version of it. Both are kept, and the person chooses. */
  save(id: string): Promise<'saved' | 'two' | 'gone'> {
    const at = this.all.now(id), going = this.saving.get(at);
    if (going) return going;
    const run = load(() => import('./saving.ts')).then((how) => how.saveNow(this, at)).finally(() => { for (const [name, one] of this.saving) if (one === run) this.saving.delete(name); });
    this.saving.set(at, run);
    return run;
  }
  // ── Throwing away ───────────────────────────────────────────────
  thrown = new Map<string, Thrown>();
  /** Taken back a moment ago. In the store they can still lie as thrown away. */
  private back = new Map<string, Promise<void>>();
  /** Drafts that were thrown away and that the server may still name, by id and by key. */
  readonly leaving = new Set<string>();
  /** The person throws it away. After `wait` the server hears of it; until then what is given back brings it here again, with its files. */
  drop(id: string, wait = 0): () => boolean {
    const one = this.all.get(id);
    if (!one) return () => false;
    this.leave(one.id);
    void this.host.throw(one, this.host.now() + wait);
    const thrown = this.toss(one, wait);
    this.host.changed();
    return () => { if (this.thrown.get(one.id) !== thrown) return false; this.bring(one.id); return true; };
  }
  private toss(one: Writing, wait: number, other = false): Thrown {
    const thrown: Thrown = { one, timer: undefined, other };
    this.thrown.set(one.id, thrown);
    if (one.draft) this.leaving.add(one.draft.id);
    this.leaving.add(one.key);
    this.host.rest(one.id, true);
    if (wait) thrown.timer = setTimeout(() => void this.end(one.id), wait); else void this.end(one.id);
    return thrown;
  }
  bring(id: string) {
    const { one: was, timer } = this.thrown.get(id)!;
    // Words that nobody has saved come back under a new name: those with the old one are thrown away, in the store too when it refuses everything.
    // The server can have given it an id while it was gone.
    const one: Writing = { ...was, id: was.draft?.id ?? was.id, ...(was.unsaved ? { by: this.host.tab, mark: `${was.mark} back` } : {}) };
    clearTimeout(timer);
    this.thrown.delete(id); this.leaving.delete(one.key); if (one.draft) this.leaving.delete(one.draft.id);
    this.host.rest(id, false);
    if (this.all.has(one.id)) return;
    if (one.id !== id) this.rename(id, one.id);
    this.all.set(one.id, one); this.saw.set(one.id, was.mark);
    if (one.key !== one.id) this.all.names.set(one.key, one.id);
    if (one.draft) this.last.set(one.draft.id, { at: ++this.clock, here: true });
    const run = this.host.bring(one, id);
    this.back.set(one.id, run);
    void run.finally(() => { for (const [id, other] of this.back) if (other === run) this.back.delete(id); });
    if (one.unsaved) void this.keep(one);
    this.host.changed();
    if (one.unsaved) this.soon(one.id);
  }
  private async end(id: string): Promise<void> {
    const { life } = this, how = await load(() => import('./saving.ts')).catch(() => null);
    if (life !== this.life) return;
    if (how) await how.end(this, id); else if (this.thrown.has(id)) this.bring(id);
  }
  /** The session ends: what was thrown away goes now. */
  async dropNow(): Promise<void> { await Promise.all([...this.thrown.keys()].map((id) => this.end(id))); }
  /** Off this page. What lies in the store is not touched. */
  leave(id: string) { const one = this.all.get(id); if (!one) return; this.notSoon(one.id); if (one.draft) this.last.set(one.draft.id, { at: ++this.clock, here: false }); this.all.delete(one.id); this.troubled.delete(one.id); const late = this.loose.delete(one.id); this.found.delete(one.id); this.saw.delete(one.id); this.asides.delete(one.id); this.host.changed(); if (late) this.host.took(); }
  /** It was sent, or the server does not have it any more. */
  forget(id: string) { const one = this.all.get(id); if (!one) return this.host.forget(this.all.now(id), ''); this.leave(one.id); this.host.forget(one.id, one.mark); }

  // ── What the server says ────────────────────────────────────────
  /** The server says how a draft is now. What is written here and not saved yet is never replaced. */
  told(draft: Draft) {
    const server = this.host.server(), key = draft.key ?? draft.id, thrown = [...this.thrown.values()].find((x) => x.one.draft?.id === draft.id || x.one.key === key);
    if (thrown) { if (!thrown.one.draft) { thrown.one = hear(thrown.one, draft, server); this.leaving.add(draft.id); } return; }
    if (this.leaving.has(draft.id)) return;
    // It was thrown away before its first save had an answer, so nobody could say which one it is.
    if (this.leaving.has(key)) { this.leaving.add(draft.id); void this.host.call('dropDraft', { at: { id: draft.id }, server }).catch(() => {}); return; }
    const mine = this.byDraft(draft.id) ?? this.that(draft.id, key, draft);
    if (!mine && draft.versionOf && this.isHere(draft)) return;
    const now = hear(mine, draft, server);
    if (mine && now.draft!.revision < draft.revision) this.news.set(draft.id, draft); else this.news.delete(draft.id);
    this.last.set(draft.id, { at: ++this.clock, here: true });
    if (now.unsaved && mine && this.own(mine)) { if (now !== mine) void this.put(now, mine.id); return; }
    if (now !== mine) {
      if (mine) this.found.delete(mine.id);
      if (mine && mine.id !== now.id) this.rename(mine.id, now.id);
      this.all.set(now.id, now); this.saw.set(now.id, now.mark);
      if (now.key !== now.id) this.all.names.set(now.key, now.id);
      this.host.changed();
    }
    // In the store it is laid under what somebody wrote there.
    const { life } = this;
    void this.host.hear(draft).then((there) => {
      const here = there && life === this.life ? this.all.get(there.id) : undefined;
      if (!here || here.id !== there!.id || this.own(here) || rev(here) > rev(there) || (here.mark === there!.mark && here.unsaved === there!.unsaved)) return;
      this.all.set(here.id, there!); this.saw.set(here.id, there!.mark); this.host.changed();
      // Another tab is about to save it. How it stands then is looked at a little later.
      if (there!.unsaved) this.soon(here.id, this.host.gap * 4);
    });
  }
  /** The server made a second version. It is not a third one when its words are here already, or are what the words here began with. */
  private isHere(draft: Draft): boolean {
    for (const one of [...this.all.values()]) {
      if (firstOf(one) !== draft.versionOf) continue;
      const news = this.news.get(draft.versionOf);
      if (one.draft?.id === draft.versionOf && this.own(one) && !one.going && news && same(one.draft, draft)) {
        // These words go on from this copy, and the draft they were in belongs to whoever saved over them.
        this.news.delete(one.id);
        const first = hear(undefined, news, this.host.server());
        this.part(one, { ...one, id: draft.id, key: draft.key ?? draft.id, draft, of: undefined }, first);
        void this.keep(first, first.id, one.mark);
        return true;
      }
      if (one.id === draft.versionOf || !same(one.body, draft)) continue;
      if (one.draft) { this.leaving.add(draft.id); void this.host.call('dropDraft', { at: { id: draft.id }, server: this.host.server() }).catch(() => {}); return true; }
      if (one.going) continue;
      void this.put({ ...one, id: draft.id, key: draft.key ?? draft.id, asked: true, draft, unsaved: false, of: undefined }, one.id);
      return true;
    }
    return false;
  }
  /** The moment the list is asked for: what is saved, told or sent after it is newer than the list. */
  asking() { return this.clock; }
  /** Whether the server has given it back since then. */
  isBack(draft: string, asked: number) { const last = this.last.get(draft); return last !== undefined && last.here && last.at > asked; }
  toldAll(drafts: Draft[], asked: number) {
    const here = new Set(drafts.map((one) => one.id)), newer = (id: string) => (this.last.get(id)?.at ?? 0) > asked;
    for (const one of [...this.all.values()]) if (one.draft && !one.unsaved && !here.has(one.draft.id) && !newer(one.draft.id)) this.gone(one.draft.id);
    drafts.filter((one) => !newer(one.id)).forEach((one) => this.told(one));
  }
  /** A thread has another name now. */
  moved(from: string, to: string) { for (const one of [...this.all.values()]) if (one.body.thread === from) void this.put({ ...one, body: { ...one.body, thread: to } }); }
  /** The server has it no more. One that left as a mail stays in sight until it is known what became of it. */
  gone(id: string) {
    const one = this.byDraft(id);
    this.last.set(id, { at: ++this.clock, here: false });
    if (!one || one.unsaved || this.host.leaves(one.id)) return;
    if (!this.host.busy(one.id)) return this.forget(one.id);
    // A file that is not up yet is something new in it, as words are. One of another tab that is open is brought up there, and went along.
    const { life } = this;
    void this.host.open().then((tabs) => {
      const now = life === this.life ? this.byDraft(id) : undefined;
      if (!now || now.unsaved || !this.isGone(id) || this.host.leaves(now.id)) return;
      if (this.host.busy(now.id, tabs)) this.write(now.id, {}); else this.forget(now.id);
    });
  }
  isGone(draft: string) { return this.last.get(draft)?.here === false; }
  /** Now it is known. */
  known(id: string) { const draft = this.all.get(id)?.draft?.id; if (draft && this.isGone(draft)) this.gone(draft); }

  clear() {
    this.life++;
    this.timers.forEach((one) => clearTimeout(one.timer)); this.thrown.forEach((one) => clearTimeout(one.timer)); clearTimeout(this.again);
    for (const one of [this.timers, this.thrown, this.all, this.all.names, this.saving, this.last, this.troubled, this.loose, this.found, this.leaving, this.saw, this.asides, this.keeping, this.back, this.news, this.seats]) one.clear();
    this.partings = [];
  }
}
