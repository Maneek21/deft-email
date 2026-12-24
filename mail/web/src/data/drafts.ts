/**
 * What the person writes. Every change is on this device at once and on the server a moment later. The editor calls `write`;
 * it never waits for anything here.
 */
import type { Draft, DraftBody } from '../../../shared/types.ts';
import { Trouble, type Ask } from './client.ts';
import type { Name, Out } from './routes.ts';

export type Body = Partial<DraftBody> & Pick<DraftBody, 'mode' | 'mailbox'>;
export type Writing = {
  /** Stays the same while the editor is open, also when the server has given the draft an id of its own. */
  id: string;
  /** Makes a new draft only once, however often it is asked for. `asked`: a request with it has left. */
  key: string; asked: boolean;
  draft: Draft | null; body: Body; unsaved: boolean; server: string; at: number;
  /** Words that say it may have gone out already. The person must agree before it is sent. */
  mayHaveGone: string | null;
};
export type DraftHost = {
  call: <K extends Name>(name: K, ask: Ask<K>) => Promise<Out<K>>;
  keep: (one: Writing) => void; forget: (id: string) => void;
  server: () => string; now: () => number; up: () => boolean; changed: () => void; say: (text: string, fix?: string | null) => void;
};
const GAP = 800;
export const MAY_HAVE_GONE = 'This may have gone out already. Look in Sent before you send it.';
const bodyOf = ({ mode, mailbox, from, thread, answers, to, cc, bcc, subject, html, files, signature }: Draft): DraftBody => ({ mode, mailbox, from, thread, answers, to, cc, bcc, subject, html, files, signature });

export class Drafts {
  readonly all = new Map<string, Writing>();
  private readonly host: DraftHost;
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private saving = new Map<string, Promise<'saved' | 'two' | 'gone'>>();
  /** When each draft of the server was last told or left, counted in steps of `clock`. */
  private last = new Map<string, number>();
  private clock = 0;
  constructor(host: DraftHost) { this.host = host; }

  /** Newest first. */
  list() { return [...this.all.values()].sort((a, b) => b.at - a.at); }
  unsent() { return [...this.all.values()].filter((one) => one.unsaved).length; }
  ofThread(thread: string) { return [...this.all.values()].find((one) => one.body.thread === thread); }
  private byDraft(id: string) { return [...this.all.values()].find((one) => one.draft?.id === id); }
  private put(one: Writing) { this.all.set(one.id, one); if (one.draft) this.last.set(one.draft.id, ++this.clock); this.host.keep(one); this.host.changed(); }

  /** From the local copy. */
  recall(kept: Writing[]) { for (const one of kept) this.all.set(one.id, one); }

  /** Starts a draft, or changes one. Gives back its id. */
  write(id: string | null, change: Partial<Body> & Pick<Body, 'mode' | 'mailbox'>): string;
  write(id: string, change: Partial<Body>): string;
  write(id: string | null, change: Partial<Body>): string {
    const old = id === null ? undefined : this.all.get(id), at = this.host.now();
    const one: Writing = old
      ? { ...old, body: { ...old.body, ...change }, unsaved: true, at, server: old.unsaved ? old.server : this.host.server() }
      : { id: crypto.randomUUID(), key: crypto.randomUUID(), asked: false, draft: null, body: change as Body, unsaved: true, server: this.host.server(), at, mayHaveGone: null };
    this.put(one);
    this.soon(one.id);
    return one.id;
  }
  private soon(id: string, wait = GAP) { clearTimeout(this.timers.get(id)); this.timers.set(id, setTimeout(() => { if (this.host.up()) void this.save(id).catch((error: unknown) => { if (error instanceof Trouble && error.passing && !error.silent && this.all.get(id)?.unsaved) this.soon(id, 10_000); }); }, wait)); }
  /** The line is back: everything that is only here goes to the server. */
  saveAll() { for (const one of this.all.values()) if (one.unsaved) this.soon(one.id, 0); }

  /** `two`: someone else had saved it too. Both are kept, and the person chooses. */
  save(id: string): Promise<'saved' | 'two' | 'gone'> {
    const going = this.saving.get(id);
    if (going) return going;
    const run = this.saveNow(id).finally(() => { if (this.saving.get(id) === run) this.saving.delete(id); });
    this.saving.set(id, run);
    return run;
  }
  private async saveNow(id: string): Promise<'saved' | 'two' | 'gone'> {
    clearTimeout(this.timers.get(id));
    let two = false;
    for (;;) {
      const one = this.all.get(id);
      if (!one) return 'gone';
      if (!one.unsaved) return two ? 'two' : 'saved';
      const { at, body } = one;
      let draft: Draft, also: Draft | null = null, whole = true;
      try {
        if (one.draft) ({ draft, also } = await this.host.call('saveDraft', { at: { id: one.draft.id }, in: { ...body, revision: one.draft.revision }, server: one.server }));
        else {
          // An answer that got lost: the server may hold an earlier text under this key, so what is here is saved over it.
          whole = !one.asked;
          if (!one.asked) this.put({ ...one, asked: true });
          draft = await this.host.call('newDraft', { in: { ...body, key: one.key }, server: one.server });
        }
      } catch (error) {
        if (!(error instanceof Trouble) || error.passing || ['signed-out', 'refused', 'server-restored'].includes(error.code)) throw error;
        // Deleted somewhere else, or not taken: what is written here stays, as a draft of its own.
        const still = this.all.get(id);
        if (one.draft && error.status === 404 && still) { this.put({ ...still, draft: null, key: crypto.randomUUID(), asked: false }); continue; }
        this.host.say(`Your draft is not saved. ${error.text}`, error.fix);
        throw error;
      }
      const now = this.all.get(id);
      // The server came back from a backup meanwhile. The writing has a new key now and is saved again under it.
      if (now && now.key !== one.key) return 'saved';
      if (!now) { void this.host.call('dropDraft', { at: { id: draft.id }, server: one.server }).catch(() => {}); return 'gone'; }
      if (draft.id !== id && this.all.has(draft.id)) this.all.delete(draft.id);
      this.put({ ...now, draft, unsaved: now.at !== at || !whole });
      if (also) { two = true; this.told(also); this.host.say('This draft was also changed somewhere else. Both are kept in Drafts.', 'Choose one, then send it.'); }
    }
  }

  /** The person throws it away. */
  drop(id: string) {
    const one = this.all.get(id);
    if (!one) return;
    this.forget(id);
    if (one.draft) void this.host.call('dropDraft', { at: { id: one.draft.id }, server: this.host.server() }).catch((error: unknown) => { if (error instanceof Trouble && error.passing) { this.put(one); this.host.say('The draft is still there. Email could not be reached.', 'Delete it again when you are back online.'); } });
  }
  forget(id: string) { clearTimeout(this.timers.get(id)); const draft = this.all.get(id)?.draft; if (draft) this.last.set(draft.id, ++this.clock); this.all.delete(id); this.host.forget(id); this.host.changed(); }

  /** The server says how a draft is now. What is written here and not saved yet is never replaced. */
  told(draft: Draft) {
    const mine = this.byDraft(draft.id);
    if (mine && (mine.unsaved || (mine.draft && mine.draft.revision > draft.revision))) return;
    this.put({ id: mine?.id ?? draft.id, key: mine?.key ?? draft.id, asked: true, draft, body: bodyOf(draft), unsaved: false, server: this.host.server(), at: draft.savedAt, mayHaveGone: draft.mayHaveGone ?? mine?.mayHaveGone ?? null });
  }
  /** The moment the list is asked for: what is saved, told or sent after it is newer than the list. */
  asking() { return this.clock; }
  toldAll(drafts: Draft[], asked: number) {
    const here = new Set(drafts.map((one) => one.id)), newer = (id: string) => (this.last.get(id) ?? 0) > asked;
    for (const one of [...this.all.values()]) if (one.draft && !one.unsaved && !here.has(one.draft.id) && !newer(one.draft.id)) this.forget(one.id);
    drafts.filter((one) => !newer(one.id)).forEach((one) => this.told(one));
  }
  gone(id: string) { const one = this.byDraft(id); if (one && !one.unsaved) this.forget(one.id); }

  /**
   * The server came back from a backup, with these drafts. What is written here and is not in them is kept as a new draft that warns.
   * `waited`: drafts whose sending was still waiting here. Gives back how many were kept.
   */
  restored(waited: ReadonlySet<string>, drafts: Draft[]): number {
    const there = new Set(drafts.map((one) => one.id));
    let kept = 0;
    // A save that is still on its way was meant for the server as it was. Nothing waits for it.
    this.saving.clear();
    for (const one of [...this.all.values()]) {
      if (one.unsaved && one.server === this.host.server()) continue;
      if (!one.unsaved && !waited.has(one.id) && one.draft && there.has(one.draft.id)) { this.all.delete(one.id); this.host.forget(one.id); continue; }
      kept++;
      this.put({ ...one, draft: null, key: crypto.randomUUID(), asked: false, unsaved: true, server: this.host.server(), mayHaveGone: MAY_HAVE_GONE });
    }
    drafts.forEach((one) => this.told(one));
    return kept;
  }
  clear() { this.timers.forEach((one) => clearTimeout(one)); this.timers.clear(); this.all.clear(); this.saving.clear(); this.last.clear(); }
}
