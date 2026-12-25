/**
 * One request to one of Google's fixed addresses, and to nobody else. The name is looked up through the same guard as every mail server (imap/net.ts), and the certificate is checked against it.
 * Every answer has a limit in time and in size. An address never holds a secret: those go in the head or in the body.
 */
import { Agent as PlainAgent, request as plainRequest, type IncomingMessage } from 'node:http';
import { Agent, request, type RequestOptions } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { addressesOf, type Net } from '../imap/net.ts';
import { Trouble } from '../imap/words.ts';

/** https://accounts.google.com/.well-known/openid-configuration, and `rootUrl` in https://gmail.googleapis.com/$discovery/rest?version=v1 */
export const PAGE = 'https://accounts.google.com', HOSTS = { token: 'oauth2.googleapis.com', mail: 'gmail.googleapis.com' } as const;

export type Asking = {
  to: keyof typeof HOSTS; method: string; path: string; headers?: Record<string, string>; body?: Uint8Array | string;
  /** The longest answer that is read, in bytes, and how long all of it may take. */
  most?: number; ms?: number;
  /** On a line of its own that is open before the body leaves: then a line that does not open means that certainly nothing left. */
  own?: boolean;
  /** Bytes as they come in. */
  heard?: (bytes: number) => void;
};
export type Heard = { status: number; headers: IncomingMessage['headers']; body: Buffer };

/** The line broke, or nobody answered in time. `left`: the body had begun to leave, so nobody can say what became of it. */
export class Broken extends Trouble { readonly left: boolean; constructor(left: boolean) { super('line', left ? 'The connection to Google broke off.' : 'Google does not answer.', 'It is tried again by itself.'); this.left = left; } }
/** More than we want to hold. */
export class TooLong extends Trouble { constructor() { super('too-long', 'This answer of Google is too large.', 'Open the mail in Gmail.'); } }

const SILENCE = 60_000;

export class Line {
  readonly #lookup: LookupFunction; readonly #agent: Agent | PlainAgent; readonly #ca: string | undefined; readonly #at: URL | null; readonly #stop = new AbortController();
  /** `at`: the address of a made-up Google on this machine, for tests. `config` lets nothing else through. */
  constructor(net: Net, at: string | null = null) {
    this.#at = at ? new URL(at) : null; this.#ca = net.ca;
    // A name of the owner's own network has no business here.
    this.#lookup = (host, options, done) => { addressesOf(host, { ...net, allowPrivate: [] }, this.#stop.signal).then((all) => { const found = all.map((address) => ({ address, family: isIP(address) })); if (options.all) done(null, found); else done(null, found[0]!.address, found[0]!.family); }, (error: Error) => done(error, '', 4)); };
    this.#agent = at ? new PlainAgent({ keepAlive: true, maxSockets: 10 }) : new Agent({ keepAlive: true, maxSockets: 10, timeout: SILENCE });
  }

  ask({ to, method, path, headers = {}, body, most = 4 * 1024 * 1024, ms = 60_000, own = false, heard }: Asking, signal: AbortSignal): Promise<Heard> {
    const stop = AbortSignal.any([signal, this.#stop.signal]), at = this.#at, length = body === undefined ? 0 : Buffer.byteLength(body);
    return new Promise<Heard>((done, fail) => {
      if (stop.aborted) { fail(stop.reason as Error); return; }
      let left = false, over = false;
      const end = (work: () => void) => { if (over) return; over = true; clearTimeout(clock); stop.removeEventListener('abort', stopped); work(); };
      const broke = (error?: unknown) => { end(() => { asked.destroy(); fail(error instanceof Trouble ? error : new Broken(left)); }); };
      // Whoever sends must know also then whether anything had left.
      const stopped = () => { end(() => { asked.destroy(); fail(own ? new Broken(left) : stop.reason as Error); }); };
      const options: RequestOptions = {
        method, path, headers: { 'User-Agent': 'Deft Email', Accept: '*/*', ...headers, ...(body === undefined ? {} : { 'Content-Length': String(length) }) }, agent: own ? false : this.#agent,
        ...(at ? { host: at.hostname, port: at.port } : { host: HOSTS[to], port: 443, lookup: this.#lookup, minVersion: 'TLSv1.2', ...(this.#ca ? { ca: this.#ca } : {}) }),
      };
      const asked = (at ? plainRequest : request)(options, (answer) => {
        const parts: Buffer[] = [];
        let size = 0;
        const tooLong = () => { end(() => { asked.destroy(); fail(new TooLong()); }); };
        if (Number(answer.headers['content-length'] ?? 0) > most) { tooLong(); return; }
        answer.on('data', (part: Buffer) => { size += part.length; heard?.(part.length); if (size > most) tooLong(); else parts.push(part); })
          .on('end', () => { if (answer.complete) end(() => { done({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(parts) }); }); else broke(); })
          .on('error', broke).on('close', () => broke());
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
