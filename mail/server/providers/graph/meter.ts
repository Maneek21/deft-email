/**
 * What Microsoft lets one app do with one mailbox, and who goes first: 10,000 questions in ten minutes, four at the same time, and 150 MB up in five minutes
 * (https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits). Everything is counted before it leaves, for all sign-ins of this server to the same mailbox together.
 */
import { clock, type Clock, type Rank } from '../gmail/meter.ts';
import { TooMuch } from '../imap/words.ts';

export { pause, type Clock, type Rank } from '../gmail/meter.ts';
const SECOND = 1000, MINUTE = 60 * SECOND, DAY = 24 * 60 * MINUTE;
export const LIMIT = 10_000, WINDOW = 10 * MINUTE, AT_ONCE = 4, UPLOAD = 150_000_000, UPLOAD_WINDOW = 5 * MINUTE;
/** What is left for a person while a mailbox fills: so many questions, and one of the four places. */
const KEPT = 1000, FILLING = 3, /** So many of them filling uses as fast as it can. Then it goes slower the less is left, so that it never has to stand still until the first ones are forgotten. */ START = 3000, EVENLY = 2 * MINUTE, /** They are counted by the second, so the last of a second is waited for. */ SPAN = WINDOW + SECOND;
const ORDER: Rank[] = ['person', 'news', 'fill'];
/** A pause for longer than this is waited for by whoever asked, not in here. */
export const PATIENCE = 20 * SECOND;
export const slow = (ms: number) => new TooMuch(Math.min(DAY, Math.max(SECOND, ms)), 'Microsoft asks us to slow down.', 'Nothing to do. It goes on by itself.');

const IDLE = 30 * MINUTE;
type Waiting = { bytes: number; go(): void; no(error: Error): void };
export class Meter {
  /** All that is done for this mailbox goes by the same clock. */
  readonly time: Clock; readonly #rows: Record<Rank, Waiting[]> = { person: [], news: [], fill: [] };
  /** How many went in each second, and how many bytes. */
  #spent: { at: number; count: number; bytes: number }[] = [];
  #running = 0; #filling = 0; #until = 0; #filled = 0; #last = 0; #lastUsed = 0; #holders = 0; #ring: (() => void) | null = null;
  constructor(time: Clock = clock) { this.time = time; this.#lastUsed = time.now(); }
  /** Marks this meter as retained by an open provider so idle eviction never splits shared accounting. */
  retain(): void { this.#holders++; this.#lastUsed = this.time.now(); }
  /** Releases one provider reference and marks last access time. */
  release(): void { this.#holders = Math.max(0, this.#holders - 1); this.#lastUsed = this.time.now(); }
  /** Marks this meter as recently accessed so idle eviction keeps it warm. */
  touch(now = this.time.now()): void { this.#lastUsed = now; }
  /** True when unheld, nothing is queued or running, no throttle is active, spent entries expired, and idle > 30m. */
  idle(now = this.time.now()): boolean {
    if (this.#holders > 0 || this.#ring !== null || this.#running > 0 || now - this.#lastUsed <= IDLE) return false;
    if (this.#rows.person.length || this.#rows.news.length || this.#rows.fill.length) return false;
    if (this.#until > now) return false;
    const last = this.#spent.at(-1);
    return !last || last.at + SPAN <= now;
  }

  /** Waits for a place, and does the work in it. Whoever is asked for by a person goes before everything else. While Microsoft wants a long pause nobody waits in here: whoever asks hears at once how long it still is. */
  async turn<T>(rank: Rank, signal: AbortSignal, work: () => Promise<T>, bytes = 0): Promise<T> {
    this.#lastUsed = this.time.now();
    await new Promise<void>((done, fail) => {
      if (signal.aborted) { fail(signal.reason as Error); return; }
      const row = this.#rows[rank], one: Waiting = { bytes, go: () => { signal.removeEventListener('abort', stop); done(); }, no: (error) => { signal.removeEventListener('abort', stop); fail(error); } };
      const stop = () => { const at = row.indexOf(one); if (at >= 0) row.splice(at, 1); fail(signal.reason as Error); this.#look(); };
      signal.addEventListener('abort', stop, { once: true });
      row.push(one);
      this.#look();
    });
    try { return await work(); } finally { this.#running--; if (rank !== 'person') this.#filling--; this.#look(); }
  }
  /** Microsoft asked us to wait. Nobody goes before that is over, also whoever comes later. */
  hold(ms: number): void { const now = this.#now(); this.#lastUsed = now; this.#until = Math.max(this.#until, now + Math.min(DAY, ms)); this.#look(); }
  /** How long nothing may be asked, in whole milliseconds. */
  get rests(): number { return Math.ceil(Math.max(0, this.#until - this.#now())); }

  /** A clock that was set back takes everything that is counted from it along: a pause stays as long as it was. */
  #now(): number {
    const now = this.time.now(), back = this.#last - now;
    if (back > 0) { for (const one of this.#spent) one.at -= back; this.#until -= back; this.#filled -= back; }
    return this.#last = now;
  }
  /** When this one may go, as far as the numbers say. */
  #when({ bytes }: Waiting, rank: Rank, now: number): number {
    let at = Math.max(now, this.#until), over = this.#spent.reduce((sum, one) => sum + one.count, 1) - (rank === 'fill' ? LIMIT - KEPT : LIMIT);
    const left = 1 - over;
    for (const one of this.#spent) { if (over <= 0) break; over -= one.count; at = Math.max(at, one.at + SPAN); }
    if (rank === 'fill' && left > 0 && left < LIMIT - KEPT - START) at = Math.max(at, this.#filled + EVENLY / left);
    if (bytes) {
      const recent = this.#spent.filter((one) => one.bytes && one.at + UPLOAD_WINDOW > now);
      let more = recent.reduce((sum, one) => sum + one.bytes, bytes) - UPLOAD;
      for (const one of recent) { if (more <= 0) break; more -= one.bytes; at = Math.max(at, one.at + UPLOAD_WINDOW); }
    }
    return at;
  }
  #look(): void {
    this.#ring?.(); this.#ring = null;
    for (;;) {
      const now = this.#now(), rest = this.#until - now;
      if (rest > PATIENCE) { for (const one of ORDER.flatMap((rank) => this.#rows[rank].splice(0))) one.no(slow(rest)); return; }
      if (this.#running >= AT_ONCE) return;
      const rank = ORDER.find((one) => this.#rows[one].length && (one === 'person' || this.#filling < FILLING));
      if (!rank) return;
      while (this.#spent[0] && this.#spent[0].at + SPAN <= now) this.#spent.shift();
      const first = this.#rows[rank][0]!, at = this.#when(first, rank, now);
      // A file that must wait for minutes does not stand in the way of everything else. Nor does anybody wait in here for longer than filling ever has to: other mailboxes may be waiting for this one to come to its end.
      if (at - now > (first.bytes ? PATIENCE : EVENLY)) { this.#rows[rank].shift(); first.no(slow(at - now)); continue; }
      if (at > now) { this.#ring = this.time.after(at - now, () => { this.#ring = null; this.#look(); }); return; }
      this.#rows[rank].shift();
      const last = this.#spent.at(-1);
      if (last && now - last.at < SECOND) { last.count++; last.bytes += first.bytes; } else this.#spent.push({ at: now, count: 1, bytes: first.bytes });
      this.#running++; if (rank !== 'person') this.#filling++; if (rank === 'fill') this.#filled = now;
      first.go();
    }
  }
}
/** Two people here can have connected the same mailbox, and a new sign-in is tried while the old one still works. Microsoft counts them together. */
export const meters = new Map<string, Meter>();
/** Drops meters that have been idle for over 30 minutes with no active work or cooldowns. */
export function evictIdleMeters(now?: number): number {
  let dropped = 0;
  for (const [key, meter] of meters) if (meter.idle(now ?? meter.time.now())) { meters.delete(key); dropped++; }
  return dropped;
}
/** An address that is not known yet has a count of its own. */
export const meterOf = (email: string): Meter => {
  if (!email) return new Meter();
  if (meters.size > 32) evictIdleMeters();
  const key = email.trim().toLowerCase();
  let one = meters.get(key);
  if (!one) meters.set(key, one = new Meter());
  else one.touch();
  return one;
};
