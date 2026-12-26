/** Who an answer goes to, and from which of our addresses. The page shows it, and the person can change all of it. */
import type { Address, DraftBody } from '../../shared/types.ts';
import { emailKey } from '../content/addresses.ts';
import { subjectFor } from '../content/index.ts';
import type { StoredMessage } from '../store/mailbox.ts';

type Answered = Pick<StoredMessage, 'from' | 'to' | 'cc' | 'bcc' | 'replyTo' | 'mine' | 'subject'>;
export type Start = Pick<DraftBody, 'from' | 'to' | 'cc' | 'subject'>;

const has = (all: { email: string }[], email: string) => all.some((one) => emailKey(one.email) === emailKey(email));
/** `maya+shop@…` comes to `maya@…`. */
const plain = (email: string) => emailKey(email).replace(/\+[^@]*@/, '@');
const once = (all: Address[], not: Address[] = []): Address[] => all.filter((one, i) => one.email.includes('@') && !has(not, one.email) && !has(all.slice(0, i), one.email));

/** The address a mail came to is the one that answers it. `own` has the main address first. */
export function answersAs(one: Pick<Answered, 'from' | 'to' | 'cc' | 'bcc' | 'mine'>, own: { email: string }[]): string {
  const at = one.mine ? [one.from] : [...one.to, ...one.cc, ...one.bcc];
  for (const same of [emailKey, plain]) for (const { email } of at) { const found = own.find((mine) => emailKey(mine.email) === same(email)); if (found) return found.email; }
  return own[0]?.email ?? '';
}

/** `list`: the mail came over a mailing list. */
export function startOf(mode: DraftBody['mode'], one: Answered & { list: boolean }, own: { email: string }[]): Start {
  const from = answersAs(one, own), subject = subjectFor(mode, one.subject), mine = (who: Address) => has(own, who.email);
  if (mode === 'new' || mode === 'forward') return { from, to: [], cc: [], subject };
  const others = [...one.to, ...one.cc], all = mode === 'all';
  if (one.mine) {
    // An answer to our own mail goes on to the people it was for. A mail to ourselves goes to ourselves.
    const to = once(one.to.filter((who) => !mine(who))), cc = once(one.cc.filter((who) => !mine(who)), to);
    if (to.length || cc.length) return { from, subject, to: to.length ? to : cc, cc: all && to.length ? cc : [] };
    return { from, subject, to: once(one.to).slice(0, 1).concat(one.to.length ? [] : [one.from]), cc: [] };
  }
  // Many lists write themselves into Reply-To. "Reply" is for the one who wrote it, and "Reply all" is for the list too.
  const asked = one.list ? one.replyTo.filter((who) => !has(others, who.email)) : one.replyTo, wanted = once(asked.filter((who) => !mine(who)));
  const to = wanted.length ? wanted : [one.from];
  return { from, subject, to, cc: all ? once([...others, ...one.replyTo].filter((who) => !mine(who)), to) : [] };
}
