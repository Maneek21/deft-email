/** Files go up with an XMLHttpRequest, because only that says how far they are. In the stand-in it ends in the made-up server too, a piece at a time. */
import type { StandIn } from './server.ts';

export const through = (server: () => StandIn) => class {
  status = 0; responseText = '';
  upload: { onprogress: ((event: { loaded: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null; onerror: (() => void) | null = null; onabort: (() => void) | null = null;
  private url = ''; private method = ''; private readonly headers: Record<string, string> = {}; private readonly stop = new AbortController(); private type = '';
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers[name] = value; }
  getResponseHeader() { return this.type; }
  abort() { this.stop.abort(); this.onabort?.(); }
  async send(body: Blob) {
    try {
      for (let i = 1; i <= 10; i++) {
        await new Promise((go) => setTimeout(go, server().fileMs / 10));
        if (this.stop.signal.aborted) return;
        if (server().offline) throw new TypeError('Failed to fetch');
        this.upload.onprogress?.({ loaded: Math.round((body.size * i) / 10) });
      }
      const answer = await server().fetch(this.url, { method: this.method, headers: this.headers, body, signal: this.stop.signal });
      this.status = answer.status; this.type = answer.headers.get('content-type') ?? ''; this.responseText = await answer.text();
      if (!this.stop.signal.aborted) this.onload?.();
    } catch { if (!this.stop.signal.aborted) this.onerror?.(); }
  }
};
