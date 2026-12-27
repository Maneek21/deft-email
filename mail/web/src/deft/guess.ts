/** What a task or an event is likely to be, by plain rules from the mail. Nothing is asked for this, and every field can be changed. No state here. */
import type { DeftPerson, Message, ThreadRow } from '../../../shared/types.ts';
import { firstName, nameOf } from '../lib/text.ts';

export type Found = { /** The first moment of the day, here. */ day: number; /** Minutes after midnight, when the mail names an hour. */ minutes: number | null; words: string };
export const bare = (subject: string) => subject.replace(/^((re|fwd?|aw|wg|sv|antw)\s*:\s*)+/i, '').trim();

// ── A date in the words of a mail ───────────────────────────────
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY = `(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?`, MONTH = `(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const DATE = `(?<iso>\\d{4}-\\d{2}-\\d{2})|(?<dots>\\d{1,2}\\.\\d{1,2}\\.(?:\\d{4})?)|(?<d1>\\d{1,2})(?:st|nd|rd|th)?(?: of)? (?<m1>${MONTH})\\b\\.?(?:,? (?<y1>\\d{4}))?|(?<m2>${MONTH})\\.? (?<d2>\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (?<y2>\\d{4}))?|(?<rel>today|tonight|tomorrow)|(?:(?<which>next|this|coming) )?(?<day>${DAY})\\b`;
/** Only an hour that a clock has. After a day, "10:75", "13pm" and "0:30 pm" are something else, and the day stands without an hour. */
const HOUR = `(?:,? (?:at |by )?(?:(?<noon>noon|midday)|(?<h>1[0-2]|0?[1-9])(?::(?<min>[0-5]\\d))? ?(?<half>am|pm|a\\.m\\.|p\\.m\\.)|(?!00?:\\d\\d ?[ap]\\.?m\\b)(?<h24>[01]?\\d|2[0-3]):(?<min24>[0-5]\\d)(?!\\d)))?`;
/** Words that make a day the last one. */
const LAST = `(?:by|before|until|till|due(?: on| by)?|no later than|not later than|latest(?: on| by)?|deadline(?: is| on)?:?|bis(?: zum)?) (?:the )?`;
const midnight = (y: number, m: number, d: number) => new Date(y, m, d).getTime();

function dayOf(g: Record<string, string | undefined>, from: Date): number | null {
  const [y, m, d] = [from.getFullYear(), from.getMonth(), from.getDate()];
  /** A day that the calendar has. The 31st of February would become a day in March. */
  const real = (year: number, month: number, day: number): number | null => { const at = new Date(year, month, day); return at.getFullYear() === year && at.getMonth() === month && at.getDate() === day ? at.getTime() : null; };
  /** Without a year it is the next one that comes, or one that was over a short while before the mail came: that is what they speak of then, and not the one of a year later. */
  const near = (month: number, day: number, year?: string) => (year ? real(Number(year), month, day) : [y - 1, y, y + 1].map((one) => real(one, month, day)).find((at) => at !== null && at >= midnight(y, m, d - 100)) ?? null);
  if (g.iso) { const [yy, mm, dd] = g.iso.split('-').map(Number) as [number, number, number]; return real(yy, mm - 1, dd); }
  if (g.dots) { const [dd, mm, yy] = g.dots.split('.') as [string, string, string]; return near(Number(mm) - 1, Number(dd), yy || undefined); }
  const name = g.m1 ?? g.m2;
  if (name) return near(MONTHS.indexOf(name.slice(0, 3).toLowerCase()), Number(g.d1 ?? g.d2), g.y1 ?? g.y2);
  if (g.rel) return midnight(y, m, d + (g.rel.toLowerCase() === 'tomorrow' ? 1 : 0));
  // The day that comes next, never the day of the mail itself. "Next Friday" is the one of the week after.
  const wanted = DAYS.findIndex((one) => one.startsWith(g.day!.slice(0, 3).toLowerCase())), ahead = (wanted - from.getDay() + 7) % 7 || 7;
  return midnight(y, m, d + ahead + (g.which?.toLowerCase() === 'next' && ahead <= (7 - from.getDay()) % 7 ? 7 : 0));
}
function minutesOf(g: Record<string, string | undefined>): number | null {
  if (g.noon) return 12 * 60;
  if (g.h24) return Number(g.h24) * 60 + Number(g.min24);
  if (!g.h) return null;
  const hour = Number(g.h) % 12 + (/^p/i.test(g.half!) ? 12 : 0);
  return hour * 60 + Number(g.min ?? 0);
}
/** The first day that is named as the last one, or else the first day named at all. What was over when the mail came, and what is over now, does not count. */
export function findDate(text: string, sentAt: number, now: number): Found | null {
  const from = new Date(sentAt), today = new Date(now), first = midnight(today.getFullYear(), today.getMonth(), today.getDate());
  for (const before of [`\\b${LAST}`, '\\b']) for (const hit of text.replace(/\s+/g, ' ').matchAll(new RegExp(`${before}(?:${DATE})${HOUR}`, 'gi'))) {
    const { day: name, dots } = hit.groups!, marked = before !== '\\b';
    // "It sat there" is no Saturday, and "version 3.12." is no day in December.
    if (name && name.length < 6 && /^[a-z]/.test(name) || dots && dots.length < 8 && !marked) continue;
    const day = dayOf(hit.groups!, from);
    if (day !== null && day >= first && day >= midnight(from.getFullYear(), from.getMonth(), from.getDate())) return { day, minutes: minutesOf(hit.groups!), words: dots ? hit[0].trim() : hit[0].trim().replace(/[.,:]+$/, '') };
  }
  return null;
}

// ── The task ────────────────────────────────────────────────────
const ASKS = /^(?:(?:and|so|also|then|hi|hello)[, ]+)*(?:(?:could|can|would|will) you(?: please| kindly)?|please|kindly)\s+(?:also\s+)?/i, NOT_WORK = /^(?:mind|be able|imagine|believe|see|find attached|note that|do not hesitate|don.t hesitate|feel free|let me know if)/i;
/** What the mail asks for, as somebody would write it on a list: "Could you ask the mill about it?" is "Ask the mill about it". */
export function whatIsAsked(text: string): string | null {
  for (const sentence of text.replace(/\s+/g, ' ').split(/(?<=[.?!])\s+/)) {
    const rest = sentence.replace(/^((hi|hello|dear|good morning|morning|hey)\b[^,.!?]{0,34}[,.!]\s+)+/i, '');
    if (!ASKS.test(rest)) continue;
    const work = rest.replace(ASKS, '').replace(/[\s.?!]+$/, '');
    if (work.length >= 8 && work.length <= 110 && !NOT_WORK.test(work)) return work[0]!.toUpperCase() + work.slice(1);
  }
  return null;
}
/** The mail a task comes from: the last one that was written to us. */
export const lastFrom = (messages: Message[]): Message | undefined => messages.findLast((one) => !one.mine) ?? messages.at(-1);

type Known = { row: ThreadRow; messages: Message[]; me: string; people: DeftPerson[]; projects: { id: string; name: string }[]; labels: string[]; now: number };
export type Guess = { title: string; who: string; due: Found | null; project: string | null };
export function guessTask({ row, messages, me, people, projects, labels, now }: Known): Guess {
  const mail = lastFrom(messages), subject = bare(row.subject) || 'Mail', asked = mail && !mail.mine ? whatIsAsked(mail.text) : null;
  const title = asked ?? (mail && !mail.mine ? `Answer ${firstName(mail.from)}: ${subject}` : subject);
  // "Hi Jonas," to several people is for Jonas.
  const greeted = /^\s*(?:hi|hello|dear|hey|good morning|morning)?[ ,]*(\p{L}[\p{L}-]+)\s*[,!:\n]/iu.exec(mail?.text ?? '')?.[1]?.toLowerCase(), named = greeted ? people.filter((one) => one.name.toLowerCase().split(/\s+/)[0] === greeted) : [];
  const who = row.owner ?? (named.length === 1 && !mail?.mine ? named[0]!.id : me);
  const due = mail ? findDate(mail.text, mail.at, now) : null;
  return { title: title.slice(0, 500), who, due, project: projectIn([subject, ...labels, mail?.text ?? ''], projects) ?? projects[0]?.id ?? null };
}
/** A project whose name stands in the mail, the longest name first. */
function projectIn(texts: string[], projects: { id: string; name: string }[]): string | null {
  const byLength = [...projects].filter((one) => one.name.length > 2).sort((a, b) => b.name.length - a.name.length);
  for (const text of texts) for (const one of byLength) if (new RegExp(`(?<![\\p{L}\\p{N}])${one.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text)) return one.id;
  return null;
}

/** The mail itself, marked line by line. Only when the person asks for it. */
export function quoteOf(mail: Message, when: string): string {
  const text = mail.text.trim(), cut = text.length > 10_000 ? `${text.slice(0, 10_000).trimEnd()}\n…` : text;
  return `${nameOf(mail.from)} wrote on ${when}:\n${cut.split('\n').map((line) => (line.trim() ? `> ${line}` : '>')).join('\n')}`;
}

/** An hour on the day the mail names, or tomorrow at nine. */
export function guessEvent(row: ThreadRow, messages: Message[], now: number): { title: string; start: number; end: number; place: string } {
  const mail = lastFrom(messages), found = mail ? findDate(mail.text, mail.at, now) : null, today = new Date(now), day = new Date(found?.day ?? midnight(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  const at = (minutes: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes).getTime(), begin = found?.minutes ?? 9 * 60;
  return { title: bare(row.subject) || 'Mail', start: at(begin), end: at(begin + 60), place: '' };
}
