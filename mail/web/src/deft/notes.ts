/** The notes beside a thread: those that are saved, those of this person that wait, and what they have begun. A question to Defty that is not asked yet is kept in the same way. */
import type { Note } from '../../../shared/types.ts';
import { nameOf } from '../data/copy.ts';
import type { Mail } from '../data/mail.ts';
import type { Waiting } from '../data/waiting.ts';

/** The notes of a thread. Before their list is here, and when it did not come: those that have come in since, also the one that was just saved. */
export const notesOf = ({ notes, came }: Pick<Mail, 'notes' | 'came'>, id: string): Note[] => notes.get(id) ?? [...new Map(came.flatMap(({ note }) => (note?.thread === id ? [[note.id, note] as const] : []))).values()].sort((a, b) => a.at - b.at);
/** Both, in this order. One that holds the other is enough. */
const both = (first: string, then: string) => (then.includes(first) ? then : `${first}\n${then}`);
/**
 * What stands in the field of a thread's note now. This browser keeps it with every letter, for this person alone, until it is said, emptied, or they sign out by hand.
 * Gives back what is kept: another window can have written there meanwhile, and that stays with it.
 */
export function noting(m: Mail, id: string, text: string): string {
  const who = m.session?.who;
  // Signed out in another window, which has emptied this place.
  if (!who || m.keeper.isLeaving()) return text;
  // They do not stand there before the words of this window any more.
  const name = `${nameOf(who)} ${id}`, put = putIn(m), head = put.get(name);
  if (head && !text.startsWith(`${head}\n`)) put.delete(name);
  // Somebody else can have signed in there. Theirs is not touched.
  const knew = m.begun_.texts.get(id), all = m.foreign() ? new Map<string, string>() : m.begun(), { [id]: there } = m.keeper.notes(nameOf(who));
  if (there !== undefined && there !== knew) text = text.trim() ? both(there, text) : there;
  if (text.trim()) all.set(id, text); else all.delete(id);
  m.keeper.keepNotes(nameOf(who), { [id]: text.trim() && text });
  return text;
}
/** A note that was not taken: all of its words stand in the field of its thread again, before what was begun there since. */
export function noteBack(m: Mail, { what }: Pick<Waiting, 'what'>): void {
  if (what.is !== 'ask' || what.ask.name !== 'addNote') return;
  const id = what.thread ?? what.ask.at.id, now = m.begun().get(id);
  noting(m, id, now ? `${what.ask.in.text}\n${now}` : what.ask.in.text);
}
/** What this person has begun, as this browser has it now: another window can have changed it. */
export function hear(m: Mail): Map<string, string> { m.begun_ = { session: '', texts: new Map() }; return m.begun(); }
/** What another window's words are that `heard` has put before those of this one, by person and note. */
const puts = new WeakMap<Mail, Map<string, string>>(), putIn = (m: Mail) => { const mine = puts.get(m) ?? new Map<string, string>(); puts.set(m, mine); return mine; };
/**
 * Another window has written notes. Where this one holds words of its own of the same note, because the browser had no room for them, what was typed there stands with them now.
 * It is told of every letter there, so what it has put before its own words (`putIn`) is taken off again first. Where it has nothing of its own, only that it was emptied or said here, or what lay there before, the other window is right. `was` and `is`: the notes of this browser before and after.
 */
export function heard(m: Mail, was: string | null, is: string | null): void {
  const who = m.session?.who && nameOf(m.session.who), put = putIn(m), of = (text: string | null) => (JSON.parse(text ?? '{}') as Record<string, Record<string, string>>)[who!] ?? {};
  if (who && !m.keeper.isLeaving()) for (const [id, mine] of Object.entries(m.keeper.notesHere()[who] ?? {})) {
    const old = of(was)[id], there = of(is)[id] ?? '';
    if (there === (old ?? '')) continue;
    const name = `${who} ${id}`, head = put.get(name), own = mine === old ? '' : head && mine.startsWith(`${head}\n`) ? mine.slice(head.length + 1) : mine, now = there && own ? both(there, own) : there || own;
    if (now !== own && now !== there) put.set(name, there); else put.delete(name);
    if (now !== mine) m.keeper.keepNotes(who, { [id]: now });
  }
  hear(m); m.changed();
}
/** Where a question about a thread is kept, among the notes. */
export const questionOf = (id: string) => `defty ${id}`;
export const isQuestion = (name: string) => name.startsWith('defty ');
/** The threads beside which this person has begun something, in whatever window. */
export const begunIn = (m: Mail): string[] => { const who = m.session?.who; return who ? Object.keys(m.keeper.notes(nameOf(who))).map((name) => (isQuestion(name) ? name.slice(6) : name)) : []; };
/** Two threads are one now. What was begun beside the first goes along, behind what was begun beside the other. */
export function moveNote(m: Mail, one: string, other: string): void {
  for (const [from, to] of [[one, other], [questionOf(one), questionOf(other)]] as const) {
    const text = hear(m).get(from), there = m.begun().get(to);
    if (text === undefined) continue;
    noting(m, to, there === undefined ? text : both(there, text)); noting(m, from, '');
  }
}
/** What this person has written and what waits for the line. `shared`: whether others could read the mailbox then. Whoever reads it is settled by the narrower of then and now. */
export const waitingNotes = (m: Mail, id: string) => m.waitingFor(id, 'addNote').flatMap(({ what }) => (what.is === 'ask' && what.ask.name === 'addNote' && !notesOf(m, id).some((note) => note.key === (what.ask.in as { key: string }).key) ? [{ text: what.ask.in.text, shared: what.ask.in.shared === true }] : []));
