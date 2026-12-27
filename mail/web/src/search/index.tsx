/** Search: help for its words while nothing is typed, then the hits as one types, with the found words marked. It stands in the place of the list. */
import { useEffect, useLayoutEffect, useMemo } from 'react';
import { Search } from 'lucide-react';
import type { Item } from '../lib/lists.ts';
import { show } from '../lib/actions.ts';
import { get, inTeam, isPhone, mail, noLine, set, useApp, useMail } from '../lib/store.ts';
import { many, nameOf } from '../lib/text.ts';
import { Empty } from '../ui/Empty.tsx';
import { Rows, Skeleton } from '../ui/List.tsx';
import { enter, leave } from './enter.ts';
import { deleted, useSearch } from './find.ts';
import { FIELDS } from './here.ts';
import { holders, usePeople } from './people.ts';
import { HELP, lastWith, lastWord, marksOf, swapLast, swapWith, TEAM_HELP } from './words.ts';
import './search.css';

const put = (text: string) => { set({ search: text }); document.querySelector<HTMLInputElement>('#mail-search')?.focus(); };
const Help = () => { const team = useMail(inTeam); return <div className="search-help" onBlur={leave}><p id="search-help">Search names, words and files. To narrow it down:</p><ul aria-labelledby="search-help">{(team ? [...HELP.slice(0, 5), TEAM_HELP, ...HELP.slice(5)] : HELP).map((one) => <li key={one.example}><button type="button" onClick={() => put(`${one.example} `)}><code>{one.example}</code><span>{one.says}</span></button></li>)}</ul></div>; };
/** Whoever is meant by the letters that were typed last: who wrote it, and in a shared mailbox who has it. */
function People({ text }: { text: string }) {
  const word = lastWord(text), people = usePeople(word).slice(0, 2), whose = lastWith(text), team = useMail(inTeam);
  const has = team && (whose !== null || word) ? holders(whose ?? word, whose === null) : [], pill = (key: string, says: string, title: string, to: string) => <button key={key} type="button" className="pill" title={title} onClick={() => put(to)}><span className="ellipsis">{says}</span></button>;
  return people.length || has.length ? <div className="search-people" role="group" aria-label="People">{people.map((one) => pill(one.email, `From ${nameOf(one)}`, one.email, swapLast(text, one)))}{has.map((one) => pill(`has ${one.name}`, one.says, `with:${one.name}`, whose === null ? `${text.slice(0, text.length - word.length)}${swapWith('with:', one.name)}` : swapWith(text, one.name)))}</div> : null;
}

/** Nothing stands behind "from:" yet, so nothing is asked, and nobody hears that nothing was found. "Invoice:" is a word like any other. */
const isBegun = (text: string) => { const [, field] = /^-?([a-z_]+):$/i.exec(text.trim()) ?? []; return field !== undefined && FIELDS.test(field.toLowerCase()); };
export function Results({ text: typed_ }: { text: string }) {
  const text = isBegun(typed_) ? '' : typed_, box = useApp((s) => s.box), name = useMail((m) => (box ? m.mailbox(box)?.name : null)), rev = useMail((m) => m.book.rev), { found, busy, next, again } = useSearch(text, box), typed = found?.text ?? '';
  const marks = useMemo(() => marksOf(typed), [typed]);
  // The rows are the ones of the mail itself, so what is done to them shows here too.
  const items = useMemo<Item[]>(() => {
    if (!found) return [];
    // What was deleted while one looks at the hits goes from them.
    const all: Item[] = found.hits.flatMap((hit): Item[] => { const { id } = hit.thread, row = mail.book.row(id); return row && !deleted(hit) ? [{ kind: 'thread', id, row, found: hit.text }] : []; });
    if (found.cursor) all.push({ kind: 'more', id: 'more-search', q: { where: 'all' }, rows: 3, run: next });
    return all;
  }, [found, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  // The keys that go through a list go through the hits, and an opened hit shows the message where the words stand.
  // Together with the page, so that no key ever goes to a row that is not drawn. And whoever pressed Enter before there was an answer to these words gets the first hit now.
  useLayoutEffect(() => {
    const messages = new Map(found?.hits.map((one) => [one.thread.id, one.message])), ids = items.flatMap((one) => (one.kind === 'thread' ? [one.id] : []));
    set({ found: found && text.trim() ? { text: found.text, box: found.box, hits: new Map(ids.map((id) => [id, messages.get(id)!])), more: Boolean(found.cursor) } : null });
    const { wants } = enter;
    if (!wants || wants.text !== text.trim() || wants.box !== box) { enter.wants = null; return; }
    if (found?.text !== wants.text || found.box !== box || found.problem || (!ids.length && found.more === 'asking')) return;
    enter.wants = null;
    const field = document.querySelector<HTMLInputElement>('#mail-search');
    if (ids[0] && document.activeElement === field) { field?.blur(); show(ids[0], wants.open); }
  }, [items, found, text, box]);
  useEffect(() => () => { if (get().search === null) set({ found: null }); }, []);

  if (!text.trim()) return <><People text={typed_} /><Help /></>;
  const n = items.filter((one) => one.kind === 'thread').length, count = !found ? 'Searching' : found.problem ? 'The search did not work' : n ? `${found.cursor ? `More than ${many(n, 'thread')}` : many(n, 'thread')} found${found.here ? ' on this device' : ''}` : found.more === 'asking' ? 'Nothing here yet' : 'Nothing found';
  return <>
    <div className="search-line" aria-busy={busy}><p><span role="status" className={items.length || !found || found.more === 'asking' ? undefined : 'sr-only'}>{count}{name ? ` in ${name}` : ''}</span>{found?.more === 'asking' && <span className="search-more" role="status"><span className="ring" aria-hidden="true" />Still looking at your mail provider</span>}{found?.more === 'slow' && <button type="button" className="text-link search-more" onClick={again}>Your mail provider is slow. Look again</button>}{found?.more === 'away' && <button type="button" className="text-link search-more" onClick={again}>Your mail provider could not be asked, so there may be more. Look again</button>}</p>
      {found && found.unsure.length > 0 && <p className="search-unsure" role="status">Without a connection {found.unsure.map((one) => `“${one}”`).join(' and ')} can only be looked for in mail whose text is on this device.</p>}
      {box && found && !found.here && <button type="button" className="text-link" onClick={() => { set({ box: null }); if (!isPhone()) document.querySelector<HTMLInputElement>('#mail-search')?.focus(); }}>Look in all mailboxes</button>}</div>
    <People text={text} />
    {items.length ? <Rows key="search" items={items} flat marks={marks} />
      : !found ? <Skeleton flat rows={4} />
        : found.problem ? <div className="empty"><div role="alert"><h2>{found.problem.text.replace(/\.$/, '')}</h2><p>{found.problem.fix}</p></div><button type="button" className="btn secondary small" onClick={again}>Search again</button></div>
          : found.more === 'asking' ? <Empty icon={Search} title="Nothing here yet" text="Your mail provider is asked too. What it finds shows up here by itself." />
            : <Empty icon={Search} title="Nothing found" text={found.here ? `${noLine()}, so only the mail on this device was searched.` : 'Check the spelling, or use fewer words. To look in spam or in the bin, add in:spam or in:bin.'} />}
  </>;
}
