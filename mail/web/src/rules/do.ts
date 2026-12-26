/** What is done with rules, and how each of it is taken back. */
import type { Address, Rule } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Before } from '../data/rows.ts';
import { targets } from '../lib/actions.ts';
import { get, mail, toast } from '../lib/store.ts';
import { doneWith, type Words } from './words.ts';

/** The addresses that the settings and the windows ask come along with them, so that no first press waits for a file. */
void import('../data/seldom.ts').catch(() => { /* it is asked for again when it is needed */ });

export const why = (error: unknown): string => { if (!(error instanceof Trouble)) throw error; return `${error.text} ${error.fix ?? ''}`.trim(); };
/** A step back that did not work says so. */
export const back = (what: () => Promise<unknown>) => () => void what().catch((error: unknown) => { toast(why(error)); });
/** The first moment of this month, here. */
export const monthBegan = (): number => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth()).getTime(); };
export const rulesOf = async (box: string): Promise<Rule[]> => (await mail.call('rules', { at: { id: box }, in: { since: monthBegan() } })).rules;
/** The one the person was looking at. */
export const drop = ({ id, version }: Pick<Rule, 'id' | 'version'>) => mail.call('dropRule', { at: { id }, in: { seen: version } });
/** The same press as when it was made, so it comes back as it was. After a day it is a new one with the same words. */
export const bringBack = ({ mailbox, key, when, then }: Rule, before: string | null) => mail.call('newRule', { at: { id: mailbox }, in: { key, when, then, before } });
export async function remove(rule: Rule, before: string | null): Promise<void> { await drop(rule); toast('The rule is removed.', { undo: back(() => bringBack(rule, before)) }); }

const managed = () => (mail.me?.mailboxes ?? []).filter((one) => one.may === 'manage');
/** Who wrote last in a thread, somebody from outside before a colleague. */
function writerOf(id: string): Address | null {
  const people = mail.book.row(id)?.people.filter((one) => !one.me) ?? [], team = new Set(people.flatMap((one) => (one.team ? [one.email] : []))), all = mail.threads.get(id)?.messages.flatMap((one) => (one.mine ? [] : [one.from])) ?? people, last = all.findLast((one) => !team.has(one.email)) ?? all.at(-1);
  return last?.email ? { name: last.name, email: last.email.toLowerCase() } : null;
}
/** The one other person in all of these threads, or null when they are from several. */
function senderOf(ids: string[]): Address | null {
  const all = ids.map(writerOf), [first = null] = all;
  return first && all.every((one) => one?.email === first.email) ? first : null;
}
/** The threads of the press that the last message at the foot speaks of. It has often taken them out of sight. */
const justDone = (): string[] => { const act = get().toasts.findLast((one) => one.acts)?.acts?.[0]; return (act ? Object.keys(mail.befores.get(act) ?? {}) : []).filter((id) => mail.book.row(id)); };
/** Whether a rule for mail like these threads can be made here. */
export const mayRule = (ids: string[]): boolean => { const boxes = new Set(ids.map((id) => mail.book.row(id)?.mailbox)); return boxes.size === 1 && managed().some((one) => boxes.has(one.id)) && senderOf(ids) !== null; };
/** What a new rule begins with: from this sender, and what the person has just done with their mail. Without a thread it is empty. */
export function startOf(of: string[] | undefined, box: string | undefined): { box: string; words: Words } | null {
  const ids = [of, justDone(), targets()].find((some) => some && some.length > 0 && mayRule(some)), row = ids && mail.book.row(ids[0]!);
  if (!row) { const all = managed(), its = all.find((one) => one.id === (box ?? get().box)) ?? all[0]; return its ? { box: its.id, words: { when: {}, then: { place: 'out' } } } : null; }
  const was = [...mail.befores.values()].map((one): Before | undefined => one[row.id]).find(Boolean);
  return { box: row.mailbox, words: { when: { from: senderOf(ids)! }, then: doneWith(row, was, mail.me?.labels ?? []) } };
}
