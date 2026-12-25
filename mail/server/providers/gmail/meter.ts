/**
 * What Google lets one person use in a minute, and who goes first. Every call is counted before it leaves, for all sign-ins of this server to the same mailbox together.
 * Seen on 2026-12-25 in what a web search showed of https://developers.google.com/workspace/gmail/api/reference/quota: 6,000 units a minute for each person and project (projects that used the API before
 * May 2026 keep more), and the costs below. For renaming a label and deleting a draft nothing was shown: the numbers are those of the page before May 2026.
 */

export const LIMIT = 6000, MINUTE = 60_000;
/** What is left for a person while a mailbox fills, and what filling may use at once before it goes evenly. */
const KEPT = 300, START = 3000;
export const UNITS = {
  profile: 1, history: 2, list: 5, minimal: 20, raw: 60, modify: 5, batchModify: 50, trash: 20, untrash: 5, send: 100, drafts: 5, newDraft: 10, changeDraft: 15, dropDraft: 10, labels: 1, label: 1, changeLabel: 5, sendAs: 1,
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

type Waiting = { units: number; go(): void };
export class Meter {
  /** All that is done for this mailbox goes by the same clock. */
  readonly time: Clock; readonly #rows: Record<Rank, Waiting[]> = { person: [], news: [], fill: [] };
  #spent: { at: number; units: number }[] = [];
  #until = 0; #evenly = 0; #start = START; #ring: (() => void) | null = null;
  constructor(time: Clock = clock) { this.time = time; }

  /** Waits until this much may be used. Whoever is asked for by a person goes before everything else. */
  turn(units: number, rank: Rank, signal: AbortSignal): Promise<void> {
    return new Promise((done, fail) => {
      if (signal.aborted) { fail(signal.reason as Error); return; }
      const row = this.#rows[rank], one: Waiting = { units, go: () => { signal.removeEventListener('abort', stop); done(); } };
      const stop = () => { const at = row.indexOf(one); if (at >= 0) row.splice(at, 1); fail(signal.reason as Error); this.#look(); };
      signal.addEventListener('abort', stop, { once: true });
      row.push(one);
      this.#look();
    });
  }
  /** Google asked us to wait. Nobody goes before that is over. */
  hold(ms: number): void { this.#until = Math.max(this.#until, this.time.now() + ms); this.#look(); }

  /** When this one may go. */
  #when({ units }: Waiting, rank: Rank, now: number): number {
    let at = Math.max(now, this.#until), over = this.#spent.reduce((sum, one) => sum + one.units, units) - (rank === 'fill' ? LIMIT - KEPT : LIMIT);
    for (const one of this.#spent) { if (over <= 0) break; over -= one.units; at = Math.max(at, one.at + MINUTE); }
    return rank === 'fill' && this.#start < units ? Math.max(at, this.#evenly) : at;
  }
  #look(): void {
    this.#ring?.(); this.#ring = null;
    for (;;) {
      const now = this.time.now(), rank = ORDER.find((one) => this.#rows[one].length);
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
export const meterOf = (email: string): Meter => { const key = email.trim().toLowerCase(); let one = meters.get(key); if (!one) meters.set(key, one = new Meter()); return one; };
