/** The notes beside a thread: those that are saved, and those of this person that wait. */
import type { Note } from '../../../shared/types.ts';
import type { Mail } from '../data/mail.ts';

/** The notes of a thread. Before their list is here, and when it did not come: those that have come in since, also the one that was just saved. */
export const notesOf = ({ notes, came }: Pick<Mail, 'notes' | 'came'>, id: string): Note[] => notes.get(id) ?? [...new Map(came.flatMap(({ note }) => (note?.thread === id ? [[note.id, note] as const] : []))).values()].sort((a, b) => a.at - b.at);
/** What this person has written and what waits for the line. `shared`: whether others could read the mailbox then. Whoever reads it is settled by the narrower of then and now. */
export const waitingNotes = (m: Mail, id: string) => m.waitingFor(id, 'addNote').flatMap(({ what }) => (what.is === 'ask' && what.ask.name === 'addNote' && !notesOf(m, id).some((note) => note.key === (what.ask.in as { key: string }).key) ? [{ text: what.ask.in.text, shared: what.ask.in.shared === true }] : []));
