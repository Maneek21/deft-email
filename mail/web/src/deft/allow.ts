/**
 * Going to Deft and coming back to the same place: for one more permission, or for a sign-in that a link to a thread began with.
 * What is kept of the place holds ids and what the person typed. It belongs to the one way it was left by, so two tabs have two of them. It is gone as soon as it was looked at, and with a sign-out.
 */
import type { Making } from '../data/waiting.ts';
import { ask, goTo, show } from '../lib/actions.ts';
import { framed, get, mail, set, toast, type State } from '../lib/store.ts';
import { toField } from '../lib/time.ts';
import type { EventDraft } from './drafts.ts';

export type Need = 'files' | 'events';
/** One sentence, at the moment it is needed. */
export const WHY: Record<Need, string> = {
  files: 'To save files, Email needs one more permission from Deft, and it uses it only when you press Save.',
  events: 'To put events in your calendar, Email needs one more permission from Deft, and it uses it only when you press Save.',
};
/** The window that was open: a file of a message, or an event that was being written. */
type Over = { is: 'file'; message: string; file: string } | { is: 'event'; kept: EventDraft };
type Place = { person: string | null; where: State['where']; box: string | null; label: string | null; thread: string | null; over: Over | null; /** The draft in the editor. */ writing: string | null };

export function remember(url: string, over: Over | null, thread = get().current): void {
  const { where, box, label, writing } = get();
  let state: string | null = null;
  try { state = new URL(url).searchParams.get('state'); } catch { /* then nothing is found again */ }
  if (state) mail.keeper.leaveAt(state, Date.now(), { person: mail.me?.person.id ?? null, where, box, label, thread, over, writing } satisfies Place);
}
/** Asks Deft for the permission. Deft shows its own page and sends the person back. `thread`: where it is needed, whatever is open by now. */
export async function allow(need: Need, over: Over | null, thread: string): Promise<void> {
  const url = await ask(mail.signIn('page', need));
  if (!url) return;
  remember(url, over, thread);
  window.open(url, framed ? '_blank' : '_self');
}
/** Deft took the permission back, or never gave it, and said so after the press: the wish goes along as it was. */
export function allowFor(need: Need, { name, in: wish }: Making, thread: string): void {
  void allow(need, name === 'keepFile' ? { is: 'file', message: wish.message, file: wish.file }
    : name === 'makeEvent' ? { is: 'event', kept: { key: wish.key, title: wish.title, start: toField(wish.start), end: toField(wish.end), place: wish.place } } : null, thread);
}

/** The first thing after coming in. `state` is the one Deft sent back: only the place that was left with it is opened. */
export function comeBack(state: string | null, problem: { text: string; fix: string | null } | null): void {
  const place = state === null ? null : mail.keeper.backAt<Place>(state, Date.now()), told = problem ? { told: `${problem.text} ${problem.fix ?? ''}`.trim() } : {};
  // In the window that is opened again, not over its buttons. Without that window it is said all the same.
  const say = () => { if (problem) toast(problem.text, { fix: problem.fix }); };
  if (!place || (place.person !== null && place.person !== mail.me?.person.id)) return say();
  const { thread, over, writing } = place;
  if (place.person !== null) goTo(place.where, { box: place.box, label: place.label });
  if (thread) show(thread, true);
  if (writing) whenHere(writing, thread);
  if (!thread || !over) return say();
  if (over.is === 'event') { set({ overlay: { kind: 'event', id: thread, kept: over.kept, ...told } }); return; }
  void mail.open(thread).then(() => {
    const message = mail.threads.get(thread)?.messages.find((one) => one.id === over.message), files = message?.files.filter((one) => !one.inline || one.id === over.file) ?? [], at = files.findIndex((one) => one.id === over.file);
    if (message && at >= 0 && get().current === thread) set({ overlay: { kind: 'files', files, at, message: message.id, thread, ...told } }); else say();
  });
}
/** Opens the editor again. The draft is on this device, or it comes with the first answers of the server. */
function whenHere(id: string, thread: string | null): void {
  const open = () => { const one = mail.drafts.all.get(id); if (!one || get().current !== thread || get().writing) return Boolean(one); set({ writing: id, opened: true }); return true; };
  if (open()) return;
  const stop = mail.subscribe(() => { if (open()) end(); }), clock = setTimeout(() => end(), 10_000), end = () => { stop(); clearTimeout(clock); };
}

/** What Deft offers, as it is now: a new project, a permission that was given or taken back. The cards show what is known and are brought up to date. */
export async function askPlaces(): Promise<void> {
  const mine = mail.kept()?.session;
  try { const places = await mail.call('places'); if (mine && mail.kept()?.session === mine) { mail.deft = places; mail.changed(); } } catch { /* what is known stays */ }
}
