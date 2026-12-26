/**
 * Some servers do not say no when they cannot read a message: they cut the line (Dovecot does). Then only what was asked for tells which message it was.
 * What was asked for together when a line broke is asked for in smaller groups on the next one. A message that broke the line twice when it was asked for alone counts as one that cannot be given.
 * What comes after all is forgotten here. Kept only in memory, for one mailbox.
 */
import type { ImapFlow } from 'imapflow';

export class Suspects {
  /** `group`: how many were asked for together when the line broke. `alone`: how often it broke with this one only. */
  readonly #of = new Map<string, { group: number; alone: number }>();
  readonly #asked = new WeakMap<ImapFlow, Set<string>>();

  asking(line: ImapFlow, keys: string[]): void { this.#asked.set(line, new Set(keys)); }
  answered(line: ImapFlow): void { this.#asked.delete(line); }
  came(line: ImapFlow, key: string): void { this.#asked.get(line)?.delete(key); this.#of.delete(key); }
  /** The line broke. It was one of those that had not come. True when there are any, so that the next try is another one. */
  broke(line: ImapFlow): boolean {
    const keys = this.#asked.get(line) ?? new Set();
    this.answered(line);
    for (const key of keys) this.#of.set(key, { group: keys.size, alone: (this.#of.get(key)?.alone ?? 0) + Number(keys.size === 1) });
    return keys.size > 0;
  }
  /** How many may be asked for together with this one. */
  group(key: string): number { const { group = Infinity } = this.#of.get(key) ?? {}; return Math.max(1, Math.floor(group / 10)); }
  hopeless(key: string): boolean { return (this.#of.get(key)?.alone ?? 0) >= 2; }
  /** Forgets everything, or what ends like this. */
  forget(end = ''): void { for (const key of [...this.#of.keys()]) if (key.endsWith(end)) this.#of.delete(key); }
}
const all = new WeakMap<ImapFlow, Suspects>();
export const suspectsOf = (line: ImapFlow): Suspects => all.get(line) ?? all.set(line, new Suspects()).get(line)!;
export const share = (line: ImapFlow, suspects: Suspects): void => { all.set(line, suspects); };
