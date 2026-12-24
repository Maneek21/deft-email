/** The prototype's clock starts at Tuesday, December 8, 2026, 10:24 AM and runs from there, so the mail always reads right. */
const START = new Date(2026, 11, 8, 10, 24, 0).getTime();
const loaded = Date.now();
export const now = () => START + (Date.now() - loaded);
/** `at(-1, '16:20')` is yesterday at 4:20 PM. */
export function at(days: number, clock: string): number {
  const [h, m] = clock.split(':').map(Number);
  return new Date(2026, 11, 8 + days, h, m, 0).getTime();
}
const day = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const f = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', options);
const CLOCK = f({ hour: 'numeric', minute: '2-digit' }), SHORT = f({ weekday: 'short' }), LONG = f({ weekday: 'long' }), DATE = f({ month: 'short', day: 'numeric' }), FULL = f({ weekday: 'short', month: 'short', day: 'numeric' }), YEAR = f({ month: 'short', day: 'numeric', year: 'numeric' });
export const dayDiff = (t: number, from = now()) => Math.round((day(t) - day(from)) / 86400000);
export const clock = (t: number) => CLOCK.format(t);
/** For a list: "9:12 AM", "Yesterday", "Fri", "Nov 24". */
export function when(t: number): string {
  const d = dayDiff(t);
  if (d === 0) return clock(t);
  if (d === -1) return 'Yesterday';
  if (d > -7 && d < 0) return SHORT.format(t);
  return new Date(t).getFullYear() === 2026 ? DATE.format(t) : YEAR.format(t);
}
/** Over a message: "Today, 9:12 AM", "Fri, Dec 4, 3:10 PM". */
export function whenFull(t: number): string {
  const d = dayDiff(t);
  const word = d === 0 ? 'Today' : d === -1 ? 'Yesterday' : d === 1 ? 'Tomorrow' : FULL.format(t);
  return `${word}, ${clock(t)}`;
}
/** Reads right on any day: "Tue, Dec 8, 9:31 AM". */
export const stamp = (t: number) => `${FULL.format(t)}, ${clock(t)}`;
export function dueWord(t: number): string {
  const d = dayDiff(t);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d > 1 && d < 7) return SHORT.format(t);
  return DATE.format(t);
}
export const dayName = (t: number) => { const d = dayDiff(t); return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d === -1 ? 'Yesterday' : `${LONG.format(t)}, ${DATE.format(t)}`; };
export function ago(t: number): string {
  const minutes = Math.max(0, Math.round((now() - t) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const d = -dayDiff(t);
  return d <= 1 ? 'yesterday' : `${d} days ago`;
}
/** Value of a datetime-local field, and back. */
export function toField(t: number): string { const d = new Date(t); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
export const fromField = (s: string) => new Date(s).getTime();
export const dateField = (t: number) => toField(t).slice(0, 10);

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** The first date a text names, as a person would read it on the day it was written: "by Friday noon", "tomorrow at 3 PM", "December 15". */
export function dateIn(text: string, written: number): { at: number; words: string } | null {
  const pattern = new RegExp(`\\b(?:(?:by|before|until|on|for|this|next)\\s+)?(today|tomorrow|${DAYS.join('|')}|(?:${MONTHS.join('|')})\\s+\\d{1,2})\\b(?:,?\\s+(?:at\\s+)?(noon|midday|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)))?`, 'i');
  const hit = pattern.exec(text);
  if (!hit) return null;
  const word = hit[1].toLowerCase(), base = new Date(written);
  let date: Date;
  if (word === 'today' || word === 'tomorrow') date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + (word === 'today' ? 0 : 1));
  else if (DAYS.includes(word)) { let add = (DAYS.indexOf(word) - base.getDay() + 7) % 7; if (add === 0) add = 7; date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + add); }
  else { const [month, d] = word.split(/\s+/); date = new Date(base.getFullYear(), MONTHS.indexOf(month), Number(d)); if (date.getTime() < base.getTime() - 30 * 86400000) date.setFullYear(date.getFullYear() + 1); }
  let hour = 17, minute = 0;
  const time = hit[2]?.toLowerCase();
  if (time === 'noon' || time === 'midday') hour = 12;
  else if (time) { const parts = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)/.exec(time)!; hour = Number(parts[1]) % 12 + (parts[3] === 'pm' ? 12 : 0); minute = Number(parts[2] ?? 0); }
  date.setHours(hour, minute, 0, 0);
  return { at: date.getTime(), words: hit[0].trim() };
}
