/** Search, and the people a person writes with. What is here answers at once. While a mailbox still fills, its provider is asked too, and what it finds comes in like any other mail. */
import type { Deps, Routes } from '../http.ts';
import { rowFor, teamOf } from '../store/lists.ts';
import { askProvider, mended } from '../sync/index.ts';
import { find, type Hit, type Point } from './find.ts';
import { people } from './people.ts';
import { forProvider, readQuery } from './query.ts';

const PAGE = 50, PEOPLE = 12;
export const routes = (deps: Deps): Routes<'search'> => ({
  search({ who, in: { q, mailbox, cursor } }) {
    const { store, access } = deps, terms = readQuery(q, store.now()), mailboxes = mailbox ? [mailbox] : access.mailboxes(who), after = cursor ? readPoint(cursor) : null;
    if (!terms.length) return { hits: [], cursor: null, more: 'no' };
    const question = forProvider(terms), asking = question !== '' && mailboxes.map((one) => askProvider(deps, one, question)).includes('asking');
    // One more than asked shows whether there is a next page.
    const all = mailboxes.flatMap((one): Hit[] => { try { return find(deps, one, terms, PAGE + 1, after); } catch (error) { return mended(deps, one, error, () => []); } }).sort((a, b) => b.at - a.at || (a.mailbox < b.mailbox ? -1 : a.mailbox > b.mailbox ? 1 : a.id - b.id));
    const page = all.slice(0, PAGE), last = page.at(-1), team = teamOf(store, who.person);
    return {
      hits: page.flatMap((hit) => { const row = store.mail(hit.mailbox).row(hit.message.thread); return row ? [{ thread: rowFor(row, who.person.id, team), message: hit.message.id, text: hit.text }] : []; }),
      cursor: all.length > PAGE && last ? Buffer.from(JSON.stringify([last.at, last.mailbox, last.id])).toString('base64url') : null, more: asking ? 'asking-provider' : 'no',
    };
  },
  people({ who, in: { q } }) {
    const team = teamOf(deps.store, who.person);
    return { people: people(deps, deps.access.mailboxes(who), q, PEOPLE).map((one) => ({ ...one, team: team.has(one.email) })) };
  },
});

/** A cursor that makes no sense begins at the top. */
function readPoint(cursor: string): Point | null {
  try {
    const [at, mailbox, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    return Number.isSafeInteger(at) && typeof mailbox === 'string' && Number.isSafeInteger(id) ? { at: at as number, mailbox, id: id as number } : null;
  } catch { return null; }
}
