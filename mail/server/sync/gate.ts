/**
 * Few mailboxes do heavy work at the same time: fetching, reading and storing mail takes memory, so fifty mailboxes must not do it all at once.
 * A turn is one page. After it the next one in the row gets its turn, so all of them move on. There are three doors, so that nobody waits behind something longer:
 * `first` for the first screen of a mailbox and for what somebody looks for, `look` for new mail, `rest` for everything that is older.
 */
const AT_ONCE = { first: 3, look: 10, rest: 3 };
export type Which = keyof typeof AT_ONCE;

class Door {
  #free: number;
  constructor(places: number) { this.#free = places; }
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
const doors = new WeakMap<object, Record<Which, Door>>();
export function door(store: object, which: Which): Door {
  let all = doors.get(store);
  if (!all) doors.set(store, all = { first: new Door(AT_ONCE.first), look: new Door(AT_ONCE.look), rest: new Door(AT_ONCE.rest) });
  return all[which];
}
