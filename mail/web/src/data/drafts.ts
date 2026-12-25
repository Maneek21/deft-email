/**
 * What the person writes. Every change is on this device at once and on the server a moment later. The editor calls `write`;
 * it never waits for anything here.
 *
 * Several tabs of one browser share one store. Each draft of the server is one record in it, and a tab that writes into it must have seen what lies there
 * (`keepWriting` in copy.ts). When it has not, its words get a record of their own beside the first, and the person chooses.
 */
import type { Draft } from '../../../shared/types.ts';
import { Trouble, type Ask } from './client.ts';
import type { Put } from './copy.ts';
import type { Name, Out } from './routes.ts';
import { filesNow, firstOf, hear, named, same, type Body, type Writing } from './versions.ts';

export type { Body, Writing } from './versions.ts';
export type DraftHost = {
  /** Never answers when the session has ended meanwhile. */
  call: <K extends Name>(name: K, ask: Ask<K>) => Promise<Out<K>>;
  /** Writes down what this tab holds, and says what lay there. See `keepWriting`. */
  keep: (one: Writing, saw: string | undefined, aside: string, from: string) => Promise<Put>;
  /** It was sent, or the server does not have it any more. */
  forget: (id: string, mark: string | undefined) => void;
  /** Lays what the server says under what lies in the store. */
  hear: (draft: Draft) => Promise<Writing | null>;
  throw: (one: Writing, until: number) => Promise<void>; bring: (one: Writing) => Promise<void>;
  /** The time to undo is over. False: somebody goes on with it, or needs this draft of the server. */
  end: (id: string, draft: string | null) => Promise<boolean | null>;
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
  /** Files of it are still on their way. */
  busy: (id: string) => boolean;
  /** How long it waits for the next key before it saves, and how long before what the browser did not keep is tried again. */
  gap: number; retry: number; server: () => string; now: () => number; up: () => boolean; changed: () => void; say: (text: string, fix?: string | null, /** The draft it speaks of. */ draft?: string) => void;
};
export const MAY_HAVE_GONE = 'This may have gone out already. Look in Sent before you send it.', HAS_GONE = 'This has gone out already, from another place. Look in Sent before you send it.';
/** For so long a draft that was thrown away can come back. */
const LONGEST = 10_000;
/** Always the same key out of the same text, so that two tabs that begin the same draft anew begin one. */
function keyFrom(text: string): string {
  const part = (seed: number) => { let n = seed; for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 0x01000193) ^ (n >>> 13); return (n >>> 0).toString(16).padStart(8, '0'); };
  const all = [0x811c9dc5, 0x2f0b4c47, 0x5bd1e995, 0x1b873593].map(part).join('');
  return `${all.slice(0, 8)}-${all.slice(8, 12)}-4${all.slice(13, 16)}-a${all.slice(17, 20)}-${all.slice(20)}`;
}

/** Whoever still knows a draft by an older name is led to it. */
class Led extends Map<string, Writing> {
  readonly names = new Map<string, string>();
  now(id: string): string { let at = id; for (let n = 0; n < 20 && !super.has(at); n++) { const next = this.names.get(at); if (next === undefined) return id; at = next; } return at; }
  override get(id: string) { return super.get(this.now(id)); }
  override has(id: string) { return super.has(this.now(id)); }
}
type Thrown = { one: Writing; timer: ReturnType<typeof setTimeout> | undefined };

export class Drafts {
  readonly all = new Led();
  private readonly host: DraftHost;
  private timers = new Map<string, { due: number; timer: ReturnType<typeof setTimeout> }>();
  private saving = new Map<string, Promise<'saved' | 'two' | 'gone'>>();
  /** When each draft of the server was last told or left, counted in steps of `clock`, and whether it was there. */
  private last = new Map<string, { at: number; here: boolean }>();
  private clock = 0;
  /** The server did not take the last save, and why. */
  private troubled = new Set<string>();
  /** This device could not keep it either. */
  private loose = new Set<string>();
  private again: ReturnType<typeof setTimeout> | undefined;
  /** The mark of what this tab last saw in the store, and the name a second version would get. */
  private saw = new Map<string, string | undefined>();
  private asides = new Map<string, string>();
  /** The last write of each draft that is on its way to the store. */
  private keeping = new Map<string, Promise<void>>();
  /** What the server said of a draft while other words are written here. */
  private news = new Map<string, Draft>();
  private partings: [string, string][] = [];
  /** The place in the page where a draft is written. It stays the same when the draft gets another name. */
  private seats = new Map<string, string>();
  /** Goes up when the session ends. What was begun before it writes nothing any more. */
  private life = 0;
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
  /** What is kept nowhere but in this page. */
  atRisk(): string[] { return [...this.all.values()].filter((one) => one.unsaved && this.loose.has(one.id)).map((one) => one.id); }
  /** How the writing is kept: by the server, on its way there, only on this device, or not at all beyond this page. */
  state(id: string): 'saved' | 'saving' | 'here' | 'not' {
    const one = this.all.get(id);
    if (!one) return 'not';
    if (!one.unsaved) return 'saved';
    return this.host.up() ? (this.troubled.has(one.id) ? 'not' : 'saving') : this.loose.has(one.id) ? 'not' : 'here';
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
  private byDraft(id: string) { return [...this.all.values()].find((one) => one.draft?.id === id); }
  private own(one: Writing) { return one.unsaved && one.by === this.host.tab; }

  // ── On this device ──────────────────────────────────────────────
  private put(one: Writing, from = one.id): Promise<void> {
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
    for (const all of [this.timers, this.saving, this.saw, this.keeping, this.asides] as Map<string, unknown>[]) if (all.has(from)) { all.set(to, all.get(from)); all.delete(from); }
    for (const all of [this.troubled, this.loose]) if (all.delete(from)) all.add(to);
    for (const [id, one] of this.all) if (one.of === from) this.all.set(id, { ...one, of: to });
    this.host.renamed(from, to);
  }
  private keep(one: Writing, from = one.id, saw = this.saw.get(one.id)): Promise<void> {
    // The same name for every write until it is known: two writes in a row do not make two versions.
    const { life } = this, aside = this.asides.get(one.id) ?? crypto.randomUUID();
    this.asides.set(one.id, aside);
    const run = this.host.keep(one, saw, aside, from).then((put) => { if (life === this.life) this.kept(one, put); });
    this.keeping.set(one.id, run);
    void run.finally(() => { for (const [id, other] of this.keeping) if (other === run) this.keeping.delete(id); });
    return run;
  }
  private kept(one: Writing, put: Put) {
    const now = this.all.get(one.id), still = now?.at === one.at;
    if (!now) return;
    if (put.is === 'not') {
      // It stays in this page, and is tried again until the browser takes it.
      if (now.unsaved && !this.loose.has(now.id)) { this.loose.add(now.id); this.host.changed(); }
      clearTimeout(this.again);
      if (this.loose.size) this.again = setTimeout(() => { for (const id of this.loose) { const x = this.all.get(id); if (x?.unsaved) void this.keep(x); else this.loose.delete(id); } }, this.host.retry);
      return;
    }
    if (this.loose.delete(now.id)) this.host.changed();
    // Another tab has sent it or thrown it away, and nobody has written in it here.
    if (put.is === 'gone') { if (!this.own(now)) this.leave(now.id); return; }
    if (put.is === 'two') { if (!this.all.has(put.other.id)) this.part(now, { ...(still ? put.other : { ...now, id: put.other.id, key: put.other.key, asked: false, draft: null, going: undefined, of: put.other.of }) }, put.one); return; }
    // Something newer lies there. What was typed meanwhile has not seen it, and says so with its next write.
    if (put.is === 'taken' && !still && this.own(now)) return;
    this.saw.set(now.id, put.one.mark);
    if (put.one.id !== now.id) this.rename(now.id, put.one.id);
    const { id } = put.one;
    if (put.is === 'taken') { this.all.set(id, put.one); this.host.changed(); return; }
    // The server has heard more of it by now than this tab knew.
    if ((put.one.draft?.revision ?? 0) > (now.draft?.revision ?? 0)) { this.all.set(id, { ...now, id, asked: true, draft: put.one.draft, ...(still ? { body: put.one.body } : {}) }); this.host.changed(); }
    else if (id !== now.id) this.all.set(id, { ...now, id });
  }
  /** The words of this tab go on as `other`, and the draft they were in is `first` again. */
  private part(mine: Writing, other: Writing, first: Writing | null) {
    const { id } = mine;
    this.asides.delete(id);
    this.seats.set(other.id, this.seat(id)); this.seats.set(id, crypto.randomUUID());
    this.partings.push([id, other.id]);
    this.notSoon(id); this.troubled.delete(id);
    if (first) { if (first.id !== id) this.rename(id, first.id); this.all.set(first.id, first); this.saw.set(first.id, first.mark); } else this.all.delete(id);
    this.all.set(other.id, other); this.saw.set(other.id, other.mark);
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
        this.toss(rest, Math.max(0, Math.min(LONGEST, thrown - this.host.now())));
        continue;
      }
      const id = one.draft?.id ?? one.id, here = this.all.get(id);
      if (here && here.id !== one.id && !one.unsaved) { this.host.forget(one.id, undefined); continue; }
      this.all.set(id, { ...one, id }); this.saw.set(id, one.mark);
      if (one.key !== id) this.all.names.set(one.key, id);
      if (id !== one.id) { this.all.names.set(one.id, id); void this.keep(this.all.get(id)!, one.id, one.mark); }
    }
  }
  /** What the other tabs have written since. Nothing that was written in this one is replaced. */
  look(there: Writing[]) {
    for (const one of there) {
      const here = this.all.get(one.id) ?? this.all.get(one.key);
      if (this.thrown.has(one.id) || (one.draft && this.leaving.has(one.draft.id)) || (here && this.own(here))) continue;
      if (one.thrown !== undefined) { if (here) this.leave(here.id); continue; }
      if (here && here.mark === one.mark && here.unsaved === one.unsaved && (here.draft?.revision ?? 0) >= (one.draft?.revision ?? 0)) continue;
      if (here && (here.draft?.revision ?? 0) > (one.draft?.revision ?? 0) && !one.unsaved) continue;
      if (here && here.id !== one.id) this.rename(here.id, one.id);
      this.all.set(one.id, one); this.saw.set(one.id, one.mark);
      if (one.key !== one.id) this.all.names.set(one.key, one.id);
    }
    const names = new Set(there.map((one) => one.id));
    // Written in another tab, and gone from there: it was sent or thrown away.
    for (const one of [...this.all.values()]) if (one.unsaved && !this.own(one) && !names.has(one.id) && !this.loose.has(one.id) && !this.keeping.has(one.id)) this.leave(one.id);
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
    if (one.by !== undefined && one.by !== this.host.tab && (await this.host.open())?.has(one.by)) { if (life === this.life) this.soon(one.id, 30_000); return; }
    if (life !== this.life || !this.host.up()) return;
    try { await this.save(id); } catch (error) { if (!(error instanceof Trouble)) throw error; if (error.passing && !error.silent && this.all.get(id)?.unsaved) this.soon(this.all.now(id), 10_000); }
  }
  private notSoon(id: string) { clearTimeout(this.timers.get(id)?.timer); this.timers.delete(id); }
  /** The line is back: everything that is only here goes to the server. */
  saveAll() { for (const one of this.all.values()) if (one.unsaved) this.soon(one.id, 0); }

  /** `two`: there is another version of it. Both are kept, and the person chooses. */
  save(id: string): Promise<'saved' | 'two' | 'gone'> {
    const at = this.all.now(id), going = this.saving.get(at);
    if (going) return going;
    const run = this.saveNow(at).finally(() => { for (const [name, one] of this.saving) if (one === run) this.saving.delete(name); });
    this.saving.set(at, run);
    return run;
  }
  private async saveNow(id: string): Promise<'saved' | 'two' | 'gone'> {
    const { life } = this;
    let two = false, parted = this.partings.length;
    /** Where the words are now that this save is about. */
    const here = () => { for (const [from, to] of this.partings.slice(parted)) if (from === this.all.now(id)) { id = to; two = true; } parted = this.partings.length; return this.all.get(id); };
    this.notSoon(id);
    for (;;) {
      // What was written lies in the store first: only then it is known whether another tab has written in it too.
      await this.keeping.get(this.all.now(id));
      if (life !== this.life) return 'gone';
      let one = here();
      if (!one) return 'gone';
      if (!one.unsaved) return two ? 'two' : 'saved';
      // A save that left and has no answer comes again as it was, before anything that was written since.
      const going = one.going ?? { body: one.body, revision: one.draft?.revision ?? 0, at: one.at };
      if (!one.going) { await this.put({ ...one, asked: true, going }); if (life !== this.life) return 'gone'; one = here(); if (!one) return 'gone'; if (one.going?.at !== going.at) continue; }
      const { key, server } = one, known = one.draft;
      let draft: Draft, also: Draft | null = null;
      try {
        if (going.revision) ({ draft, also } = await this.host.call('saveDraft', { at: { id: known!.id }, in: { ...going.body, revision: going.revision }, server }));
        else { const first = one.of === undefined ? undefined : this.all.get(one.of)?.draft?.id; draft = await this.host.call('newDraft', { in: { ...going.body, key, ...(first ? { versionOf: first } : {}) }, server }); }
      } catch (error) {
        const still = here();
        if (!(error instanceof Trouble)) throw error;
        if (!error.silent) { this.troubled.add(this.all.now(id)); this.host.changed(); }
        if (error.passing || error.status === 401 || error.code === 'refused' || error.code === 'server-restored') throw error;
        // Deleted or sent somewhere else: what is written here stays, as a draft of its own.
        if (still && (error.code === 'gone-out' || (going.revision && error.status === 404))) { id = this.anew(still, error.code === 'gone-out' || this.host.went(known!.id) ? HAS_GONE : still.mayHaveGone); continue; }
        if (still?.going) void this.put({ ...still, going: undefined });
        this.host.say(`Your draft is not saved. ${error.text}`, error.fix);
        throw error;
      }
      const now = here();
      if (!now) {
        // Thrown away meanwhile. It can still come back, and then it knows its draft.
        const thrown = [...this.thrown.values()].find((x) => x.one.key === key);
        if (thrown) { thrown.one = { ...thrown.one, asked: true, draft, going: undefined, unsaved: thrown.one.at !== going.at }; this.leaving.add(draft.id); }
        return 'gone';
      }
      // The server came back from a backup meanwhile. The writing has a new key now and is saved again under it.
      if (now.key !== key) return two ? 'two' : 'saved';
      this.troubled.delete(now.id);
      let next: Writing;
      if (!going.revision && draft.revision > 1) {
        // The answer to the first save was lost, and the draft has gone on since. The words here began with its first revision.
        const base: Writing = { ...now, draft: null, going, unsaved: true };
        next = { ...hear(base, draft, server), going: undefined };
        if (next.draft!.revision === draft.revision && now.at === going.at) next = { ...next, unsaved: !same(next.body, draft) };
      } else next = { ...now, id: draft.id, draft, going: undefined, unsaved: now.at !== going.at, body: { ...now.body, files: filesNow(going.body.files ?? [], draft.files, now.body.files ?? []) } };
      if (draft.versionOf) next.of = undefined;
      // Its thread may have become one with another meanwhile. The server knows its name.
      if (now.body.thread && now.body.thread === going.body.thread) next.body = { ...next.body, thread: draft.thread };
      next.mayHaveGone = now.mayHaveGone ?? draft.mayHaveGone;
      const late = this.news.get(draft.id);
      this.news.delete(draft.id);
      void this.put(next, now.id);
      if (late && late.revision > draft.revision) this.told(late);
      if (also) {
        two = true;
        // The copy that the server made when somebody else saved over what was here: these words go on from it, so it is no version of its own.
        for (const one of this.twins(draft.id)) if (known && one.draft && one.draft.id !== also.id && !one.unsaved && same(one.body, known)) void this.remove(one);
        this.told(also);
        if (this.twins(draft.id).length) this.host.say('This draft was also changed somewhere else. Both are kept in Drafts.', 'Choose one, then send it.', draft.id);
      }
    }
  }
  /** Goes on as a draft of its own, with a new key. Every tab makes the same one out of it. */
  private anew(one: Writing, mayHaveGone: string | null): string {
    const key = keyFrom(`${one.key} ${one.draft?.id ?? ''} ${this.host.server()}`);
    void this.put({ ...one, id: key, key, asked: false, draft: null, going: undefined, unsaved: true, server: this.host.server(), mayHaveGone }, one.id);
    return key;
  }
  /** The same words lie in another draft too. */
  private async remove(one: Writing) { this.leaving.add(one.draft!.id); this.forget(one.id); try { await this.host.call('dropDraft', { at: { id: one.draft!.id }, server: this.host.server() }); } catch { /* it is shown again with the next list */ } this.leaving.delete(one.draft!.id); }

  // ── Throwing away ───────────────────────────────────────────────
  private thrown = new Map<string, Thrown>();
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
  private toss(one: Writing, wait: number): Thrown {
    const thrown: Thrown = { one, timer: undefined };
    this.thrown.set(one.id, thrown);
    if (one.draft) this.leaving.add(one.draft.id);
    this.leaving.add(one.key);
    this.host.rest(one.id, true);
    if (wait) thrown.timer = setTimeout(() => void this.end(one.id), wait); else void this.end(one.id);
    return thrown;
  }
  private bring(id: string) {
    const { one, timer } = this.thrown.get(id)!;
    clearTimeout(timer);
    this.thrown.delete(id); this.leaving.delete(one.key); if (one.draft) this.leaving.delete(one.draft.id);
    this.host.rest(id, false);
    if (this.all.has(id)) return;
    this.all.set(id, one); this.saw.set(id, one.mark);
    if (one.draft) this.last.set(one.draft.id, { at: ++this.clock, here: true });
    void this.host.bring(one);
    // The server gave it an id while it was gone.
    if (one.draft && one.draft.id !== id) void this.put({ ...one, id: one.draft.id }, id);
    this.host.changed();
    if (one.unsaved) this.soon(this.all.now(id));
  }
  private async end(id: string): Promise<void> {
    const { life } = this, thrown = this.thrown.get(id), over = () => life !== this.life || this.thrown.get(id) !== thrown;
    if (!thrown) return;
    clearTimeout(thrown.timer);
    // A save under way brings the id. Without it nothing could be deleted.
    await this.saving.get(id)?.catch(() => {});
    if (over()) return;
    const first = thrown.one.draft?.versionOf ?? thrown.one.draft?.id ?? id;
    // Another version that only this device has took files of this one along. The server must have it first.
    for (const one of [...this.all.values()]) if (!one.draft && one.of === first && one.body.files?.length) await this.save(one.id).catch(() => {});
    if (over()) return;
    const { one } = thrown, draft = one.draft?.id ?? null, may = await this.host.end(id, draft);
    if (over()) return;
    this.thrown.delete(id);
    // Looked at only now: somebody can go on with it in another tab, or another version still names this draft of the server.
    if (may === false || (draft && this.byDraft(draft))) { this.leaving.delete(one.key); if (draft) this.leaving.delete(draft); this.host.rest(id, false); this.host.look(); return; }
    if (!draft) { this.host.forget(id, undefined); if (!one.asked) this.leaving.delete(one.key); return; }
    try { await this.host.call('dropDraft', { at: { id: draft }, server: this.host.server() }); this.host.forget(id, undefined); }
    catch (error) {
      if (!(error instanceof Trouble)) throw error;
      if (!error.passing) { this.host.forget(id, undefined); this.leaving.delete(draft); this.leaving.delete(one.key); return; }
      this.thrown.set(id, thrown);
      this.bring(id);
      this.host.say('The draft is still there. Email could not be reached.', 'Delete it again when you are back online.');
      return;
    }
    this.leaving.delete(draft); this.leaving.delete(one.key);
  }
  /** The session ends: what was thrown away goes now. */
  async dropNow(): Promise<void> { await Promise.all([...this.thrown.keys()].map((id) => this.end(id))); }
  /** Off this page. What lies in the store is not touched. */
  private leave(id: string) { const one = this.all.get(id); if (!one) return; this.notSoon(one.id); if (one.draft) this.last.set(one.draft.id, { at: ++this.clock, here: false }); this.all.delete(one.id); this.troubled.delete(one.id); this.loose.delete(one.id); this.saw.delete(one.id); this.asides.delete(one.id); this.host.changed(); }
  /** It was sent, or the server does not have it any more. */
  forget(id: string) { const one = this.all.get(id); if (!one) return; this.leave(one.id); this.host.forget(one.id, one.mark); }

  // ── What the server says ────────────────────────────────────────
  /** The server says how a draft is now. What is written here and not saved yet is never replaced. */
  told(draft: Draft) {
    const { tab } = this.host, server = this.host.server(), key = draft.key ?? draft.id, thrown = [...this.thrown.values()].find((x) => x.one.draft?.id === draft.id || x.one.key === key);
    if (thrown) { if (!thrown.one.draft) { thrown.one = hear(thrown.one, draft, server); this.leaving.add(draft.id); } return; }
    if (this.leaving.has(draft.id)) return;
    // It was thrown away before its first save had an answer, so nobody could say which one it is.
    if (this.leaving.has(key)) { this.leaving.add(draft.id); void this.host.call('dropDraft', { at: { id: draft.id }, server }).catch(() => {}); return; }
    const mine = this.byDraft(draft.id) ?? this.all.get(key);
    if (!mine && draft.versionOf && this.isHere(draft)) return;
    const now = hear(mine, draft, server);
    if (mine && now.draft!.revision < draft.revision) this.news.set(draft.id, draft); else this.news.delete(draft.id);
    this.last.set(draft.id, { at: ++this.clock, here: true });
    if (now === mine) return;
    if (now.unsaved && now.by === tab) { void this.put(now, mine!.id); return; }
    if (mine && mine.id !== now.id) this.rename(mine.id, now.id);
    this.all.set(now.id, now); this.saw.set(now.id, now.mark);
    if (now.key !== now.id) this.all.names.set(now.key, now.id);
    this.host.changed();
    // In the store it is laid under what somebody wrote there.
    const { life } = this;
    void this.host.hear(draft).then((there) => {
      const here = there && life === this.life ? this.all.get(there.id) : undefined;
      if (!here || this.own(here) || (here.draft?.revision ?? 0) > (there!.draft?.revision ?? 0) || (here.mark === there!.mark && here.unsaved === there!.unsaved)) return;
      this.all.set(here.id, there!); this.saw.set(here.id, there!.mark); this.host.changed();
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
    for (const one of [...this.all.values()]) if (one.draft && !one.unsaved && !here.has(one.draft.id) && !newer(one.draft.id)) this.forget(one.id);
    drafts.filter((one) => !newer(one.id)).forEach((one) => this.told(one));
  }
  /** A thread has another name now. */
  moved(from: string, to: string) { for (const one of [...this.all.values()]) if (one.body.thread === from) void this.put({ ...one, body: { ...one.body, thread: to } }); }
  gone(id: string) { const one = this.byDraft(id); this.last.set(id, { at: ++this.clock, here: false }); if (one && !one.unsaved) this.forget(one.id); }

  /**
   * The server came back from a backup, with these drafts. What is written here and is not in them is kept as a new draft that warns.
   * `waited`: drafts whose sending was still waiting here. `open`: the tabs that are open; each sees to its own words. Gives back how many were kept.
   */
  restored(waited: ReadonlySet<string>, drafts: Draft[], open: ReadonlySet<string> | null): number {
    const there = new Set(drafts.map((one) => one.id)), names = new Set([...waited].map((id) => this.all.now(id)));
    let kept = 0;
    // A save that is still on its way was meant for the server as it was. Nothing waits for it.
    this.saving.clear(); this.news.clear();
    for (const one of [...this.all.values()]) {
      if (one.unsaved && one.server === this.host.server()) continue;
      if (one.unsaved && one.by !== undefined && one.by !== this.host.tab && open?.has(one.by)) { this.leave(one.id); continue; }
      if (!one.unsaved && !names.has(one.id) && one.draft && there.has(one.draft.id)) { this.forget(one.id); continue; }
      kept++;
      this.anew(one, MAY_HAVE_GONE);
    }
    drafts.forEach((one) => this.told(one));
    return kept;
  }
  clear() {
    this.life++;
    this.timers.forEach((one) => clearTimeout(one.timer)); this.thrown.forEach((one) => clearTimeout(one.timer)); clearTimeout(this.again);
    for (const one of [this.timers, this.thrown, this.all, this.all.names, this.saving, this.last, this.troubled, this.loose, this.leaving, this.saw, this.asides, this.keeping, this.news, this.seats]) one.clear();
    this.partings = [];
  }
}
