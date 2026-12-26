/** Words without capitals and accents, for comparing what is typed with what is there. And the piece of a mail that shows why it was found. */

/** Accents go. Letters that are put together out of several signs (한) stay whole, and so do the vowels that some scripts write as marks (हिन्दी). */
const bare = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
const SIGN = '[\\p{L}\\p{N}\\p{M}]', GAP = '[^\\p{L}\\p{N}\\p{M}]';
export const tokens = (text: string): string[] => bare(text).match(new RegExp(`${SIGN}+`, 'gu'))?.filter((one) => /[\p{L}\p{N}]/u.test(one)) ?? [];
/** The same with one sign for each sign, so that a place in the small text is the same place in the real one. */
export function fold(text: string): string {
  const small = bare(text);
  if (small.length === text.length) return small;
  let out = '';
  for (const sign of text) { const one = bare(sign); out += one.length === sign.length ? one : (one + sign).slice(0, sign.length); }
  return out;
}

export type Wanted = { text: string; exact: boolean };
/** Every word that begins with what was typed. Exact words stand as they are, one after the other. */
const pattern = ({ text, exact }: Wanted) => { const all = tokens(text); return all.length ? `${all.join(`${GAP}+`)}${exact ? `(?!${SIGN})` : `${SIGN}*`}` : null; };
const LONG = 180, BEFORE = 50;

/** About one line of the text around the first words that were found, each between \u0001 and \u0002. Null when none of them is in it. */
export function excerpt(raw: string, wanted: Wanted[]): string | null {
  const patterns = wanted.map(pattern).filter((one) => one !== null);
  if (!patterns.length) return null;
  const text = raw.slice(0, 200_000).replace(/[\u0001\u0002]/g, ' '), small = fold(text), find = new RegExp(`(?<!${SIGN})(?:${patterns.join('|')})`, 'gu'), first = find.exec(small);
  if (!first) return null;
  let from = Math.max(0, first.index - BEFORE), to = Math.min(text.length, Math.max(from + LONG, first.index + first[0].length));
  // Not in the middle of a word, when there is a gap near.
  if (from > 0) { const gap = text.slice(from, first.index).search(/\s/); if (gap >= 0) from += gap + 1; }
  if (to < text.length) { const gap = text.lastIndexOf(' ', to); if (gap > first.index + first[0].length) to = gap; }
  let out = '', at = from;
  find.lastIndex = from;
  for (let hit = find.exec(small); hit && hit.index < to; hit = find.exec(small)) {
    const end = Math.min(to, hit.index + hit[0].length);
    out += `${text.slice(at, hit.index)}\u0001${text.slice(hit.index, end)}\u0002`;
    at = end;
  }
  return `${from > 0 ? '… ' : ''}${(out + text.slice(at, to)).replace(/\s+/g, ' ').trim()}${to < text.length ? ' …' : ''}`;
}
