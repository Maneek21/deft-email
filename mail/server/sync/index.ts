/** Keeps the mailbox files like the mailboxes at the providers: one keeper for each mailbox, for as long as its person is let in. */
import type { Deps } from '../http.ts';
import { keep, type Keeper } from './keep.ts';

export { wish, type Wish } from './wishes.ts';

/** Begins the work in the background. What it returns ends it. */
export function start(deps: Deps): () => Promise<void> {
  const { inside, store } = deps, keepers = new Map<string, Keeper>(), ending = new Set<Promise<void>>();
  const end = (mailbox: string) => { const one = keepers.get(mailbox); keepers.delete(mailbox); if (one) { const over = one.stop().finally(() => ending.delete(over)); ending.add(over); return over; } return Promise.resolve(); };
  // A mailbox that was connected again gets a new line with the new sign-in.
  const begin = async (mailbox: string) => { await end(mailbox); await deps.providers.close(mailbox); if (!deps.stopping.aborted && !keepers.has(mailbox) && store.mailbox(mailbox)) keepers.set(mailbox, keep(deps, mailbox)); };
  const of = (person: string) => store.mailboxesOf(person).map((one) => one.id);

  const heard = {
    mailbox: (mailbox: string) => void begin(mailbox),
    'mailbox-gone': (mailbox: string) => void end(mailbox),
    allowed: (person: string) => { for (const mailbox of of(person)) if (keepers.has(mailbox)) keepers.get(mailbox)!.wake(); else void begin(mailbox); },
    stopped: (person: string) => { for (const mailbox of of(person)) void end(mailbox).then(() => deps.providers.close(mailbox)); },
    check: (mailbox: string) => keepers.get(mailbox)?.wake(true),
    wishes: (mailbox: string) => keepers.get(mailbox)?.wake(),
  };
  for (const [name, one] of Object.entries(heard)) inside.on(name as 'check', one);
  for (const mailbox of store.db.prepare("SELECT m.id FROM mailboxes m JOIN people p ON p.id = m.person WHERE p.standing = 'in' ORDER BY m.made_at").pluck().all() as string[]) void begin(mailbox);
  return async () => {
    for (const [name, one] of Object.entries(heard)) inside.off(name as 'check', one);
    await Promise.all([...keepers.keys()].map(end));
    await Promise.all(ending);
  };
}
