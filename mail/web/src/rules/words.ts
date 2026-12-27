/** A rule in words, and what a new one begins with. The words are all there is of a rule on the screen: what stands in the settings is what one presses in the window. No state here. */
import type { Address, Label, Mailbox, Rule, RuleThen, RuleWhen, Ruled, ThreadRow } from '../../../shared/types.ts';
import type { Before } from '../data/rows.ts';
import { GROUPS } from '../lib/lists.ts';
import { nameOf } from '../lib/text.ts';

export type Part = keyof RuleWhen | keyof RuleThen;
/** One piece of the sentence. With `part` it is a word that can be pressed and changed. */
export type Piece = { text: string; part?: Part };
export type Words = { when: RuleWhen; then: RuleThen };
type Named = { name: string; kind: Label['kind'] } | null;
export const NEEDS = GROUPS[0]!.name, REST = GROUPS[2]!.name;

const and = (all: Piece[][]): Piece[] => all.flatMap((one, i) => (i === 0 ? one : [{ text: i === all.length - 1 ? ' and ' : ', ' }, ...one]));
export const whoIs = (from: NonNullable<RuleWhen['from']>): string => ('domain' in from ? `everybody at ${from.domain}` : nameOf(from));
/** "Mail from Bea Oduya goes to the label Studio and leaves the inbox." What is missing stands there as a word to press. `taker`: how the one is called to whom it gives. */
export function sentence({ when, then }: Words, label: Named, taker = 'somebody'): Piece[] {
  const { from, to, subject, file, list } = when, some = [from, to, subject, file, list].some((one) => one !== undefined), all: Piece[] = [{ text: 'Mail' }];
  if (from || !some) all.push({ text: ' from ' }, { text: from ? whoIs(from) : 'whom?', part: 'from' });
  if (to !== undefined) all.push({ text: ' to ' }, { text: to, part: 'to' });
  const has: Piece[][] = [...(file ? [[{ text: 'a file', part: 'file' as const }]] : []), ...(subject !== undefined ? [[{ text: `“${subject}”`, part: 'subject' as const }, { text: ' in the subject' }]] : [])];
  if (has.length) all.push({ text: ' with ' }, ...and(has));
  if (list) all.push({ text: ' that came over ' }, { text: 'a mailing list', part: 'list' });
  const does: Piece[][] = [], folder = then.label !== undefined && label?.kind === 'folder';
  if (then.label !== undefined) does.push([{ text: 'goes to ' }, { text: `the ${label?.kind ?? 'label'} ${label?.name ?? ''}`.trim(), part: 'label' }]);
  if (folder) does.push([{ text: 'leaves the inbox' }]);
  else if (then.place) does.push(then.place === 'out' ? [{ text: 'leaves the inbox', part: 'place' }] : [{ text: 'stands under ' }, { text: then.place === 'needs' ? NEEDS : REST, part: 'place' }]);
  if (then.give !== undefined) does.push([{ text: 'is given to ' }, { text: taker, part: 'give' }]);
  if (then.star) does.push([{ text: 'gets ' }, { text: 'a star', part: 'star' }]);
  if (then.read) does.push([{ text: 'is marked ' }, { text: 'read', part: 'read' }]);
  return [...all, { text: ' ' }, ...(does.length ? [...and(does), { text: '.' }] : [{ text: 'does what?', part: 'place' as const }])];
}
export const inOne = (all: Piece[]): string => all.map((one) => one.text).join('');
/** `box`: its mailbox. One that is gone is called what that mailbox has. */
export const namedIn = (labels: Label[], rule: Pick<Rule, 'then' | 'labelName'>, box: Pick<Mailbox, 'can'> | undefined): Named => labels.find((one) => one.id === rule.then.label) ?? (rule.labelName === null ? null : { name: rule.labelName, kind: box && !box.can.labels ? 'folder' : 'label' });
/** With something to go by and something to do. */
export const isWhole = ({ when, then }: Words): boolean => Object.keys(when).length > 0 && Object.keys(then).length > 0;
/** Without one of its parts. */
export const without = <T extends object>(some: T, part: keyof T): T => { const { [part]: _, ...rest } = some; return rest as T; };

/** What rules did with a mail, for the line in its thread. `stays`: another mail of the thread still lies in the inbox, so the thread does. */
export function didWhat({ rules, did }: Ruled, label: Named, stays = false, taker = 'somebody'): string {
  const done = [did.place === 'out' && (stays ? 'took a mail of this out of the inbox' : 'took this out of the inbox'), did.label !== undefined && (label?.kind === 'folder' ? `put it into the folder ${label.name}` : `gave it the label ${label?.name ?? ''}`.trim()), (did.place === 'needs' || did.place === 'rest') && `put it under ${did.place === 'needs' ? NEEDS : REST}`, did.give !== undefined && `gave it to ${taker}`, did.star && 'gave it a star', did.read && 'marked it read'].filter((one) => one !== false && one !== undefined);
  const [first = 'did something with this', ...rest] = done, says = [did.place === 'out' ? first : first.replace(/\bit\b/, 'this'), ...rest];
  return `${rules.length > 1 ? 'Rules' : 'A rule'} ${says.length > 1 ? `${says.slice(0, -1).join(', ')} and ${says.at(-1)}` : says[0]}.`;
}

// ── What a new one begins with ──────────────────────────────────
/** Addresses at these are anybody's, so nobody means all of them. */
const ANYBODY = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|icloud|me|mac|aol|gmx|web|proton|protonmail|fastmail|zoho|yandex|mail)\.\w+(\.\w+)?$/i;
export const domainOf = (from: Address): string | null => { const domain = from.email.split('@')[1]?.toLowerCase() ?? ''; return domain && !ANYBODY.test(domain) ? domain : null; };
/** What somebody typed: an address, or a domain. */
export function typedFrom(text: string): RuleWhen['from'] | null {
  const words = text.trim().replace(/^.*<([^<>]+)>$/, '$1').toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@.]+$/u.test(words) ? { name: '', email: words } : /^@?[^\s@]+\.[^\s@.]+$/u.test(words) ? { domain: words.replace(/^@/, '') } : null;
}
/**
 * What the person has just done with this thread: how it stood before the first press of this visit, against how it stands now. When they have done nothing that a rule can do, it is what the thread shows, and else it leaves the inbox.
 */
export function doneWith(row: ThreadRow, was: Before | undefined, labels: Label[]): RuleThen {
  const kindOf = (id: string) => labels.find((one) => one.id === id)?.kind, out = !row.places.includes('inbox') && row.places.includes('archive'), then: RuleThen = {};
  const label = row.labels.findLast((id) => kindOf(id) !== undefined && !was?.labels.includes(id)) ?? (was ? undefined : row.labels.findLast((id) => kindOf(id) !== undefined));
  if (label !== undefined) then.label = label;
  if (out && (was ? was.places.includes('inbox') : label !== undefined) && (label === undefined || kindOf(label) !== 'folder')) then.place = 'out';
  if (was && row.owner && was.owner !== row.owner) then.give = row.owner;
  if (was && !was.starred && row.starred) then.star = true;
  if (was && !out && row.places.includes('inbox') && was.group !== row.group && row.group !== 'waiting') then.place = row.group;
  return Object.keys(then).length ? then : was ? doneWith(row, undefined, labels) : { place: 'out' };
}
