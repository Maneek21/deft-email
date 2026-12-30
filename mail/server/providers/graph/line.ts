/**
 * One request to one of Microsoft's fixed addresses, and to nobody else. The name is looked up through the same guard as every mail server (imap/net.ts), and the certificate is checked against it.
 * Every answer has a limit in time and in size. An address of ours never holds a secret: those go in the head or in the body.
 */
import { Agent as PlainAgent, request as plainRequest, type IncomingMessage } from 'node:http';
import { Agent, request, type RequestOptions } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { addressesOf, type Net } from '../imap/net.ts';
import { Trouble } from '../imap/words.ts';

/** https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols#endpoints and https://learn.microsoft.com/en-us/graph/use-the-api */
export const PAGE = 'https://login.microsoftonline.com', HOSTS = { token: 'login.microsoftonline.com', mail: 'graph.microsoft.com' } as const;
/** Large files go to an address that Microsoft names for each of them, with its own token in it: https://learn.microsoft.com/en-us/graph/outlook-large-attachments names outlook.office.com. No other company's address is used. */
const UPLOADS = /(^|\.)(office|office365|live|outlook|microsoft)\.com$/;

export type Asking = {
  to: keyof typeof HOSTS; method: string; path: string; headers?: Record<string, string>; body?: Uint8Array | string;
  /** The address Microsoft gave for this one upload, in place of `to` and `path`. */
  upload?: string;
  /** The longest answer that is read, in bytes, and how long all of it may take. */
  most?: number; ms?: number;
  /** Only the head of a mail: the line is let go where its text begins. */
  onlyHead?: boolean;
  /** On a line of its own that is open before anything leaves: then a line that does not open means that certainly nothing left. */
  own?: boolean;
};
export type Heard = { status: number; headers: IncomingMessage['headers']; body: Buffer };

/** The line broke, or nobody answered in time. `left`: the question had begun to leave, so nobody can say what became of it. */
export class Broken extends Trouble { readonly left: boolean; constructor(left: boolean) { super('line', left ? 'The connection to Microsoft broke off.' : 'Microsoft does not answer.', 'It is tried again by itself.'); this.left = left; } }
/** More than we want to hold. */
export class TooLong extends Trouble { constructor() { super('too-long', 'This answer of Microsoft is too large.', 'Open the mail in Outlook.'); } }

const SILENCE = 60_000;
const headEnd = (bytes: Buffer): number => { const a = bytes.indexOf('\r\n\r\n'), b = bytes.indexOf('\n\n'); return a < 0 ? (b < 0 ? -1 : b + 2) : a + 4; };

export class Line {
  readonly #lookup: LookupFunction; readonly #agent: Agent | PlainAgent; readonly #ca: string | undefined; readonly #at: URL | null; readonly #stop = new AbortController();
  /** `at`: the address of a made-up Microsoft on this machine, for tests. `config` lets nothing else through. */
  constructor(net: Net, at: string | null = null) {
    this.#at = at ? new URL(at) : null; this.#ca = net.ca;
    // A name of the owner's own network has no business here.
    this.#lookup = (host, options, done) => { addressesOf(host, { ...net, allowPrivate: [] }, this.#stop.signal).then((all) => { const found = all.map((address) => ({ address, family: isIP(address) })); if (options.all) done(null, found); else done(null, found[0]!.address, found[0]!.family); }, (error: Error) => done(error, '', 4)); };
    this.#agent = at ? new PlainAgent({ keepAlive: true, maxSockets: 10 }) : new Agent({ keepAlive: true, maxSockets: 10, timeout: SILENCE });
  }
  /** The way behind an address that Microsoft gave for the next question. Null: it leads somewhere else. */
  pathOf(link: string): string | null {
    let url: URL;
    try { url = new URL(link); } catch { return null; }
    return (this.#at ? url.origin === this.#at.origin : url.origin === `https://${HOSTS.mail}`) && url.pathname.startsWith('/v1.0/') ? `${url.pathname}${url.search}` : null;
  }

  ask({ to, method, path, upload, headers = {}, body, most = 4 * 1024 * 1024, ms = 60_000, own = false, onlyHead = false }: Asking, signal: AbortSignal): Promise<Heard> {
    const stop = AbortSignal.any([signal, this.#stop.signal]), at = this.#at, length = body === undefined ? 0 : Buffer.byteLength(body);
    return new Promise<Heard>((done, fail) => {
      if (stop.aborted) { fail(stop.reason as Error); return; }
      const there = upload === undefined ? null : URL.parse(upload);
      if (upload !== undefined && !(there && (at ? there.origin === at.origin : there.protocol === 'https:' && !there.port && UPLOADS.test(there.hostname)))) { fail(new Trouble('odd-answer', 'We could not read what Microsoft answered.', 'It is tried again by itself.')); return; }
      let left = false, over = false;
      const end = (work: () => void) => { if (over) return; over = true; clearTimeout(clock); stop.removeEventListener('abort', stopped); work(); };
      const broke = (error?: unknown) => { end(() => { asked.destroy(); fail(error instanceof Trouble ? error : new Broken(left)); }); };
      // Whoever sends must know also then whether anything had left.
      const stopped = () => { end(() => { asked.destroy(); fail(own ? new Broken(left) : stop.reason as Error); }); };
      const options: RequestOptions = {
        method, path: there ? `${there.pathname}${there.search}` : path, headers: { 'User-Agent': 'Deft Email', Accept: '*/*', ...headers, ...(body === undefined && (method === 'GET' || method === 'DELETE') ? {} : { 'Content-Length': String(length) }) }, agent: own ? false : this.#agent,
        ...(at ? { host: at.hostname, port: at.port } : { host: there ? there.hostname : HOSTS[to], port: 443, lookup: this.#lookup, minVersion: 'TLSv1.2', ...(this.#ca ? { ca: this.#ca } : {}) }),
      };
      const asked = (at ? plainRequest : request)(options, (answer) => {
        const parts: Buffer[] = [], heads = onlyHead && answer.statusCode === 200;
        let size = 0, tail: Buffer = Buffer.alloc(0);
        const tooLong = () => { end(() => { asked.destroy(); fail(new TooLong()); }); };
        if (!heads && Number(answer.headers['content-length'] ?? 0) > most) { tooLong(); return; }
        const whole = (text: Buffer) => { end(() => { done({ status: answer.statusCode ?? 0, headers: answer.headers, body: text }); }); };
        answer.on('data', (part: Buffer) => {
          if (over) return;
          if (heads) {
            const window = tail.length ? Buffer.concat([tail, part]) : part;
            const hit = headEnd(window);
            if (hit >= 0) {
              const cut = size - tail.length + hit;
              if (cut > most) { tooLong(); return; }
              parts.push(part);
              const all = Buffer.concat(parts);
              whole(cut < all.length ? Buffer.from(all.subarray(0, cut)) : all);
              asked.destroy();
              return;
            }
            tail = Buffer.from(window.subarray(Math.max(0, window.length - 3)));
          }
          size += part.length; parts.push(part);
          if (size > most) tooLong();
        }).on('end', () => { if (answer.complete) whole(Buffer.concat(parts)); else broke(); }).on('error', broke).on('close', () => broke());
      });
      const clock = setTimeout(broke, ms);
      stop.addEventListener('abort', stopped, { once: true });
      asked.setTimeout(SILENCE, () => broke()).on('error', broke);
      asked.once('socket', (socket) => {
        const open = () => { left = true; if (own) asked.end(body); };
        if (socket.connecting || own) socket.once(at ? 'connect' : 'secureConnect', open); else open();
      });
      if (!own) asked.end(body);
    });
  }
  close(): void { this.#stop.abort(new Trouble('closed', 'This mailbox was closed.', 'Nothing to do.')); this.#agent.destroy(); }
}
