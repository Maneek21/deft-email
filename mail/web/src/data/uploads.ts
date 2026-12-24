/**
 * Files on their way from the person to a draft. Each is kept on this device until the server has it, so it goes on after a reload and when the line is back.
 * Until then a picture in the text is named by its place here (`mail-file:up-…`), afterwards by the file it became.
 */
import type { Attachment } from '../../../shared/types.ts';
import { Trouble } from './client.ts';
import type { Body } from './drafts.ts';

export type Upload = {
  id: string; draft: string; name: string; type: string; size: number; inline: boolean; bytes: Blob;
  state: 'waiting' | 'going' | 'failed'; sent: number;
  /** Why it did not go up, in words. */
  problem: string | null;
};
export type UploadHost = {
  /** Sees to it that the server knows the draft, and gives its id there. Null: the draft is gone. */
  draft: (id: string) => Promise<string | null>;
  send: (draft: string, file: { name: string; bytes: Blob }, signal: AbortSignal, sent: (bytes: number) => void) => Promise<Attachment>;
  body: (draft: string) => Body | undefined; write: (draft: string, change: Partial<Body>) => void;
  keep: (one: Upload) => void; forget: (ids: string[]) => void; up: () => boolean; changed: () => void; wait: (n: number) => number;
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
  private readonly host: UploadHost;
  private readonly going = new Map<string, AbortController>();
  private readonly tries = new Map<string, number>();
  private waiting: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(host: UploadHost) { this.host = host; }

  of(draft: string): Upload[] { return [...this.all.values()].filter((one) => one.draft === draft); }
  /** From the local copy. */
  recall(kept: Upload[]) { for (const one of kept) { this.all.set(one.id, one.state === 'failed' ? one : { ...one, state: 'waiting', sent: 0 }); if (one.inline) this.urls.set(one.id, URL.createObjectURL(one.bytes)); } }
  private put(one: Upload, keep = true) { this.all.set(one.id, one); if (keep) this.host.keep(one); this.changed(); }
  private changed() { this.host.changed(); const all = this.waiting; this.waiting = []; all.forEach((go) => go()); }

  /** Gives back a name for each, in order. */
  add(draft: string, files: readonly File[], inline = false): string[] {
    const ids = files.map((file) => {
      const id = `up-${crypto.randomUUID()}`, big = file.size > FILE_MOST;
      if (inline && !big) this.urls.set(id, URL.createObjectURL(file));
      // A name can be empty for a picture out of the clipboard.
      this.put({ id, draft, name: file.name || 'picture.png', type: file.type, size: file.size, inline, bytes: file, state: big ? 'failed' : 'waiting', sent: 0, problem: big ? `${file.name} is ${Math.round(file.size / 1024 / 1024)} MB. One file can have ${FILE_MOST / 1024 / 1024} MB. Put it online and send a link.` : null }, !big);
      return id;
    });
    this.run();
    return ids;
  }
  cancel(id: string) {
    this.going.get(id)?.abort();
    this.going.delete(id); this.all.delete(id); this.tries.delete(id); this.host.forget([id]);
    this.changed(); this.run();
  }
  again(id: string) { const one = this.all.get(id); if (!one || one.size > FILE_MOST) return; this.tries.delete(id); this.put({ ...one, state: 'waiting', sent: 0, problem: null }); this.run(); }
  /** The draft was sent or thrown away. */
  forget(draft: string) { const ids = this.of(draft).map((one) => one.id); if (!ids.length) return; for (const id of ids) { this.going.get(id)?.abort(); this.going.delete(id); this.all.delete(id); } this.host.forget(ids); this.changed(); }
  /** The same HTML with the names the files have now. */
  named(html: string): string { return this.names.size && html.includes('mail-file:up-') ? html.replace(/mail-file:(up-[\w-]+)/g, (all, id: string) => (this.names.has(id) ? `mail-file:${this.names.get(id)}` : all)) : html; }

  /** Begins what can begin. Called when something was added, is done, or the line is back. */
  run() {
    if (!this.host.up()) return;
    for (const one of this.all.values()) {
      if (this.going.size >= AT_ONCE) return;
      if (one.state === 'waiting' && !this.going.has(one.id)) void this.one(one);
    }
  }
  private async one({ id, draft, name, bytes }: Upload) {
    const stop = new AbortController(), here = () => this.going.get(id) === stop && this.all.get(id);
    this.going.set(id, stop);
    this.put({ ...this.all.get(id)!, state: 'going', sent: 0 }, false);
    try {
      const at = await this.host.draft(draft);
      if (!here()) return;
      if (at === null) { this.forget(draft); return; }
      // A file that was moved or changed since it was chosen would look like a line that was cut.
      try { await bytes.slice(0, 1).arrayBuffer(); } catch { throw new Trouble('unreadable', `${name} can not be read any more.`, 'Take it out and choose it again.', 409); }
      let shown = 0;
      const file = await this.host.send(at, { name, bytes }, stop.signal, (sent) => {
        const now = here();
        // Not for every packet: a few steps are enough to see that it moves.
        if (now && (sent - shown > now.size / 40 || sent >= now.size)) { shown = sent; this.put({ ...now, sent: Math.min(sent, now.size) }, false); }
      });
      const one = here(), body = this.host.body(draft);
      if (!one || !body) return;
      this.names.set(id, file.id);
      const url = this.urls.get(id);
      if (url) this.urls.set(file.id, url);
      this.going.delete(id); this.all.delete(id); this.tries.delete(id);
      this.host.write(draft, { files: [...(body.files ?? []).filter((x) => x.id !== file.id), { ...file, inline: one.inline || file.inline }], ...(body.html ? { html: this.named(body.html) } : {}) });
      this.host.forget([id]);
      this.changed();
    } catch (error) {
      const one = here();
      if (!one) return;
      if (!(error instanceof Trouble)) throw error;
      this.going.delete(id);
      const n = (this.tries.get(id) ?? 0) + 1;
      if (error.passing && (error.silent || n < TRIES)) {
        // Without a line it waits. A server that answers but cannot take it now is asked again a few times.
        if (!error.silent) this.tries.set(id, n);
        this.put({ ...one, state: 'waiting', sent: 0 });
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.run(), this.host.wait(n));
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
  clear() { clearTimeout(this.timer); this.going.forEach((one) => one.abort()); this.going.clear(); this.all.clear(); this.tries.clear(); this.names.clear(); new Set(this.urls.values()).forEach((url) => URL.revokeObjectURL(url)); this.urls.clear(); const all = this.waiting; this.waiting = []; all.forEach((go) => go()); }
}
