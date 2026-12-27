/** The rules of the made-up server: what it keeps of them, which mail they fit and what they do with it. Written on its own, by the contract and not by the real server. */
import type { Address, Label, Message, Place, Rule, RuleThen, RuleWhen } from '../../../../shared/types.ts';

export type Kept = Omit<Rule, 'filed' | 'gone' | 'gives' | 'labelName'> & { labelName: string | null; dropped?: true };
export type Ruled = { rules: string[]; did: RuleThen; /** How it stood before. */ was: { places: [message: string, place: Place][]; labels: string[]; starred: boolean; unread: string[]; group: 'needs' | 'waiting' | 'rest'; why: string | null; owner: string | null } };
type Mail = Pick<Message, 'id' | 'from' | 'to' | 'cc' | 'files' | 'unsubscribe' | 'mine' | 'place' | 'unread' | 'at' | 'invite'>;
export type Thread = { id: string; mailbox: string; subject: string; labels: string[]; starred: boolean; group: 'needs' | 'waiting' | 'rest'; why: string | null; messages: Mail[]; waits?: object | null; owner: string | null; ruled?: Ruled | null; version: number };
type Labels = Omit<Label, 'unread'>[];

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export function fits({ from, to, subject, file, list }: RuleWhen, thread: Thread, mail: Mail): boolean {
  const email = mail.from.email.toLowerCase(), all = words(thread.subject), some = words(subject ?? '');
  return !mail.mine && (!from || ('domain' in from ? new RegExp(`[@.]${from.domain.replaceAll('.', '\\.')}$`).test(email) : from.email.toLowerCase() === email)) && (to === undefined || [...mail.to, ...mail.cc].some((one) => one.email === to))
    && (!some.length || all.some((_, i) => some.every((word, n) => (n === some.length - 1 ? all[i + n]?.startsWith(word) : all[i + n] === word)))) && (!file || mail.files.some((one) => !one.inline)) && (!list || mail.unsubscribe !== null);
}
/** What it does with the mail of a thread that lies in the inbox. Null: nothing. `did` is written down with the thread. `may`: whether somebody may be given it. */
export function file(thread: Thread, rules: Kept[], labels: Labels, may: (person: string) => boolean, hand = false): string[] | null {
  const mail = (hand ? thread.messages.findLast((one) => fits(rules[0]!.when, thread, one)) : undefined) ?? thread.messages.findLast((one) => !one.mine);
  if (!mail) return null;
  const stays = !hand && (Boolean(thread.waits) || thread.owner !== null || mail.invite?.answer === null), hit = rules.filter((one) => (hand || one.on) && fits(one.when, thread, mail) && (one.then.label === undefined || labels.some((x) => x.id === one.then.label)));
  const did: RuleThen = {}, by: string[] = [], was: Ruled['was'] = { places: thread.messages.map((one) => [one.id, one.place]), labels: [...thread.labels], starred: thread.starred, unread: thread.messages.filter((one) => one.unread).map((one) => one.id), group: thread.group, why: thread.why, owner: thread.owner };
  for (const { id, then } of hit) {
    const folder = labels.find((one) => one.id === then.label)?.kind === 'folder', place = folder ? 'out' : then.place;
    let some = false;
    if (place && (!stays || place === 'needs') && (did.place ?? place) === place) { did.place = place; some = true; }
    if (then.label !== undefined && (!folder || (!stays && did.place === 'out' && !labels.some((one) => one.kind === 'folder' && one.mailbox === thread.mailbox && thread.labels.includes(one.id))))) { did.label ??= then.label; thread.labels = [...new Set([...thread.labels, then.label])]; some = true; }
    if (then.star) { did.star = true; some = true; }
    if (then.read && !stays) { did.read = true; some = true; }
    if (then.give !== undefined && thread.owner === null && may(then.give) && (did.give ?? then.give) === then.give) { did.give = then.give; some = true; }
    if (some) by.push(id);
  }
  if (!by.length) return null;
  for (const one of thread.messages) { if (did.place === 'out' && one.place === 'inbox') one.place = 'archive'; if (did.read) one.unread = false; }
  if (did.star) thread.starred = true;
  if (did.give) thread.owner = did.give;
  if (did.place === 'needs' || did.place === 'rest') { thread.group = did.place; thread.why = did.place === 'needs' ? 'A rule put it here' : null; }
  thread.ruled = { rules: by, did, was };
  return by;
}
/** The one other person whose mail this is, or null. */
export const senderOf = (threads: Thread[]): Address | null => { const all = threads.map((one) => one.messages.findLast((x) => !x.mine)?.from), [first] = all; return first && all.every((one) => one?.email === first.email) ? first : null; };
