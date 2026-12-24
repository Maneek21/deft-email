/** Words as the index of the mailbox file knows them: small, without accents. And the piece of a mail that shows why it was found. */

/** One sign for one sign, so that a place in the small text is the same place in the real one. */
export function fold(text: string): string {
  const small = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (small.length === text.length) return small;
  let out = '';
  for (const sign of text) { const one = sign.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); out += one.length === sign.length ? one : (one + sign).slice(0, sign.length); }
  return out;
}
export const tokens = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

export type Wanted = { text: string; exact: boolean };
/** Every word that begins with what was typed. Exact words stand as they are, one after the other. */
const pattern = ({ text, exact }: Wanted) => { const all = tokens(text); return all.length ? `${all.join('[^\\p{L}\\p{N}]+')}${exact ? '(?![\\p{L}\\p{N}])' : '[\\p{L}\\p{N}]*'}` : null; };
const LONG = 180, BEFORE = 50;

/** About one line of the text around the first words that were found, each between \u0001 and \u0002. Null when none of them is in it. */
export function excerpt(raw: string, wanted: Wanted[]): string | null {
  const patterns = wanted.map(pattern).filter((one) => one !== null);
  if (!patterns.length) return null;
  const text = raw.slice(0, 200_000).replace(/[\u0001\u0002]/g, ' '), small = fold(text), find = new RegExp(`(?<![\\p{L}\\p{N}])(?:${patterns.join('|')})`, 'gu'), first = find.exec(small);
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
