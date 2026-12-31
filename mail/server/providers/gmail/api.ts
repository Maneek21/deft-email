/**
 * The Gmail API: one call, or many small ones together. Here a call gets its token, waits for its turn, is asked again when that can help, and a no becomes words.
 * https://developers.google.com/workspace/gmail/api/guides/handle-errors, /guides/batch, /guides/uploads
 */
import { randomBytes } from 'node:crypto';
import { Trouble } from '../imap/words.ts';
import { NotAllowed, SignedOut, SlowDown } from '../provider.ts';
import { retryAfter } from '../wait-after.ts';
import { Broken, TooLong, type Heard, type Line } from './line.ts';
import { pause, PATIENCE, slow, UNITS, type Clock, type Meter, type Rank } from './meter.ts';
import type { Key } from './sign-in.ts';

export type Query = Record<string, string | number | boolean | string[] | undefined>;
export type Call = {
  /** What it costs, by its name in the list. */
  is: keyof typeof UNITS; method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: string; query?: Query; json?: object;
  /** A mail that goes up. */
  mail?: { raw: Uint8Array; threadId?: string | null; draft?: boolean };
  most?: number;
  /** Doing it twice would make two. When its answer is lost, it is not asked again. */
  single?: boolean;
  /** It writes over what was looked at right before. When it can not go at once, for whatever reason, it does not go later by itself: whoever asked looks first. */
  fresh?: boolean;
  /** It takes a permission that the sign-in may not have. A no says so, and nobody is signed out for it. */
  wide?: boolean;
};
/** A clear no of Google, in words. Everything Google wrote is in `said`, for this person only. */
export class No extends Trouble {
  readonly status: number; readonly reason: string; readonly said: string;
  constructor(code: string, text: string, fix: string, status: number, reason = '', said = '') { super(code, text, fix); this.status = status; this.reason = reason; this.said = said; }
}
export const isGone = (error: unknown): boolean => error instanceof No && error.status === 404;

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;
/** So often a busy Google is asked again, and one that is not well. */
const ROUNDS = 5, SICK = 3;
/** Google advises at most 50 calls in one batch, and warns that more are refused. So much of a minute goes at once, and one answer to all of them is no larger than this. */
const TOGETHER = 50, SHARE = 1000, LARGEST_BATCH = 16 * 1024 * 1024;
/** Above this a mail goes up as bytes beside its thread id. The largest is what Google's description of the API names as `maxSize`. */
const SMALL = 1024 * 1024;
export const LARGEST = 36_700_160;

type Said = { status: number; reason: string; text: string; wait: number | null };
function read(status: number, body: Buffer | string, after: string | undefined, now: number, date?: string): Said {
  let reason = '', text = '';
  try { const { error } = JSON.parse(body.toString()) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } }; reason = error?.errors?.[0]?.reason ?? error?.status ?? ''; text = error?.message ?? ''; } catch { /* Only the number then. */ }
  // The time stands in the head, or in the words: "User-rate limit exceeded.  Retry after 2026-12-25T10:00:00.000Z".
  const at = Date.parse(/retry after (\d{4}-\d\d-\d\dT[\d:]+(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?)/i.exec(text)?.[1] ?? '');
  return { status, reason, text, wait: Number.isFinite(at) ? Math.max(SECOND, at - now) : retryAfter(after, now, { date, min: SECOND }) };
}
const BUSY = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded', 'RESOURCE_EXHAUSTED']);
const isBusy = ({ status, reason }: Said) => status === 429 || (status === 403 && BUSY.has(reason));
/** How long Google wants us to wait, when it says so. The limit of a day is not over in a minute. */
const pauseOf = ({ wait, reason }: Said): number | null => wait ?? (reason === 'dailyLimitExceeded' ? HOUR : null);

const lacks = ({ status, reason }: Said) => status === 403 && /^(insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT)$/.test(reason);
function inWords(said: Said): Error {
  const { status, reason, text } = said;
  if (status === 401) return new Trouble('google-away', 'Google does not take our sign-in right now.', 'It is tried again by itself.');
  if (status === 404) return new No('gone', 'This message is no longer there.', 'It was moved or deleted somewhere else. Nothing to do.', status, reason, text);
  if (status === 403 && /^(domainPolicy|admin_?policy)/i.test(reason)) return new SignedOut('Your company does not let this app into your mail.', 'Ask the person who runs your company’s Google account to allow it.');
  if (lacks(said)) return new SignedOut('Google did not give us all we need for this mailbox.', 'Sign in with Google again and leave the permissions ticked.');
  if (status === 403 && /^(accessNotConfigured|SERVICE_DISABLED)$/.test(reason)) return new Trouble('google-app', 'The Gmail API is not switched on for the app of this server.', 'Ask the person who runs this server to switch it on in Google’s console.');
  if (status === 400 && /mail service not enabled/i.test(text)) return new SignedOut('This Google account has no Gmail mailbox.', 'Sign in with the account your mail is in.');
  if (status >= 500) return new No('google-away', 'Google could not do this right now.', 'It is tried again by itself.', status, reason, text);
  return new No('refused', `Google refused this${text ? `: “${text.slice(0, 200)}”` : ''}.`, 'Try again. If it stays this way, look at the mailbox in Gmail.', status, reason, text);
}

/** A mail as Google takes it: inside JSON when it is small, and as it is when it is not. */
function upload({ raw, threadId, draft }: NonNullable<Call['mail']>): { path: string; type: string; body: Uint8Array | string } {
  const thread = threadId ? { threadId } : {}, wrap = (message: object) => JSON.stringify(draft ? { message } : message);
  if (raw.length <= SMALL) return { path: '', type: 'application/json', body: wrap({ raw: Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('base64url'), ...thread }) };
  const mark = `deft${randomBytes(18).toString('hex')}`;
  return { path: '/upload', type: `multipart/related; boundary="${mark}"`, body: Buffer.concat([Buffer.from(`--${mark}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${wrap(thread)}\r\n--${mark}\r\nContent-Type: message/rfc822\r\n\r\n`), raw, Buffer.from(`\r\n--${mark}--\r\n`)]) };
}
const address = ({ path, query = {} }: Pick<Call, 'path' | 'query'>): string => {
  const all = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) for (const one of Array.isArray(value) ? value : [value]) if (one !== undefined) all.append(name, String(one));
  return `/gmail/v1/users/me/${path}${all.size ? `?${all.toString()}` : ''}`;
};

export class Api {
  readonly #line: Line; readonly #key: Key; readonly #meter: Meter;
  constructor(line: Line, key: Key, meter: Meter) { this.#line = line; this.#key = key; this.#meter = meter; }
  get time(): Clock { return this.#meter.time; }
  get rests(): number { return this.#meter.rests; }

  /** One call. It is asked again when the line breaks or Google is busy. */
  async ask<T>(call: Call, rank: Rank, signal: AbortSignal): Promise<T> {
    const { method = 'GET', json, mail, most } = call, up = mail && upload(mail);
    const sent = up ? { path: `${up.path}${address({ ...call, query: { ...call.query, ...(up.path ? { uploadType: 'multipart' } : {}) } })}`, type: up.type, body: up.body } : { path: address(call), type: 'application/json', body: json && JSON.stringify(json) };
    const answer = await this.#again(UNITS[call.is], rank, signal, (token) => this.#line.ask({
      to: 'mail', method, path: sent.path, headers: { Authorization: `Bearer ${token}`, ...(sent.body === undefined ? {} : { 'Content-Type': sent.type }) }, ...(sent.body === undefined ? {} : { body: sent.body }), ...(most ? { most } : {}), ms: mail || most ? 5 * MINUTE : MINUTE,
    }, signal), call);
    if (answer.status >= 300) { const said = this.#read(answer); throw call.wide && lacks(said) ? new NotAllowed('Google has to allow this server first to change your automatic reply.', 'Allow it on the page of Google.') : inWords(said); }
    return parse<T>(answer.body);
  }

  /** Many small calls that may be done twice. Each has its own answer, in their order: what Google said, or its no in words. When the answers together are too large, fewer are asked for at once, down to one. */
  async many<T>(calls: Call[], rank: Rank, signal: AbortSignal): Promise<(T | No)[]> {
    const answers = new Map<number, T | No>(), cost = (at: number) => UNITS[calls[at]!.is], sick = new Map<number, number>();
    let left = calls.map((_, at) => at), together = TOGETHER, used = '', /** The sign-in that Google did not take for one of them. It is renewed once. */ old: string | undefined;
    for (let round = 0; left.length; round++) {
      const again: number[] = [];
      let busy = false, wait: number | null = null;
      for (let from = 0; from < left.length;) {
        // Asked to wait: what has not left yet waits too.
        if (busy) { again.push(...left.slice(from)); break; }
        const some: number[] = [];
        for (let units = 0; from < left.length && some.length < together && units + cost(left[from]!) <= SHARE; from++) { some.push(left[from]!); units += cost(left[from]!); }
        const mark = `deft${randomBytes(18).toString('hex')}`;
        const body = some.map((at) => { const { method = 'GET', json, ...rest } = calls[at]!, text = json ? JSON.stringify(json) : ''; return `--${mark}\r\nContent-Type: application/http\r\nContent-ID: <c${at}>\r\n\r\n${method} ${address(rest)} HTTP/1.1\r\n${json ? `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(text)}\r\n` : ''}\r\n${text}\r\n`; }).join('');
        const answer: Heard | null = await this.#again(some.reduce((sum, at) => sum + cost(at), 0), rank, signal, (token) => { used = token; return this.#line.ask({ to: 'mail', method: 'POST', path: '/batch', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/mixed; boundary=${mark}` }, body: `${body}--${mark}--\r\n`, most: LARGEST_BATCH }, signal); }, {}, old).catch((error: unknown) => { if (error instanceof TooLong) return null; throw error; });
        if (!answer) {
          if (some.length > 1) { from -= some.length; together = Math.ceil(some.length / 2); } else answers.set(some[0]!, new No('too-long', 'This answer of Google is too large.', 'Open the mail in Gmail.', 413));
          continue;
        }
        if (answer.status >= 300) throw inWords(this.#read(answer));
        const parts = partsOf(answer), readParts = new Map<number, Said>();
        let anyBusy = false;
        for (const at of some) {
          const part = parts.get(at);
          if (part && part.status >= 300) {
            const said = read(part.status, part.body, part.after, this.time.now(), part.date);
            readParts.set(at, said);
            if (isBusy(said)) anyBusy = true;
          }
        }
        for (const at of some) {
          const part = parts.get(at);
          if (part && part.status < 300) { answers.set(at, parse<T>(part.body)); continue; }
          const said = readParts.get(at);
          if (said?.status === 401 && (old === undefined || used === old)) { old = used; again.push(at); continue; }
          if (said && isBusy(said)) { busy = true; wait = Math.max(wait ?? 0, pauseOf(said) ?? 0); again.push(at); continue; }
          if (!said && anyBusy) { again.push(at); continue; }
          // Without an answer of its own, or with one that says that Google is not well: it goes once more with the next round.
          if (!said || said.status >= 500) { const times = sick.get(at) ?? 0; sick.set(at, times + 1); if (times < SICK) { again.push(at); continue; } }
          const error = inWords(said ?? { status: 502, reason: '', text: '', wait: null });
          if (!(error instanceof No)) throw error;
          answers.set(at, error);
        }
      }
      left = again;
      if (!left.length) break;
      if (busy) await this.#rest(wait, round, signal); else if (sick.size) await pause(this.time, (SECOND / 2) * 2 ** Math.min(round, SICK) * (0.75 + Math.random() * 0.5), signal);
    }
    return calls.map((_, at) => answers.get(at)!);
  }

  /** A call that must not be done twice. It is tried once; only a sign-in that has run out is renewed, because then nothing was done. A line that breaks while that happens says nothing about the call: it has not left. */
  async once(call: Call & { mail: NonNullable<Call['mail']> }, signal: AbortSignal): Promise<Heard & { said: Said }> {
    const up = upload(call.mail), path = `${up.path}${address({ ...call, query: { ...call.query, ...(up.path ? { uploadType: 'multipart' } : {}) } })}`;
    let not: string | undefined;
    for (;;) {
      if (this.#meter.noSending) throw slow(this.#meter.noSending);
      await this.#meter.turn(UNITS[call.is], 'person', signal);
      const token = await this.#token(signal, not).catch((error: unknown) => { throw error instanceof Broken ? new Broken(false) : error; });
      const answer = await this.#line.ask({ to: 'mail', method: 'POST', path, headers: { Authorization: `Bearer ${token}`, 'Content-Type': up.type }, body: up.body, ms: 10 * MINUTE, own: true }, signal);
      if (answer.status === 401 && not === undefined) { not = token; continue; }
      return { ...answer, said: this.#read(answer) };
    }
  }
  /** What a busy Google means for whoever sends. When it names the limit for sending, everything else goes on. */
  busy(said: Said): Error | null {
    if (!isBusy(said)) return null;
    const ms = pauseOf(said) ?? MINUTE;
    if (/mail sending/i.test(said.text)) this.#meter.holdSending(ms); else this.#meter.hold(ms);
    return slow(ms);
  }

  #read({ status, body, headers }: Heard): Said { return read(status, body, headers['retry-after'], this.time.now(), headers.date); }
  /** Google can say at the sign-in too that we ask too often. */
  async #token(signal: AbortSignal, not?: string): Promise<string> { try { return await this.#key.token(signal, not); } catch (error) { if (error instanceof SlowDown) this.#meter.hold(error.waitMs); throw error; } }
  /** Pauses that grow: 1, 2, 4, 8, 16 seconds, and a little more so that not all come back together. After the last one it is whoever asked who waits. Everybody waits who asks for this mailbox. */
  async #rest(wait: number | null, round: number, signal: AbortSignal, here = true): Promise<void> {
    const ms = Math.max(wait ?? 0, round >= ROUNDS ? MINUTE : SECOND * 2 ** round * (1 + Math.random() / 4));
    this.#meter.hold(ms);
    if (!here || ms > PATIENCE) throw slow(ms);
    await pause(this.time, ms, signal);
  }
  async #again(units: number, rank: Rank, signal: AbortSignal, work: (token: string) => Promise<Heard>, { single = false, fresh = false }: Pick<Call, 'single' | 'fresh'>, /** A sign-in that Google did not take. */ not?: string): Promise<Heard> {
    const twice = !single && !fresh, from = this.time.now();
    for (let round = 0; ; round++) {
      await this.#meter.turn(units, rank, signal);
      const token = await this.#token(signal, not);
      if (fresh && this.time.now() - from > SECOND) throw slow(SECOND);
      let answer: Heard;
      try { answer = await work(token); } catch (error) {
        if (!(error instanceof Broken) || (error.left && !twice) || fresh || signal.aborted || round >= 2) throw error;
        await pause(this.time, (SECOND / 4) * 2 ** round, signal);
        continue;
      }
      const said = answer.status >= 300 ? this.#read(answer) : null;
      if (!said) return answer;
      // It has run out, or was taken back. A new one says which.
      if (said.status === 401 && not === undefined) { not = token; if (!fresh) continue; await this.#token(signal, not); throw slow(SECOND); }
      if (isBusy(said)) { await this.#rest(pauseOf(said), round, signal, !fresh); continue; }
      if (said.status >= 500 && twice && round < SICK) { await pause(this.time, (SECOND / 2) * 2 ** round * (0.75 + Math.random() * 0.5), signal); continue; }
      return answer;
    }
  }
}
function parse<T>(body: Buffer | string): T {
  if (!body.length) return {} as T;
  try { return JSON.parse(body.toString()) as T; } catch { throw new No('odd-answer', 'We could not read what Google answered.', 'It is tried again by itself.', 502); }
}
/** The answers in a batch by the number in their Content-ID. Google puts `response-` before it. */
function partsOf({ headers, body }: Heard): Map<number, { status: number; after: string | undefined; date: string | undefined; body: string }> {
  const mark = /boundary="?([^";]+)"?/i.exec(headers['content-type'] ?? '')?.[1], found = new Map<number, { status: number; after: string | undefined; date: string | undefined; body: string }>();
  if (!mark) return found;
  for (const part of body.toString('utf8').split(`--${mark}`)) {
    const at = part.search(/\r?\n\r?\n/), id = /^content-id:\s*<response-c(\d+)>/im.exec(at < 0 ? '' : part.slice(0, at))?.[1], inner = part.slice(at).trimStart(), status = /^HTTP\/[\d.]+ (\d{3})/.exec(inner)?.[1], end = inner.search(/\r?\n\r?\n/), head = inner.slice(0, end < 0 ? undefined : end);
    if (id && status) found.set(Number(id), { status: Number(status), after: /^retry-after:\s*([^\r\n]+)/im.exec(head)?.[1]?.trim(), date: /^date:\s*([^\r\n]+)/im.exec(head)?.[1]?.trim(), body: end < 0 ? '' : inner.slice(end).trim() });
  }
  return found;
}
