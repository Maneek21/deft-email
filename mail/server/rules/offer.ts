/** A rule for what somebody does by hand again and again. It is offered once for each sender, and never after that, whatever the person says to it. */
import type { z } from 'zod';
import type { RuleThen } from '../../shared/types.ts';
import type { Api } from '../../shared/api.ts';
import type { Who } from '../auth/access.ts';
import type { Deps } from '../http.ts';
import type { Pressed } from '../threads/actions.ts';
import { ownOf } from '../threads/sort.ts';
import { isUnder, low } from './fit.ts';
import { rulesOf } from './kept.ts';

type Offer = NonNullable<z.output<Api['act']['out']>['offer']>;
const TIMES = 3, WEEKS = 14 * 86_400_000;
/** So many senders are remembered for one mailbox. And so many mails are looked at after one press. */
const MOST = 2000;

/** After a press that has just been done. The mail in it, and that in the presses it is counted with, must be of this one sender. */
export function offerFor(deps: Pick<Deps, 'store' | 'access'>, who: Who, id: string, what: Pressed): Offer | undefined {
  const then: RuleThen | null = what.do === 'move' && what.to === 'archive' ? { place: 'out' } : what.do === 'label' && what.on ? { label: what.label } : null;
  if (!then || who.is !== 'person') return undefined;
  const { store } = deps, { db } = store, mailbox = db.prepare('SELECT DISTINCT mailbox FROM action_messages WHERE action = ?').pluck().all(id) as string[], [one] = mailbox;
  if (!one || mailbox.length > 1 || !deps.access.may(who, 'manage', { mailbox: one })) return undefined;
  const file = store.mail(one), names = db.prepare('SELECT message FROM action_messages WHERE action = ? LIMIT 200').pluck();
  let left = MOST;
  /** The one other person whose mail was in this press, or null. */
  const senderOf = (action: string) => { const some = names.all(action) as string[]; left -= some.length; const all = some.flatMap((name) => { const mail = file.message(name); return mail && !mail.mine ? [mail.from] : []; }); return new Set(all.map((from) => low(from.email))).size === 1 && all[0]!.email ? all.at(-1)! : null; };
  const from = senderOf(id), email = from && low(from.email), offered = JSON.parse(db.prepare('SELECT rules_offered FROM mailboxes WHERE id = ?').pluck().get(one) as string) as string[];
  if (!email || offered.includes(email) || ownOf(deps, one).has(email) || rulesOf(deps, one).some(({ when }) => when.from && ('domain' in when.from ? isUnder(email, when.from.domain) : low(when.from.email) === email))) return undefined;
  const same = db.prepare("SELECT id FROM actions WHERE person = ? AND at > ? AND agent IS NULL AND undone_at IS NULL AND id <> ? AND what ->> 'do' = ? AND coalesce(what ->> 'to', what ->> 'label') = ? AND coalesce(what ->> 'on', 1) = 1 ORDER BY at DESC LIMIT 1000").pluck().all(who.person.id, store.now() - WEEKS, id, what.do, then.label ?? 'archive') as string[];
  let times = 1;
  for (const action of same) { const its = senderOf(action); if (its && low(its.email) === email && ++times === TIMES) break; if (left <= 0) break; }
  if (times < TIMES) return undefined;
  db.prepare('UPDATE mailboxes SET rules_offered = ? WHERE id = ?').run(JSON.stringify([email, ...offered].slice(0, MOST)), one);
  return { mailbox: one, from: { name: from.name, email }, then };
}
