/** Mail that is here already, held against a rule that somebody is making: how much of it fits, and what lies in the inbox now. */
import type { Label, RuleWhen } from '../../shared/types.ts';
import type { View } from '../content/index.ts';
import type { Deps } from '../http.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import { turns } from '../store/turns.ts';
import { fileOf, sql } from '../sync/file.ts';
import { ownOf } from '../threads/sort.ts';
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
    // The index over who wrote is for the mail of others.
    const own = ownOf(deps, mailbox), theirs = !emails.some((one) => own.has(one));
    add(`lower(m.head ->> '$.from.email') IN (SELECT value FROM json_each(?))${theirs ? ' AND m.mine = 0' : ''}`, JSON.stringify(emails));
  }
  if (to !== undefined) add('m.id IN (SELECT message FROM message_people WHERE email = ?)', low(to));
  if (subject !== undefined) add('m.id IN (SELECT rowid FROM words WHERE words MATCH ?)', `subject : "${inWords(subject).trim().replace(/"/g, ' ')}" *`);
  if (file) add("(json_array_length(m.head, '$.files') > 0 OR m.whole = 0)");
  // Whoever writes to a list counts as a machine for the groups.
  if (list) add('m.id IN (SELECT message FROM core_signs WHERE robot = 1)');
  return { where, given };
}
async function* those(deps: Has, mailbox: string, when: RuleWhen, more: string, ...values: unknown[]): AsyncGenerator<StoredMessage> {
  const file = fileOf(deps, mailbox), { where, given } = narrow(deps, mailbox, when), turn = turns();
  for (const name of file.db.prepare(`SELECT m.name FROM messages m WHERE ${[more, ...where].join(' AND ')} ORDER BY m.at DESC, m.id`).pluck().all(...values, ...given) as string[]) {
    if (turn.over()) await turn.others();
    const mail = file.message(name);
    if (mail && fits(when, mail, () => file.part<View>(name, 'view')?.list ?? false)) yield mail;
  }
}

/** How far back it counts, and how long it may look at the most. */
const DAY = 86_400_000, MONTHS = 91 * DAY;
export const PATIENCE = { ms: 1500 };
export type Tried = { count: number; since: number; more: boolean; newest: StoredMessage[]; inbox: number };
export async function tried(deps: Has, mailbox: string, rule: Pick<Kept, 'when' | 'then'>, label: Label | null): Promise<Tried> {
  const { now } = deps.store, since = now() - MONTHS, all: Tried = { count: 0, since, more: false, newest: [], inbox: 0 }, over = () => performance.now() - began > PATIENCE.ms;
  let began = performance.now();
  for await (const mail of those(deps, mailbox, rule.when, "m.at >= ? AND m.remote_place NOT IN ('sent', 'spam', 'bin')", since)) {
    all.count++;
    if (all.newest.length < 3) all.newest.push(mail);
    if (over()) { all.more = true; break; }
  }
  began = performance.now();
  for await (const _ of inInbox(deps, mailbox, { id: '', ...rule }, label, '')) { all.inbox++; if (over()) { all.more = true; break; } }
  return all;
}
/** What this rule would do with the mail that lies in the inbox now, the newest first. */
export async function* inInbox(deps: Has, mailbox: string, rule: Pick<Kept, 'id' | 'when' | 'then'>, label: Label | null, id: string): AsyncGenerator<Deed> {
  const file = fileOf(deps, mailbox);
  for await (const mail of those(deps, mailbox, rule.when, "m.place = 'inbox'")) { const deed = byHand(deps, file, mail, { rule, label }, id); if (deed) yield deed; }
}
