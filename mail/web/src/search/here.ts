/**
 * The same question to the mail of this device, for when nobody else can answer it. The words are read as the server reads them (server/search/query.ts), and a test holds the two together.
 * Of some threads only the row is here and not the text. What can not be looked for there is named, so that nobody takes the silence for a no.
 */
import type { Label, Message, Place, Thread, ThreadRow } from '../../../shared/types.ts';

type In = Place | 'anywhere';
export type Term = { not: boolean; /** As it stands in the field. */ typed: string } & (
  | { is: 'words' | 'from' | 'to' | 'cc' | 'subject'; text: string; exact: boolean } | { is: 'file' } | { is: 'unread'; on: boolean } | { is: 'starred' } | { is: 'muted' }
  | { is: 'place'; place: In } | { is: 'label' | 'with'; name: string } | { is: 'before' | 'after'; at: number });
const PLACES: Record<string, In> = { inbox: 'inbox', snoozed: 'snoozed', archive: 'archive', archived: 'archive', sent: 'sent', spam: 'spam', junk: 'spam', bin: 'bin', trash: 'bin', anywhere: 'anywhere', all: 'anywhere' };
export const FIELDS = /^(from|to|cc|subject|has|is|in|label|with|before|after|older_than|newer_than|older|newer)$/;
const DAY = 86_400_000;

/** The beginning of a day, a month or a year, in UTC like at the server. */
function dayOf(text: string): number | null {
  const found = /^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/.exec(text), turned = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text), [year, month, day] = found ? [found[1], found[2] ?? '1', found[3] ?? '1'] : turned ? [turned[3], turned[2], turned[1]] : [];
  const at = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return year && at.getUTCMonth() === Number(month) - 1 && at.getUTCDate() === Number(day) ? at.getTime() : null;
}
/** 3d, 2w, 6m, 1y back from now. Months and years are counted in the calendar. */
function ago(text: string, now: number): number | null {
  const [, count, unit = ''] = /^(\d{1,4})([hdwmy])$/i.exec(text) ?? [], n = Number(count), at = new Date(now), small = unit.toLowerCase();
  if (!count) return null;
  if (small === 'm') return at.setUTCMonth(at.getUTCMonth() - n);
  if (small === 'y') return at.setUTCFullYear(at.getUTCFullYear() - n);
  return now - n * { h: DAY / 24, d: DAY, w: 7 * DAY }[small as 'h']!;
}
const hasWord = (text: string) => /[\p{L}\p{N}]/u.test(text);
export function readTerms(typed: string, now: number): Term[] {
  const terms: Term[] = [], line = typed.replace(/[\u201c\u201d\u201e\u00ab\u00bb]/g, '"').replace(/\s+/g, ' ');
  for (const [whole, minus, field = '', quoted, plain = ''] of line.matchAll(/(-)?(?:([a-z_]+):\s?)?(?:"([^"]*)(?:"|$)|([^\s"]+))/gi)) {
    const base = { not: minus !== undefined, typed: whole.trim() }, name = field.toLowerCase(), text = (quoted ?? plain).trim(), exact = quoted !== undefined, low = text.toLowerCase();
    const words = (all: string) => { if (hasWord(all)) terms.push({ ...base, is: 'words', text: all, exact }); };
    // Nothing stands behind "from:" yet.
    if (!text || (!field && !exact && text.endsWith(':') && FIELDS.test(low.slice(0, -1)))) continue;
    if (!FIELDS.test(name)) { words(field ? `${field}:${text}` : text); continue; }
    const at = name === 'before' || name === 'after' ? dayOf(text) : /^(older|newer)/.test(name) ? ago(text, now) : null;
    if (name === 'from' || name === 'to' || name === 'cc' || name === 'subject') { if (hasWord(text)) terms.push({ ...base, is: name, text, exact }); }
    else if (name === 'has' && /^(files?|attachments?)$/.test(low)) terms.push({ ...base, is: 'file' });
    else if (name === 'is' && (low === 'unread' || low === 'read')) terms.push({ ...base, is: 'unread', on: low === 'unread' });
    else if (/^(is|in|has)$/.test(name) && /^(starred|stars?)$/.test(low)) terms.push({ ...base, is: 'starred' });
    else if (name === 'is' && low === 'muted') terms.push({ ...base, is: 'muted' });
    else if ((name === 'in' || name === 'is') && Object.hasOwn(PLACES, low)) terms.push({ ...base, is: 'place', place: PLACES[low]! });
    else if (name === 'with') { if (hasWord(text)) terms.push({ ...base, is: 'with', name: text }); }
    else if (name === 'label' || name === 'in') terms.push({ ...base, is: 'label', name: text });
    else if (at !== null) terms.push({ ...base, is: name === 'before' || name.startsWith('older') ? 'before' : 'after', at });
    else words(whole.replace(/^-/, ''));
  }
  return terms;
}

const bare = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
const tokens = (text: string): string[] => bare(text).match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
/** The words one after the other. The last one may be the beginning of a longer one, unless it was put in quotes. */
const holds = (text: string, { text: wanted, exact }: { text: string; exact: boolean }) => ` ${tokens(text).join(' ')} `.includes(` ${tokens(wanted).join(' ')}${exact ? ' ' : ''}`);
export type Told = { row: ThreadRow; /** The mail that fits, when its text is here. */ message: Message | null };
export type World = { rows: ThreadRow[]; texts: (id: string) => Thread | undefined; labels: Label[]; /** Our own addresses. */ mine: Set<string>; /** Who may have a thread of a shared mailbox, by its id, and who asks. */ team: Map<string, { id: string; name: string; email: string }[]>; me: string };

/** What fits, the newest first. `unsure`: what was typed and could not be looked for in all of the mail that is here. */
export function searchHere(terms: Term[], { rows, texts, labels, mine, team, me }: World): { found: Told[]; unsure: string[] } {
  const unsure = new Set<string>(), open = terms.some((one) => one.is === 'place' && !one.not), named = (name: string) => labels.filter((one) => one.name.toLowerCase() === name.toLowerCase()).map((one) => one.id);
  const people = (all: { name: string; email: string }[], term: { text: string; exact: boolean }) => (!term.exact && term.text.toLowerCase() === 'me' ? all.some((one) => mine.has(one.email.toLowerCase())) : all.some((one) => holds(one.name, term) || holds(one.email, term) || holds(`${one.name} ${one.email}`, term)));
  /** In a mailbox that is not shared nobody has anything, and it can not be said that nobody does. */
  const has = ({ owner, mailbox }: ThreadRow, { name, not }: { name: string; not: boolean }): boolean => {
    const all = team.get(mailbox), low = name.trim().toLowerCase();
    return low === 'nobody' ? (all ? owner === null : not) : Boolean(all && owner && (low === 'me' ? owner === me : all.some((one) => one.id === owner && (one.email.toLowerCase() === low || holds(one.name, { text: name, exact: false })))));
  };
  /** Null: nobody can say it here. */
  const is = (row: ThreadRow, mail: Message | null, term: Term): boolean | null => {
    // A thread that was moved a moment ago is where its row says.
    const places = mail ? [row.places.includes(mail.place) ? mail.place : row.places.find((one) => one !== 'sent') ?? 'sent'] : row.places;
    switch (term.is) {
      case 'words': return mail ? holds(`${row.subject} ${[mail.from, ...mail.to, ...mail.cc].map((one) => `${one.name} ${one.email}`).join(' ')} ${mail.text} ${mail.files.map((one) => one.name).join(' ')}`, term) : holds(`${row.subject} ${row.people.map((one) => `${one.name} ${one.email}`).join(' ')} ${row.snippet}`, term);
      case 'subject': return holds(row.subject, term);
      case 'from': return mail ? people([mail.from], term) || (mail.mine && !term.exact && term.text.toLowerCase() === 'me') : people(row.people, term);
      case 'to': return mail ? people(mail.to, term) : null;
      case 'cc': return mail ? people([...mail.cc, ...mail.bcc], term) : null;
      case 'file': return mail ? mail.files.some((one) => !one.inline) : row.files > 0;
      case 'unread': return (row.unread && (!mail || mail.unread)) === term.on;
      case 'starred': return row.starred;
      case 'muted': return row.muted === true;
      case 'place': return term.place === 'anywhere' || places.includes(term.place);
      case 'with': return has(row, term);
      case 'label': return named(term.name).some((id) => row.labels.includes(id));
      case 'before': return (mail ?? row).at < term.at;
      case 'after': return (mail ?? row).at >= term.at;
    }
  };
  const fits = (row: ThreadRow, mail: Message | null): boolean => {
    if (!open && (mail && row.places.includes(mail.place) ? [mail.place] : row.places).every((one) => one === 'spam' || one === 'bin')) return false;
    const said = terms.map((term) => ({ term, yes: is(row, mail, term) }));
    // A minus means "not". Where nobody can say it, it takes nothing away, and is named.
    if (!said.every(({ term, yes }) => yes === null || yes !== term.not)) return false;
    const open_ = said.filter(({ yes }) => yes === null);
    for (const { term } of open_) unsure.add(term.typed);
    return open_.every(({ term }) => term.not);
  };
  const found = terms.length ? rows.flatMap((row): Told[] => {
    const messages = texts(row.id)?.messages.filter((one) => !one.missing) ?? [];
    if (!messages.length) return fits(row, null) ? [{ row, message: null }] : [];
    const message = messages.findLast((one) => fits(row, one));
    return message ? [{ row, message }] : [];
  }) : [];
  return { found: found.sort((a, b) => b.row.at - a.row.at), unsure: [...unsure] };
}
/** The words around the first one that was found, marked like those of the server. */
export function pieceOf(text: string, marks: RegExp | null): string {
  const line = text.replace(/\s+/g, ' ').trim(), at = marks ? line.search(marks) : -1, from = at > 40 ? line.indexOf(' ', at - 24) + 1 : 0, some = line.slice(from, from + 160);
  return `${from ? '… ' : ''}${marks ? some.replace(marks, '\u0001$1\u0002') : some}`;
}
