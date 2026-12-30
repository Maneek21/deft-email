/** Whether Defty can be asked, and whose AI writes then. Deft says it to each person, and it is kept in memory alone. */
import type { Deps } from '../http.ts';

/** Whose AI writes for somebody, as Deft says it to them. `to` is Deft's mark for the exact place, and nobody can read an address out of it. */
export type Offer = { provider: string; to: string } | null;
type Known = { at: number; offer: Offer; asking: Promise<Offer> | null };
/** So long what Deft said counts, and Deft is not asked more often for one person. That there is nothing counts for seconds only: whoever has just turned it on comes back and looks for it. */
const FRESH = 60_000, NOTHING = 5000;
const known = new WeakMap<object, Map<string, Known>>();
/** What Deft said last, and asks it again when that is a minute ago, or `now`. Null: Defty is not there for this person. */
export function offerFor({ store, auth }: Pick<Deps, 'store' | 'auth'>, person: string, now = false): { last: Offer | undefined; offer: Promise<Offer> } {
  const all = known.get(store) ?? new Map<string, Known>(), had = all.get(person);
  known.set(store, all);
  if (had?.asking && !now) return { last: had.offer, offer: had.asking };
  if (had && !now && Math.abs(store.now() - had.at) < (had.offer ? FRESH : NOTHING)) return { last: had.offer, offer: Promise.resolve(had.offer) };
  const one: Known = { at: store.now(), offer: had?.offer ?? null, asking: null };
  one.asking = (auth.call(person, 'platform_context', {}) as Promise<{ defty_writing?: { provider?: unknown; to?: unknown } }>).then(({ defty_writing: said }) => {
    const provider = typeof said?.provider === 'string' ? said.provider.trim().slice(0, 200) : '', to = typeof said?.to === 'string' ? said.to.trim() : '';
    one.offer = provider.length >= 1 && to.length >= 1 && to.length <= 200 ? { provider, to } : null;
    return one.offer;
  }).catch(() => { one.at = store.now() - (one.offer === null ? 0 : FRESH - NOTHING); return one.offer; }).finally(() => { one.asking = null; });
  all.set(person, one);
  return { last: had?.offer, offer: one.asking };
}
