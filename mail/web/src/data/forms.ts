/**
 * What stood in forms when a sign-in ran out. It lies in the copy of the one who typed it (copy.ts): locked with their drafts, for nobody else to see, and gone when that copy is thrown away.
 * It can be words of a mail, so it lies nowhere else.
 */
import { answer, type Copy, type Store } from './copy.ts';

/** `tab`: the page that sees to it. `open`: those that stand in a form there by now, and are counted there with whatever else is typed. */
export type Left<T = unknown> = { id: string; tab: string; at: number; forms: Record<string, T>; open?: string[] };
const all = async <L extends Left>(store: (name: Store) => IDBObjectStore) => (await answer(store('about').get('forms')) as L[] | undefined) ?? [];
const put = (store: (name: Store) => IDBObjectStore, now: Left[]) => { if (now.length) store('about').put(now, 'forms'); else store('about').delete('forms'); };

/** What this page leaves, each in place of what it left before under the same name. `press`: the waiting thing that goes back into its form, in the same step. False: this browser does not keep it. */
export const leaveForms = async (c: Copy, left: Left[], press?: number): Promise<boolean> => await c.words(['about', 'waiting'], async (store) => {
  put(store, [...(await all(store)).filter((one) => !left.some(({ id }) => id === one.id)), ...left]);
  if (press !== undefined) store('waiting').delete(press);
  return true;
}) ?? false;
/** What this page brings back next: its own first, then what a page has left that is gone. `was`: its name before it was loaded anew. Another page never gets the same. */
export const takeForms = async <L extends Left>(c: Copy, tab: string, was: string | null, gone: (one: L) => boolean): Promise<{ next: L | null; own: boolean }> => await c.words(['about'], async (store) => {
  const now = (await all<L>(store)).map((one) => (one.tab === was ? { ...one, tab } : one)), i = now.findIndex((one) => one.tab === tab), at = i >= 0 ? i : now.findIndex(gone);
  if (at < 0) return { next: null, own: false };
  const next = now[at] = { ...now[at]!, tab, open: [] };
  put(store, now);
  return { next, own: i >= 0 };
}) ?? { next: null, own: false };
/** These stand in their forms now, and are as good as typed there. `now`: what was typed since in one that has lost its form. */
export const openForms = (c: Copy, id: string, open: string[], now: Record<string, unknown> = {}) => c.words(['about'], async (store) => put(store, (await all(store)).map((one) => (one.id === id ? { ...one, open, forms: { ...one.forms, ...now } } : one))));
/** Saved, thrown away or closed. */
export const dropForms = (c: Copy, id: string, names: string[]) => c.in(['about'], 'readwrite', async (store) => put(store, (await all(store)).flatMap((one) => {
  if (one.id !== id) return [one];
  const forms = Object.fromEntries(Object.entries(one.forms).filter(([name]) => !names.includes(name)));
  return Object.keys(forms).length ? [{ ...one, forms }] : [];
})));
/** How many lie here that stand in no form. `tabs`: the pages that are open. */
export const lyingForms = async (c: Copy, tabs: ReadonlySet<string> | null): Promise<number> => (await c.in(['about'], 'readonly', all) ?? []).reduce((n, { tab, forms, open }) => n + Object.keys(forms).filter((name) => !(tabs?.has(tab) && open?.includes(name))).length, 0);
