/**
 * The day and the time that somebody types: `fri 9`, `tom 8`, `in 2 weeks`, `jan 24 9:00`. What was understood is shown in full before anybody takes it, so it may guess:
 * a day without a time is its morning, a time without a day is the next one there is, and a bare 1 to 6 is in the afternoon.
 */
const MORNING = 8, AFTERNOON = 15, CLOSE = 17, EVENING = 18;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const COUNTS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** The word, or as much of its beginning as says which one it is. */
const begun = (word: string, least: number) => word.slice(0, least) + [...word.slice(least)].reduceRight((rest, letter) => `(?:${letter}${rest})?`, '');
const DAY = [...DAYS.map((one) => begun(one, 2)), 'weds'].join('|'), MONTH = MONTHS.map((one) => begun(one, 3)).join('|'), NTH = '(\\d{1,2})(?:st|nd|rd|th|\\.)?';

/** How this language writes a date: with the month first, and with dots. */
function writes(language: string): { monthFirst: boolean; dots: boolean } {
  const parts = new Intl.DateTimeFormat(language, { year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(2026, 11, 24)), at = (what: string) => parts.findIndex((one) => one.type === what);
  return { monthFirst: at('month') < at('day'), dots: parts.some((one) => one.value.startsWith('.')) };
}

/** `past`: it can only be something that is over. Null: it is not understood. */
export function timeOf(typed: string, now: number, language: string): number | 'past' | null {
  let left = typed.toLowerCase().replace(/\b([ap])\.m\.?/g, '$1m').replace(/[,@]|\b(?:at|on|the|this)\b/g, ' ').replace(/\s+/g, ' ').trim(), wrong = !left;
  /** Takes these words out, wherever they stand. */
  const take = (what: string): (string | undefined)[] | null => { const found = new RegExp(`(?<![a-z\\d])(?:${what})(?![a-z\\d])`).exec(left); if (found) left = `${left.slice(0, found.index)} ${left.slice(found.index + found[0].length)}`.replace(/\s+/g, ' ').trim(); return found; };
  const today = new Date(now), [Y, M, D] = [today.getFullYear(), today.getMonth(), today.getDate()], monday = (8 - today.getDay()) % 7 || 7;
  /** `again`: how much later the next one of it is, in years and in days, when this one is over. */
  let time: [number, number] | null = null, day: Date | null = null, again: [number, number] | null = [0, 1];
  const hour = (h: number, minutes = 0) => { if (time || h > 23 || minutes > 59) wrong = true; time = [h, minutes]; };
  const on = (one: Date, next: typeof again = null) => { if (day) wrong = true; day = one; again = next; }, later = (days: number, next: typeof again = null) => on(new Date(Y, M, D + days), next);
  const date = (d: number, month: number, year?: string) => { const one = new Date(year ? Number(year.slice(-2)) + 2000 : Y, month, d); if (one.getDate() !== d || one.getMonth() !== month) wrong = true; on(one, year ? null : [1, 0]); };

  // From now on.
  const [, count, word_, unit = ''] = take(`(?:in )?(?:(\\d{1,3}) ?|(${Object.keys(COUNTS).join('|')}) )(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?|mo|months?)`) ?? [], n = COUNTS[word_ ?? ''] ?? Number(count);
  if (unit && !n) wrong = true;
  if (/^(m|mi.*|h.*)$/.test(unit)) return left || wrong ? null : now + n * (unit.startsWith('h') ? 3_600_000 : 60_000);
  // A month after the 31st is the last day of a shorter one.
  if (unit) { if (unit.startsWith('mo')) on(new Date(Y, M + n, Math.min(D, new Date(Y, M + n + 1, 0).getDate()))); else later(n * (unit.startsWith('w') ? 7 : 1)); }

  // The time.
  const half = take('(\\d{1,2})(?::(\\d{2}))? ?([ap])m?'), full = take('(\\d{1,2}):(\\d{2})');
  if (half) { if (Number(half[1]) > 12) wrong = true; hour((Number(half[1]) % 12) + (half[3] === 'p' ? 12 : 0), Number(half[2] ?? 0)); }
  if (full) hour(Number(full[1]), Number(full[2]));
  if (take('noon|midday')) hour(12);
  if (take('eod|end of day')) hour(CLOSE);

  // The day.
  const iso = take('(\\d{4})-(\\d{1,2})-(\\d{1,2})'), word = take(`${NTH} (${MONTH})(?: (20\\d\\d))?|(${MONTH}) ${NTH}(?: (20\\d\\d))?`), short = take('(\\d{1,2})([/.])(\\d{1,2})(?:\\2(\\d{4}|\\d{2})?)?');
  if (iso) date(Number(iso[3]), Number(iso[2]) - 1, iso[1]);
  if (word) date(Number(word[1] ?? word[5]), MONTHS.findIndex((one) => one.startsWith((word[2] ?? word[4])!)), word[3] ?? word[6]);
  if (short) {
    const [a, b] = [Number(short[1]), Number(short[3])], { monthFirst, dots } = writes(language);
    // Where dates have no dots, 9.30 is a time. And what can be read in one way only is read in that way.
    if (short[2] === '.' && short[3]!.length === 2 && !short[4] && (!dots || b > 12)) hour(a, b); else if (b > 12 || (a <= 12 && monthFirst && short[2] === '/')) date(b, a - 1, short[4]); else date(a, b - 1, short[4]);
  }
  const [, next, name, span] = take(`(next )?(?:(${DAY})|(weekend|week|month))`) ?? [];
  // "Next" is in the week after this one.
  if (name) { const which = DAYS.findIndex((one) => one.startsWith(name.slice(0, 3))); if (next) later(monday + ((which + 6) % 7)); else later((which - today.getDay() + 7) % 7, [0, 7]); }
  if (span === 'weekend') { if (next) later(monday + 5); else later((13 - today.getDay()) % 7, [0, 7]); } else if (span) { if (!next) wrong = true; if (span === 'week') later(monday); else on(new Date(Y, M + 1, 1)); }
  if (take(`${begun('tomorrow', 3)}|tmrw|tmr`)) later(1);
  if (take('today')) { later(0); if (!left && !time) hour(today.getHours() < AFTERNOON ? AFTERNOON : EVENING); }
  if (take('tonight')) { later(0); if (!left && !time) hour(EVENING); }
  for (const [part, at] of [['morning', MORNING], ['afternoon', AFTERNOON], ['evening', EVENING]] as const) if (take(part) && !left && !time) hour(at);

  // A number that is left is the hour. Nobody means three in the night.
  const number = take('\\d{1,2}|\\d{4}')?.[0];
  if (number) { if (number.length === 4) hour(Number(number.slice(0, 2)), Number(number.slice(2))); else hour(Number(number) + (/^[1-6]$/.test(number) ? 12 : 0)); }
  if (left || wrong || (!day && !time)) return null;
  const [h, minutes] = time ?? [MORNING, 0], first = day ?? today, at = (years: number, days: number) => new Date(first.getFullYear() + years, first.getMonth(), first.getDate() + days, h, minutes).getTime();
  return at(0, 0) > now ? at(0, 0) : again ? at(...(again as [number, number])) : 'past';
}
