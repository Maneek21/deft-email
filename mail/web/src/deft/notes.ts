/** The notes beside a thread: those that are saved, and those of this person that wait. */
import type { Note } from '../../../shared/types.ts';
import { nameOf } from '../data/copy.ts';
import type { Mail } from '../data/mail.ts';

/** The notes of a thread. Before their list is here, and when it did not come: those that have come in since, also the one that was just saved. */
export const notesOf = ({ notes, came }: Pick<Mail, 'notes' | 'came'>, id: string): Note[] => notes.get(id) ?? [...new Map(came.flatMap(({ note }) => (note?.thread === id ? [[note.id, note] as const] : []))).values()].sort((a, b) => a.at - b.at);
/** What stands in the field of a thread's note now. It takes the place of what was left there when a sign-in ended, and only an empty field ends that. */
export function noting(m: Mail, id: string, text: string): void {
  const all = m.begun(), who = m.kept()?.who;
  if (text.trim()) all.set(id, text); else all.delete(id);
  // This window sees to it from now on, also when it reads as it did before.
  delete m.begun_.left[id];
  if (!who) return;
  const { [id]: was, ...others } = m.keeper.notes(nameOf(who));
  if (was !== undefined) m.keeper.keepNotes(nameOf(who), text.trim() ? { ...others, [id]: text } : others);
}
/** What this person has written and what waits for the line. `shared`: whether others could read the mailbox then. Whoever reads it is settled by the narrower of then and now. */
export const waitingNotes = (m: Mail, id: string) => m.waitingFor(id, 'addNote').flatMap(({ what }) => (what.is === 'ask' && what.ask.name === 'addNote' && !notesOf(m, id).some((note) => note.key === (what.ask.in as { key: string }).key) ? [{ text: what.ask.in.text, shared: what.ask.in.shared === true }] : []));
