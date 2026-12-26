/**
 * Which mails hang together, when the provider has no thread ids: always judged between two mails, never between a mail and a thread. Anybody can name any Message-ID, so a name alone opens no thread.
 * A mail goes with one that it names when it lies in our own Sent, when its sender is one of the people of the other one, or when both have the same subject. Whom it names in its own Cc says nothing: a stranger writes that.
 */
import type { Address } from '../../shared/types.ts';
import { bareSubject } from '../content/subject.ts';

/** What is judged about a mail. `sent`: it lies in Sent. `mine`: we wrote it, wherever it lies. */
export type Paired = { from: Address; to: Address[]; cc: Address[]; subject: string; sent: boolean; mine: boolean };
const low = (one: Address) => one.email.trim().toLowerCase();
const people = ({ from, to, cc }: Paired) => new Set([from, ...to, ...cc].map(low).filter(Boolean));

/** What two mails of one talk have in common. The number that a ticket system writes into a subject is left out. Null when nothing is left to compare. */
export function topicOf(subject: string): string | null {
  const bare = bareSubject(subject.replace(/\[[^[\]]{0,40}\d[^[\]]{0,40}\]/g, ' ')).toLowerCase();
  return /[\p{L}\p{N}]/u.test(bare) ? bare : null;
}
/** Whether a mail goes with one that it names. */
export function goesWith(one: Paired, other: Paired): boolean {
  const topic = topicOf(one.subject);
  return one.sent || people(other).has(low(one.from)) || (topic !== null && topic === topicOf(other.subject));
}
/** Whether a mail goes to the one who wrote the other. When two mails have the Message-ID that it names, this one is meant: anybody can write a Message-ID that is not theirs. */
export const goesTo = (one: Paired, other: Paired): boolean => [...one.to, ...one.cc].some((who) => low(who) === low(other.from));

/** "Re: Plan" without a word about which mail it answers. A mail that was only passed on begins something of its own. */
export const isAnswer = (subject: string): boolean => /^[^:：]{1,20}[:：]/.test(subject.trim()) && bareSubject(subject) !== subject.replace(/\s+/g, ' ').trim() && !/^\s*(?:fwd?|wg|tr|rv|enc|vb|pd|doorst|i)\s*[:：]/i.test(subject);
/** How far such an answer looks back for a mail with its subject. */
export const NEAR = 60 * 86_400_000;
/** Whether such an answer goes with a mail that has its subject: the one who wrote it was one of the people of that mail. We are in all of our mail, so of our own answer it is asked whether it goes to one of them. */
export const answers = (one: Paired, other: Paired): boolean => (one.mine ? [...one.to, ...one.cc].some((who) => low(who) !== low(one.from) && people(other).has(low(who))) : people(other).has(low(one.from)));
