/** The people of an answer, without ourselves and each of them once. The server says the same of an answer that it begins (`startOf` in server/send/people.ts). */
import type { Address, Message } from '../../../shared/types.ts';

export function whoGets(one: Pick<Message, 'from' | 'to' | 'cc' | 'replyTo' | 'mine' | 'list'>, mode: 'reply' | 'all', mine: (who: Address) => boolean): { to: Address[]; cc: Address[] } {
  const seen = new Set<string>(), first = (who: Address) => { const email = who.email.toLowerCase(), fresh = !seen.has(email); seen.add(email); return fresh; }, others = (people: Address[]) => people.filter((who) => !mine(who) && first(who));
  // Many lists write themselves into Reply-To. "Reply" is for the one who wrote the mail, and "Reply all" is for the list too.
  const there = new Set([...one.to, ...one.cc].map((who) => who.email.toLowerCase())), asked = one.list ? one.replyTo.filter((who) => !there.has(who.email.toLowerCase()) && !mine(who)) : one.replyTo;
  const from = (one.mine ? one.to : asked.length ? asked : [one.from]).filter(first);
  return mode === 'reply' ? { to: from, cc: [] } : { to: [...from, ...(one.mine ? [] : others(one.to))], cc: others(one.list ? [...one.cc, ...one.replyTo] : one.cc) };
}
