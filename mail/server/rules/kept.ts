/** The rules of a mailbox as they are kept: in one list beside the mailbox, in the order a person gave them. Nothing here decides about a mail. */
import type { Label, Rule, RuleThen, RuleWhen } from '../../shared/types.ts';
import type { Deps } from '../http.ts';
import { newId } from '../store/cipher.ts';
import type { Migration } from '../store/file.ts';
import { mailboxOf } from '../store/names.ts';
import { SOMEBODY, takerOf } from '../store/owners.ts';

export const migrations: Migration[] = [`
-- The rules of the mailbox, the upper one first, as JSON (rules/kept.ts). And the senders whose mail somebody was offered a rule for: they are asked about once.
ALTER TABLE mailboxes ADD COLUMN rules TEXT NOT NULL DEFAULT '[]';
ALTER TABLE mailboxes ADD COLUMN rules_offered TEXT NOT NULL DEFAULT '[]';
-- What rules did stands beside what people did, and stays there for longer.
CREATE INDEX actions_ruled ON actions (at) WHERE what ->> 'do' = 'rule';
CREATE INDEX actions_of ON actions (person, at);`];

/** So many for one mailbox. */
export const MOST = 200;
const MINUTE = 60_000, DAY = 86_400_000;
/** What rules did is known for so long. A mail that is older than that is never new to them, so whatever a mailbox tells twice is done once. */
export const REMEMBERED = 90 * DAY;
/** One that was dropped can come back for so long. */
const DROPPED = DAY;
/** The clock of the mail server can go behind ours by this much. */
const CLOCKS = 10 * MINUTE;

/** `since`: it is for mail that came after this, so when somebody changes it, or switches it on, what lies there stays where it is. `labelName`: how its label was called when it was chosen. */
export type Kept = { id: string; key: string; on: boolean; when: RuleWhen; then: RuleThen; labelName: string | null; since: number; version: number; dropped?: number };
type Has = Pick<Deps, 'store'>;

/** All that are written down, also those that were dropped a moment ago. */
export const allOf = ({ store }: Has, mailbox: string): Kept[] => JSON.parse(store.db.prepare('SELECT rules FROM mailboxes WHERE id = ?').pluck().get(mailbox) as string | undefined ?? '[]') as Kept[];
export const rulesOf = (deps: Has, mailbox: string): Kept[] => allOf(deps, mailbox).filter((one) => one.dropped === undefined);
export const ruleBy = (deps: Has, id: string): Kept | undefined => allOf(deps, mailboxOf(id)).find((one) => one.id === id);
/** Writes the list down as it shall be. Call it in the transaction that has read it. */
export function keepRules({ store }: Has, mailbox: string, all: Kept[]): void {
  store.db.prepare('UPDATE mailboxes SET rules = ? WHERE id = ?').run(JSON.stringify(all.filter((one) => one.dropped === undefined || store.now() - one.dropped < DROPPED)), mailbox);
}
export const newRuleId = (mailbox: string): string => `${mailbox}.${newId('r')}`;
/** The first moment of which this rule takes mail. */
export const beginsAt = (rule: Pick<Kept, 'since'>, now: number): number => Math.max(rule.since - CLOCKS, now - REMEMBERED);

/** The label or folder that a rule means now. When a mailbox changes its way in, its labels get other ids and keep their names. Null: it is not there any more. */
export const labelFor = (labels: Label[], { then, labelName }: Pick<Kept, 'then' | 'labelName'>): Label | null =>
  then.label === undefined ? null : labels.find((one) => one.id === then.label) ?? labels.find((one) => labelName !== null && one.name.toLowerCase() === labelName.toLowerCase()) ?? null;
/** Without its label it would do half of what was wanted, so it does nothing. */
export const isGone = (labels: Label[], rule: Pick<Kept, 'then' | 'labelName'>): boolean => rule.then.label !== undefined && labelFor(labels, rule) === null;

/** What a rule can do now: whoever may not answer here any more is given nothing, and the rest is done. */
export function doable({ store }: Has, mailbox: string, then: RuleThen): RuleThen {
  if (then.give === undefined || takerOf(store.db, mailbox, then.give).person) return then;
  const { give: _, ...rest } = then;
  return rest;
}

/** `shown`: the colleagues that this reader may know of, or null for all. */
export function forPage({ store }: Has, mailbox: string, rule: Kept, labels: Label[], filed: number, shown: Set<string> | null): Rule {
  const { id, key, on, when, then, version } = rule, label = labelFor(labels, rule), to = then.give === undefined ? null : takerOf(store.db, mailbox, then.give), known = then.give === undefined || !shown || shown.has(then.give);
  return { id, key, mailbox, on, when, then: { ...then, ...(label ? { label: label.id } : {}), ...(known ? {} : { give: SOMEBODY }) }, labelName: label?.name ?? rule.labelName, gone: isGone(labels, rule), gives: to && { name: known ? to.name : 'a colleague', gone: to.person === null }, filed, version };
}
/** SQL. `a`: an action of a rule, `n`: what is noted of one mail in it. Nobody has put this mail back since. It is asked of each mail: one action can have taken many of them, and the others stay as they are. Where a rule has done nothing but put the thread under a heading, the thread is what was put back. */
export const STANDS = "NOT EXISTS (SELECT 1 FROM action_messages p JOIN actions b ON b.id = p.action WHERE p.message IN (n.message, CASE WHEN n.before = '{}' THEN n.thread END) AND b.what ->> 'do' = 'put-back' AND b.undone_at IS NULL AND EXISTS (SELECT 1 FROM json_each(b.what, '$.of') o WHERE o.value = a.id))";
/** How many mails each rule has done something with since then. */
export const filedSince = ({ store }: Has, mailbox: string, since: number): Map<string, number> => new Map((store.db.prepare(`SELECT r.value AS id, count(DISTINCT n.message) AS n FROM actions a INDEXED BY actions_ruled JOIN action_messages n ON n.action = a.id AND n.message <> n.thread, json_each(a.what, '$.rules') r
  WHERE a.what ->> 'do' = 'rule' AND a.at >= ? AND a.undone_at IS NULL AND n.mailbox = ? AND ${STANDS} GROUP BY r.value`).all(since, mailbox) as { id: string; n: number }[]).map((one) => [one.id, one.n]));

/** A folder has another name, or the folder it lies in has, or the mailbox has another way in: rules that put mail there go along. All of them in one step, because one can have the old name of another. Call it in the step that writes the labels down. */
export function labelsMoved(deps: Has, mailbox: string, moved: Map<string, { id: string; name: string }>): void {
  const all = allOf(deps, mailbox);
  if (all.some((one) => one.then.label !== undefined && moved.has(one.then.label))) keepRules(deps, mailbox, all.map((one) => { const to = one.then.label === undefined ? undefined : moved.get(one.then.label); return to ? { ...one, then: { ...one.then, label: to.id }, labelName: to.name } : one; }));
}
