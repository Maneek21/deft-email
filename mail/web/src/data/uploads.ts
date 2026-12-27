/**
 * Files on their way from the person to a draft. Each is kept on this device until the server has it, so it goes on after a reload and when the line is back.
 * Until then a picture in the text is named by its place here (`mail-file:up-…`), afterwards by the file it became.
 */
import type { Attachment } from '../../../shared/types.ts';
import { load } from './client.ts';
import { named } from './versions.ts';

export type Upload = {
  id: string; draft: string; name: string; type: string; size: number; inline: boolean; bytes: Blob;
  state: 'waiting' | 'going' | 'failed'; sent: number;
  /** Why it did not go up, in words. */
  problem: string | null;
  /** The tab it was added in. */
  by?: string;
};
export type UploadHost = {
  /** Sees to it that the server knows the draft, and gives its id there. Null: the draft is gone. */
  draft: (id: string) => Promise<string | null>;
  send: (draft: string, file: { name: string; bytes: Blob }, signal: AbortSignal, sent: (bytes: number) => void) => Promise<Attachment>;
  /** False when nobody writes this draft any more. */
  has: (draft: string) => boolean; /** The server has sent this draft or does not have it any more. The next save begins it anew. */ anew: (draft: string) => void; arrived: (draft: string, up: string, file: Attachment) => void;
  /** The name a draft has now. */
  now: (draft: string) => string;
  /** Says whether this device has it now. */
  keep: (one: Upload) => Promise<boolean>; forget: (ids: string[]) => void;
  /** Whether it still waits in the store, and whether the tab it was added in is there to see to it. */
  still: (one: Upload) => Promise<'here' | 'gone' | 'busy'>;
  tab: string; up: () => boolean; changed: () => void; wait: (n: number) => number;
};
/** The server says the same (`LIMITS.file`). Said here first (`addFiles` in upload.ts), nobody waits for a no. */
export const FILE_MOST = 25 * 1024 * 1024;
const AT_ONCE = 2;

export class Uploads {
  readonly all = new Map<string, Upload>();
  /** What each file became. A step back in the editor can bring an old name back. */
  readonly names = new Map<string, string>();
  /** Pictures that are in the text, by both of their names, to show them without asking for them again. */
  readonly urls = new Map<string, string>();
  /** What stands behind such an address. */
  readonly bytes = new Map<string, Blob>();
  /** The draft each picture belongs to. */
  private readonly of_ = new Map<string, string>();
  readonly host: UploadHost;
  readonly going = new Map<string, AbortController>();
  /** How often the server could not take it, and how often the line was cut. */
  readonly tries = new Map<string, number>(); readonly cuts = new Map<string, number>();
  /** One that failed waits before it is tried again. */
  readonly pauses = new Map<string, ReturnType<typeof setTimeout>>();
  /** Drafts that were thrown away and can still come back. */
  private readonly resting = new Set<string>();
  /** What this device did not keep, and what it did. */
  readonly loose = new Set<string>(); private readonly safe = new Set<string>();
  /** Taken out here. An older look at the store does not bring it back. */
  readonly over = new Set<string>();
  private again_: ReturnType<typeof setTimeout> | undefined;
  waiting: (() => void)[] = [];
  constructor(host: UploadHost) { this.host = host; }

  of(draft: string): Upload[] { const id = this.host.now(draft); return [...this.all.values()].filter((one) => one.draft === id && !this.resting.has(id)); }
  /** Files, and what was typed for Deft, on their way into the store. Whoever leaves in this moment would lose them. */
  readonly storing = new Set<unknown>();
  /** What is kept nowhere but in this page. One that is too big never leaves it. */
  atRisk(): string[] { return [...this.loose].filter((id) => (this.all.get(id)?.size ?? Infinity) <= FILE_MOST); }
  /** Those that are in the store now, before it is looked at. */
  kept() { return new Set(this.safe); }
  /** What the other tabs have done since: a file that is not in the store any more is up, or was taken out. `safe`: what this tab had put there before that look. */
  look(there: Upload[], safe: ReadonlySet<string>) {
    const here = new Set(there.map((one) => one.id));
    this.recall(there.filter((one) => this.host.has(one.draft)));
    for (const one of [...this.all.values()]) if ((one.by !== this.host.tab || safe.has(one.id)) && !here.has(one.id) && !this.loose.has(one.id) && !this.going.has(one.id)) this.take(one.id);
    this.changed(); this.run();
  }
  /** From the local copy. There the draft can still have the name it had before the server gave it one. */
  recall(kept: Upload[]) { for (const old of kept) { const one = { ...old, draft: this.host.now(old.draft) }; if (this.all.has(one.id) || this.over.has(one.id) || this.names.has(one.id)) continue; if (one.by === this.host.tab) this.safe.add(one.id); this.all.set(one.id, one.state === 'failed' ? one : { ...one, state: 'waiting', sent: 0 }); if (one.inline) this.show(one.draft, one.id, one.bytes); } }
  put(one: Upload, keep = true) { this.all.set(one.id, one); if (keep) this.keep(one); this.changed(); }
  private keep(one: Upload) {
    if (!this.safe.has(one.id)) this.storing.add(one.id);
    void this.host.keep(one).then((kept) => {
      this.storing.delete(one.id);
      if (kept) { this.safe.add(one.id); if (this.loose.delete(one.id)) this.host.changed(); if (!this.all.has(one.id)) this.host.forget([one.id]); return; }
      if (!this.all.has(one.id)) return;
      if (!this.loose.has(one.id)) { this.loose.add(one.id); this.host.changed(); }
      clearTimeout(this.again_);
      this.again_ = setTimeout(() => { for (const id of this.loose) { const x = this.all.get(id); if (x) this.keep(x); else this.loose.delete(id); } }, this.host.wait(4));
    });
  }
  changed() { this.host.changed(); const all = this.waiting; this.waiting = []; all.forEach((go) => go()); }
  /** A picture of a draft that is shown from here. Its address is given back when the draft is gone. */
  show(draft: string, id: string, bytes: Blob, name = id): string { const url = URL.createObjectURL(bytes); this.bytes.set(url, bytes); this.urls.set(id, url); this.urls.set(name, url); this.of_.set(url, this.host.now(draft)); return url; }

  take(id: string) { this.going.get(id)?.abort(); this.going.delete(id); this.all.delete(id); this.tries.delete(id); this.cuts.delete(id); this.loose.delete(id); this.safe.delete(id); clearTimeout(this.pauses.get(id)); this.pauses.delete(id); }
  /** The draft was sent, or is gone for good. */
  forget(draft: string) {
    const ids = [...this.all.values()].filter((one) => one.draft === draft).map((one) => one.id);
    this.resting.delete(draft);
    for (const [url, of] of this.of_) if (of === draft) { URL.revokeObjectURL(url); this.of_.delete(url); this.bytes.delete(url); for (const [name, one] of this.urls) if (one === url) this.urls.delete(name); }
    if (!ids.length) return;
    for (const id of ids) this.take(id);
    this.host.forget(ids); this.changed();
  }
  /** While a draft is thrown away and can still come back, its files stay and nothing goes up. */
  rest(draft: string, on: boolean) {
    if (!on) { if (this.resting.delete(draft)) { this.changed(); this.run(); } return; }
    this.resting.add(draft);
    for (const one of [...this.all.values()]) if (one.draft === draft && this.going.has(one.id)) { this.going.get(one.id)!.abort(); this.going.delete(one.id); this.all.set(one.id, { ...one, state: 'waiting', sent: 0 }); }
    this.changed();
  }
  /** The draft has another name. `mine`: only the files of this tab go along. */
  move(from: string, to: string, mine = false) {
    for (const one of [...this.all.values()]) if (one.draft === from && (!mine || one.by === this.host.tab)) { const now = { ...one, draft: to }; this.all.set(one.id, now); if (mine && one.size <= FILE_MOST) this.keep(now); }
    for (const [url, of] of this.of_) if (of === from) this.of_.set(url, to);
    if (this.resting.delete(from)) this.resting.add(to);
  }
  /** The same HTML with the names the files have now. */
  named(html: string): string { return this.names.size && html.includes('mail-file:up-') ? named(html, Object.fromEntries(this.names)) : html; }

  /** Begins what can begin. Called when something was added, is done, or the line is back. */
  run() {
    if (!this.host.up()) return;
    for (const one of this.all.values()) {
      if (this.going.size >= AT_ONCE) return;
      if (one.state === 'waiting' && !this.going.has(one.id) && !this.pauses.has(one.id) && !this.resting.has(one.draft)) void this.one(one);
    }
  }
  private async one({ id }: Upload) {
    const stop = new AbortController();
    this.going.set(id, stop);
    this.put({ ...this.all.get(id)!, state: 'going', sent: 0 }, false);
    const how = await load(() => import('./upload.ts')).catch(() => null);
    if (how) return how.bringUp(this, id, stop);
    if (this.going.get(id) !== stop) return;
    this.going.delete(id);
    this.pauses.set(id, setTimeout(() => { this.pauses.delete(id); this.run(); }, this.host.wait(3)));
    this.put({ ...this.all.get(id)!, state: 'waiting' }, false);
  }
  /** The server is another one now: what was on its way to the old one begins again. */
  restart() { this.going.forEach((one) => one.abort()); this.going.clear(); for (const one of [...this.all.values()]) if (one.state === 'going') this.all.set(one.id, { ...one, state: 'waiting', sent: 0 }); this.changed(); }
  clear() {
    clearTimeout(this.again_); this.pauses.forEach((one) => clearTimeout(one)); this.going.forEach((one) => one.abort());
    this.of_.forEach((_, url) => URL.revokeObjectURL(url));
    for (const one of [this.pauses, this.going, this.all, this.tries, this.cuts, this.names, this.urls, this.bytes, this.of_, this.resting, this.loose, this.safe, this.over]) one.clear();
    const all = this.waiting; this.waiting = []; all.forEach((go) => go());
  }
}
