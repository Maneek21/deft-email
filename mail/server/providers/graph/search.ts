/**
 * Search in all of the mailbox. What a person types is read by the same reader as in the search here (server/search/query.ts), so the two never understand it in two ways.
 * Microsoft searches words, people and subjects in its own language, https://learn.microsoft.com/en-us/graph/search-query-parameter#use-search-on-message-collections, and gives the newest thousand at the most. Read, the flag and
 * times are looked at here, because it does not name them there. Where no word is asked for, it filters instead. The two can not go together.
 */
import { readQuery, type Term } from '../../search/query.ts';
import type { Ref } from '../provider.ts';
import { part, type Api } from './api.ts';
import type { Folder, Folders } from './folders.ts';
import { MARKS, timeOf, type Mail } from './mails.ts';

/** The beginning of a word is enough, as in the search here. With other signs in it, or in quotes, it is looked for as it stands. https://learn.microsoft.com/en-us/sharepoint/dev/general-development/keyword-query-language-kql-syntax-reference */
const quote = (text: string, exact: boolean): string => (!exact && /^[\p{L}\p{N}]+$/u.test(text) ? `${text}*` : `\\"${text.replace(/["\\*]/g, ' ').replace(/\s+/g, ' ').trim()}\\"`);
/** One day in the way Microsoft writes it. It counts in the time zone of the mailbox, so a day more is asked for on each side. */
const day = (at: number): string => { const [year, month, date] = new Date(at).toISOString().slice(0, 10).split('-'); return `${month}/${date}/${year}`; };
const DAY = 86_400_000, PAGE = 100, LOOKED = 1000;

/** The newest that fit, spam and the bin included. `me`: the address of the mailbox. */
export async function search(api: Api, folders: Folders, me: string, query: string, limit: number, signal: AbortSignal): Promise<Ref[]> {
  const terms = readQuery(query, api.time.now());
  if (!terms.length || limit < 1) return [];
  await folders.known('person', signal);
  const words: string[] = [], tests: ((mail: Mail) => boolean)[] = [], filters: string[] = [];
  let where: Folder[] | null = null, from: number | null = null;
  const only = (some: Folder[]) => { where = where ? where.filter((one) => some.includes(one)) : some; }, inside = (some: Folder[]) => (mail: Mail) => some.some((one) => one.id === mail.parentFolderId);
  for (const one of terms) {
    const add = (text: string) => { words.push(`${one.not ? 'NOT ' : ''}${text}`); }, test = (look: (mail: Mail) => boolean) => { tests.push((mail) => look(mail) !== Boolean(one.not)); };
    switch (one.is) {
      case 'words': if (/[\p{L}\p{N}]/u.test(one.text)) add(quote(one.text, one.exact)); break;
      case 'from': case 'to': case 'cc': case 'subject': if (/[\p{L}\p{N}]/u.test(one.text)) add(`${one.is}:${one.text.toLowerCase() === 'me' && one.is !== 'subject' ? quote(me, true) : quote(one.text, one.exact)}`); break;
      case 'file': add('hasAttachments:true'); break;
      case 'unread': test((mail) => (mail.isRead === false) === one.on); if (!one.not) filters.push(`isRead eq ${!one.on}`); break;
      case 'starred': test((mail) => mail.flag?.flagStatus === 'flagged'); if (!one.not) filters.push("flag/flagStatus eq 'flagged'"); break;
      case 'before': test((mail) => timeOf(mail) < one.at); break;
      case 'after': test((mail) => timeOf(mail) >= one.at); if (!one.not) from = Math.max(from ?? 0, one.at); break;
      case 'place': {
        // Snoozed is a word of ours: there such a mail lies in the inbox or in the archive, and only the search here knows it.
        if (one.place === 'anywhere' || one.place === 'snoozed') break;
        const some = folders.shown.filter((it) => (one.place === 'archive' ? it.role === 'archive' || it.role === 'folder' : it.role === one.place));
        if (one.not) test(inside(some)); else only(some);
        break;
      }
      case 'label': {
        const low = one.name.toLowerCase(), all = folders.shown.filter((it) => it.role === 'folder'), there = all.find((it) => it.name.toLowerCase() === low) ?? all.find((it) => it.own.toLowerCase() === low);
        if (one.not) { if (there) test(inside([there])); } else only(there ? [there] : []);
      }
    }
  }
  const inHere = where as Folder[] | null;
  // Nothing was named that Microsoft or we could look for.
  if (!words.length && !tests.length && !inHere) return [];
  if (inHere && !inHere.length) return [];
  if (inHere) tests.push(inside(inHere));
  // One folder is asked for itself. With more of them all of the mailbox is, and what lies elsewhere is left out here.
  const path = inHere?.length === 1 ? `mailFolders/${part(inHere[0]!.id)}/messages` : 'messages';
  const last = terms.flatMap((one) => (one.is === 'before' && !one.not ? [one.at] : [])), until = last.length ? Math.min(...last) : null;
  if (words.length) { if (from !== null) words.push(`received>=${day(from - DAY)}`); if (until !== null) words.push(`received<=${day(until + DAY)}`); }
  // A filter begins with what the list is sorted by: https://learn.microsoft.com/en-us/graph/api/user-list-messages#using-filter-and-orderby-in-the-same-query
  const time = [`receivedDateTime ge ${new Date(from ?? 0).toISOString()}`, ...(until === null ? [] : [`receivedDateTime lt ${new Date(until).toISOString()}`])];
  const call = words.length ? { path, query: { $select: MARKS, $search: `"${words.map((one, i) => (!i ? one : one.startsWith('NOT ') ? ` ${one}` : ` AND ${one}`)).join('')}"`, $top: PAGE } } : { path, query: { $select: MARKS, $filter: [...time, ...filters].join(' and '), $orderby: 'receivedDateTime desc', $top: PAGE } };
  const fits = (mail: Mail) => folders.stateOf(mail) !== null && tests.every((test) => test(mail));
  const found = await api.list<Mail>(call, 'person', signal, (all) => all.length >= LOOKED || all.filter(fits).length >= limit);
  return [...new Map(found.filter(fits).sort((a, b) => timeOf(b) - timeOf(a)).map((one) => [one.id, one.id])).keys()].slice(0, limit);
}
