/**
 * The Gmail API: one call, or many small ones together. Here a call gets its token, waits for its turn, is asked again when that can help, and a no becomes words.
 * https://developers.google.com/workspace/gmail/api/guides/handle-errors, /guides/batch, /guides/uploads
 */
import { randomBytes } from 'node:crypto';
import { TooMuch, Trouble } from '../imap/words.ts';
import { SignedOut } from '../provider.ts';
import { Broken, Line, TooLong, type Heard } from './line.ts';
import { pause, UNITS, type Clock, type Meter, type Rank } from './meter.ts';
import { signedOut, type Key } from './sign-in.ts';

export type Query = Record<string, string | number | boolean | string[] | undefined>;
export type Call = {
  /** What it costs, by its name in the list. */
  is: keyof typeof UNITS; method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: string; query?: Query; json?: object;
  /** A mail that goes up. */
  mail?: { raw: Uint8Array; threadId?: string | null; draft?: boolean };
  most?: number; heard?: (bytes: number) => void;
  /** Doing it twice would make two. When its answer is lost, it is not asked again. */
  single?: boolean;
};
/** A clear no of Google, in words. Everything Google wrote is in `said`, for this person only. */
export class No extends Trouble {
  readonly status: number; readonly reason: string; readonly said: string;
  constructor(code: string, text: string, fix: string, status: number, reason = '', said = '') { super(code, text, fix); this.status = status; this.reason = reason; this.said = said; }
}
export const isGone = (error: unknown): boolean => error instanceof No && error.status === 404;

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;
/** A pause for longer than this is waited for by whoever asked, not in here. */
const PATIENCE = 20 * SECOND, ROUNDS = 5;
/** Google advises at most 50 calls in one batch, and warns that more are refused. So much of a minute goes at once. */
const TOGETHER = 50, SHARE = 1000;
/** Above this a mail goes up as bytes beside its thread id. The largest is what Google's description of the API names as `maxSize`. */
const SMALL = 1024 * 1024;
export const LARGEST = 36_700_160;

type Said = { status: number; reason: string; text: string; wait: number | null };
function read(status: number, body: Buffer | string, after: string | undefined, now: number): Said {
  let reason = '', text = '';
  try { const { error } = JSON.parse(body.toString()) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } }; reason = error?.errors?.[0]?.reason ?? error?.status ?? ''; text = error?.message ?? ''; } catch { /* Only the number then. */ }
  // The time stands in the head, or in the words: "User-rate limit exceeded.  Retry after 2026-12-25T10:00:00.000Z".
  const at = Date.parse(/retry after ([\dT:.+Z-]+)/i.exec(text)?.[1] ?? ''), seconds = Number(after);
  return { status, reason, text, wait: Number.isFinite(at) ? Math.max(SECOND, at - now) : after && Number.isFinite(seconds) ? seconds * SECOND : null };
}
const BUSY = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded', 'RESOURCE_EXHAUSTED']);
const isBusy = ({ status, reason }: Said) => status === 429 || (status === 403 && BUSY.has(reason));
const slow = (ms: number) => new TooMuch(Math.min(24 * HOUR, Math.max(SECOND, ms)), 'Google asks us to slow down.', 'Nothing to do. It goes on by itself.');

function inWords({ status, reason, text }: Said): Error {
  if (status === 401) return new Trouble('google-away', 'Google does not take our sign-in right now.', 'It is tried again by itself.');
  if (status === 404) return new No('gone', 'This message is no longer there.', 'It was moved or deleted somewhere else. Nothing to do.', status, reason, text);
  if (status === 403 && /^(domainPolicy|admin_?policy)/i.test(reason)) return new SignedOut('Your company does not let this app into your mail.', 'Ask the person who runs your company’s Google account to allow it.');
  if (status === 403 && /^(insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT)$/.test(reason)) return new SignedOut('Google did not give us all we need for this mailbox.', 'Sign in with Google again and leave the permissions ticked.');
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
  readonly #line: Line; readonly #key: Key; readonly #meter: Meter; readonly #time: Clock;
  constructor(line: Line, key: Key, meter: Meter, time: Clock) { this.#line = line; this.#key = key; this.#meter = meter; this.#time = time; }
  get time(): Clock { return this.#time; }

  /** One call. It is asked again when the line breaks or Google is busy. */
  async ask<T>(call: Call, rank: Rank, signal: AbortSignal): Promise<T> {
    const { method = 'GET', json, mail, most, heard } = call, up = mail && upload(mail);
    const sent = up ? { path: `${up.path}${address({ ...call, query: { ...call.query, ...(up.path ? { uploadType: 'multipart' } : {}) } })}`, type: up.type, body: up.body } : { path: address(call), type: 'application/json', body: json && JSON.stringify(json) };
    const answer = await this.#again(UNITS[call.is], rank, signal, (token) => this.#line.ask({
      to: 'mail', method, path: sent.path, headers: { Authorization: `Bearer ${token}`, ...(sent.body === undefined ? {} : { 'Content-Type': sent.type }) }, ...(sent.body === undefined ? {} : { body: sent.body }), ...(most ? { most } : {}), ...(heard ? { heard } : {}), ms: mail || most ? 5 * MINUTE : MINUTE,
    }, signal), !call.single);
    if (answer.status >= 300) throw inWords(this.#read(answer));
    return parse<T>(answer.body);
  }

  /** Many small calls that may be done twice. Each has its own answer, in their order: what Google said, or its no in words. */
  async many<T>(calls: Call[], rank: Rank, signal: AbortSignal): Promise<(T | No)[]> {
    const answers = new Map<number, T | No>(), cost = (at: number) => UNITS[calls[at]!.is];
    let left = calls.map((_, at) => at);
    for (let round = 0; left.length; round++) {
      const again: number[] = [];
      let wait: number | null = null;
      for (let from = 0; from < left.length;) {
        const some: number[] = [];
        for (let units = 0; from < left.length && some.length < TOGETHER && units + cost(left[from]!) <= SHARE; from++) { some.push(left[from]!); units += cost(left[from]!); }
        const mark = `deft${randomBytes(18).toString('hex')}`;
        const body = some.map((at) => { const { method = 'GET', json, ...rest } = calls[at]!, text = json ? JSON.stringify(json) : ''; return `--${mark}\r\nContent-Type: application/http\r\nContent-ID: <c${at}>\r\n\r\n${method} ${address(rest)} HTTP/1.1\r\n${json ? `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(text)}\r\n` : ''}\r\n${text}\r\n`; }).join('');
        const answer = await this.#again(some.reduce((sum, at) => sum + cost(at), 0), rank, signal, (token) => this.#line.ask({ to: 'mail', method: 'POST', path: '/batch', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/mixed; boundary=${mark}` }, body: `${body}--${mark}--\r\n`, most: 16 * 1024 * 1024 }, signal));
        if (answer.status >= 300) throw inWords(this.#read(answer));
        const parts = partsOf(answer);
        for (const at of some) {
          const part = parts.get(at);
          if (part && part.status < 300) { answers.set(at, parse<T>(part.body)); continue; }
          const said = part && read(part.status, part.body, part.after, this.#time.now());
          // Without an answer of its own, or refused for now: it goes once more with the next round.
          if (!said || isBusy(said) || said.status >= 500) { if (said && isBusy(said)) wait = Math.max(wait ?? 0, said.wait ?? 0); if (round < ROUNDS) { again.push(at); continue; } if (said && isBusy(said)) throw slow(MINUTE); }
          const error = inWords(said ?? { status: 502, reason: '', text: '', wait: null });
          if (!(error instanceof No)) throw error;
          answers.set(at, error);
        }
      }
      left = again;
      if (left.length) await this.#rest(wait, round, signal);
    }
    return calls.map((_, at) => answers.get(at)!);
  }

  /** A call that must not be done twice. It is tried once; only a sign-in that has run out is renewed, because then nothing was done. */
  async once(call: Call & { mail: NonNullable<Call['mail']> }, signal: AbortSignal): Promise<Heard & { said: Said }> {
    const up = upload(call.mail), path = `${up.path}${address({ ...call, query: { ...call.query, ...(up.path ? { uploadType: 'multipart' } : {}) } })}`;
    let not: string | undefined;
    for (;;) {
      await this.#meter.turn(UNITS[call.is], 'person', signal);
      const token = await this.#key.token(signal, not);
      const answer = await this.#line.ask({ to: 'mail', method: 'POST', path, headers: { Authorization: `Bearer ${token}`, 'Content-Type': up.type }, body: up.body, ms: 10 * MINUTE, own: true }, signal);
      if (answer.status === 401 && not === undefined) { not = token; continue; }
      return { ...answer, said: this.#read(answer) };
    }
  }
  /** What a busy Google means for whoever sends. */
  busy(said: Said): Error | null { return isBusy(said) ? slow(said.wait ?? (said.reason === 'dailyLimitExceeded' ? HOUR : MINUTE)) : null; }

  #read({ status, body, headers }: Heard): Said { return read(status, body, headers['retry-after'], this.#time.now()); }
  /** Pauses that grow: 1, 2, 4, 8, 16 seconds, and a little more so that not all come back together. Everybody waits who asks for this mailbox. */
  async #rest(wait: number | null, round: number, signal: AbortSignal): Promise<void> {
    const ms = Math.max(wait ?? 0, SECOND * 2 ** round * (1 + Math.random() / 4));
    if (ms > PATIENCE) throw slow(ms);
    this.#meter.hold(ms);
    await pause(this.#time, ms, signal);
  }
  async #again(units: number, rank: Rank, signal: AbortSignal, work: (token: string) => Promise<Heard>, twice = true): Promise<Heard> {
    let not: string | undefined;
    for (let round = 0; ; round++) {
      await this.#meter.turn(units, rank, signal);
      const token = await this.#key.token(signal, not);
      let answer: Heard;
      try { answer = await work(token); } catch (error) {
        if (!(error instanceof Broken) || (error.left && !twice) || signal.aborted || round >= 2) throw error;
        await pause(this.#time, (SECOND / 4) * 2 ** round, signal);
        continue;
      }
      const said = answer.status >= 300 ? this.#read(answer) : null;
      if (!said) return answer;
      // It has run out, or was taken back. A new one says which.
      if (said.status === 401 && not === undefined) { not = token; continue; }
      if (isBusy(said)) { if (round >= ROUNDS) throw slow(said.wait ?? MINUTE); await this.#rest(said.reason === 'dailyLimitExceeded' ? HOUR : said.wait, round, signal); continue; }
      if (said.status >= 500 && twice && round < 3) { await pause(this.#time, (SECOND / 2) * 2 ** round, signal); continue; }
      return answer;
    }
  }
}
function parse<T>(body: Buffer | string): T {
  if (!body.length) return {} as T;
  try { return JSON.parse(body.toString()) as T; } catch { throw new No('odd-answer', 'We could not read what Google answered.', 'It is tried again by itself.', 502); }
}
/** The answers in a batch by the number in their Content-ID. Google puts `response-` before it. */
function partsOf({ headers, body }: Heard): Map<number, { status: number; after: string | undefined; body: string }> {
  const mark = /boundary="?([^";]+)"?/i.exec(headers['content-type'] ?? '')?.[1], found = new Map<number, { status: number; after: string | undefined; body: string }>();
  if (!mark) return found;
  for (const part of body.toString('utf8').split(`--${mark}`)) {
    const at = part.search(/\r?\n\r?\n/), id = /^content-id:\s*<response-c(\d+)>/im.exec(at < 0 ? '' : part.slice(0, at))?.[1], inner = part.slice(at).trimStart(), status = /^HTTP\/[\d.]+ (\d{3})/.exec(inner)?.[1], end = inner.search(/\r?\n\r?\n/);
    if (id && status) found.set(Number(id), { status: Number(status), after: /^retry-after:\s*(\S+)/im.exec(inner.slice(0, end < 0 ? undefined : end))?.[1], body: end < 0 ? '' : inner.slice(end).trim() });
  }
  return found;
}
export { signedOut, TooLong, Broken };
