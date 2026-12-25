/** The people somebody writes with, for the field where a name is typed. Only from mail that went between persons: `core_people` counts neither lists nor machines nor spam. */
import type { Deps } from '../http.ts';
import { fileOf } from '../sync/file.ts';
import { mended } from '../sync/index.ts';
import { ownOf } from '../threads/sort.ts';
import { fold } from './words.ts';

export type Suggestion = { name: string; email: string; count: number };
const DAY = 86_400_000;

export function people(deps: Pick<Deps, 'store' | 'inside' | 'log'>, mailboxes: string[], typed: string, limit: number): Suggestion[] {
  const wanted = fold(typed.trim()).replace(/^["'<]+/, ''), word = new RegExp(`[^\\p{L}\\p{N}]${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'), now = deps.store.now(), found = new Map<string, Suggestion & { score: number; at: number }>();
  // One mailbox whose file is damaged does not stop the others.
  for (const mailbox of mailboxes) try {
    const own = ownOf(deps, mailbox);
    for (const row of fileOf(deps, mailbox).db.prepare('SELECT c.email, coalesce(a.name, \'\') AS name, c.wrote, c.got, c.last_at AS at FROM core_people c LEFT JOIN addresses a ON a.email = c.email WHERE c.wrote + c.got > 0').iterate() as Iterable<{ email: string; name: string; wrote: number; got: number; at: number }>) {
      const place = where(wanted, word, fold(row.name), row.email);
      if (place === 0 || own.has(row.email)) continue;
      // Whom one has written to oneself is whom one writes to again. What is long ago counts less.
      const score = place * (row.wrote * 3 + row.got) / (1 + Math.max(0, now - row.at) / (120 * DAY)), old = found.get(row.email);
      if (!old) { found.set(row.email, { name: row.name, email: row.email, count: row.wrote + row.got, score, at: row.at }); continue; }
      old.count += row.wrote + row.got; old.score += score;
      if (row.name && (!old.name || row.at > old.at)) old.name = row.name;
      old.at = Math.max(old.at, row.at);
    }
  } catch (error) { mended(deps, mailbox, error, () => {}); }
  return [...found.values()].sort((a, b) => b.score - a.score || b.at - a.at || (a.email < b.email ? -1 : 1)).slice(0, limit).map(({ name, email, count }) => ({ name, email, count }));
}
/** How well it fits: the beginning of the name or the address, the beginning of another word in them, or not at all. */
function where(typed: string, word: RegExp, name: string, email: string): number {
  if (!typed) return 1;
  if (name.startsWith(typed) || email.startsWith(typed)) return 4;
  return [name, email].some((text) => word.test(text)) || `${name} <${email}>`.startsWith(typed) ? 2 : 0;
}
