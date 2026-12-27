/**
 * Looks in one mailbox file. The words come from the index, everything else from the mails themselves, the newest first and only as many as are asked for.
 * Something that is rare in a large mailbox can take a while to find. Others have their turn meanwhile, and after `PATIENCE` it says how far it came, so that the page can ask on from there.
 */
import type { View } from '../content/index.ts';
import type { Deps } from '../http.ts';
import { total, type MailFile, type StoredMessage } from '../store/mailbox.ts';
import { turns } from '../store/turns.ts';
import { fileOf, sql } from '../sync/file.ts';
import { isMuted } from '../threads/mute.ts';
import type { Has } from './who.ts';
import { ownOf } from '../threads/sort.ts';
import type { Term } from './query.ts';
import { excerpt, fold, tokens, type Wanted } from './words.ts';

/** Where a page ended: the time, the mailbox and the number of the last mail. */
export type Point = { at: number; mailbox: string; id: number };
export type Hit = Point & { message: StoredMessage; text: string };
type Of<K extends Term['is']> = Extract<Term, { is: K }>;
const isWords = (term: Term): term is Of<'words' | 'from' | 'to' | 'cc' | 'subject'> => ['words', 'from', 'to', 'cc', 'subject'].includes(term.is);
const isMe = (term: Of<'words' | 'from' | 'to' | 'cc' | 'subject'>) => !term.exact && term.text.toLowerCase() === 'me' && term.is !== 'words' && term.is !== 'subject';

/**
 * One term in the language of the index. The words go in as they were typed, because the index itself takes them apart, and it treats the letters of each alphabet in its own way.
 * Short beginnings of words in our letters would match half of the mailbox, so they count as whole words. In other scripts one or two signs say a lot.
 */
function match({ is, text, exact }: Of<'words' | 'from' | 'to' | 'cc' | 'subject'>): string {
  const last = tokens(text).at(-1) ?? '', phrase = `"${text.normalize('NFC').replace(/["\u0000]/g, ' ')}"${exact || (last.length < 3 && /^[\p{Script=Latin}\p{N}]*$/u.test(last)) ? '' : ' *'}`;
  return is === 'words' ? phrase : `${is === 'subject' ? 'subject' : 'people'} : ${phrase}`;
}
const SOME = 2000, STEP = 1000, HIDDEN = new Set(['spam', 'bin']);
/** How long one search may look. */
export const PATIENCE = { ms: 2000 };
export type Found = { hits: Hit[]; /** Set when it stopped before the end for want of time: everything newer than this was looked at. */ until: Point | null };

/** At most `limit` mails, one for each thread: the newest one that fits. `has`: the threads that whoever is called like that has. `after`: go on behind this point. `turn`: shared by all mailboxes that are searched at once. */
export async function find(deps: Pick<Deps, 'store'>, mailbox: string, terms: Term[], limit: number, has: Has, after: Point | null, turn = turns()): Promise<Found> {
  if (turn.over()) await turn.others();
  const file = fileOf(deps, mailbox), own = ownOf(deps, mailbox), words = terms.filter(isWords).filter((one) => !isMe(one) && tokens(one.text).length);
  const labels = new Map(terms.flatMap((one) => (one.is === 'label' ? [[one.name, labelIds(file, one.name)] as const] : [])));
  if (terms.some((one) => one.is === 'label' && !one.not && !labels.get(one.name)!.length)) return NOTHING;
  const its = new Map(terms.flatMap((one) => (one.is === 'with' ? [[one.name, has(one.name)] as const] : [])));
  if ([...its.values()].includes(null)) return NOTHING;
  // What must be there, and what must not. A field of an address is looked at once more below: the index has all people of a mail in one place.
  const wanted = words.filter((one) => !one.not).map(match), text = wanted.length ? inIndex(file, wanted.join(' AND ')) : null;
  const open = terms.some((one) => one.is === 'place' && !one.not);
  // A place or a label with few threads in it says quicker where to look than the time does.
  const here = [text?.few ?? null, ...terms.filter((one) => !one.not).map((one) => (one.is === 'place' && one.place !== 'anywhere' ? inList(file, [one.place]) : one.is === 'muted' ? inList(file, ['muted']) : one.is === 'label' && !open ? inList(file, labels.get(one.name)!.map((id) => `label:${id}`)) : one.is === 'with' ? inThreads(file, its.get(one.name)!) : null))]
    .filter((one) => one !== null).reduce<Set<number> | null>((all, one) => (all ? new Set([...all].filter((id) => one.has(id))) : one), null);
  if (here && !here.size) return NOTHING;
  const not = words.filter((one) => one.not && (one.is === 'words' || one.is === 'subject')).map((one) => inIndex(file, match(one)));

  const at = (is: 'before' | 'after', turned: 'before' | 'after') => terms.flatMap((one) => ((one.is === 'before' || one.is === 'after') && one.is === (one.not ? turned : is) ? [one.at] : []));
  const from = Math.max(0, ...at('after', 'before')), to = Math.min(Number.MAX_SAFE_INTEGER, ...at('before', 'after'));
  const unread = terms.find((one) => one.is === 'unread'), starred = terms.find((one) => one.is === 'starred'), withFile = terms.find((one) => one.is === 'file'), mine = terms.some((one) => one.is === 'from' && !one.not && isMe(one));
  const where = [...(unread ? [`unread = ${Number(unread.on !== unread.not)}`] : []), ...(starred ? [`starred = ${Number(!starred.not)}`] : []), ...(withFile ? [`json_array_length(head, '$.files') ${withFile.not ? '>= 0' : '> 0'}`] : []), ...(mine ? ['mine = 1'] : [])].join(' AND ');

  const people = (message: StoredMessage, term: Of<'words' | 'from' | 'to' | 'cc' | 'subject'>): boolean => {
    const all = term.is === 'from' ? [message.from] : term.is === 'to' ? message.to : [...message.cc, ...message.bcc];
    if (isMe(term)) return all.some((one) => own.has(one.email.toLowerCase())) || (term.is === 'from' && message.mine);
    const looked = tokens(term.text).join(' ');
    return all.some((one) => [one.name, one.email, `${one.name} ${one.email}`].some((text) => ` ${tokens(text).join(' ')} `.includes(` ${looked}${term.exact || looked.length < 3 ? ' ' : ''}`)));
  };
  const fits = (message: StoredMessage): boolean => {
    if (!open && HIDDEN.has(message.place)) return false;
    return terms.every((term) => {
      switch (term.is) {
        case 'place': return (term.place === 'anywhere' || message.place === term.place) !== term.not;
        case 'file': return message.files.some((one) => !one.inline) !== term.not;
        case 'label': return labels.get(term.name)!.some((id) => message.labels.includes(id)) !== term.not;
        case 'with': return its.get(term.name)!.has(message.thread) !== term.not;
        case 'from': case 'to': case 'cc': return people(message, term) !== term.not;
        case 'unread': return message.unread === (term.on !== term.not);
        case 'starred': return message.starred !== term.not;
        case 'muted': return isMuted(deps, message.thread) !== term.not;
        default: return true;
      }
    });
  };
  const allowed = (id: number) => (!here || here.has(id)) && (!text || text.few !== null || text.has(id)) && !not.some((one) => one.has(id));
  const load = (id: number): StoredMessage | null => { const row = sql(file, 'SELECT name FROM messages WHERE id = ?').get(id) as { name: string } | undefined; return row ? file.message(row.name) : null; };

  // The newest first. A few hits are fetched and put in order; for many it is quicker to walk along the time and to look at who is among them.
  const steps = function* (): Generator<{ id: number; at: number }[]> {
    if (here && here.size <= SOME) {
      const all = sql(file, `SELECT id, at FROM messages WHERE id IN (SELECT value FROM json_each(?)) AND at >= ? AND at < ?${where ? ` AND ${where}` : ''} ORDER BY at DESC, id`).all(JSON.stringify([...here]), from, to) as { id: number; at: number }[];
      yield all;
      return;
    }
    let last = after && after.at < to ? { at: after.at + 1, id: Infinity } : { at: to, id: Infinity };
    for (;;) {
      const some = sql(file, `SELECT id, at FROM messages WHERE at BETWEEN ? AND ? AND (at < ? OR id > ?)${where ? ` AND ${where}` : ''} ORDER BY at DESC, id LIMIT ${STEP}`).all(from, last.at, last.at, last.id) as { id: number; at: number }[];
      if (!some.length) return;
      yield some;
      last = some.at(-1)!;
      if (some.length < STEP) return;
    }
  };
  const behind = (one: { id: number; at: number }) => !after || one.at < after.at || (one.at === after.at && (mailbox > after.mailbox || (mailbox === after.mailbox && one.id > after.id)));
  const seen = new Set<string>(), hits: Hit[] = [], began = performance.now();
  let looked = 0;
  for (const step of steps()) {
    for (const one of step) {
      if (!behind(one)) continue;
      // At least some are looked at each time, so that every page comes further than the last.
      if (looked++ >= 100 && performance.now() - began > PATIENCE.ms) return { hits, until: { ...one, mailbox, id: one.id - 1 } };
      if (turn.over()) await turn.others();
      if (!allowed(one.id)) continue;
      const message = load(one.id);
      if (!message || seen.has(message.thread) || !fits(message)) continue;
      seen.add(message.thread);
      // On a later page: a newer mail of this thread was shown before.
      if (after && (sql(file, 'SELECT id, at FROM messages WHERE thread = ? AND at >= ?').all(message.thread, one.at) as { id: number; at: number }[]).some((other) => !behind(other) && allowed(other.id) && other.at >= from && other.at < to && fits(load(other.id)!))) continue;
      hits.push({ ...one, mailbox, message, text: shown(file, message, words.filter((term) => !term.not)) });
      if (hits.length >= limit) return { hits, until: null };
    }
  }
  return { hits, until: null };
}
const NOTHING: Found = { hits: [], until: null };

const PIECE = 5000;
/**
 * The mails in which the index has these words. `few`: all of them, when they are not many. A word that stands in nearly every mail gives a list as long as the mailbox, and most of it nobody asks for:
 * then the index is asked piece by piece, for the mails that are looked at.
 */
function inIndex(file: MailFile, query: string): { few: Set<number> | null; has(id: number): boolean } {
  const some = sql(file, `SELECT rowid AS id FROM words WHERE words MATCH ? LIMIT ${SOME + 1}`).all(query) as { id: number }[], few = some.length <= SOME ? new Set(some.map((one) => one.id)) : null, pieces = new Map<number, Set<number>>();
  // The index takes its numbers only as whole numbers of SQLite, which is what a BigInt becomes.
  const piece = (n: number) => new Set((sql(file, 'SELECT rowid AS id FROM words WHERE words MATCH ? AND rowid BETWEEN ? AND ?').all(query, BigInt(n * PIECE), BigInt((n + 1) * PIECE - 1)) as { id: number }[]).map((one) => one.id));
  return { few, has(id) { if (few) return few.has(id); const n = Math.floor(id / PIECE), there = pieces.get(n) ?? piece(n); pieces.set(n, there); return there.has(id); } };
}

/** The mails of the threads in these lists, when they are few. Null means: too many to be of help. */
function inList(file: MailFile, lists: string[]): Set<number> | null {
  const few = lists.reduce((sum, list) => sum + total(file.counts(list)).count, 0) <= 5000;
  return few ? new Set(lists.flatMap((list) => (sql(file, 'SELECT m.id FROM lists l JOIN messages m ON m.thread = l.thread WHERE l.list = ?').all(list) as { id: number }[]).map((one) => one.id))) : null;
}

/** The mails of these threads. Null means: of all but some. */
const inThreads = (file: MailFile, threads: ReturnType<Has>): Set<number> | null => (threads instanceof Set ? new Set(sql(file, 'SELECT id FROM messages WHERE thread IN (SELECT value FROM json_each(?))').pluck().all(JSON.stringify([...threads])) as number[]) : null);

/** The words around what was found. When that is only in the subject, a name or a file, the beginning of the mail, or the name of the file. */
function shown(file: MailFile, message: StoredMessage, terms: Wanted[]): string {
  if (!terms.length) return message.snippet;
  const text = file.part<View>(message.id, 'view')?.text ?? '';
  return excerpt(text, terms) ?? message.files.map((one) => excerpt(one.name, terms)).find((one) => one !== null) ?? message.snippet;
}

/** A label by its name, however it is written: `Clients/North`, `north`, `clients-north`. */
function labelIds(file: MailFile, name: string): string[] {
  const plain = (text: string) => fold(text).replace(/[\s_-]+/g, ' ').trim(), wanted = plain(name), all = file.db.prepare('SELECT id, name FROM labels').all() as { id: string; name: string }[];
  const same = all.filter((one) => plain(one.name) === wanted || plain(one.name.replace(/\//g, ' ')) === wanted);
  return (same.length ? same : all.filter((one) => plain(one.name.split('/').at(-1)!) === wanted)).map((one) => one.id);
}
