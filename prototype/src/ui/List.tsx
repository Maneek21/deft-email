import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Archive, ChevronDown, ChevronRight, Clock, Inbox, Mail, MoveRight, Paperclip, PenLine, RefreshCw, Search, SquareCheck, Trash2, WifiOff, X } from 'lucide-react';
import type { Draft, Group, Thread } from '../lib/types';
import { get, set, useApp, type State } from '../lib/store';
import { GROUPS, isScheduled, itemsOf, lastAt, rowIds, WHERE, type Item } from '../lib/lists';
import { archive, checkMail, compose, many, moveTo, openDraft, reconnect, show, targets, toggleSelect, toggleUnread } from '../lib/actions';
import { client, firstName, MAILBOXES, mailbox, person, TEAM } from '../data/people';
import { clock, dayDiff, dueWord, now, when, whenFull } from '../lib/time';
import { gist, oneLine } from '../lib/html';
import { OPERATORS, parse } from '../lib/search';
import { IconButton, MenuButton, useNarrow, usePhone } from './bits';

const SIZE = { desk: { big: 80, small: 60, head: 38, none: 40 }, phone: { big: 92, small: 70, head: 46, none: 48 } };

function names(thread: Thread): string {
  const ids = [...new Set([...thread.msgs].reverse().map((one) => one.from))];
  const outside = ids.filter((id) => !person(id).team), inside = ids.filter((id) => person(id).team);
  if (!outside.length) { const to = [...new Set(thread.msgs.flatMap((one) => one.to))].filter((id) => !person(id).team); return to.length ? `To ${to.map((id) => person(id).name).join(', ')}` : person(ids[0]).name; }
  if (ids.length === 1) return person(ids[0]).name;
  return [person(outside[0]).name, ...outside.slice(1).map(firstName), ...inside.map((id) => (id === 'ines' ? 'me' : firstName(id)))].join(', ');
}
const failed = (thread: Thread) => thread.msgs.some((one) => one.delivery?.state === 'failed');
export function big(thread: Thread, flat: boolean) { return !flat && thread.group !== 'rest'; }

function Mark({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  const pattern = new RegExp(`(${words.map((one) => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig');
  return <>{text.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</>;
}

type RowProps = { thread: Thread; top: number; height: number; current: boolean; chosen: boolean; choosing: boolean; flat: boolean; showBox: boolean; words: string[]; draft: boolean; index: number; count: number; phone: boolean; tab: boolean };
const NO_WORDS: string[] = [];
const Row = memo(function Row({ thread, top, height, current, chosen, choosing, flat, showBox, words, draft, index, count, phone, tab }: RowProps) {
  const last = thread.msgs[thread.msgs.length - 1];
  const tall = height >= SIZE.desk.big && big(thread, flat);
  const notSent = failed(thread);
  const scheduled = last.delivery?.state === 'scheduled' ? last.delivery.at : 0;
  let snippet = words.length ? oneLine(last.html) : gist(last.html);
  if (words.length) { const at = snippet.toLowerCase().indexOf(words[0]); if (at > 40) snippet = `…${snippet.slice(at - 24)}`; }
  const line: ReactNode = thread.replying ? <span className="tone-progress"><PenLine size={12} aria-hidden="true" /> {firstName(thread.replying.who)} is replying</span>
    : notSent ? <span className="tone-blocked"><AlertCircle size={12} aria-hidden="true" /> {thread.why}</span>
      : scheduled ? <span>Goes out {whenFull(scheduled)}</span>
        : thread.place === 'snoozed' && thread.snoozedUntil ? <span>Back {whenFull(thread.snoozedUntil).toLowerCase().replace(/\b(am|pm)\b/, (x) => x.toUpperCase())}</span> : thread.why;
  const soon = thread.due && dayDiff(thread.due) <= 1;
  const swipe = useSwipe(phone, () => archive([thread.id]), () => set({ overlay: { kind: 'snooze', ids: [thread.id] } }), () => toggleSelect(thread.id));
  const press = (event: React.MouseEvent) => {
    if (swipe.moved.current) return;
    if (event.shiftKey) return toggleSelect(thread.id, true);
    if (event.metaKey || event.ctrlKey || (phone && choosing)) return toggleSelect(thread.id);
    show(thread.id, true);
  };
  return (
    <div role="listitem" aria-setsize={count} aria-posinset={index} className="row" data-row={thread.id} data-current={current} data-chosen={chosen} data-choosing={choosing || undefined} data-unread={thread.unread} data-tall={tall || undefined} style={{ transform: `translateY(${top}px)`, height }}>
      {phone && <div className="row-under" aria-hidden="true"><span><Archive size={18} strokeWidth={1.5} /> Archive</span><span>Snooze <Clock size={18} strokeWidth={1.5} /></span></div>}
      <div className="row-slide" ref={swipe.ref} {...swipe.on}>
        <button type="button" data-main className="row-main" tabIndex={tab ? 0 : -1} aria-current={current || undefined} onClick={press}>
          <span className="row-1"><span className="row-names"><span className="sr-only">{thread.unread ? 'Unread. ' : ''}</span><Mark text={names(thread)} words={words} />{thread.msgs.length > 1 && <span className="row-count">{thread.msgs.length}</span>}</span>
            {thread.msgs.some((one) => one.files?.length) && <Paperclip size={12} strokeWidth={1.7} className="row-clip" role="img" aria-label="Has a file" />}<time>{when(lastAt(thread))}</time></span>
          <span className="row-2"><span className="row-subject"><Mark text={thread.subject} words={words} />{!tall && !line && <span className="row-snippet"> <Mark text={snippet} words={words} /></span>}{!tall && line && <span className="row-snippet"> {line}</span>}</span>
            {draft && <span className="row-draft">Draft</span>}{showBox && mailbox(thread.box).shared && <span className="row-box">{mailbox(thread.box).name}</span>}</span>
          {tall && <span className="row-3"><span className="row-why">{line ?? snippet}</span>{thread.due && !notSent ? <span className="due" data-soon={soon || undefined}><Clock size={11} strokeWidth={2} aria-hidden="true" /><span className="sr-only">Due </span>{dueWord(thread.due)}</span> : null}</span>}
        </button>
        <label className="row-check"><input type="checkbox" checked={chosen} tabIndex={tab ? 0 : -1} aria-label={`Choose ${thread.subject}`} onChange={() => {}} onClick={(event) => toggleSelect(thread.id, event.shiftKey)} /></label>
        {!phone && !choosing && <div className="row-actions">
          <IconButton icon={Archive} label={thread.place === 'archive' ? 'Back to the inbox' : 'Archive'} keys="E" tabIndex={-1} onClick={() => archive([thread.id])} />
          <IconButton icon={Clock} label="Snooze" keys="B" tabIndex={-1} onClick={() => set({ overlay: { kind: 'snooze', ids: [thread.id] } })} />
          <IconButton icon={SquareCheck} label="Make a task" keys="T" tabIndex={-1} onClick={() => set({ overlay: { kind: 'task', ids: [thread.id] } })} />
        </div>}
      </div>
    </div>
  );
});

/** Right archives, left snoozes, a long press starts choosing. The row follows the finger and springs back under a third. */
function useSwipe(on: boolean, right: () => void, left: () => void, long: () => void) {
  const ref = useRef<HTMLDivElement>(null), start = useRef<{ x: number; y: number; id: number; live: boolean } | null>(null), moved = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  if (!on) return { ref, moved, on: {} };
  const place = (x: number, ease = false) => { const el = ref.current; if (!el) return; el.style.transition = ease ? 'transform var(--motion-base) var(--ease-enter)' : 'none'; el.style.transform = x ? `translateX(${x}px)` : ''; el.parentElement!.dataset.swipe = x > 0 ? 'right' : x < 0 ? 'left' : ''; el.parentElement!.dataset.far = String(Math.abs(x) > el.offsetWidth * 0.3); };
  const end = (event: React.PointerEvent) => {
    clearTimeout(timer.current);
    const s = start.current; start.current = null;
    if (!s?.live) return;
    const x = event.clientX - s.x, wide = ref.current!.offsetWidth;
    if (event.type === 'pointerup' && x > wide * 0.3) { place(wide, true); setTimeout(right, 160); }
    else { place(0, true); if (event.type === 'pointerup' && x < -wide * 0.3) setTimeout(left, 120); }
    setTimeout(() => { moved.current = false; }, 50);
  };
  return {
    ref, moved, on: {
      onPointerDown: (event: React.PointerEvent) => { start.current = { x: event.clientX, y: event.clientY, id: event.pointerId, live: false }; moved.current = false; clearTimeout(timer.current); timer.current = setTimeout(() => { if (start.current && !start.current.live) { moved.current = true; start.current = null; long(); setTimeout(() => { moved.current = false; }, 400); } }, 480); },
      onPointerMove: (event: React.PointerEvent) => {
        const s = start.current; if (!s) return;
        const x = event.clientX - s.x, y = event.clientY - s.y;
        if (!s.live) { if (Math.abs(y) > 10) { start.current = null; clearTimeout(timer.current); return; } if (Math.abs(x) < 10) return; s.live = true; moved.current = true; clearTimeout(timer.current); ref.current!.setPointerCapture(s.id); }
        place(x);
      },
      onPointerUp: end, onPointerCancel: end,
    },
  };
}

function DraftRow({ draft, top, height, current }: { draft: Draft; top: number; height: number; current: boolean }) {
  const to = [...draft.to, ...draft.cc].map((id) => person(id).name).join(', ');
  return (
    <div role="listitem" className="row" data-row={draft.id} data-current={current} style={{ transform: `translateY(${top}px)`, height }}>
      <div className="row-slide"><button type="button" data-main className="row-main" onClick={() => openDraft(draft.id)}>
        <span className="row-1"><span className="row-names">{to ? `To ${to}` : 'To no one yet'}</span><time>{draft.savedAt ? when(draft.savedAt) : 'Now'}</time></span>
        <span className="row-2"><span className="row-subject">{draft.subject || '(no subject)'}<span className="row-snippet"> {gist(draft.html)}</span></span>{draft.defty && !draft.defty.edited && <span className="row-box">Defty</span>}</span>
      </button></div>
    </div>
  );
}

function Head({ group, count, unread, top, height, float }: { group: Group; count: number; unread: number; top: number; height: number; float?: boolean }) {
  const shut = useApp((s) => s.collapsed[group]), name = GROUPS.find((one) => one.id === group)!.name;
  const toggle = () => set((s) => ({ collapsed: { ...s.collapsed, [group]: !s.collapsed[group] } }));
  const inside = <button type="button" className="group-head" onClick={toggle} aria-expanded={!shut} tabIndex={float ? -1 : 0}>{shut ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}<span>{name}</span><span className="group-count">{count.toLocaleString('en-US')}{unread > 0 && <span className="sr-only">, {unread} unread</span>}</span></button>;
  if (float) return inside;
  return <div role="listitem" className="group" style={{ transform: `translateY(${top}px)`, height }}><h2>{inside}</h2></div>;
}

/** Draws only the rows in view and a few around them, so 5,000 rows cost the same as 50. */
function Rows({ items, flat, words }: { items: Item[]; flat: boolean; words: string[] }) {
  const phone = usePhone(), importing = useApp((s) => s.sync.state === 'importing'), scroll = useRef<HTMLDivElement>(null), float = useRef<HTMLDivElement>(null);
  const threads = useApp((s) => s.threads), drafts = useApp((s) => s.drafts), current = useApp((s) => s.current), draftOpen = useApp((s) => s.draftOpen), selected = useApp((s) => s.selected), box = useApp((s) => s.box);
  const size = phone ? SIZE.phone : SIZE.desk;
  const drafted = useMemo(() => new Set(Object.values(drafts).map((one) => one.thread)), [drafts]);
  const { tops, heights, total } = useMemo(() => {
    const tops_ = new Float64Array(items.length), heights_ = new Float64Array(items.length);
    let y = 0;
    items.forEach((item, i) => { const h = item.kind === 'head' ? size.head : item.kind === 'none' ? size.none : item.kind === 'draft' ? size.small : threads[item.id] && big(threads[item.id], flat) ? size.big : size.small; tops_[i] = y; heights_[i] = h; y += h; });
    return { tops: tops_, heights: heights_, total: y };
    // A thread keeps its height while its group does; items change with the groups.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, size, flat]);
  const find = useCallback((y: number) => { let low = 0, high = tops.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (tops[mid] <= y) low = mid; else high = mid - 1; } return low; }, [tops]);
  const [range, setRange] = useState({ from: 0, to: 24, first: 0, y: 0 });
  const measure = useCallback(() => {
    const el = scroll.current; if (!el) return;
    const first = find(el.scrollTop);
    if (float.current) { let next = first + 1; while (next < items.length && next < first + 3 && items[next].kind !== 'head') next++; const gap = next < items.length && items[next].kind === 'head' ? tops[next] - el.scrollTop - size.head : 0; float.current.style.transform = gap < 0 ? `translateY(${gap}px)` : ''; }
    const from = Math.max(0, first - 6), to = Math.min(items.length, find(el.scrollTop + el.clientHeight) + 7), y = el.scrollTop > 2 ? 1 : 0;
    setRange((old) => (old.from === from && old.to === to && old.first === first && old.y === y ? old : { from, to, first, y }));
  }, [find, items, tops, size]);
  useLayoutEffect(measure);
  useEffect(() => { const watch = new ResizeObserver(measure); watch.observe(scroll.current!); return () => watch.disconnect(); }, [measure]);

  const followed = useRef<string | null>(null);
  const index = useMemo(() => new Map(items.map((item, i) => [item.kind === 'thread' || item.kind === 'draft' ? item.id : `:${i}`, i])), [items]);
  // The chosen row stays in sight, and takes the keyboard with it when the keyboard is in the list.
  useLayoutEffect(() => {
    const i = current ? index.get(current) : undefined, el = scroll.current;
    // Only when another row is chosen. New mail, or a row that moves, must not pull the list away from under the reader.
    if (i === undefined || !el || followed.current === current) return;
    followed.current = current;
    const head = flat ? 0 : size.head, top = tops[i], bottom = top + heights[i];
    if (top < el.scrollTop + head) el.scrollTop = Math.max(0, top - head - (i === 1 ? size.head : 0)); else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + 6;
    measure();
  }, [current, index]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const active = document.activeElement;
    if (current && (active === document.body || (active?.closest('.rows') && !active.closest('.row-check')))) scroll.current?.querySelector<HTMLElement>('.row[data-current="true"] [data-main]')?.focus({ preventScroll: true });
  }, [current, range]);

  const group = !flat && range.y ? items.slice(0, range.first + 1).reverse().find((one) => one.kind === 'head') : undefined;
  const shown = [];
  const tabOn = current && index.has(current) ? current : (items.find((one) => one.kind === 'thread') as { id: string } | undefined)?.id;
  for (let i = range.from; i < Math.min(range.to, items.length); i++) {
    const item = items[i], top = tops[i], height = heights[i];
    if (item.kind === 'head') shown.push(<Head key={item.group} {...item} top={top} height={height} />);
    else if (item.kind === 'none') shown.push(<p key={`none-${item.group}`} role="listitem" className="group-none" style={{ transform: `translateY(${top}px)`, height }}>{importing ? 'Nothing here yet.' : GROUPS.find((one) => one.id === item.group)!.none}</p>);
    else if (item.kind === 'draft') { if (drafts[item.id]) shown.push(<DraftRow key={item.id} draft={drafts[item.id]} top={top} height={height} current={draftOpen === item.id} />); }
    else if (threads[item.id]) shown.push(<Row key={item.id} thread={threads[item.id]} top={top} height={height} current={current === item.id} chosen={selected.has(item.id)} choosing={selected.size > 0} flat={flat} showBox={box === 'all'} words={words} draft={drafted.has(item.id)} index={i + 1} count={items.length} phone={phone} tab={tabOn === item.id} />);
  }
  return (
    <div className="rows-wrap">
      {group?.kind === 'head' && <div ref={float} className="group-float" aria-hidden="true" style={{ height: size.head }}><Head {...group} top={0} height={size.head} float /></div>}
      <div ref={scroll} className="rows" onScroll={measure} role="list" aria-label="Threads"><div style={{ height: total + 8 }} role="presentation" />{shown}</div>
    </div>
  );
}

function SyncLine() {
  const sync = useApp((s) => s.sync), online = useApp((s) => s.online), since = useApp((s) => s.offlineSince), box = useApp((s) => s.box);
  const searching = useApp((s) => Boolean(s.search?.trim())), name = searching ? 'All mail' : box === 'all' ? 'All mailboxes' : `${mailbox(box).email.split('@')[0]}@`;
  const text = !online ? `Offline since ${clock(since)}` : sync.state === 'checking' ? 'Checking for new mail' : sync.state === 'importing' ? 'Your mail is coming in' : `Checked ${clock(sync.at)}`;
  return <p className="list-note"><span className="ellipsis">{name}</span><span aria-hidden="true">·</span><span role="status" className="keep">{text}</span>
    {online && sync.state !== 'importing' && <IconButton icon={RefreshCw} size={13} label="Check for new mail" className={`tiny${sync.state === 'checking' ? ' spin' : ''}`} onClick={checkMail} />}</p>;
}
/** What is wrong, in one sentence, and the one thing to do about it. */
function Notices() {
  const online = useApp((s) => s.online), expired = useApp((s) => s.expired), since = useApp((s) => s.expiredSince), busy = useApp((s) => s.reconnecting), sync = useApp((s) => s.sync);
  return <>
    {!online && <div className="notice" data-tone="neutral"><WifiOff size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>You are offline.</strong> You can read, write and sort. It all goes out when you are back.</p></div>}
    {online && expired && <div className="notice" data-tone="review" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{mailbox(expired).name} is signed out.</strong> No new mail there since {clock(since)}.</p><button type="button" className="btn primary small" aria-busy={busy} disabled={busy} onClick={reconnect}>{busy ? 'Connecting' : 'Reconnect'}</button></div>}
    {sync.state === 'importing' && <div className="notice column" data-tone="neutral"><p><strong>{sync.done.toLocaleString('en-US')} of about {sync.total.toLocaleString('en-US')}</strong> messages. Newest first, so you can start now.</p><div className="progress" role="progressbar" aria-label="Mail brought in" aria-valuemin={0} aria-valuemax={sync.total} aria-valuenow={sync.done}><span style={{ transform: `scaleX(${sync.done / sync.total})` }} /></div></div>}
  </>;
}

function ChosenBar() {
  const n = useApp((s) => s.selected.size);
  return <div className="list-top chosen-bar"><h1 className="sr-only">Mail</h1><IconButton icon={X} label="Stop choosing" keys="Esc" onClick={() => set({ selected: new Set() })} /><p className="grow" role="status"><strong>{n}</strong> chosen</p>
    <IconButton icon={Archive} label="Archive" keys="E" onClick={() => archive()} /><IconButton icon={Clock} label="Snooze" keys="B" onClick={() => set({ overlay: { kind: 'snooze', ids: targets() } })} /><IconButton icon={Mail} label="Mark read or unread" keys="U" onClick={() => toggleUnread()} /><IconButton icon={SquareCheck} label="Make one task" keys="T" onClick={() => set({ overlay: { kind: 'task', ids: targets() } })} /><IconButton icon={MoveRight} label="Move to another group" keys="V" onClick={() => set({ overlay: { kind: 'move', ids: targets() } })} /><IconButton icon={Trash2} label="Delete" keys="#" onClick={() => moveTo(targets(), 'bin')} /></div>;
}

const put = (text: string) => { set({ search: text }); const field = document.querySelector<HTMLInputElement>('#mail-search'); field?.focus(); };
function SearchHelp() {
  return <div className="search-help"><p>Search names, words and files. To narrow it down:</p><ul>{OPERATORS.map((one) => <li key={one.key}><button type="button" onClick={() => put(`${one.example} `)}><code>{one.example}</code><span>{one.says}</span></button></li>)}</ul></div>;
}
function People({ text }: { text: string }) {
  const word = /(^|\s)([^\s:"]{2,})$/.exec(text)?.[2]?.toLowerCase();
  const clients = useApp((s) => s.clients);
  if (!word) return null;
  const known = new Set<string>();
  const people = [...TEAM, ...clients.flatMap((one) => one.contacts.map(person))].filter((one) => !known.has(one.id) && known.add(one.id) && one.name.toLowerCase().split(' ').some((part) => part.startsWith(word))).slice(0, 2);
  const firms = clients.filter((one) => one.name.toLowerCase().split(' ').some((part) => part.startsWith(word))).slice(0, 1);
  if (!people.length && !firms.length) return null;
  const swap = (operator: string) => put(`${text.slice(0, text.length - word.length)}${operator} `);
  return <div className="search-people">{people.map((one) => <button key={one.id} type="button" className="pill" onClick={() => swap(`from:"${one.name}"`)}>From {one.name}</button>)}{firms.map((one) => <button key={one.id} type="button" className="pill" onClick={() => swap(`client:"${one.name}"`)}>Client {one.name}</button>)}</div>;
}

export function boxItems(s: State) {
  return [{ label: 'All mailboxes', run: () => set({ box: 'all', selected: new Set() }), on: s.box === 'all', keys: ['1'] }, ...MAILBOXES.map((one, i) => ({ label: one.name, note: one.shared ? 'Shared' : 'Only you', run: () => set({ box: one.id, selected: new Set() }), on: s.box === one.id, keys: [String(i + 2)] }))];
}

export function List() {
  const phone = usePhone(), { narrow } = useNarrow();
  const threads = useApp((s) => s.threads), where = useApp((s) => s.where), box = useApp((s) => s.box), collapsed = useApp((s) => s.collapsed), drafts = useApp((s) => s.drafts), search = useApp((s) => s.search), choosing = useApp((s) => s.selected.size > 0), sync = useApp((s) => s.sync.state);
  const items = useMemo(() => itemsOf({ threads, where, box, collapsed, drafts, search }), [threads, where, box, collapsed, drafts, search]);
  const words = useMemo(() => { const query = search ? parse(search) : null; return query ? [...query.words, ...query.tests.filter((one) => ['from', 'subject'].includes(one.key) && !one.not).map((one) => one.value)] : NO_WORDS; }, [search]);
  const place = WHERE.find((one) => one.id === where)!, searching = Boolean(search?.trim()), flat = searching || where !== 'inbox';
  const found = searching ? rowIds(items).length : 0;
  const title = <h1 className="place-title">{searching || (phone && search !== null) ? 'Search' : place.name}</h1>;
  const field = (!phone || search !== null) && (
    <div className="search" data-on={search !== null || undefined}><Search size={16} strokeWidth={1.5} aria-hidden="true" />
      <input id="mail-search" type="text" role="searchbox" aria-label="Search mail" placeholder="Search mail" autoComplete="off" spellCheck={false} value={search ?? ''} onFocus={() => { if (get().search === null) set({ search: '' }); }} onBlur={() => { if (get().search === '' && !phone) setTimeout(() => { if (get().search === '' && document.activeElement?.id !== 'mail-search') set({ search: null }); }, 150); }}
        onChange={(event) => set({ search: event.target.value, current: null, draftOpen: null })}
        onKeyDown={(event) => { const ids = rowIds(itemsOf(get())); if (event.key === 'Escape') { event.preventDefault(); set({ search: null }); event.currentTarget.blur(); } if ((event.key === 'ArrowDown' || event.key === 'Enter') && search?.trim() && ids.length) { event.preventDefault(); show(ids[0], event.key === 'Enter' && phone); event.currentTarget.blur(); } }} />
      {search !== null ? <IconButton icon={X} size={14} label="Close search" className="tiny" onClick={() => set({ search: null })} /> : <kbd>/</kbd>}</div>
  );
  return (
    <section className="list" aria-label="Mail list">
      {choosing ? <ChosenBar /> : (
        <div className="list-top">
          <div className="grow">{(phone || narrow) && search === null ? <button type="button" className="title-button" aria-label={`${place.name}, ${phone ? 'change mailbox' : 'places and mailboxes'}`} onClick={() => set({ overlay: { kind: phone ? 'boxes' : 'menu' } })}>{title}<ChevronDown size={16} aria-hidden="true" /></button> : title}<SyncLine /></div>
          {!phone && <button type="button" className="btn primary" data-tip="New message" data-keys="C" onClick={() => compose('new')}><PenLine size={14} aria-hidden="true" />New<span className="long-word">message</span></button>}
        </div>
      )}
      {field && <div className="search-wrap">{field}</div>}
      {search !== null && !searching ? <SearchHelp /> : <>
        {searching && <div className="search-line"><p role="status">{found ? `${many(found, 'thread')} found` : 'Nothing found'}</p><People text={search!} /></div>}
        {!searching && where === 'inbox' && <Notices />}
        {items.length ? <Rows key={searching ? 'search' : where + box} items={items} flat={flat} words={words} />
          : searching ? <Empty title="Nothing found" text="Check the spelling, or use fewer words. Spam and the bin are only searched when you ask: in:spam." />
            : where === 'inbox' ? (sync === 'importing' ? <Skeleton /> : <Empty title={box === 'all' ? 'Your inbox is empty' : `Nothing in ${mailbox(box).name}`} text="New mail shows up here by itself." />) : <Empty title={place.name} text={place.empty} />}
      </>}
    </section>
  );
}
const Skeleton = () => <div className="skeletons" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <div key={i}><span className="skeleton" style={{ width: `${40 + (i * 13) % 30}%` }} /><span className="skeleton" style={{ width: `${65 + (i * 17) % 30}%` }} /></div>)}</div>;
export function Empty({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><Inbox size={20} strokeWidth={1.5} aria-hidden="true" /></span><div><h2>{title}</h2><p>{text}</p></div>{children}</div>;
}
export { MenuButton, client, isScheduled, now };
