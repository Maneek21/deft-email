/**
 * The place from which somebody goes to Deft: for one more permission, or for a sign-in that a link to a thread began with.
 * What is kept of it holds ids and what the person typed. It belongs to the one way it was left by, so two tabs have two of them. It is gone as soon as it was looked at, and with a sign-out.
 */
import { goTo, show } from '../lib/actions.ts';
import { get, mail, set, type State } from '../lib/store.ts';
import type { EventDraft } from './drafts.ts';

/** The window that was open: a file of a message, an event that was being written, or the panel of Defty. */
export type Over = { is: 'file'; message: string; file: string } | { is: 'event'; kept: EventDraft } | { is: 'defty' };
/** Where somebody stands. `writing`: the draft in the editor. */
export type Spot = { where: State['where']; box: string | null; label: string | null; thread: string | null; writing: string | null; /** On a phone: the thread, and not the list. */ opened: boolean };
export type Place = Omit<Spot, 'opened'> & { person: string | null; over: Over | null; /** The name of the page that goes. Until it is back nobody else takes what was typed there (setup/forms.ts). */ page: string };

export function remember(url: string, over: Over | null, thread = get().current): void {
  const { where, box, label, writing } = get();
  let state: string | null = null;
  try { state = new URL(url).searchParams.get('state'); } catch { /* then nothing is found again */ }
  if (state) mail.keeper.leaveAt(state, Date.now(), { person: mail.me?.person.id ?? null, where, box, label, thread, over, writing, page: mail.name } satisfies Place);
}
/** Stands there again. A mailbox or a label can be gone since. */
export function backTo({ where, box, label, thread, writing, opened }: Spot): void {
  goTo(where, { box: box && mail.mailbox(box) ? box : null, label: label && mail.book.labels.has(label) ? label : null });
  if (thread) show(thread, opened);
  if (writing) whenHere(writing, thread);
}
/** Opens the editor again. The draft is on this device, or it comes with the first answers of the server. */
export function whenHere(id: string, thread: string | null): void {
  const open = () => { const one = mail.drafts.all.get(id); if (!one || get().current !== thread || get().writing) return Boolean(one); set({ writing: id, opened: true }); return true; };
  if (open()) return;
  const stop = mail.subscribe(() => { if (open()) end(); }), clock = setTimeout(() => end(), 10_000), end = () => { stop(); clearTimeout(clock); };
}
