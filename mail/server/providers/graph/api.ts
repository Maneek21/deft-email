/**
 * Microsoft Graph: one question at a time. Here a call gets its token, waits for its turn, is asked again when that can help, and a no becomes words.
 * https://learn.microsoft.com/en-us/graph/errors and https://learn.microsoft.com/en-us/graph/throttling. Batches are left out: Microsoft runs four calls of a batch at once and counts each of them, so they save nothing for one mailbox.
 */
import { Trouble } from '../imap/words.ts';
import { NotAllowed, SignedOut, SlowDown } from '../provider.ts';
import { Broken, TooLong, type Heard, type Line } from './line.ts';
import { pause, PATIENCE, slow, type Clock, type Meter, type Rank } from './meter.ts';
import type { Key } from './sign-in.ts';

export type Call = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; /** Behind `/v1.0/me/`. */ path: string; query?: Record<string, string | number | undefined>; json?: object;
  /** The whole way, as Microsoft gave it for the next page or the next changes. */
  link?: string;
  /** How many of a list come together. Microsoft may give fewer. */
  page?: number;
  /** A finished mail, which goes up as letters. */
  mail?: Uint8Array;
  /** Only while it is this version. */
  only?: string;
  most?: number; onlyHead?: boolean;
  /** Doing it twice would make two. When its answer is lost, it is not asked again. */
  single?: boolean;
  /** It takes a permission that the sign-in may not have. A no says so, and nobody is signed out for it. */
  wide?: boolean;
};
/** A clear no of Microsoft, in words. Its own words are in `said`, for this person only. */
export class No extends Trouble {
  readonly status: number; readonly reasons: string[]; readonly said: string;
  constructor(code: string, text: string, fix: string, status: number, reasons: string[] = [], said = '') { super(code, text, fix); this.status = status; this.reasons = reasons; this.said = said; }
}
export const isGone = (error: unknown): boolean => error instanceof No && error.code === 'gone';
/** Microsoft no longer knows this point in the history of a folder: https://learn.microsoft.com/en-us/graph/delta-query-overview#synchronization-reset */
export const isLost = (error: unknown): boolean => error instanceof No && error.code === 'lost';
/** Microsoft is not well, or the line broke. Nothing of that is about what was asked for. */
export const isTrouble = (error: unknown): boolean => error instanceof Broken || (error instanceof No && error.status >= 500);
/** Surely nothing was done: it was not asked, or it said no. After anything else nobody knows. */
export const isNotDone = (error: unknown): boolean => error instanceof SignedOut || error instanceof SlowDown || (error instanceof Broken && !error.left) || (error instanceof No && error.status < 500 && error.status !== 408);

const SECOND = 1000, MINUTE = 60 * SECOND;
/** So often a busy Microsoft is asked again, and one that is not well. */
const ROUNDS = 5, SICK = 3;

export type Said = { status: number; reasons: string[]; text: string; wait: number | null };
/** The most exact word stands innermost: https://learn.microsoft.com/en-us/graph/errors#error-resource-type */
function read({ status, body, headers }: Heard): Said {
  const reasons: string[] = [];
  let text = '';
  try {
    type Error_ = { code?: unknown; message?: unknown; innerError?: Error_; innererror?: Error_ };
    let one = (JSON.parse(body.toString()) as { error?: Error_ }).error;
    if (typeof one?.message === 'string') text = one.message;
    for (let deep = 0; one && deep < 10; deep++) { if (typeof one.code === 'string') reasons.push(one.code); one = one.innerError ?? one.innererror; }
  } catch { /* Only the number then. */ }
  const after = headers['retry-after'], seconds = Number(after), at = Date.parse(after ?? '');
  return { status, reasons, text, wait: !after ? null : Number.isFinite(seconds) ? seconds * SECOND : Number.isFinite(at) ? Math.max(SECOND, at - (Date.parse(headers.date ?? '') || Date.now())) : null };
}
const isBusy = ({ status, wait }: Said) => status === 429 || status === 509 || (status === 503 && wait !== null);

const TOO_BIG = /^(ErrorMessageSizeExceeded|ErrorAttachmentSizeLimitExceeded|ErrorRequestSizeExceeded|RequestEntityTooLarge|MaximumRequestLengthExceeded)$/i;
const NO_MAILBOX = /^(MailboxNotEnabledForRESTAPI|MailboxNotSupportedForRESTAPI|ErrorNonExistentMailbox|ErrorMailboxNotFound|MailboxNotFound|ErrorMissingEmailAddress)$/i;
export function inWords({ status, reasons, text }: Said): Error {
  const has = (what: RegExp) => reasons.some((one) => what.test(one)), no = (code: string, said: string, fix: string) => new No(code, said, fix, status, reasons, text);
  if (has(NO_MAILBOX)) return new SignedOut('This Microsoft account has no mailbox that we can open.', 'Sign in with the account your mail is in. A mailbox on a server of your company’s own can not be opened this way.');
  if (status === 401) return new Trouble('microsoft-away', 'Microsoft does not take our sign-in right now.', 'It is tried again by itself.');
  if (status === 410 || has(/^(syncStateNotFound|syncStateInvalid|resyncRequired|ErrorInvalidSyncStateData)$/i)) return no('lost', 'Microsoft no longer knows what has changed since then.', 'Everything is compared once. Nothing to do.');
  if (status === 404) return no('gone', 'This message is no longer there.', 'It was moved or deleted somewhere else. Nothing to do.');
  if (status === 412 || has(/^(ErrorIrresolvableConflict)$/i)) return no('changed', 'Somebody changed this at the same time.', 'Look at it again.');
  if (status === 413 || has(TOO_BIG)) return no('too-big', 'This is too large for this mailbox.', 'Send fewer or smaller files, or a link to them.');
  if (status === 507 || has(/^(ErrorQuotaExceeded|QuotaExceeded)$/i)) return no('full', 'Your mailbox is full.', 'Delete some mail in Outlook, or get more space from Microsoft.');
  if (status === 403 && has(/insufficient_claims/i)) return new SignedOut('Your company wants you to sign in at Microsoft again.', 'Sign in with Microsoft again. Nothing is lost.');
  if (status === 403 && has(/^(ErrorAccessDenied|AccessDenied|Authorization_RequestDenied|Forbidden)$/i)) return new SignedOut('Microsoft does not let this app into your mail any more.', 'Sign in with Microsoft again. If that does not help, your company may not allow it: ask its admin.');
  if (status >= 500) return no('microsoft-away', 'Microsoft could not do this right now.', 'It is tried again by itself.');
  return no('refused', `Microsoft refused this${text ? `: “${text.slice(0, 200)}”` : ''}.`, 'Try again. If it stays this way, look at the mailbox in Outlook.');
}

const address = ({ path, query = {} }: Pick<Call, 'path' | 'query'>): string => {
  // A plus would be read as a plus, so an empty place is written out.
  const all = Object.entries(query).flatMap(([name, value]) => (value === undefined ? [] : [`${name}=${encodeURIComponent(String(value))}`]));
  return `/v1.0/me${path && `/${path}`}${all.length ? `?${all.join('&')}` : ''}`;
};
/** A name out of an answer, as a part of an address. */
export const part = (id: string): string => encodeURIComponent(id);
/** Words inside of a filter. */
export const quoted = (text: string): string => `'${text.replace(/'/g, "''")}'`;

export class Api {
  readonly #line: Line; readonly #key: Key; readonly #meter: Meter;
  /** How far the clock of Microsoft is ahead of ours. The times of mails come from there. */
  #ahead = 0;
  constructor(line: Line, key: Key, meter: Meter) { this.#line = line; this.#key = key; this.#meter = meter; }
  get time(): Clock { return this.#meter.time; }
  get rests(): number { return this.#meter.rests; }
  /** The time by the clock of Microsoft. */
  now(): number { return this.time.now() + this.#ahead; }

  async ask<T>(call: Call, rank: Rank, signal: AbortSignal): Promise<T> { return parse<T>((await this.bytes(call, rank, signal)).body); }
  /** Every page of a list, one after the other. */
  async list<T>(call: Call, rank: Rank, signal: AbortSignal, enough: (all: T[]) => boolean = () => false): Promise<T[]> {
    const all: T[] = [];
    for (let link: string | undefined; ;) {
      const page: { value?: T[]; '@odata.nextLink'?: string } = await this.ask(link === undefined ? call : { ...call, link }, rank, signal);
      all.push(...page.value ?? []);
      if (!page['@odata.nextLink'] || enough(all)) return all;
      link = this.linkTo(page['@odata.nextLink']);
    }
  }
  /** The way to an answer, as it is written down. */
  pathOf(call: Pick<Call, 'path' | 'query'>): string { return address(call); }
  /** What Microsoft gave for the next question, without the name of the server. */
  linkTo(url: string): string { const path = this.#line.pathOf(url); if (path === null) throw odd(); return path; }

  /** Whoever comes next hears of a pause before the place of this one is free. */
  #turn(rank: Rank, signal: AbortSignal, work: () => Promise<Heard>, bytes = 0): Promise<Heard> {
    return this.#meter.turn(rank, signal, async () => { const answer = await work(), said = answer.status < 400 ? null : read(answer); if (said && isBusy(said)) this.#meter.hold(said.wait ?? SECOND); return answer; }, bytes);
  }
  /** One call. It is asked again when the line breaks or Microsoft is busy. */
  async bytes(call: Call, rank: Rank, signal: AbortSignal): Promise<Heard> {
    const { method = 'GET', json, mail, most, link, page, only, single = false } = call, body = mail ? Buffer.from(mail.buffer, mail.byteOffset, mail.byteLength).toString('base64') : json && JSON.stringify(json);
    let not: string | undefined;
    for (let round = 0; ; round++) {
      let answer: Heard;
      try {
        const token = await this.#token(signal, not);
        answer = await this.#turn(rank, signal, () => this.#line.ask({
          to: 'mail', method, path: link ?? address(call), ...(call.onlyHead ? { onlyHead: true } : {}), ...(body === undefined ? {} : { body }), ...(most ? { most } : {}), ms: mail || most ? 5 * MINUTE : MINUTE,
          headers: { Authorization: `Bearer ${token}`, Prefer: `IdType="ImmutableId"${page ? `, odata.maxpagesize=${page}` : ''}`, ...(body === undefined ? {} : { 'Content-Type': mail ? 'text/plain' : 'application/json' }), ...(only ? { 'If-Match': only } : {}) },
        }, signal), body === undefined ? 0 : Buffer.byteLength(body));
        this.#hears(answer);
        if (answer.status === 401 && not === undefined) { not = token; continue; }
      } catch (error) {
        if (!(error instanceof Broken) || (error.left && single) || signal.aborted || round >= 2) throw error;
        await pause(this.time, (SECOND / 4) * 2 ** round, signal);
        continue;
      }
      if (answer.status < 300) return answer;
      const said = read(answer);
      // With a 503 it can have been done all the same. The pause counts then too.
      if (isBusy(said) && !(single && said.status === 503)) { await this.#rest(said.wait, round, signal); continue; }
      if (said.status >= 500 && said.status !== 507 && !single && round < SICK) { await pause(this.time, (SECOND / 2) * 2 ** round, signal); continue; }
      throw call.wide && said.status === 403 && said.reasons.some((one) => /AccessDenied/i.test(one)) ? new NotAllowed('Microsoft has to allow this server first to change your automatic reply.', 'Allow it on the page of Microsoft.') : inWords(said);
    }
  }
  /** The one call that must not be done twice: it is tried once, on a line of its own. Only a sign-in that has run out is renewed, because then nothing was done. A line that breaks while that happens says nothing about the call: it has not left. Once it has, every answer that can not be read is a lost one. */
  async once(path: string, signal: AbortSignal): Promise<Said> {
    let not: string | undefined;
    for (;;) {
      const token = await this.#token(signal, not).catch((error: unknown) => { throw error instanceof Broken ? new Broken(false) : error; });
      const answer = await this.#turn('person', signal, () => this.#line.ask({ to: 'mail', method: 'POST', path: address({ path }), headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId"' }, ms: 2 * MINUTE, own: true }, signal).catch((error: unknown) => { throw error instanceof TooLong ? new Broken(true) : error; }));
      this.#hears(answer);
      if (answer.status === 401 && not === undefined) { not = token; continue; }
      return read(answer);
    }
  }
  /** A piece of a large file, to the address that Microsoft gave for it. That one holds a token of its own, and wants none of ours. */
  async up(upload: string, piece: Uint8Array, from: number, total: number, signal: AbortSignal): Promise<Heard> {
    const answer = await this.#turn('person', signal, () => this.#line.ask({ to: 'mail', upload, method: 'PUT', path: '', headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${from}-${from + piece.length - 1}/${total}` }, body: piece, ms: 5 * MINUTE }, signal), piece.length);
    return answer;
  }
  /** What a no to a piece means. */
  said(answer: Heard): Said { return read(answer); }
  /** What a busy Microsoft means for whoever sends. */
  busy(said: Said): SlowDown | null { if (!isBusy(said)) return null; const ms = said.wait ?? MINUTE; this.#meter.hold(ms); return slow(ms); }

  #hears({ headers }: Heard): void { const at = Date.parse(headers.date ?? ''); if (Number.isFinite(at)) { const ahead = at - this.time.now(); if (Math.abs(ahead - this.#ahead) > 2 * SECOND) this.#ahead = ahead; } }
  /** Microsoft can say at the sign-in too that we ask too often. So a pause holds for that one as well. */
  async #token(signal: AbortSignal, not?: string): Promise<string> { const { rests } = this.#meter; if (rests > PATIENCE) throw slow(rests); if (rests) await pause(this.time, rests, signal); try { return await this.#key.token(signal, not); } catch (error) { if (error instanceof SlowDown) this.#meter.hold(error.waitMs); throw error; } }
  /** As long as Microsoft says, and without its word pauses that grow: 1, 2, 4, 8, 16 seconds, and a little more so that not all come back together. After the last one it is whoever asked who waits. Everybody waits who asks for this mailbox. */
  async #rest(wait: number | null, round: number, signal: AbortSignal): Promise<void> {
    const ms = Math.max(wait ?? 0, round >= ROUNDS ? MINUTE : SECOND * 2 ** round * (1 + Math.random() / 4));
    this.#meter.hold(ms);
    if (ms > PATIENCE) throw slow(ms);
    await pause(this.time, ms, signal);
  }
}
const odd = () => new No('odd-answer', 'We could not read what Microsoft answered.', 'It is tried again by itself.', 502);
function parse<T>(body: Buffer): T {
  if (!body.length) return {} as T;
  try { const it = JSON.parse(body.toString()) as T; if (it && typeof it === 'object') return it; } catch { /* Said below. */ }
  throw odd();
}

/** Does this for all of them, some at the same time. The first thing that goes wrong ends it. */
export async function pool<T, R>(all: readonly T[], atOnce: number, work: (one: T, at: number) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  let next = 0, wrong: { error: unknown } | null = null;
  await Promise.all(Array.from({ length: Math.min(atOnce, all.length) }, async () => { while (next < all.length && !wrong) { const at = next++; try { done[at] = await work(all[at]!, at); } catch (error) { wrong ??= { error }; } } }));
  if (wrong) throw (wrong as { error: unknown }).error;
  return done;
}
