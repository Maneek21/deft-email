/** What is typed into the search field, as far as the page itself needs to understand it. The server reads it for real. */
import type { Address, ThreadRow } from '../../../shared/types.ts';

/** The words before a colon that mean something. They are Gmail's. */
export const HELP: { example: string; says: string }[] = [
  { example: 'from:amara', says: 'who wrote it' }, { example: 'to:felix', says: 'who got it' }, { example: 'subject:invoice', says: 'words in the subject' }, { example: 'has:file', says: 'with an attachment' }, { example: 'is:unread', says: 'or is:starred' },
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
/** The server puts the found words between two marks. */
export const pieces = (text: string): [string, boolean][] => text.split(/\u0001([^\u0001\u0002]*)\u0002/).map((one, i): [string, boolean] => [one.replace(/[\u0001\u0002]/g, ''), i % 2 === 1]).filter(([one]) => one);
/** The letters at the end that may be the beginning of a name. */
export const lastWord = (typed: string): string => /(?:^|\s)([^\s:"-][^\s:"]+)$/.exec(typed)?.[1] ?? '';
export const swapLast = (typed: string, who: Address): string => `${typed.slice(0, typed.length - lastWord(typed).length)}from:${who.name ? `"${who.name.replace(/"/g, '')}"` : who.email} `;

/** The same question to the rows of this device, for when nobody else can answer. */
export function fitsHere(row: ThreadRow, typed: string): boolean {
  const people = row.people.map((one) => `${one.name} ${one.email}`).join(' '), begins = (text: string, value: string) => new RegExp(`(?<![\\p{L}\\p{N}])${safe(value)}`, 'iu').test(text);
  return terms(typed).every(({ not, key, value }) => {
    const low = value.toLowerCase();
    const is = key === 'from' ? begins(people, value) : key === 'subject' ? begins(row.subject, value) : key === 'has' ? row.files > 0 : key === 'is' ? (low === 'unread' ? row.unread : low === 'read' ? !row.unread : low === 'starred' ? row.starred : true) : key ? true : begins(`${people} ${row.subject} ${row.snippet}`, value);
    return is !== not;
  });
}
