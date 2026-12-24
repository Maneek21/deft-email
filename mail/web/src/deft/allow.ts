/**
 * Going to Deft and coming back to the same place: for one more permission, or for a sign-in that a link to a thread began with.
 * What is kept of the place stays in this tab, holds ids and what the person typed, and is gone as soon as it was looked at.
 */
import { ask, goTo, show } from '../lib/actions.ts';
import { framed, get, mail, set, toast, type State } from '../lib/store.ts';
import type { EventDraft } from './drafts.ts';

export type Need = 'files' | 'events';
/** One sentence, at the moment it is needed. */
export const WHY: Record<Need, string> = {
  files: 'To save files, Email needs one more permission from Deft, and it uses it only when you press Save.',
  events: 'To put events in your calendar, Email needs one more permission from Deft, and it uses it only when you press Save.',
};
/** The window that was open: a file of a message, or an event that was being written. */
type Over = { is: 'file'; message: string; file: string } | { is: 'event'; kept: EventDraft };
type Place = { state: string | null; person: string | null; where: State['where']; box: string | null; label: string | null; thread: string | null; over: Over | null };
const KEY = 'deft-email:place';

export function remember(url: string, over: Over | null, thread = get().current): void {
  const { where, box, label } = get();
  let state: string | null = null;
  try { state = new URL(url).searchParams.get('state'); } catch { /* then nothing is found again */ }
  try { sessionStorage.setItem(KEY, JSON.stringify({ state, person: mail.me?.person.id ?? null, where, box, label, thread, over } satisfies Place)); } catch { /* this browser keeps nothing: the inbox it is */ }
}
/** Asks Deft for the permission. Deft shows its own page and sends the person back. */
export async function allow(need: Need, over: Over | null = null): Promise<void> {
  const url = await ask(mail.signIn('page', need));
  if (!url) return;
  remember(url, over);
  window.open(url, framed ? '_blank' : '_self');
}

/** The first thing after coming in. `state` is the one Deft sent back: only the place that was left with it is opened. */
export function comeBack(state: string | null, problem: { text: string; fix: string | null } | null): void {
  let place: Place | null = null;
  try { place = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Place | null; sessionStorage.removeItem(KEY); } catch { /* nothing was kept */ }
  const said = problem ? { told: `${problem.text} ${problem.fix ?? ''}`.trim() } : {}, mine = place !== null && state !== null && place.state === state && (place.person === null || place.person === mail.me?.person.id);
  // In the window that is opened again, not over its buttons.
  if (problem && !(mine && place?.over)) toast(problem.text, { fix: problem.fix });
  if (!mine || !place) return;
  const { thread, over } = place;
  if (place.person !== null) goTo(place.where, { box: place.box, label: place.label });
  if (!thread) return;
  show(thread, true);
  if (over?.is === 'event') set({ overlay: { kind: 'event', id: thread, kept: over.kept, ...said } });
  if (over?.is === 'file') void mail.open(thread).then(() => {
    const message = mail.threads.get(thread)?.messages.find((one) => one.id === over.message), files = message?.files.filter((one) => !one.inline || one.id === over.file) ?? [], at = files.findIndex((one) => one.id === over.file);
    if (message && at >= 0 && get().current === thread) set({ overlay: { kind: 'files', files, at, message: message.id, thread, ...said } });
  });
}

/** What Deft offers, as it is now: a new project, a permission that was given or taken back. The cards show what is known and are brought up to date. */
export async function askPlaces(): Promise<void> {
  const mine = mail.kept()?.session;
  try { const places = await mail.call('places'); if (mine && mail.kept()?.session === mine) { mail.deft = places; mail.changed(); } } catch { /* what is known stays */ }
}
