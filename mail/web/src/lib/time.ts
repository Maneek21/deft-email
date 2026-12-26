/** Times in words, the way the screens say them. */
export const now = () => Date.now();
/** The first moment of the day in which this lies, here. */
export const day = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const f = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', options);
const CLOCK = f({ hour: 'numeric', minute: '2-digit' }), SHORT = f({ weekday: 'short' }), LONG = f({ weekday: 'long' }), DATE = f({ month: 'short', day: 'numeric' }), FULL = f({ weekday: 'short', month: 'short', day: 'numeric' }), YEAR = f({ month: 'short', day: 'numeric', year: 'numeric' }), MONTH = f({ month: 'long', year: 'numeric' });
export const dayDiff = (t: number, from = now()) => Math.round((day(t) - day(from)) / 86_400_000);
export const clock = (t: number) => CLOCK.format(t);
const thisYear = (t: number) => new Date(t).getFullYear() === new Date(now()).getFullYear();
/** For a list: "9:12 AM", "Yesterday", "Fri", "Nov 24". */
export function when(t: number): string {
  const d = dayDiff(t);
  if (d === 0) return clock(t);
  if (d === -1) return 'Yesterday';
  if (d > -7 && d < 0) return SHORT.format(t);
  return thisYear(t) ? DATE.format(t) : YEAR.format(t);
}
const ZONED = f({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
/** In the night when the clocks go back an hour comes twice. Then only the zone says which one is meant. */
export const twice = (t: number): boolean => [30, 60].some((n) => [n, -n].some((by) => toField(t + by * 60_000) === toField(t)));
export const clockFor = (t: number) => (twice(t) ? ZONED : CLOCK).format(t);
/** Over a message: "Today, 9:12 AM", "Fri, Dec 4, 3:10 PM". */
export function whenFull(t: number): string {
  const d = dayDiff(t);
  return `${d === 0 ? 'Today' : d === -1 ? 'Yesterday' : d === 1 ? 'Tomorrow' : thisYear(t) || Math.abs(d) < 60 ? FULL.format(t) : YEAR.format(t)}, ${clockFor(t)}`;
}
/** The same inside a sentence: "today, 9:12 AM". */
export const whenIn = (t: number) => whenFull(t).replace(/^(Today|Yesterday|Tomorrow)/, (word) => word.toLowerCase());
/** The day on which something was begun: "today", "Tuesday", "Nov 24". */
export function sinceDay(t: number): string { const d = dayDiff(t); return d === 0 ? 'today' : d === -1 ? 'yesterday' : d > -7 && d < 0 ? LONG.format(t) : thisYear(t) ? DATE.format(t) : YEAR.format(t); }
export function dueWord(t: number): string {
  const d = dayDiff(t);
  return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d === -1 ? 'Yesterday' : d > 1 && d < 7 ? SHORT.format(t) : DATE.format(t);
}
export const dayName = (t: number) => { const d = dayDiff(t); return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d === -1 ? 'Yesterday' : `${LONG.format(t)}, ${DATE.format(t)}`; };
export const monthName = (t: number) => MONTH.format(t);
export const monthShort = (t: number) => f({ month: 'short' }).format(t);
/** A whole day is a date and no moment: this is the start of the same date here. The server gives it as midnight in UTC. */
export const dateHere = (t: number) => { const day = new Date(t); return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()).getTime(); };
/** `days` from today, at `hour`. */
export function at(days: number, hour: number): number { const d = new Date(now()); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime(); }
/** Value of a datetime-local field, and back. */
export function toField(t: number): string { const d = new Date(t), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
export const fromField = (s: string) => new Date(s).getTime();
