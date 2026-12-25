/** Keeps the mailbox files like the mailboxes at the providers: one keeper for each mailbox, for as long as its person is let in. */
import type { Deps } from '../http.ts';
import { isDamaged, isSick } from './file.ts';
import { keep, type Keeper, type Search } from './keep.ts';

export { wish, type Wish } from './wishes.ts';

const DAY = 86_400_000;
/** An old press cannot be taken back any more, and no page brings it again after so long. */
const KEPT = 30 * DAY;
const everyKeeper = new WeakMap<object, Map<string, Keeper>>();

/** Begins the work in the background. What it returns ends it. */
export function start(deps: Deps): () => Promise<void> {
  const { inside, store } = deps, keepers = new Map<string, Keeper>(), ending = new Set<Promise<void>>();
  everyKeeper.set(store, keepers);
  const end = (mailbox: string) => { const one = keepers.get(mailbox); keepers.delete(mailbox); if (one) { const over = one.stop().finally(() => ending.delete(over)); ending.add(over); return over; } return Promise.resolve(); };
  // A mailbox that was connected again gets a new line with the new sign-in.
  const begin = async (mailbox: string) => { await end(mailbox); await deps.providers.close(mailbox); if (!deps.stopping.aborted && !keepers.has(mailbox) && store.mailbox(mailbox)) keepers.set(mailbox, keep(deps, mailbox)); };
  const of = (person: string) => store.mailboxesOf(person).map((one) => one.id);
  /** A fault of one mailbox stays with it. */
  const alone = (work: Promise<unknown>) => void work.catch((error: unknown) => deps.log(`sync: one mailbox could not be begun or ended: ${(error as { code?: string })?.code ?? (error as Error)?.name}`));
  const quit = (mailbox: string) => alone(end(mailbox).then(() => deps.providers.close(mailbox)));

  const heard = {
    mailbox: (mailbox: string) => alone(begin(mailbox)),
    'mailbox-gone': quit,
    allowed: (person: string) => { for (const mailbox of of(person)) if (keepers.has(mailbox)) keepers.get(mailbox)!.wake(); else alone(begin(mailbox)); },
    stopped: (person: string) => { for (const mailbox of of(person)) quit(mailbox); },
    check: (mailbox: string) => keepers.get(mailbox)?.wake(true),
    wishes: (mailbox: string) => keepers.get(mailbox)?.wake(),
  };
  const tidy = () => { store.db.prepare('DELETE FROM actions WHERE at < ? AND NOT EXISTS (SELECT 1 FROM wishes WHERE action = actions.id)').run(store.now() - KEPT); }, tidying = setInterval(tidy, DAY);
  tidy();
  for (const [name, one] of Object.entries(heard)) inside.on(name as 'check', one);
  for (const mailbox of store.db.prepare("SELECT m.id FROM mailboxes m JOIN people p ON p.id = m.person WHERE p.standing = 'in' ORDER BY m.made_at").pluck().all() as string[]) alone(begin(mailbox));
  return async () => {
    clearInterval(tidying);
    for (const [name, one] of Object.entries(heard)) inside.off(name as 'check', one);
    await Promise.all([...keepers.keys()].map(end));
    await Promise.all(ending);
  };
}

/** Asks the provider for mail that is not here yet, while a mailbox still fills. `no`: there is nobody to ask, or nothing is missing. `broke`: it could not be asked. */
export function askProvider({ store }: Pick<Deps, 'store'>, mailbox: string, query: string): Search | 'no' {
  const row = store.mailbox(mailbox), keeper = everyKeeper.get(store)?.get(mailbox);
  return row && keeper && row.can.searchAll && row.health.state === 'filling' ? keeper.find(query) : 'no';
}

/** Says on the pages of a mailbox what was given up, and why. */
export const sayRefused = ({ store }: Pick<Deps, 'store'>, mailbox: string, told: Parameters<Keeper['say']>[0]): void => { if (told.refused.length) everyKeeper.get(store)?.get(mailbox)?.say(told); };

/** For whoever reads a mailbox file: when it is damaged it is thrown away and filled again, and the person is told so instead of "something went wrong". */
export function mended<T>(deps: Pick<Deps, 'store' | 'inside' | 'log'>, mailbox: string, error: unknown, otherwise: () => T): T {
  if (!isDamaged(error) || !isSick(deps.store, mailbox, error)) throw error;
  deps.log('The file of one mailbox was damaged. It was thrown away and is filled again.');
  deps.store.emptyMailbox(mailbox);
  deps.store.changeMailbox(mailbox, { health: { state: 'filling', done: 0, total: null } });
  deps.inside.emit('mailbox', mailbox);
  return otherwise();
}
