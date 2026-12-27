/** What is typed into the search field, as far as the page itself needs to understand it. The server reads it for real. */
import type { Address } from '../../../shared/types.ts';

/** The words before a colon that mean something. They are Gmail's. */
export const HELP: { example: string; says: string }[] = [
  { example: 'from:amara', says: 'who wrote it' }, { example: 'to:felix', says: 'who got it' }, { example: 'subject:invoice', says: 'words in the subject' }, { example: 'has:file', says: 'with an attachment' }, { example: 'is:unread', says: 'or is:starred, is:muted' },
  { example: 'in:archive', says: 'a place or a label' }, { example: 'before:2026-12-01', says: 'older than a day' }, { example: 'newer_than:2w', says: 'of the last two weeks' }, { example: '"spring plan"', says: 'exactly these words' }, { example: '-draft', says: 'without this word' },
];
type Term = { not: boolean; key: string; value: string };
const terms = (typed: string): Term[] => [...typed.matchAll(/(-)?(?:([a-z_]+):)?(?:"([^"]*)(?:"|$)|([^\s"]+))/gi)].map(([, minus, key = '', quoted, plain = '']): Term => ({ not: Boolean(minus), key: key.toLowerCase(), value: (quoted ?? plain).trim() })).filter((one) => one.value);
const safe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Finds the typed words at the beginning of words, in names and subjects. */
export function marksOf(typed: string): RegExp | null {
  const words = terms(typed).filter((one) => !one.not && ['', 'from', 'to', 'cc', 'subject'].includes(one.key)).map((one) => safe(one.value));
  return words.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${words.sort((a, b) => b.length - a.length).join('|')})`, 'giu') : null;
}
/** For people who share a mailbox. */
export const TEAM_HELP = { example: 'with:me', says: 'given to you, or with:nobody' };
/** The letters behind "with:" at the end, from the first one on, or null where one does not say whose. */
export const lastWith = (typed: string): string | null => /(?:^|\s)-?with:"?([^":]*)$/i.exec(typed)?.[1] ?? null;
export const swapWith = (typed: string, name: string): string => typed.replace(/with:"?[^":]*$/i, `with:${/\s/.test(name) ? `"${name.replace(/"/g, '')}"` : name} `);
/** The letters at the end that may be the beginning of a name. */
export const lastWord = (typed: string): string => /(?:^|\s)([^\s:"-][^\s:"]+)$/.exec(typed)?.[1] ?? '';
export const swapLast = (typed: string, who: Address): string => `${typed.slice(0, typed.length - lastWord(typed).length)}from:${who.name ? `"${who.name.replace(/"/g, '')}"` : who.email} `;
