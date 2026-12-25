/**
 * Files on their way from the person to a draft. Each is kept on this device until the server has it, so it goes on after a reload and when the line is back.
 * Until then a picture in the text is named by its place here (`mail-file:up-…`), afterwards by the file it became.
 */
import type { Attachment } from '../../../shared/types.ts';
import { Trouble } from './client.ts';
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
  has: (draft: string) => boolean; arrived: (draft: string, up: string, file: Attachment) => void;
  /** The name a draft has now. */
  now: (draft: string) => string;
  /** Says whether this device has it now. */
  keep: (one: Upload) => Promise<boolean>; forget: (ids: string[]) => void;
  /** Whether it still waits in the store. Null: nobody can say. */
  still: (id: string) => Promise<boolean | null>;
  tab: string; up: () => boolean; changed: () => void; wait: (n: number) => number;
};
/** The server says the same (`LIMITS.file`). Said here first, nobody waits for a no. */
export const FILE_MOST = 25 * 1024 * 1024;
const AT_ONCE = 2, TRIES = 3;

export class Uploads {
  readonly all = new Map<string, Upload>();
  /** What each file became. A step back in the editor can bring an old name back. */
  readonly names = new Map<string, string>();
  /** Pictures that are in the text, by both of their names, to show them without asking for them again. */
  readonly urls = new Map<string, string>();
  /** The draft each picture belongs to. */
  private readonly of_ = new Map<string, string>();
  private readonly host: UploadHost;
  private readonly going = new Map<string, AbortController>();
  /** How often the server could not take it, and how often the line was cut. */
  private readonly tries = new Map<string, number>(); private readonly cuts = new Map<string, number>();
  /** One that failed waits before it is tried again. */
  private readonly pauses = new Map<string, ReturnType<typeof setTimeout>>();
  /** Drafts that were thrown away and can still come back. */
  private readonly resting = new Set<string>();
  /** What this device did not keep. */
  private readonly loose = new Set<string>();
  private again_: ReturnType<typeof setTimeout> | undefined;
  private waiting: (() => void)[] = [];
  constructor(host: UploadHost) { this.host = host; }

  of(draft: string): Upload[] { const id = this.host.now(draft); return [...this.all.values()].filter((one) => one.draft === id && !this.resting.has(id)); }
  /** What is kept nowhere but in this page. One that is too big never leaves it. */
  atRisk(): string[] { return [...this.loose].filter((id) => (this.all.get(id)?.size ?? Infinity) <= FILE_MOST); }
  /** From the local copy. */
  /** What the other tabs have done since: a file of theirs that is not in the store any more is up, or was taken out. */
  look(there: Upload[]) { const here = new Set(there.map((one) => one.id)); this.recall(there); for (const one of [...this.all.values()]) if (one.by !== this.host.tab && !here.has(one.id) && !this.loose.has(one.id) && !this.going.has(one.id)) this.take(one.id); }
  recall(kept: Upload[]) { for (const one of kept) { if (this.all.has(one.id)) continue; this.all.set(one.id, one.state === 'failed' ? one : { ...one, state: 'waiting', sent: 0 }); if (one.inline) this.show(one.draft, one.id, one.bytes); } }
  private put(one: Upload, keep = true) { this.all.set(one.id, one); if (keep) this.keep(one); this.changed(); }
  private keep(one: Upload) {
    void this.host.keep(one).then((kept) => {
      if (kept) { if (this.loose.delete(one.id)) this.host.changed(); if (!this.all.has(one.id)) this.host.forget([one.id]); return; }
      if (!this.all.has(one.id)) return;
      if (!this.loose.has(one.id)) { this.loose.add(one.id); this.host.changed(); }
      clearTimeout(this.again_);
      this.again_ = setTimeout(() => { for (const id of this.loose) { const x = this.all.get(id); if (x) this.keep(x); else this.loose.delete(id); } }, this.host.wait(4));
    });
  }
  private changed() { this.host.changed(); const all = this.waiting; this.waiting = []; all.forEach((go) => go()); }
  /** A picture of a draft that is shown from here. Its address is given back when the draft is gone. */
  show(draft: string, id: string, bytes: Blob, name = id): string { const url = URL.createObjectURL(bytes); this.urls.set(id, url); this.urls.set(name, url); this.of_.set(url, this.host.now(draft)); return url; }

  /** Gives back a name for each, in order. */
  add(draft: string, files: readonly File[], inline = false): string[] {
    const ids = files.map((file) => {
      const id = `up-${crypto.randomUUID()}`, big = file.size > FILE_MOST;
      if (inline && !big) this.show(draft, id, file);
      // A name can be empty for a picture out of the clipboard.
      this.put({ id, draft: this.host.now(draft), name: file.name || 'picture.png', type: file.type, size: file.size, inline, bytes: file, state: big ? 'failed' : 'waiting', sent: 0, problem: big ? `${file.name} is ${Math.round(file.size / 1024 / 1024)} MB. One file can have ${FILE_MOST / 1024 / 1024} MB. Put it online and send a link.` : null, by: this.host.tab }, !big);
      return id;
    });
    this.run();
    return ids;
  }
  private take(id: string) { this.going.get(id)?.abort(); this.going.delete(id); this.all.delete(id); this.tries.delete(id); this.cuts.delete(id); this.loose.delete(id); clearTimeout(this.pauses.get(id)); this.pauses.delete(id); }
  cancel(id: string) { this.take(id); this.host.forget([id]); this.changed(); this.run(); }
  again(id: string) { const one = this.all.get(id); if (!one || one.size > FILE_MOST) return; this.tries.delete(id); clearTimeout(this.pauses.get(id)); this.pauses.delete(id); this.put({ ...one, state: 'waiting', sent: 0, problem: null }); this.run(); }
  /** The draft was sent, or is gone for good. */
  forget(draft: string) {
    const ids = [...this.all.values()].filter((one) => one.draft === draft).map((one) => one.id);
    this.resting.delete(draft);
    for (const [url, of] of this.of_) if (of === draft) { URL.revokeObjectURL(url); this.of_.delete(url); for (const [name, one] of this.urls) if (one === url) this.urls.delete(name); }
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
  private async one({ id, name, bytes }: Upload) {
    const stop = new AbortController(), here = () => (this.going.get(id) === stop ? this.all.get(id) : undefined);
    this.going.set(id, stop);
    this.put({ ...this.all.get(id)!, state: 'going', sent: 0 }, false);
    try {
      // Another tab can have brought it up by now, or the person took it out there.
      if (this.all.get(id)?.by !== this.host.tab && !this.loose.has(id) && await this.host.still(id) === false) { if (here()) { this.take(id); this.changed(); } return; }
      const one = here(), at = one && await this.host.draft(one.draft);
      if (!here()) return;
      if (at === null || at === undefined) { this.forget(here()!.draft); return; }
      // A file that was moved or changed since it was chosen would look like a line that was cut.
      try { await bytes.slice(0, 1).arrayBuffer(); } catch { throw new Trouble('unreadable', `${name} can not be read any more.`, 'Take it out and choose it again.', 409); }
      let shown = 0;
      const file = await this.host.send(at, { name, bytes }, stop.signal, (sent) => {
        const now = here();
        // Not for every packet: a few steps are enough to see that it moves.
        if (now && (sent - shown > now.size / 40 || sent >= now.size)) { shown = sent; this.put({ ...now, sent: Math.min(sent, now.size) }, false); }
      });
      const up = here();
      if (!up || !this.host.has(up.draft)) return;
      this.names.set(id, file.id);
      const url = this.urls.get(id);
      if (url) this.urls.set(file.id, url);
      this.take(id);
      this.host.arrived(up.draft, id, { ...file, inline: up.inline || file.inline });
      this.host.forget([id]);
      this.changed();
    } catch (error) {
      const one = here();
      if (!one) return;
      if (!(error instanceof Trouble)) throw error;
      this.going.delete(id);
      const count = error.silent ? this.cuts : this.tries, n = (count.get(id) ?? 0) + 1;
      if (error.passing && (error.silent || n < TRIES)) {
        // Without a line it waits. A server that answers but cannot take it now is asked again a few times.
        count.set(id, n);
        this.pauses.set(id, setTimeout(() => { this.pauses.delete(id); this.run(); }, this.host.wait(n)));
        this.put({ ...one, state: 'waiting', sent: 0 });
      } else { this.tries.delete(id); this.put({ ...one, state: 'failed', sent: 0, problem: [error.text, error.fix].filter(Boolean).join(' ') }); }
    } finally { if (this.going.get(id) === stop) this.going.delete(id); this.run(); }
  }
  /** Before a draft goes out: waits until all of its files are up. */
  async ready(draft: string): Promise<void> {
    for (;;) {
      const mine = this.of(draft), bad = mine.find((one) => one.state === 'failed');
      if (!mine.length) return;
      if (bad) throw new Trouble('file-failed', `Not sent. ${bad.name} is not up.`, 'Try it again, or take it out.', 409);
      if (!this.host.up()) throw new Trouble('offline', 'Email could not be reached.', 'Check your connection. It tries again by itself.');
      this.run();
      await new Promise<void>((go) => this.waiting.push(go));
    }
  }
  /** The server is another one now: what was on its way to the old one begins again. */
  restart() { this.going.forEach((one) => one.abort()); this.going.clear(); for (const one of [...this.all.values()]) if (one.state === 'going') this.all.set(one.id, { ...one, state: 'waiting', sent: 0 }); this.changed(); }
  clear() {
    clearTimeout(this.again_); this.pauses.forEach((one) => clearTimeout(one)); this.going.forEach((one) => one.abort());
    this.of_.forEach((_, url) => URL.revokeObjectURL(url));
    for (const one of [this.pauses, this.going, this.all, this.tries, this.cuts, this.names, this.urls, this.of_, this.resting, this.loose]) one.clear();
    const all = this.waiting; this.waiting = []; all.forEach((go) => go());
  }
}
