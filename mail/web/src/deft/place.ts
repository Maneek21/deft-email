/**
 * The place from which somebody goes to Deft: for one more permission, or for a sign-in that a link to a thread began with.
 * What is kept of it holds ids and what the person typed. It belongs to the one way it was left by, so two tabs have two of them. It is gone as soon as it was looked at, and with a sign-out.
 */
import { get, mail, type State } from '../lib/store.ts';
import type { EventDraft } from './drafts.ts';

/** The window that was open: a file of a message, an event that was being written, or the panel of Defty with the words in its field. */
export type Over = { is: 'file'; message: string; file: string } | { is: 'event'; kept: EventDraft } | { is: 'defty'; text: string };
export type Place = { person: string | null; where: State['where']; box: string | null; label: string | null; thread: string | null; over: Over | null; /** The draft in the editor. */ writing: string | null };

export function remember(url: string, over: Over | null, thread = get().current): void {
  const { where, box, label, writing } = get();
  let state: string | null = null;
  try { state = new URL(url).searchParams.get('state'); } catch { /* then nothing is found again */ }
  if (state) mail.keeper.leaveAt(state, Date.now(), { person: mail.me?.person.id ?? null, where, box, label, thread, over, writing } satisfies Place);
}
