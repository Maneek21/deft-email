/** Mail that is here already, held against a rule that somebody is making: how much of it fits, and what lies in the inbox now. */
import type { Label, RuleWhen } from '../../shared/types.ts';
import type { View } from '../content/index.ts';
import type { Deps } from '../http.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import { turns } from '../store/turns.ts';
import { fileOf, sql } from '../sync/file.ts';
import type { Deed } from '../threads/actions.ts';
import { fits, inWords, isUnder, low } from './fit.ts';
import type { Kept } from './kept.ts';
import { byHand } from './run.ts';

type Has = Pick<Deps, 'store'>;
/** What the database can say of a rule before each mail is looked at. It finds more than what fits, never less. */
function narrow(deps: Has, mailbox: string, { from, to, subject, file, list }: RuleWhen): { where: string[]; given: unknown[] } {
  const where: string[] = [], given: unknown[] = [], add = (one: string, ...values: unknown[]) => { where.push(one); given.push(...values); };
  if (from) {
    const its = fileOf(deps, mailbox), emails = 'domain' in from ? (sql(its, 'SELECT email FROM addresses WHERE email LIKE ?').pluck().all(`%${low(from.domain).replace(/^@/, '').replace(/[%_]/g, '_')}`) as string[]).filter((one) => isUnder(one, from.domain)) : [low(from.email)];
    add("lower(m.head ->> '$.from.email') IN (SELECT value FROM json_each(?))", JSON.stringify(emails));
  }
  if (to !== undefined) add('m.id IN (SELECT message FROM message_people WHERE email = ?)', low(to));
  if (subject !== undefined) add('m.id IN (SELECT rowid FROM words WHERE words MATCH ?)', `subject : "${inWords(subject).trim().replace(/"/g, ' ')}" *`);
  if (file) add("(json_array_length(m.head, '$.files') > 0 OR m.whole = 0)");
  // Whoever writes to a list counts as a machine for the groups.
  if (list) add('m.id IN (SELECT message FROM core_signs WHERE robot = 1)');
  return { where, given };
}
/** When somebody waits for it, it stops looking at this moment, and `more` says so. */
type Clock = { ends: number; more: boolean };
const wind = (): Clock => ({ ends: performance.now() + PATIENCE.ms, more: false });
/** Mail of others: no rule is for what the person has written. */
async function* those(deps: Has, mailbox: string, when: RuleWhen, clock: Clock | null, more: string, ...values: unknown[]): AsyncGenerator<StoredMessage> {
  const file = fileOf(deps, mailbox), { where, given } = narrow(deps, mailbox, when), turn = turns();
  for (const name of file.db.prepare(`SELECT m.name FROM messages m WHERE ${['m.mine = 0', more, ...where].join(' AND ')} ORDER BY m.at DESC, m.id`).pluck().all(...values, ...given) as string[]) {
    if (turn.over()) await turn.others();
    if (clock && performance.now() > clock.ends) { clock.more = true; return; }
    const mail = file.message(name);
    if (mail && fits(when, mail, () => file.part<View>(name, 'view')?.list ?? false)) yield mail;
  }
}

/** How far back it counts, and how long it may look at the most. */
const DAY = 86_400_000, MONTHS = 91 * DAY;
export const PATIENCE = { ms: 1500 };
export type Tried = { count: number; since: number; more: boolean; newest: StoredMessage[]; inbox: number };
export async function tried(deps: Has, mailbox: string, rule: Pick<Kept, 'when' | 'then'>, label: Label | null): Promise<Tried> {
  const { now } = deps.store, since = now() - MONTHS, all: Tried = { count: 0, since, more: false, newest: [], inbox: 0 }, first = wind();
  for await (const mail of those(deps, mailbox, rule.when, first, "m.at >= ? AND m.remote_place NOT IN ('sent', 'spam', 'bin')", since)) {
    all.count++;
    if (all.newest.length < 3) all.newest.push(mail);
  }
  const second = wind();
  for await (const _ of inInbox(deps, mailbox, { id: '', ...rule }, label, '', second)) all.inbox++;
  all.more = first.more || second.more;
  return all;
}
/** What this rule would do with the mail that lies in the inbox now, the newest first. */
export async function* inInbox(deps: Has, mailbox: string, rule: Pick<Kept, 'id' | 'when' | 'then'>, label: Label | null, id: string, clock: Clock | null = null): AsyncGenerator<Deed> {
  const file = fileOf(deps, mailbox);
  for await (const mail of those(deps, mailbox, rule.when, clock, "m.place = 'inbox'")) { const deed = byHand(deps, file, mail, { rule, label }, id); if (deed) yield deed; }
}
