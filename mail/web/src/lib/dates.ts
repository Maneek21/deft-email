/** More about days, for the thread and the windows. What the list needs of it is in time.ts. */
import { dayDiff, f, now } from './time.ts';

const LONG = f({ weekday: 'long', month: 'short', day: 'numeric' }), MONTH = f({ month: 'long', year: 'numeric' }), SHORT = f({ month: 'short' });
export const dayName = (t: number) => { const d = dayDiff(t); return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d === -1 ? 'Yesterday' : LONG.format(t); };
/** The whole of it: "Friday, January 1". Another year is named when it is not the next few weeks. */
const WHOLE = f({ weekday: 'long', month: 'long', day: 'numeric' }), OTHER = f({ weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
export const dayWhole = (t: number) => (new Date(t).getFullYear() === new Date(now()).getFullYear() || dayDiff(t) < 60 ? WHOLE : OTHER).format(t);
export const monthName = (t: number) => MONTH.format(t), monthShort = (t: number) => SHORT.format(t);
/** A whole day is a date and no moment: this is the start of the same date here. The server gives it as midnight in UTC. */
export const dateHere = (t: number) => { const day = new Date(t); return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()).getTime(); };
/** `days` from today, at `hour`. */
export function at(days: number, hour: number): number { const d = new Date(now()); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime(); }
/** The same hour of the next day on which people work. On a Saturday and a Sunday that is Monday. */
export function working(t: number): number { const d = new Date(t), by = [1, 0, 0, 0, 0, 0, 2][d.getDay()]!; return by ? d.setDate(d.getDate() + by) : t; }
/** From the value of a datetime-local field, see `toField`. */
export const fromField = (s: string) => new Date(s).getTime();
