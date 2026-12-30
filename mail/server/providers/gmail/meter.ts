/**
 * What Google lets one person use in a minute, and who goes first. Every call is counted before it leaves, for all sign-ins of this server to the same mailbox together.
 * The numbers are those of https://developers.google.com/workspace/gmail/api/reference/quota, as a web search showed them on 2026-12-25: 6,000 units a minute for each person and project (projects that used the API before
 * May 2026 keep more), and the costs below. A cost that is wrong does no harm: whoever Google calls too fast waits and asks again.
 */
import { TooMuch } from '../imap/words.ts';

export const LIMIT = 6000, MINUTE = 60_000;
/** What is left for a person while a mailbox fills, and what filling may use at once before it goes evenly. */
const KEPT = 300, START = 3000;
export const UNITS = {
  profile: 1, history: 2, list: 5, minimal: 20, raw: 60, modify: 5, batchModify: 50, trash: 20, untrash: 5, send: 100, drafts: 5, newDraft: 10, changeDraft: 15, dropDraft: 10, labels: 1, label: 1, changeLabel: 5, sendAs: 1, vacation: 1, changeVacation: 5,
} as const;
/** `person`: somebody waits for it. `news`: what has changed. `fill`: everything else. */
export type Rank = 'person' | 'news' | 'fill';
const ORDER: Rank[] = ['person', 'news', 'fill'];

/** Time, so that a test can let an hour pass in a second. */
export type Clock = { now(): number; after(ms: number, work: () => void): () => void };
export const clock: Clock = { now: Date.now, after(ms, work) { const timer = setTimeout(work, ms); return () => clearTimeout(timer); } };
export const pause = (time: Clock, ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
  if (signal.aborted) { fail(signal.reason as Error); return; }
  const stop = () => { end(); fail(signal.reason as Error); }, end = time.after(ms, () => { signal.removeEventListener('abort', stop); done(); });
  signal.addEventListener('abort', stop, { once: true });
});

const SECOND = 1000, DAY = 24 * 60 * MINUTE;
/** A pause for longer than this is waited for by whoever asked, not in here. */
export const PATIENCE = 20 * SECOND;
export const slow = (ms: number) => new TooMuch(Math.min(DAY, Math.max(SECOND, ms)), 'Google asks us to slow down.', 'Nothing to do. It goes on by itself.');

const IDLE = 30 * MINUTE;
type Waiting = { units: number; go(): void; no(error: Error): void };
export class Meter {
  /** All that is done for this mailbox goes by the same clock. */
  readonly time: Clock; readonly #rows: Record<Rank, Waiting[]> = { person: [], news: [], fill: [] };
  #spent: { at: number; units: number }[] = [];
  #until = 0; #sending = 0; #evenly = 0; #start = START; #last = 0; #lastUsed = 0; #holders = 0; #ring: (() => void) | null = null;
  constructor(time: Clock = clock) { this.time = time; this.#lastUsed = time.now(); }
  /** Marks this meter as retained by an open provider so idle eviction never splits shared accounting. */
  retain(): void { this.#holders++; this.#lastUsed = this.time.now(); }
  /** Releases one provider reference and marks last access time. */
  release(): void { this.#holders = Math.max(0, this.#holders - 1); this.#lastUsed = this.time.now(); }
  /** Marks this meter as recently accessed so idle eviction keeps it warm. */
  touch(now = this.time.now()): void { this.#lastUsed = now; }
  /** True when unheld, nothing is queued, no throttle or sending cooldown is active, spent entries expired, and idle > 30m. */
  idle(now = this.time.now()): boolean {
    if (this.#holders > 0 || this.#ring !== null || now - this.#lastUsed <= IDLE) return false;
    if (this.#rows.person.length || this.#rows.news.length || this.#rows.fill.length) return false;
    if (this.#until > now || this.#sending > now) return false;
    const last = this.#spent.at(-1);
    return !last || last.at + MINUTE <= now;
  }

  /** Waits until this much may be used. Whoever is asked for by a person goes before everything else. While Google wants a long pause nobody waits in here: whoever asks hears at once how long it still is. */
  turn(units: number, rank: Rank, signal: AbortSignal): Promise<void> {
    this.#lastUsed = this.time.now();
    return new Promise((done, fail) => {
      if (signal.aborted) { fail(signal.reason as Error); return; }
      const row = this.#rows[rank], one: Waiting = { units, go: () => { signal.removeEventListener('abort', stop); done(); }, no: (error) => { signal.removeEventListener('abort', stop); fail(error); } };
      const stop = () => { const at = row.indexOf(one); if (at >= 0) row.splice(at, 1); fail(signal.reason as Error); this.#look(); };
      signal.addEventListener('abort', stop, { once: true });
      row.push(one);
      this.#look();
    });
  }
  /** Google asked us to wait. Nobody goes before that is over, also whoever comes later. */
  hold(ms: number): void { const now = this.#now(); this.#lastUsed = now; this.#until = Math.max(this.#until, now + Math.min(DAY, ms)); this.#look(); }
  /** The same for sending alone: Google has a limit for that too, and everything else goes on. */
  holdSending(ms: number): void { const now = this.#now(); this.#lastUsed = now; this.#sending = Math.max(this.#sending, now + Math.min(DAY, ms)); }
  /** How long nothing may be asked, in whole milliseconds. */
  get rests(): number { return Math.ceil(Math.max(0, this.#until - this.#now())); }
  /** How long nothing may be sent, in milliseconds. */
  get noSending(): number { return Math.max(0, this.#sending - this.#now()); }

  /** A clock that was set back takes everything that is counted from it along: a pause stays as long as it was. */
  #now(): number {
    const now = this.time.now(), back = this.#last - now;
    if (back > 0) { for (const one of this.#spent) one.at -= back; this.#until -= back; this.#sending -= back; this.#evenly -= back; }
    return this.#last = now;
  }

  /** When this one may go. */
  #when({ units }: Waiting, rank: Rank, now: number): number {
    let at = Math.max(now, this.#until), over = this.#spent.reduce((sum, one) => sum + one.units, units) - (rank === 'fill' ? LIMIT - KEPT : LIMIT);
    for (const one of this.#spent) { if (over <= 0) break; over -= one.units; at = Math.max(at, one.at + MINUTE); }
    return rank === 'fill' && this.#start < units ? Math.max(at, this.#evenly) : at;
  }
  #look(): void {
    this.#ring?.(); this.#ring = null;
    for (;;) {
      const now = this.#now(), rest = this.#until - now;
      if (rest > PATIENCE) { for (const one of ORDER.flatMap((rank) => this.#rows[rank].splice(0))) one.no(slow(rest)); return; }
      const rank = ORDER.find((one) => this.#rows[one].length);
      if (!rank) return;
      while (this.#spent[0] && this.#spent[0].at + MINUTE <= now) this.#spent.shift();
      const first = this.#rows[rank][0]!, at = this.#when(first, rank, now);
      if (at > now) { this.#ring = this.time.after(at - now, () => { this.#ring = null; this.#look(); }); return; }
      this.#rows[rank].shift();
      this.#spent.push({ at: now, units: first.units });
      if (rank === 'fill') { if (this.#start >= first.units) this.#start -= first.units; else this.#evenly = Math.max(now, this.#evenly) + (first.units * MINUTE) / (LIMIT - KEPT); }
      first.go();
    }
  }
}
/** Two people here can have connected the same mailbox, and a new sign-in is tried while the old one still works. Google counts them together. */
export const meters = new Map<string, Meter>();
/** Drops meters that have been idle for over 30 minutes with no active work or cooldowns. */
export function evictIdleMeters(now?: number): number {
  let dropped = 0;
  for (const [key, meter] of meters) if (meter.idle(now ?? meter.time.now())) { meters.delete(key); dropped++; }
  return dropped;
}
export const meterOf = (email: string): Meter => {
  if (meters.size > 32) evictIdleMeters();
  const key = email.trim().toLowerCase();
  let one = meters.get(key);
  if (!one) meters.set(key, one = new Meter());
  else one.touch();
  return one;
};
