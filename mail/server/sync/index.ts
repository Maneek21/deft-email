/** Keeps the mailbox files like the mailboxes at the providers: one keeper for each mailbox, for as long as its person is let in. */
import type { Deps } from '../http.ts';
import { REMEMBERED } from '../rules/kept.ts';
import { isDamaged, isSick } from './file.ts';
import { keep, type Keeper, type Search } from './keep.ts';

export { wish, type Wish } from './wishes.ts';

const DAY = 86_400_000;
/** An old press cannot be taken back any more, and no page brings it again after so long. */
const KEPT = 30 * DAY;
const everyKeeper = new WeakMap<object, Map<string, Keeper>>(), everyEnd = new WeakMap<object, (mailbox: string) => Promise<void>>();

/** Begins the work in the background. What it returns ends it. */
export function start(deps: Deps): () => Promise<void> {
  const { inside, store } = deps, keepers = new Map<string, Keeper>(), ending = new Set<Promise<void>>();
  everyKeeper.set(store, keepers); everyEnd.set(store, (mailbox) => end(mailbox));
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
    check: (mailbox: string, asked?: boolean) => keepers.get(mailbox)?.wake(true, asked),
    wishes: (mailbox: string) => keepers.get(mailbox)?.wake(),
  };
  const tidy = () => { store.db.prepare("DELETE FROM actions WHERE at < iif(what ->> 'do' IN ('rule', 'put-back'), ?, ?) AND NOT EXISTS (SELECT 1 FROM wishes WHERE action = actions.id)").run(store.now() - REMEMBERED - DAY, store.now() - KEPT); }, tidying = setInterval(tidy, DAY);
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

/** So long a keeper that does not end at once is waited for. What it still brings is not written any more once the way in has changed. */
const ENDS = 5000;
/** Ends the work for one mailbox, before its sign-in changes. `inside.emit('mailbox', id)` begins it again, with the sign-in as it is then. */
export async function quiet({ store }: Pick<Deps, 'store'>, mailbox: string): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([everyEnd.get(store)?.(mailbox), new Promise((done) => { timer = setTimeout(done, ENDS); })]);
  clearTimeout(timer);
}

/** Asks the provider for mail that is not here yet, while a mailbox still fills. `no`: there is nobody to ask, or nothing is missing. `broke`: it could not be asked. */
export function askProvider({ store }: Pick<Deps, 'store'>, mailbox: string, query: string): Search | 'no' {
  const row = store.mailbox(mailbox), keeper = everyKeeper.get(store)?.get(mailbox);
  return row && keeper && row.can.searchAll && row.health.state === 'filling' ? keeper.find(query) : 'no';
}

/** For whoever reads a mailbox file: when it is damaged it is thrown away and filled again, and the person is told so instead of "something went wrong". */
export function mended<T>(deps: Pick<Deps, 'store' | 'inside' | 'log'>, mailbox: string, error: unknown, otherwise: () => T): T {
  if (!isDamaged(error) || !isSick(deps.store, mailbox, error)) throw error;
  deps.log('The file of one mailbox was damaged. It was thrown away and is filled again.');
  deps.store.emptyMailbox(mailbox);
  // One that is signed out fills again when its person has signed in.
  if (deps.store.mailbox(mailbox)?.health.state !== 'signed-out') deps.store.changeMailbox(mailbox, { health: { state: 'filling', done: 0, total: null } });
  deps.inside.emit('mailbox', mailbox);
  return otherwise();
}
