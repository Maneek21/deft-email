/** Search, and the people a person writes with. What is here answers at once. While a mailbox still fills, its provider is asked too, and what it finds comes in like any other mail. */
import type { Deps, Routes } from '../http.ts';
import { rowFor, teamOf } from '../store/lists.ts';
import { turns } from '../store/turns.ts';
import { askProvider, mended } from '../sync/index.ts';
import { find, type Found, type Point } from './find.ts';
import { people } from './people.ts';
import { hadIn } from './who.ts';
import { forProvider, readQuery } from './query.ts';

const PAGE = 50, PEOPLE = 12;
export const routes = (deps: Deps): Routes<'search'> => ({
  async search({ who, in: { q, mailbox, cursor } }) {
    const { store, access } = deps, terms = readQuery(q, store.now()), mailboxes = mailbox ? [mailbox] : access.mailboxes(who), after = cursor ? readPoint(cursor) : null, turn = turns();
    if (!terms.length) return { hits: [], cursor: null, more: 'no' };
    const question = forProvider(terms), asked = question === '' ? [] : mailboxes.map((one) => askProvider(deps, one, question));
    // One more than asked shows whether there is a next page.
    const found = await Promise.all(mailboxes.map(async (one): Promise<Found> => { try { return await find(deps, one, terms, PAGE + 1, hadIn(deps, who, one), after, turn); } catch (error) { return mended(deps, one, error, () => ({ hits: [], until: null })); } }));
    const newer = (a: Point, b: Point) => b.at - a.at || (a.mailbox < b.mailbox ? -1 : a.mailbox > b.mailbox ? 1 : a.id - b.id);
    // Where one mailbox did not get to its end in time, nothing older is shown yet: the next page goes on from there.
    const [until = null] = found.flatMap((one) => one.until ?? []).sort(newer), all = found.flatMap((one) => one.hits).filter((hit) => !until || newer(hit, until) <= 0).sort(newer);
    const page = all.slice(0, PAGE), last = all.length > PAGE ? page.at(-1)! : until, team = teamOf(store, who.person);
    return {
      hits: page.flatMap((hit) => { const row = store.mail(hit.mailbox).row(hit.message.thread); return row ? [{ thread: rowFor(row, who.person.id, team), message: hit.message.id, text: hit.text }] : []; }),
      cursor: last ? Buffer.from(JSON.stringify([last.at, last.mailbox, last.id])).toString('base64url') : null, more: asked.includes('asking') ? 'asking-provider' : asked.includes('broke') ? 'provider-away' : 'no',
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
