/**
 * The only door to the outside for things a mail names: pictures, and the one press that leaves a list.
 * A mail can name any address, so none is believed. Each one, and each one it leads on to, is looked up and checked at the moment of connecting.
 */
import { Resolver, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction, type Socket } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { pictureSize, realType } from './files.ts';
import { LIMITS } from './limits.ts';

const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) inside.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) inside.addSubnet(net, bits, 'ipv6');
const open6 = new BlockList();
open6.addSubnet('2000::', 3, 'ipv6');

/** True for an address anyone on the internet can reach. Private, local, reserved and translated ones are not. */
export function isPublic(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !inside.check(address, 'ipv4');
  return kind === 6 && !address.includes('%') && open6.check(address, 'ipv6') && !inside.check(address, 'ipv6');
}

export class Refused extends Error {
  readonly code: 'address' | 'answer' | 'type' | 'size' | 'time' | 'redirects';
  constructor(code: Refused['code'], text: string) { super(text); this.code = code; }
}

/** Only tests give their own. */
export type Doors = {
  allowed: (address: string) => boolean;
  lookup: (host: string, done: (error: Error | null, found: LookupAddress[]) => void) => void;
  ports: Set<string>;
  /** The maker of a certificate to believe as well. */
  ca?: string;
};
/** Asks the name servers directly. The system's own way blocks one of few threads for each slow name, and a mail can hold hundreds of them. */
const names = new Resolver({ timeout: 3000, tries: 2 });
function lookUp(host: string, done: Parameters<Doors['lookup']>[1]): void {
  const found: LookupAddress[] = [];
  let open = 2, wrong: Error | null = null;
  const one = (family: 4 | 6) => (error: Error | null, addresses: string[] = []) => {
    wrong ??= error;
    for (const address of addresses) if (family === 4) found.unshift({ address, family }); else found.push({ address, family });
    if (--open === 0) done(found.length ? null : wrong ?? new Error('no address'), found);
  };
  names.resolve4(host, one(4)); names.resolve6(host, one(6));
}
const doors: Doors = { allowed: isPublic, lookup: lookUp, ports: new Set(['', '80', '443', '8080', '8443']) };

function checkUrl(raw: string, own: Doors, onlyHttps: boolean): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Refused('address', 'This is no web address.'); }
  if (raw.length > 8000 || !(url.protocol === 'https:' || (url.protocol === 'http:' && !onlyHttps)) || url.username || url.password || !own.ports.has(url.port)) throw new Refused('address', 'This address is not fetched.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !own.allowed(host)) throw new Refused('address', 'This address is not on the open internet.');
  url.hash = '';
  return url;
}

function ask(url: URL, own: Doors, signal: AbortSignal, options: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    // The connection asks here for the address and uses exactly what it gets. Nothing can change between the check and the use.
    const lookup: LookupFunction = (host, how, done) => {
      own.lookup(host, (error, found) => {
        if (error) { done(error, '', 4); return; }
        const [first] = found;
        if (!first || found.length > 64 || found.some((one) => !own.allowed(one.address))) { done(new Refused('address', 'This address is not on the open internet.') as NodeJS.ErrnoException, '', 4); return; }
        if (how.all) (done as unknown as (error: null, found: LookupAddress[]) => void)(null, found); else done(null, first.address, first.family);
      });
    };
    const settings: RequestOptions = { method: options.method, headers: options.headers, agent: false, lookup, signal, maxHeaderSize: 32 * 1024, ...(own.ca ? { ca: own.ca } : {}) } as RequestOptions;
    const sent = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, settings, resolve);
    sent.on('socket', (socket: Socket) => socket.once('connect', () => { if (!socket.remoteAddress || !own.allowed(socket.remoteAddress)) sent.destroy(new Refused('address', 'This address is not on the open internet.')); }));
    sent.on('error', reject);
    sent.end(options.body);
  });
}

async function readAll(answer: IncomingMessage, limit: number): Promise<Buffer> {
  const said = Number(answer.headers['content-length']);
  if (said > limit) { answer.destroy(); throw new Refused('size', 'This is too big.'); }
  const pieces: Buffer[] = [];
  let size = 0;
  for await (const piece of answer as AsyncIterable<Buffer>) {
    size += piece.length;
    if (size > limit) { answer.destroy(); throw new Refused('size', 'This is too big.'); }
    pieces.push(piece);
  }
  return Buffer.concat(pieces, size);
}

function unpack(bytes: Buffer, how: string | undefined, limit: number): Buffer {
  const kind = (how ?? '').trim().toLowerCase();
  if (kind === '' || kind === 'identity') return bytes;
  try {
    if (kind === 'gzip' || kind === 'x-gzip') return gunzipSync(bytes, { maxOutputLength: limit });
    if (kind === 'deflate') return inflateSync(bytes, { maxOutputLength: limit });
    if (kind === 'br') return brotliDecompressSync(bytes, { maxOutputLength: limit });
  } catch { /* Said below. */ }
  throw new Refused('type', 'This is packed in a way that cannot be opened.');
}

export type PictureBytes = { type: string; bytes: Buffer };
/** Not AVIF: how large such a picture is cannot be seen from its first bytes, and a small file can hold a giant one. */
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp']);
const tooLate = () => new Refused('time', 'The other server took too long.');

async function fetchPicture(address: string, own: Doors, signal: AbortSignal): Promise<PictureBytes> {
  let url = checkUrl(address, own, false);
  try {
    for (let step = 0; step <= LIMITS.redirects; step++) {
      const answer = await ask(url, own, signal, { method: 'GET', headers: { accept: 'image/webp,image/png,image/jpeg,image/gif,image/bmp;q=0.5', 'accept-encoding': 'identity', 'user-agent': 'Mozilla/5.0 (compatible; MailPictures/1.0)' } });
      const status = answer.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && answer.headers.location) {
        answer.destroy();
        let next: string;
        try { next = new URL(answer.headers.location, url).href; } catch { throw new Refused('answer', 'The other server led to no address.'); }
        url = checkUrl(next, own, false);
        continue;
      }
      if (status !== 200) { answer.destroy(); throw new Refused('answer', `The other server said ${status}.`); }
      const bytes = unpack(await readAll(answer, LIMITS.picture), answer.headers['content-encoding'], LIMITS.picture);
      // What the server calls it does not count. The bytes say what it is.
      const type = realType(bytes);
      if (!type || !PICTURES.has(type)) throw new Refused('type', 'This is no picture that can be shown.');
      const size = pictureSize(bytes);
      if (size && size.width * size.height > LIMITS.picturePixels) throw new Refused('size', 'This picture is too big.');
      return { type, bytes };
    }
    throw new Refused('redirects', 'The address leads on and on.');
  } catch (error) {
    if (signal.aborted) throw tooLate();
    throw error instanceof Refused ? error : new Refused('answer', 'The other server could not be reached.');
  }
}

/** One picture on its way, and how many wait for it. */
type Run = { waiting: number; stop: AbortController; picture: Promise<PictureBytes> };
/** Fetches pictures, a few at a time, and keeps the last ones for an hour, so that opening a mail twice does not ask twice. */
export class Pictures {
  private readonly own: Doors;
  private readonly ms: number;
  private readonly kept = new Map<string, { at: number; picture: PictureBytes }>();
  private readonly running = new Map<string, Run>();
  private readonly line: { mail: string; go: () => void }[] = [];
  /** How many places each mail holds. One mail with a thousand slow pictures leaves room for the others. */
  private readonly held = new Map<string, number>();
  private busy = 0;
  private size = 0;
  constructor(own: Partial<Doors> = {}, ms: number = LIMITS.pictureMs) { this.own = { ...doors, ...own }; this.ms = ms; }

  /** `signal` says that nobody waits any more, and `mail` which one asks. The time a picture has begins now, also when it has to wait for its turn. */
  get(address: string, { signal, mail = '' }: { signal?: AbortSignal; mail?: string } = {}): Promise<PictureBytes> {
    const have = this.kept.get(address);
    if (have && Date.now() - have.at < LIMITS.pictureCacheMs) {
      this.kept.delete(address); this.kept.set(address, have);
      return Promise.resolve(have.picture);
    }
    if (signal?.aborted) return Promise.reject(tooLate());
    const known = this.running.get(address), run = known ?? this.run(address, mail);
    if (!known) this.running.set(address, run);
    run.waiting++;
    if (!signal) return run.picture;
    return new Promise((done, fail) => {
      const leave = () => {
        fail(tooLate());
        if (--run.waiting > 0) return;
        // The last one has gone. Who asks for it later begins anew.
        if (this.running.get(address) === run) this.running.delete(address);
        run.stop.abort();
      };
      signal.addEventListener('abort', leave, { once: true });
      void run.picture.then(done, fail).finally(() => signal.removeEventListener('abort', leave));
    });
  }
  private run(address: string, mail: string): Run {
    const stop = new AbortController(), signal = AbortSignal.any([stop.signal, AbortSignal.timeout(this.ms)]);
    const run: Run = { waiting: 0, stop, picture: this.place(mail, signal).then(() => fetchPicture(address, this.own, signal).finally(() => this.leave(mail)))
      .then((picture) => { this.keep(address, picture); return picture; }).finally(() => { if (this.running.get(address) === run) this.running.delete(address); }) };
    return run;
  }
  private place(mail: string, signal: AbortSignal): Promise<void> {
    return new Promise((done, fail) => {
      const over = () => { this.line.splice(this.line.indexOf(one), 1); fail(tooLate()); };
      const one = { mail, go: () => { signal.removeEventListener('abort', over); done(); } };
      signal.addEventListener('abort', over, { once: true });
      this.line.push(one); this.next();
    });
  }
  private next(): void {
    for (let i = 0; i < this.line.length && this.busy < LIMITS.atOnce;) {
      const { mail, go } = this.line[i]!, held = this.held.get(mail) ?? 0;
      if (held >= Math.floor(LIMITS.atOnce / 3)) { i++; continue; }
      this.line.splice(i, 1); this.busy++; this.held.set(mail, held + 1);
      go();
    }
  }
  private leave(mail: string): void {
    const held = this.held.get(mail)! - 1;
    if (held) this.held.set(mail, held); else this.held.delete(mail);
    this.busy--; this.next();
  }
  private keep(address: string, picture: PictureBytes): void {
    const before = this.kept.get(address);
    if (before) { this.size -= before.picture.bytes.length; this.kept.delete(address); }
    this.kept.set(address, { at: Date.now(), picture });
    this.size += picture.bytes.length;
    for (const [old, one] of this.kept) { if (this.size <= LIMITS.pictureCacheBytes) break; this.kept.delete(old); this.size -= one.picture.bytes.length; }
  }
}

/** RFC 8058: one POST that leaves the list. `page` is set when the list did not confirm it: then the person can leave on the list's own page. */
export async function pressOut(address: string, own: Partial<Doors> = {}): Promise<{ done: true } | { done: false; text: string; fix: string; page: string | null }> {
  const all = { ...doors, ...own }, signal = AbortSignal.timeout(LIMITS.pressMs);
  let url: URL;
  try { url = checkUrl(address, all, true); } catch { return { done: false, text: 'This list names an address that cannot be used.', fix: 'Block the sender instead.', page: null }; }
  try {
    const body = 'List-Unsubscribe=One-Click';
    const answer = await ask(url, all, signal, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(body.length), 'user-agent': 'Mozilla/5.0 (compatible; MailUnsubscribe/1.0)' } });
    const status = answer.statusCode ?? 0;
    answer.destroy();
    if (status >= 200 && status < 300) return { done: true };
    return { done: false, text: 'The list did not confirm that you are off it.', fix: 'Open its page and leave there.', page: url.href };
  } catch (error) {
    if (error instanceof Refused) return { done: false, text: 'This list names an address that cannot be used.', fix: 'Block the sender instead.', page: null };
    return { done: false, text: 'The list could not be reached, so it is not certain that you are off it.', fix: 'Try again later, or open its page.', page: url.href };
  }
}
