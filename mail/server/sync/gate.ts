/**
 * Few mailboxes do heavy work at the same time: fetching, reading and storing mail takes memory, so fifty mailboxes must not do it all at once.
 * A turn is one page. After it the next one in the row gets its turn, so all of them move on. The first screen of a mailbox has a door of its own and never waits for the rest of another.
 */
const AT_ONCE = 3;

class Door {
  #free = AT_ONCE;
  readonly #row: (() => void)[] = [];
  /** Waits for a turn. What comes back ends it. */
  async turn(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    if (this.#free > 0) this.#free--;
    else await new Promise<void>((done, fail) => {
      const go = () => { signal.removeEventListener('abort', stop); done(); }, stop = () => { this.#row.splice(this.#row.indexOf(go), 1); fail(signal.reason as Error); };
      this.#row.push(go);
      signal.addEventListener('abort', stop, { once: true });
    });
    let over = false;
    // Whoever is next takes the place that is left.
    return () => { if (over) return; over = true; const next = this.#row.shift(); if (next) next(); else this.#free++; };
  }
}
const doors = new WeakMap<object, { first: Door; rest: Door }>();
export function door(store: object, first = false): Door {
  let both = doors.get(store);
  if (!both) doors.set(store, both = { first: new Door(), rest: new Door() });
  return first ? both.first : both.rest;
}
