/**
 * What a person types into the search field, read once and in one place. All of it must fit:
 *   plan                 a word, or the beginning of one     "spring plan"          exactly these words, one after the other
 *   from: to: cc: subject:   only there (from:me too)        has:file   is:unread   is:read   is:starred   is:muted
 *   in:inbox (snoozed, archive, sent, spam, bin, anywhere, or the name of a label)      label:clients
 *   with:ada             who has the thread, in a shared mailbox (with:me and with:nobody too)
 *   before: after:       2026-01-31, 2026-01 or 2026         older_than: newer_than:     3d, 2w, 6m, 1y
 * A minus in front of any of them turns it around. What is not understood is looked for as words.
 */
import type { Place } from '../../shared/types.ts';

export type Term = { not: boolean } & (
  | { is: 'words'; text: string; exact: boolean } | { is: 'from' | 'to' | 'cc' | 'subject'; text: string; exact: boolean }
  | { is: 'file' } | { is: 'unread'; on: boolean } | { is: 'starred' } | { is: 'muted' } | { is: 'place'; place: Place | 'anywhere' } | { is: 'label'; name: string } | { is: 'with'; name: string }
  | { is: 'before' | 'after'; at: number }
);

const PLACES: Record<string, Place | 'anywhere'> = { inbox: 'inbox', snoozed: 'snoozed', archive: 'archive', archived: 'archive', sent: 'sent', spam: 'spam', junk: 'spam', bin: 'bin', trash: 'bin', anywhere: 'anywhere', all: 'anywhere' };
const FIELDS = new Set(['from', 'to', 'cc', 'subject', 'has', 'is', 'in', 'label', 'with', 'before', 'after', 'older_than', 'newer_than', 'older', 'newer']);
const DAY = 86_400_000;

/** The beginning of a day, a month or a year, in UTC. */
function dayOf(text: string): number | null {
  const found = /^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/.exec(text), turned = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text), [year, month, day] = found ? [found[1], found[2] ?? '1', found[3] ?? '1'] : turned ? [turned[3], turned[2], turned[1]] : [];
  if (!year) return null;
  const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return at.getUTCMonth() === Number(month) - 1 && at.getUTCDate() === Number(day) ? at.getTime() : null;
}
/** 3d, 2w, 6m, 1y back from now. Months and years are counted in the calendar. */
function ago(text: string, now: number): number | null {
  const [, count, unit] = /^(\d{1,4})([hdwmy])$/i.exec(text) ?? [];
  if (!count) return null;
  const n = Number(count), at = new Date(now);
  switch (unit!.toLowerCase()) {
    case 'h': return now - n * DAY / 24;
    case 'd': return now - n * DAY;
    case 'w': return now - n * 7 * DAY;
    case 'm': at.setUTCMonth(at.getUTCMonth() - n); return at.getTime();
    default: at.setUTCFullYear(at.getUTCFullYear() - n); return at.getTime();
  }
}
const hasWord = (text: string) => /[\p{L}\p{N}]/u.test(text);

export function readQuery(query: string, now: number): Term[] {
  const terms: Term[] = [], text = query.replace(/[\u201c\u201d\u201e\u00ab\u00bb]/g, '"').replace(/\s+/g, ' ');
  for (const [whole, minus, field, quoted, plain] of text.matchAll(/(-)?(?:([a-z_]+):\s?)?(?:"([^"]*)(?:"|$)|([^\s"]+))/gi)) {
    const not = minus !== undefined, name = field?.toLowerCase() ?? '', value = (quoted ?? plain ?? '').trim(), exact = quoted !== undefined, low = value.toLowerCase();
    const words = (all: string) => { if (hasWord(all)) terms.push({ not, is: 'words', text: all, exact }); };
    // Nothing stands behind "from:" yet.
    if (!value || (!field && !exact && value.endsWith(':') && FIELDS.has(low.slice(0, -1)))) continue;
    if (!FIELDS.has(name)) { words(field ? `${field}:${value}` : value); continue; }
    const at = name === 'before' || name === 'after' ? dayOf(value) : name.startsWith('older') || name.startsWith('newer') ? ago(value, now) : null;
    if (name === 'from' || name === 'to' || name === 'cc' || name === 'subject') { if (hasWord(value)) terms.push({ not, is: name, text: value, exact }); }
    else if (name === 'has' && /^(files?|attachments?)$/.test(low)) terms.push({ not, is: 'file' });
    else if (name === 'is' && (low === 'unread' || low === 'read')) terms.push({ not, is: 'unread', on: low === 'unread' });
    else if ((name === 'is' || name === 'in' || name === 'has') && /^(starred|stars?)$/.test(low)) terms.push({ not, is: 'starred' });
    else if (name === 'is' && low === 'muted') terms.push({ not, is: 'muted' });
    else if ((name === 'in' || name === 'is') && Object.hasOwn(PLACES, low)) terms.push({ not, is: 'place', place: PLACES[low]! });
    else if (name === 'with') { if (hasWord(value)) terms.push({ not, is: 'with', name: value }); }
    else if (name === 'label' || name === 'in') terms.push({ not, is: 'label', name: value });
    else if (at !== null) terms.push({ not, is: name === 'before' || name.startsWith('older') ? 'before' : 'after', at });
    else words(whole.replace(/^-/, ''));
  }
  return terms;
}

/** The same question for the provider, without what it may not understand. It finds more than it should then, never less. Empty when nothing is left to ask. */
export function forProvider(terms: Term[]): string {
  const quote = (text: string, exact: boolean) => (exact || /\s/.test(text) ? `"${text}"` : text), all = terms.filter((one) => !one.not).flatMap((one) => {
    switch (one.is) {
      case 'words': return [quote(one.text, one.exact)];
      case 'from': case 'to': case 'cc': case 'subject': return one.text.toLowerCase() === 'me' && one.is !== 'subject' ? [] : [`${one.is}:${quote(one.text, one.exact)}`];
      default: return [];
    }
  });
  // A day alone would bring half of the mailbox. With words it makes the answer smaller. A day more on each side makes up for the zone of the server.
  const days = terms.filter((one) => !one.not).flatMap((one) => (one.is === 'before' || one.is === 'after' ? [`${one.is}:${new Date(one.at + (one.is === 'before' ? 2 * DAY : -DAY)).toISOString().slice(0, 10)}`] : []));
  return all.length ? [...all, ...days].join(' ') : '';
}
