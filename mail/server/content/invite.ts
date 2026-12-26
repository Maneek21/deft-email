/** Invitations in mail: reading them, and writing the answer. */
import ICAL from 'ical.js';
import type { Address, Invite } from '../../shared/types.ts';
import { sameEmail } from './addresses.ts';
import { cleanLine, splitOutside } from './headers.ts';
import { LIMITS } from './limits.ts';
import { asUtc, momentIn, zoneName, type Clock } from './zones.ts';

type Line = { name: string; params: Map<string, string>; value: string; raw: string };
type Box = { name: string; lines: Line[]; boxes: Box[]; raw: string[] };

export type ReadInvite = Invite & {
  /** Kept for the answer. */
  source: { event: Box; zones: string[] };
};

/** One calendar file. `mine` are the addresses of the mailbox: they say which answer is ours. `zone` is for times that name no place, in a file that names none either. Left out: the zone of this computer. */
export function readInvite(ics: string, options: { mine?: string[]; method?: string | null; zone?: string } = {}): ReadInvite | null {
  if (ics.length > LIMITS.calendarBytes) return null;
  const calendar = readBoxes(ics);
  if (!calendar) return null;
  const method = (value(calendar, 'METHOD') || options.method || 'PUBLISH').trim().toUpperCase();
  const events = calendar.boxes.filter((box) => box.name === 'VEVENT');
  const event = events.find((box) => !line(box, 'RECURRENCE-ID')) ?? events[0];
  if (!event || !['REQUEST', 'CANCEL', 'REPLY', 'PUBLISH', 'ADD'].includes(method)) return null;

  const zones = calendar.boxes.filter((box) => box.name === 'VTIMEZONE');
  // A time without any zone means the zone the file itself names: in a line of its own, or as its only one.
  const named = [value(calendar, 'X-WR-TIMEZONE').trim(), zones.length === 1 ? value(zones[0]!, 'TZID').trim() : ''];
  const floating = named.find((one) => one && (zoneName(one) !== null || zones.some((box) => value(box, 'TZID').trim() === one))) ?? options.zone ?? (named[0] || zones.length ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const starts = line(event, 'DTSTART');
  const start = starts && readTime(starts, zones, floating);
  if (!start) return null;
  const ends = line(event, 'DTEND');
  let end = ends ? readTime(ends, zones, floating)?.at ?? null : null;
  if (end === null) { const length = duration(value(event, 'DURATION')); end = start.at + (length ?? (start.day ? 86_400_000 : 0)); }
  // A whole day ends at the start of the next one. Some programs write the same day twice.
  if (start.day && end <= start.at) end = start.at + 86_400_000;

  const answers = event.lines.filter((one) => one.name === 'ATTENDEE'), mine = options.mine ?? [];
  const ours = method === 'REPLY' ? answers[0] : answers.find((one) => { const { email } = mailbox(one); return mine.some((other) => sameEmail(other, email)); });
  const said = ours?.params.get('PARTSTAT')?.toUpperCase();
  const cancelled = method === 'CANCEL' || (method !== 'REPLY' && value(event, 'STATUS').toUpperCase() === 'CANCELLED');
  const organiser = line(event, 'ORGANIZER');
  const rule = value(event, 'RRULE');
  return {
    uid: unescape(value(event, 'UID')).slice(0, 2000), title: words(event, 'SUMMARY', 1000) || 'Event without a title', start: Math.max(0, start.at), end: Math.max(0, end, start.at), allDay: start.day,
    place: words(event, 'LOCATION', 1000), organiser: organiser ? mailbox(organiser) : { name: '', email: '' },
    method: cancelled ? 'cancel' : method === 'REPLY' ? 'reply' : method === 'PUBLISH' ? 'publish' : 'request',
    answer: said === 'ACCEPTED' ? 'yes' : said === 'TENTATIVE' ? 'maybe' : said === 'DECLINED' ? 'no' : null,
    repeats: rule ? ruleInWords(rule, zones, named[0] || zones.length ? floating : 'UTC') : line(event, 'RDATE') ? 'On several days' : null,
    source: { event, zones: zones.flatMap((box) => box.raw) },
  };
}

// ── Reading the lines ───────────────────────────────────────────
function readBoxes(ics: string): Box | null {
  const text: string[] = [];
  for (const raw of ics.replace(/^\ufeff/, '').split(/\r\n|\n|\r/)) {
    if (/^[ \t]/.test(raw) && text.length) text[text.length - 1] += raw.slice(1);
    else if (raw.trim()) text.push(raw);
    if (text.length > LIMITS.calendarLines) return null;
  }
  let calendar: Box | null = null;
  const stack: Box[] = [];
  for (const raw of text) {
    const one = readLine(raw);
    // A long text that was broken without the space in front belongs to the line before it.
    if (!one) { const last = stack.at(-1)?.lines.at(-1); if (last && last.value.length < 100_000) last.value += `\\n${raw.trim()}`; continue; }
    if (one.name === 'BEGIN') {
      const box: Box = { name: one.value.trim().toUpperCase(), lines: [], boxes: [], raw: [raw] };
      if (stack.length > 10) return null;
      stack.at(-1)?.boxes.push(box);
      if (box.name === 'VCALENDAR') calendar ??= box;
      stack.push(box);
    } else if (one.name === 'END') { for (const box of stack) box.raw.push(raw); stack.pop(); continue; }
    else stack.at(-1)?.lines.push(one);
    for (const box of stack) if (box.raw[0] !== raw || one.name !== 'BEGIN') box.raw.push(raw);
  }
  return calendar;
}
function readLine(raw: string): Line | null {
  const pieces = splitOutside(raw, ':');
  if (pieces.length < 2) return null;
  const head = splitOutside(pieces[0]!, ';'), name = head[0]!.trim().toUpperCase();
  if (!/^[A-Z0-9-]{1,100}$/.test(name)) return null;
  const params = new Map<string, string>();
  for (const one of head.slice(1)) { const at = one.indexOf('='); if (at > 0) params.set(one.slice(0, at).trim().toUpperCase(), one.slice(at + 1).trim().replace(/^"(.*)"$/, '$1')); }
  return { name, params, value: raw.slice(pieces[0]!.length + 1), raw };
}
const line = (box: Box, name: string): Line | undefined => box.lines.find((one) => one.name === name);
const value = (box: Box, name: string): string => line(box, name)?.value ?? '';
const unescape = (text: string): string => text.replace(/\\([\\;,nN])/g, (_all, letter: string) => letter === 'n' || letter === 'N' ? '\n' : letter);
const words = (box: Box, name: string, limit: number): string => cleanLine(unescape(value(box, name))).slice(0, limit).toWellFormed();
function mailbox(one: Line): Address {
  const email = one.value.trim().replace(/^mailto:/i, '').replace(/[<>\s]/g, '');
  const name = cleanLine((one.params.get('CN') ?? '').replace(/^["']|["']$/g, ''));
  return { name: name.toLowerCase() === email.toLowerCase() ? '' : name.slice(0, 300), email: (email.includes('@') ? email : one.params.get('EMAIL') ?? '').slice(0, 320) };
}

// ── Times ───────────────────────────────────────────────────────
function readTime(one: Line, zones: Box[], floating: string): { at: number; day: boolean } | null {
  const found = /^\s*(\d{4})-?(\d\d)-?(\d\d)(?:T(\d\d):?(\d\d):?(\d\d)?(Z)?)?/.exec(one.value);
  if (!found) return null;
  const [, year, month, day, hour, minute, second, utc] = found;
  const clock: Clock = { year: Number(year), month: Number(month), day: Number(day), hour: Number(hour ?? 0), minute: Number(minute ?? 0), second: Math.min(59, Number(second ?? 0)) };
  if (clock.month < 1 || clock.month > 12 || clock.day < 1 || clock.day > 31 || clock.hour > 24 || clock.minute > 59) return null;
  if (hour === undefined || one.params.get('VALUE')?.toUpperCase() === 'DATE') return { at: Date.UTC(clock.year, clock.month - 1, clock.day), day: true };
  if (utc) return { at: asUtc(clock), day: false };
  const named = one.params.get('TZID') || floating;
  const zone = zoneName(named);
  if (zone) return { at: momentIn(clock, zone), day: false };
  return { at: asUtc(clock) - ownOffset(clock, named, zones) * 1000, day: false };
}

/** The rules that real zones have: one day of one month in each year. Every other rule could go on for days before it says anything. */
const YEARLY = /^(FREQ=YEARLY|INTERVAL=1|WKST=[A-Z]{2}|UNTIL=\w{1,20}|COUNT=\d{1,4}|BYMONTH=\d{1,2}|BYDAY=[+-]?\d?[A-Z]{2}|BYMONTHDAY=-?\d{1,2}(,-?\d{1,2}){0,6})?$/;
const isYearly = (rule: string): boolean => /FREQ=YEARLY/.test(rule) && rule.split(';', 20).every((one) => YEARLY.test(one.trim())) && (/BYMONTH=/.test(rule) || !/BY/.test(rule));
/** A zone nobody knows by name, but whose rules are in the file. */
function ownOffset(clock: Clock, named: string, zones: Box[]): number {
  // An unknown name can only mean the one zone that is there. Of several nobody can say which.
  const box = zones.find((one) => value(one, 'TZID').trim() === named) ?? (zones.length === 1 ? zones[0] : undefined);
  if (!box || box.raw.length > 200 || clock.year < 1970 || clock.year > 2200) return 0;
  const rules = box.boxes.flatMap((one) => one.lines.filter((rule) => rule.name === 'RRULE'));
  const early = box.boxes.some((one) => Number(value(one, 'DTSTART').trim().slice(0, 4)) < 1600);
  if (early || rules.length > 10 || !rules.every((rule) => isYearly(rule.value.toUpperCase()))) return simpleOffset(box);
  try {
    const zone = new ICAL.Timezone(new ICAL.Component(ICAL.parse(box.raw.join('\r\n'))));
    const offset = zone.utcOffset(ICAL.Time.fromData({ ...clock, isDate: false }));
    return Number.isFinite(offset) && Math.abs(offset) <= 15 * 3600 ? offset : 0;
  } catch { return simpleOffset(box); }
}
function simpleOffset(box: Box): number {
  const found = /^\s*([+-])(\d\d)(\d\d)/.exec(value(box.boxes.find((one) => one.name === 'STANDARD') ?? box.boxes[0] ?? box, 'TZOFFSETTO'));
  return found ? (found[1] === '-' ? -1 : 1) * (Number(found[2]) * 3600 + Number(found[3]) * 60) : 0;
}
function duration(text: string): number | null {
  const found = /^\s*([+-])?P(?:(\d{1,4})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,5})H)?(?:(\d{1,6})M)?(?:(\d{1,7})S)?)?/i.exec(text);
  if (!found || found[1] === '-') return null;
  const [weeks, days, hours, minutes, seconds] = found.slice(2).map((one) => Number(one ?? 0)) as [number, number, number, number, number];
  return ((((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
}

// ── Repeats in words ────────────────────────────────────────────
const DAYS = new Map([['MO', 'Monday'], ['TU', 'Tuesday'], ['WE', 'Wednesday'], ['TH', 'Thursday'], ['FR', 'Friday'], ['SA', 'Saturday'], ['SU', 'Sunday']]);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NTH = new Map([[1, 'first'], [2, 'second'], [3, 'third'], [4, 'fourth'], [5, 'fifth'], [-1, 'last'], [-2, 'second to last']]);
const UNITS = new Map([['DAILY', 'day'], ['WEEKLY', 'week'], ['MONTHLY', 'month'], ['YEARLY', 'year'], ['HOURLY', 'hour'], ['MINUTELY', 'minute'], ['SECONDLY', 'second']]);
const and = (list: string[]): string => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;

export function ruleInWords(rule: string, zones: Box[] = [], floating = 'UTC'): string {
  const part = new Map(rule.split(';').map((one) => one.trim().toUpperCase().split('=', 2) as [string, string]));
  const unit = UNITS.get(part.get('FREQ') ?? '');
  if (!unit) return 'Repeats';
  const number = (name: string) => { const said = part.get(name) ?? ''; return /^\d{1,5}$/.test(said) ? Number(said) : 0; };
  const every = number('INTERVAL') || 1;
  let out = every > 1 ? `Every ${every} ${unit}s` : `Every ${unit}`;
  const list = (name: string) => (part.get(name) ?? '').split(',').map((one) => one.trim()).filter(Boolean).slice(0, 40);
  const days = list('BYDAY').map((one) => /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(one)).filter((one) => one !== null);
  const place = list('BYSETPOS')[0], months = list('BYMONTH').map((one) => MONTHS[Number(one) - 1]).filter((one) => one !== undefined), dates = list('BYMONTHDAY').filter((one) => /^-?\d{1,2}$/.test(one));
  const names = days.map((one) => DAYS.get(one[2]!)!), set = new Set(days.map((one) => one[2]!));
  const week = set.size === 5 && !set.has('SA') && !set.has('SU');
  const nth = (raw: string | undefined) => NTH.get(Number(raw ?? 0));
  if (days.length && days.every((one) => !one[1])) {
    if (place && nth(place)) out += ` on the ${nth(place)} ${week ? 'weekday' : set.size === 7 ? 'day' : and(names).replace(/ and /, ' or ')}`;
    else if (week && every === 1 && unit !== 'month' && unit !== 'year') out = 'Every weekday, Monday to Friday';
    else if (set.size < 7) out += ` on ${and(names)}`;
  } else if (days.length) out += ` on the ${and(days.map((one) => `${nth(one[1]) ?? `${one[1]}th`} ${DAYS.get(one[2]!)}`))}`;
  if (dates.length) {
    const said = dates.map((one) => one === '-1' ? 'the last day' : one);
    out += unit === 'year' && months.length === 1 && dates.length === 1 && dates[0] !== '-1' ? ` on ${dates[0]} ${months[0]}` : ` on ${said[0] === 'the last day' && said.length === 1 ? '' : dates.length > 1 ? 'days ' : 'day '}${and(said)}`;
    if (unit === 'year' && months.length === 1 && dates.length === 1 && dates[0] !== '-1') months.length = 0;
  }
  if (months.length) out += ` ${days.length ? 'of' : 'in'} ${and(months)}`;
  const times = number('COUNT');
  if (times > 0) return `${out}, ${times === 1 ? 'once' : `${times} times`}`;
  const until = part.get('UNTIL');
  const last = until ? readTime({ name: 'UNTIL', params: new Map(), value: until, raw: '' }, zones, floating) : null;
  if (last) { const day = new Date(last.at); out += `, until ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`; }
  return out;
}

// ── The answer ──────────────────────────────────────────────────
export type Answer = 'yes' | 'maybe' | 'no';
const SAID = { yes: ['ACCEPTED', 'Accepted', 'will come'], maybe: ['TENTATIVE', 'Maybe', 'may come'], no: ['DECLINED', 'Declined', 'will not come'] } as const;

/** What to send to the organiser. `buildMail` makes the bytes. Null when there is nobody to answer. */
export function inviteAnswer(invite: ReadInvite, answer: Answer, me: Address, now: number): { to: Address; subject: string; text: string; calendar: string } | null {
  if (invite.method !== 'request' || !invite.organiser.email.includes('@') || !invite.uid) return null;
  const event = invite.source.event, [state, word, sentence] = SAID[answer];
  const ours = event.lines.find((one) => one.name === 'ATTENDEE' && sameEmail(mailbox(one).email, me.email));
  const stamp = `${new Date(now).toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const name = (me.name || ours?.params.get('CN') || '').replace(/["\r\n\p{Cc}]/gu, '').trim();
  const same = (names: string[]) => names.flatMap((one) => { const found = line(event, one); return found ? [found.raw] : []; });
  const usesZone = event.lines.some((one) => /^(DTSTART|DTEND|RECURRENCE-ID)$/.test(one.name) && one.params.has('TZID'));
  const lines = [
    'BEGIN:VCALENDAR', 'PRODID:-//Deft//Mail//EN', 'VERSION:2.0', 'CALSCALE:GREGORIAN', 'METHOD:REPLY',
    ...(usesZone ? invite.source.zones : []),
    'BEGIN:VEVENT', ...same(['UID', 'RECURRENCE-ID', 'SEQUENCE', 'DTSTART', 'DTEND', 'DURATION', 'ORGANIZER', 'SUMMARY', 'LOCATION']), `DTSTAMP:${stamp}`,
    `ATTENDEE;PARTSTAT=${state}${name ? `;CN="${name}"` : ''}:mailto:${me.email}`,
    'END:VEVENT', 'END:VCALENDAR',
  ];
  const who = me.name || me.email;
  return { to: invite.organiser, subject: `${word}: ${invite.title}`, text: `${who} ${sentence}: ${invite.title}`, calendar: `${lines.map(fold).join('\r\n')}\r\n` };
}
/** Lines of at most 75 bytes, never cut inside a letter. */
function fold(text: string): string {
  let out = '', size = 0;
  for (const letter of text.toWellFormed().replace(/[\r\n]/g, '')) {
    const bytes = Buffer.byteLength(letter);
    if (size + bytes > 74) { out += '\r\n '; size = 1; }
    out += letter; size += bytes;
  }
  return out;
}
