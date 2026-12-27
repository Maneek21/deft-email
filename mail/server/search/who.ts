/** Who has a thread, for `with:` in a search. Nobody learns by it of a colleague whom Deft does not show them, or of a thread that they may not read. */
import type { Who } from '../auth/access.ts';
import type { Deps } from '../http.ts';
import { shownTo } from '../store/lists.ts';
import { tokens } from './words.ts';

/** The threads that somebody called like that has. `nobody` gives a look at each thread in place of a list. Null: that says nothing in a mailbox that is not shared, whichever way it is asked. */
export type Has = (name: string) => Set<string> | { has(thread: string): boolean } | null;
const isNobody = (name: string): boolean => name.trim().toLowerCase() === 'nobody';
export function hadIn(deps: Pick<Deps, 'store'>, who: Who, mailbox: string): Has {
  const { store } = deps, shown = shownTo(deps, who.person);
  if (!store.mailbox(mailbox)?.shared) return (name) => (isNobody(name) ? null : new Set());
  const all = store.db.prepare('SELECT o.thread, p.id AS mine, p.person, p.name, p.email FROM owners o JOIN people p ON p.id = o.person WHERE o.mailbox = ?').all(mailbox) as { thread: string; mine: string; person: string; name: string; email: string }[];
  const begins = (text: string, words: string) => ` ${tokens(text).join(' ')}`.includes(` ${words}`);
  return (name) => {
    const low = name.trim().toLowerCase(), words = tokens(name).join(' ');
    if (isNobody(name)) { const had = new Set(all.map((one) => one.thread)); return { has: (thread) => !had.has(thread) }; }
    return new Set(all.filter((one) => (low === 'me' ? one.mine === who.person.id : (!shown || shown.has(one.person)) && (begins(one.name, words) || low === one.email.toLowerCase()))).map((one) => one.thread));
  };
}
