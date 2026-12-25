import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Archive, ArrowUp, ChevronDown, ChevronRight, Clock, Inbox, Mail, MoveRight, Paperclip, PenLine, RefreshCw, Search, SquareCheck, Star, Tag, Trash2, WifiOff, X } from 'lucide-react';
import type { Group, Mailbox, Outgoing, ThreadRow } from '../../../shared/types.ts';
import type { Writing } from '../data/drafts.ts';
import { archive, archiveWord, checkMail, choose, keepPlace, moveTo, prune, show, targets, toggleSelect, toggleStar, toggleUnread, toInbox, visible } from '../lib/actions.ts';
import { intoThread } from '../lib/commands.ts';
import { GROUPS, isRead, itemsOf, placeOf, queries, type Item } from '../lib/lists.ts';
import { framed, get, mail, maySort, set, useApp, useMail } from '../lib/store.ts';
import { clock, dayDiff, dueWord, when, whenFull, whenIn } from '../lib/time.ts';
import { firstName, gist, nameOf, names, pieces } from '../lib/text.ts';
import { enter, leave } from '../search/enter.ts';
import { compose, openDraft, openOut } from '../write/index.tsx';
import { IconButton, usePhone } from './bits.tsx';
import { part } from './Part.tsx';
import { LabelMark, useWideMenu } from './Shell.tsx';
import { STATE } from '../lib/sending.ts';

/** It comes right after the list, see App.tsx. */
export const Results = part(async () => (await import('../search/index.tsx')).Results);

const SIZE = { desk: { big: 80, small: 60, head: 38, none: 40 }, phone: { big: 92, small: 70, head: 46, none: 48 } };
const isBig = (row: ThreadRow, flat: boolean) => !flat && row.group !== 'rest';

type RowProps = { row: ThreadRow; found: string | undefined; marks: RegExp | null | undefined; top: number; height: number; current: boolean; chosen: boolean; choosing: boolean; flat: boolean; box: string | null; label: string | null; draft: boolean; index: number; count: number; phone: boolean; tab: boolean };
const Row = memo(function Row({ row, found, marks, top, height, current, chosen, choosing, flat, box, label, draft, index, count, phone, tab }: RowProps) {
  const tall = isBig(row, flat), { id } = row;
  const writer = useMail((m) => { const [who] = m.writers.get(id) ?? []; return who && who !== m.me?.person.id ? m.person(who) : undefined; });
  const mailbox = useMail((m) => (box ? undefined : m.mailbox(row.mailbox))), may = useMail((m) => maySort(id, m)), names_ = names(row);
  const state = row.sending && row.sending !== 'accepted' ? row.sending : null, wrong = state && STATE[state].wrong;
  const line: ReactNode = writer ? <span className="tone-progress"><PenLine size={12} aria-hidden="true" /> {firstName(writer)} is replying</span>
    : wrong ? <span className="tone-blocked"><AlertCircle size={12} aria-hidden="true" /> {row.why ?? STATE[state].row}</span>
      : state ? <span>{STATE[state].row}</span>
        : row.places.includes('snoozed') && row.snoozedUntil ? <span>Back {whenIn(row.snoozedUntil)}</span> : row.why;
  const swipe = useSwipe(phone && may, () => archive([id]), () => set({ overlay: { kind: 'snooze', ids: [id] } }), () => choose(id));
  const press = (event: React.MouseEvent) => {
    if (swipe.moved.current) return;
    if (event.shiftKey) return toggleSelect(id, true);
    if (event.metaKey || event.ctrlKey || (phone && choosing)) return toggleSelect(id);
    show(id, true);
    // Pressed with a key: the keyboard goes along.
    if (!event.detail) intoThread(id);
  };
  const snippet = gist(row.snippet);
  return (
    <div role="listitem" aria-setsize={count} aria-posinset={index} className="row" data-row={id} data-current={current} data-chosen={chosen} data-choosing={choosing || undefined} data-unread={row.unread} data-tall={tall || undefined} style={{ transform: `translateY(${top}px)`, height }}>
      {phone && <div className="row-under" aria-hidden="true"><span><Archive size={18} strokeWidth={1.5} /> {toInbox([id]) ? 'To the inbox' : 'Archive'}</span><span>Snooze <Clock size={18} strokeWidth={1.5} /></span></div>}
      <div className="row-slide" ref={swipe.ref} {...swipe.on}>
        <button type="button" data-main className="row-main" tabIndex={tab ? 0 : -1} aria-current={current || undefined} onClick={press}>
          <span className="row-1"><span className="row-names"><span className="sr-only">{row.unread ? 'Unread. ' : ''}</span><Marked text={names_} marks={marks} />{row.count > 1 && <span className="row-count"><span className="sr-only">, </span>{row.count}<span className="sr-only"> messages. </span></span>}</span>
            {row.starred && <Star size={12} strokeWidth={1.7} className="row-star" role="img" aria-label="Starred" />}{row.files > 0 && <Paperclip size={12} strokeWidth={1.7} className="row-clip" role="img" aria-label="Has a file" />}<time dateTime={new Date(row.at).toISOString()}>{when(row.at)}</time></span>
          <span className="row-2"><span className="row-subject"><Marked text={row.subject || '(no subject)'} marks={marks} />{!tall && <span className="row-snippet"> {found !== undefined ? pieces(found).map(([words, is], i) => (is ? <mark key={i}>{words}</mark> : words)) : line ?? snippet}</span>}</span>
            {(draft || (row.draft && !mail.drafts.leaving.has(row.draft))) && <span className="row-draft">Draft</span>}<Labels ids={row.labels} not={label} />{mailbox?.shared && <span className="row-box">{mailbox.name}</span>}</span>
          {tall && <span className="row-3"><span className="row-why">{line ?? snippet}</span>{row.due && !wrong ? <span className="due" data-soon={dayDiff(row.due) <= 1 || undefined}><Clock size={11} strokeWidth={2} aria-hidden="true" /><span className="sr-only">Due </span>{dueWord(row.due)}</span> : null}</span>}
        </button>
        <label className="row-check"><input type="checkbox" checked={chosen} tabIndex={tab ? 0 : -1} aria-label={`Choose ${row.subject}`} onChange={() => {}} onClick={(event) => toggleSelect(id, event.shiftKey)} /></label>
        {!phone && !choosing && <div className="row-actions">{may && <>
          <IconButton icon={Archive} label={archiveWord([id])} keys="E" tabIndex={-1} onClick={() => archive([id])} />
          <IconButton icon={Clock} label="Snooze" keys="B" tabIndex={-1} onClick={() => set({ overlay: { kind: 'snooze', ids: [id] } })} /></>}
          <IconButton icon={SquareCheck} label="Make a task" keys="T" tabIndex={-1} onClick={() => set({ overlay: { kind: 'task', id } })} />
        </div>}
      </div>
    </div>
  );
});
function Marked({ text, marks }: { text: string; marks: RegExp | null | undefined }) { return marks ? <>{text.split(marks).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</> : <>{text}</>; }
function Labels({ ids, not }: { ids: string[]; not: string | null }) {
  const known = useMail((m) => m.book.labels), mine = ids.flatMap((id) => (id === not ? [] : known.get(id) ?? []));
  return mine.length ? <span className="row-labels">{mine.slice(0, 2).map((one) => <span key={one.id} className="row-box"><LabelMark label={one} size={11} />{one.name}</span>)}{mine.length > 2 && <span className="row-box">+{mine.length - 2}</span>}</span> : null;
}

/** Right archives, left snoozes, a long press starts choosing. The row follows the finger and springs back under a third. */
function useSwipe(on: boolean, right: () => void, left: () => void, long: () => void) {
  const ref = useRef<HTMLDivElement>(null), start = useRef<{ x: number; y: number; id: number; live: boolean } | null>(null), moved = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  if (!on) return { ref, moved, on: {} };
  const place = (x: number, ease = false) => { const el = ref.current; if (!el) return; el.style.transition = ease ? 'transform var(--motion-base) var(--ease-enter)' : 'none'; el.style.transform = x ? `translateX(${x}px)` : ''; el.parentElement!.dataset.swipe = x > 0 ? 'right' : x < 0 ? 'left' : ''; el.parentElement!.dataset.far = String(Math.abs(x) > el.offsetWidth * 0.3); };
  const end = (event: React.PointerEvent) => {
    clearTimeout(timer.current);
    const s = start.current; start.current = null;
    // The press that ends a long one is no press of its own, however long the finger stayed.
    if (!s?.live) { if (moved.current) setTimeout(() => { moved.current = false; }, 50); return; }
    const x = event.clientX - s.x, wide = ref.current!.offsetWidth;
    if (event.type === 'pointerup' && x > wide * 0.3) { place(wide, true); setTimeout(right, 160); setTimeout(() => place(0), 400); }
    else { place(0, true); if (event.type === 'pointerup' && x < -wide * 0.3) setTimeout(left, 120); }
    setTimeout(() => { moved.current = false; }, 50);
  };
  return {
    ref, moved, on: {
      onPointerDown: (event: React.PointerEvent) => { start.current = { x: event.clientX, y: event.clientY, id: event.pointerId, live: false }; moved.current = false; clearTimeout(timer.current); timer.current = setTimeout(() => { if (start.current && !start.current.live) { moved.current = true; start.current = null; long(); } }, 480); },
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

function DraftRow({ draft, top, height, current }: { draft: Writing; top: number; height: number; current: boolean }) {
  const { to = [], cc = [], subject, html = '' } = draft.body, waits = useMail((m) => Boolean(m.sending(draft.id))), two = useMail((m) => m.drafts.twins(draft.id).length > 0), text = useMemo(() => new DOMParser().parseFromString(html.replace(/<\/(p|div|li)>|<br\s*\/?>/gi, ' $&'), 'text/html').body.textContent ?? '', [html]);
  return (
    <div role="listitem" className="row" data-row={draft.id} data-current={current} style={{ transform: `translateY(${top}px)`, height }}>
      <div className="row-slide"><button type="button" data-main className="row-main" onClick={() => openDraft(draft.id)}>
        <span className="row-1"><span className="row-names">{to.length + cc.length ? `To ${[...to, ...cc].map(nameOf).join(', ')}` : 'To no one yet'}</span><time dateTime={new Date(draft.at).toISOString()}>{when(draft.at)}</time></span>
        <span className="row-2"><span className="row-subject">{subject || '(no subject)'}<span className="row-snippet"> {gist(text)}</span></span>{waits ? <span className="row-box">Waits to go out</span> : two ? <span className="row-draft">Two versions</span> : draft.mayHaveGone ? <span className="row-draft">May have gone</span> : draft.unsaved ? <span className="row-box">Only on this device</span> : draft.draft?.writtenBy && !draft.draft.edited ? <span className="row-box">{draft.draft.writtenBy}</span> : null}</span>
      </button></div>
    </div>
  );
}
function OutRow({ out, top, height, current }: { out: Outgoing; top: number; height: number; current: boolean }) {
  const say = STATE[out.state];
  return (
    <div role="listitem" className="row" data-row={out.id} data-current={current} style={{ transform: `translateY(${top}px)`, height }}>
      <div className="row-slide"><button type="button" data-main className="row-main" onClick={() => openOut(out)}>
        <span className="row-1"><span className="row-names">To {out.to.map(nameOf).join(', ')}</span><time dateTime={new Date(out.goesAt).toISOString()}>{out.state === 'scheduled' ? whenFull(out.goesAt) : when(out.goesAt)}</time></span>
        <span className="row-2"><span className="row-subject">{out.subject || '(no subject)'}<span className={`row-snippet${say.wrong ? ' tone-blocked' : ''}`}> {out.text ?? say.row}</span></span>{out.kind !== 'mail' && <span className="row-box">{out.kind === 'unsubscribe' ? 'Leaves a list' : 'Answer to an invitation'}</span>}</span>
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

/** Someone reads or points at the list right now, so nothing in it may move by itself. */
let touchedAt = 0;
const touch = () => { touchedAt = Date.now(); };

/** Draws only the rows in view and a few around them, so 5,000 rows cost the same as 50. */
export function Rows({ items, flat, marks }: { items: Item[]; flat: boolean; marks?: RegExp | null }) {
  const phone = usePhone(), scroll = useRef<HTMLDivElement>(null), float = useRef<HTMLDivElement>(null);
  const current = useApp((s) => s.current), writing = useApp((s) => s.writing), selected = useApp((s) => s.selected), box = useApp((s) => s.box), label = useApp((s) => s.label), above = useApp((s) => s.above);
  const filling = useMail((m) => fills(m, box)), drafted = useMail((m) => m.drafts.all.size ? m.drafts.list().map((one) => one.body.thread ?? '').join(' ') : '');
  const size = phone ? SIZE.phone : SIZE.desk;
  const { tops, heights, total, index } = useMemo(() => {
    const tops_ = new Float64Array(items.length), heights_ = new Float64Array(items.length), index_ = new Map<string, number>();
    let y = 0;
    items.forEach((item, i) => { const h = item.kind === 'head' ? size.head : item.kind === 'none' ? size.none : item.kind === 'more' ? item.rows * size.small : item.kind === 'thread' && isBig(item.row, flat) ? size.big : size.small; tops_[i] = y; heights_[i] = h; index_.set(item.id, i); y += h; });
    return { tops: tops_, heights: heights_, total: y, index: index_ };
  }, [items, size, flat]);
  const find = useCallback((y: number) => { let low = 0, high = tops.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (tops[mid]! <= y) low = mid; else high = mid - 1; } return low; }, [tops]);
  const [range, setRange] = useState({ from: 0, to: 24, first: 0, y: 0 });
  /** The rows in view and where they stand, to hold them there when the list changes around them. */
  const seen = useRef<{ id: string; y: number }[]>([]), drawn = useRef(items);
  const measure = useCallback(() => {
    const el = scroll.current; if (!el) return;
    const first = find(el.scrollTop), last = find(el.scrollTop + el.clientHeight);
    if (float.current) { let next = first + 1; while (next < items.length && next < first + 3 && items[next]!.kind !== 'head') next++; const gap = next < items.length && items[next]!.kind === 'head' ? tops[next]! - el.scrollTop - size.head : 0; float.current.style.transform = gap < 0 ? `translateY(${gap}px)` : ''; }
    const from = Math.max(0, first - 6), to = Math.min(items.length, last + 7), y = el.scrollTop > 2 ? 1 : 0;
    seen.current = [];
    for (let i = first; i <= Math.min(last, items.length - 1); i++) if (tops[i]! >= el.scrollTop && items[i]!.kind !== 'more') seen.current.push({ id: items[i]!.id, y: tops[i]! - el.scrollTop });
    for (let i = last; i < Math.min(items.length, last + 40); i++) { const item = items[i]!; if (item.kind === 'more') { if (item.run) item.run(); else void mail.load(item.q, true); break; } }
    if (!y && get().above) set({ above: 0 });
    setRange((old) => (old.from === from && old.to === to && old.first === first && old.y === y ? old : { from, to, first, y }));
  }, [find, items, tops, size]);
  // New mail, or a row that moves, must not pull the list away from under the reader. When nobody is there and the list stands at its top, it simply comes in.
  useLayoutEffect(() => {
    const el = scroll.current!;
    if (drawn.current !== items) {
      const before = drawn.current, held = el.scrollTop > 2 || Date.now() - touchedAt < 10_000 || el.matches(':hover');
      drawn.current = items;
      const anchor = held ? seen.current.find((one) => index.has(one.id) && !one.id.startsWith('head-')) : undefined;
      if (anchor) {
        const move = tops[index.get(anchor.id)!]! - anchor.y - el.scrollTop;
        if (Math.abs(move) > 0.5) {
          el.scrollTop += move;
          if (move > 0) { const old = new Set(before.map((one) => one.id)), top = index.get(anchor.id)!; let fresh = 0; for (let i = 0; i < top; i++) { const item = items[i]!; if (item.kind === 'thread' && !old.has(item.id) && mail.arrived.has(item.id)) fresh++; } if (fresh) set((s) => ({ above: s.above + fresh })); }
        }
      }
    }
    measure();
  });
  useEffect(() => { const watch = new ResizeObserver(measure); watch.observe(scroll.current!); return () => watch.disconnect(); }, [measure]);

  const followed = useRef<string | null>(null);
  // The chosen row stays in sight, and takes the keyboard with it when the keyboard is in the list.
  useLayoutEffect(() => {
    const i = current ? index.get(current) : undefined, el = scroll.current;
    if (i === undefined || !el || followed.current === current) return;
    followed.current = current;
    const head = flat ? 0 : size.head, top = tops[i]!, bottom = top + heights[i]!;
    if (top < el.scrollTop + head) el.scrollTop = Math.max(0, top - head - (i === 1 ? size.head : 0)); else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + 6;
    measure();
  }, [current, index]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { keepPlace(); }, [items, current]);
  useEffect(() => {
    const active = document.activeElement;
    if (current && (active === document.body || active?.matches('.rows [data-main]'))) scroll.current?.querySelector<HTMLElement>('.row[data-current="true"] [data-main]')?.focus({ preventScroll: true });
  }, [current, range]);

  const group = !flat && range.y ? items.slice(0, range.first + 1).findLast((one) => one.kind === 'head') : undefined, drafts = useMemo(() => new Set(drafted.split(' ')), [drafted]);
  const shown = [], tabOn = current && index.has(current) ? current : items.find((one) => one.kind === 'thread')?.id;
  // The headings are always there: one that has the keyboard keeps it, however far the list grows.
  const to = Math.min(range.to, items.length), heads = flat ? [] : items.flatMap((one, i) => (one.kind === 'head' ? [i] : []));
  for (const i of [...heads.filter((one) => one < range.from), ...Array.from({ length: Math.max(0, to - range.from) }, (_, n) => range.from + n), ...heads.filter((one) => one >= to)]) {
    const item = items[i]!, top = tops[i]!, height = heights[i]!;
    if (item.kind === 'head') shown.push(<Head key={item.id} group={item.group} count={item.count} unread={item.unread} top={top} height={height} />);
    else if (item.kind === 'none') shown.push(<p key={item.id} role="listitem" className="group-none" style={{ transform: `translateY(${top}px)`, height }}>{filling ? 'Nothing here yet.' : GROUPS.find((one) => one.id === item.group)!.none}</p>);
    else if (item.kind === 'more') shown.push(<More key={item.id} top={top} rows={item.rows} row={size.small} scroll={scroll} />);
    else if (item.kind === 'draft') shown.push(<DraftRow key={item.id} draft={item.draft} top={top} height={height} current={writing === item.id} />);
    else if (item.kind === 'out') shown.push(<OutRow key={item.id} out={item.out} top={top} height={height} current={(current === item.out.thread && current !== null) || writing === item.id} />);
    else shown.push(<Row key={item.id} row={item.row} found={item.found} marks={marks} top={top} height={height} current={current === item.id} chosen={selected.has(item.id)} choosing={selected.size > 0} flat={flat} box={box} label={label} draft={drafts.has(item.id)} index={i + 1} count={items.length} phone={phone} tab={tabOn === item.id} />);
  }
  return (
    <div className="rows-wrap">
      {group?.kind === 'head' && <div ref={float} className="group-float" aria-hidden="true" style={{ height: size.head }}><Head group={group.group} count={group.count} unread={group.unread} top={0} height={size.head} float /></div>}
      {above > 0 && <button type="button" className="new-above" data-under={Boolean(group) || undefined} onClick={() => { set({ above: 0 }); scroll.current?.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }}><ArrowUp size={14} aria-hidden="true" />{above} new</button>}
      <div ref={scroll} className="rows" onScroll={() => { touch(); measure(); }} onPointerMove={touch} onKeyDown={touch} role="list" aria-label="Threads"><div style={{ height: total + 8 }} role="presentation" />{shown}</div>
    </div>
  );
}
/** Room for what is still on its way. Only the lines in view are drawn. */
function More({ top, rows, row, scroll }: { top: number; rows: number; row: number; scroll: React.RefObject<HTMLDivElement | null> }) {
  const el = scroll.current, from = el ? Math.max(0, Math.floor((el.scrollTop - top) / row)) : 0;
  return <div role="listitem" className="row more" style={{ transform: `translateY(${top}px)`, height: rows * row }}><span className="sr-only">More mail is on its way.</span>{Array.from({ length: Math.min(12, rows - from) }, (_, i) => <span key={i} className="skeleton-row" aria-hidden="true" style={{ top: (from + i) * row, height: row }}><span className="skeleton" style={{ width: `${40 + ((from + i) * 13) % 30}%` }} /><span className="skeleton" style={{ width: `${65 + ((from + i) * 17) % 30}%` }} /></span>)}</div>;
}

/** Whether mail still comes in for the first time where one looks. */
const fills = (m: typeof mail, box: string | null) => inView(m.me?.mailboxes, box).some((one) => one.health.state === 'filling');
const inView = (boxes: Mailbox[] | undefined, box: string | null) => (boxes ?? []).filter((one) => !box || one.id === box);
function SyncLine() {
  const line = useMail((m) => m.line), box = useApp((s) => s.box), checking = useApp((s) => s.checking), boxes = useMail((m) => m.me?.mailboxes), mine = inView(boxes, box);
  if (!boxes) return <p className="list-note"><span role="status">{line.up ? 'Opening your mail' : 'Email cannot be reached'}</span></p>;
  const name = !box && boxes.length > 1 ? 'All mailboxes' : mine[0]?.email.split('@')[0], filling = mine.some((one) => one.health.state === 'filling'), times = mine.flatMap((one) => (one.health.state === 'live' ? [one.health.checkedAt] : []));
  const text = !line.up ? `${line.why === 'server' ? 'No answer' : 'Offline'} since ${clock(line.since)}` : checking ? 'Checking for new mail' : filling ? 'Your mail is coming in' : times.length ? `Checked ${when(Math.min(...times))}` : 'Not checked';
  return <p className="list-note"><span className="ellipsis">{name}</span><span aria-hidden="true">·</span><span role="status" className="keep">{text}</span>
    {line.up && !filling && times.length > 0 && <IconButton icon={RefreshCw} size={13} label="Check for new mail" className={`tiny${checking ? ' spin' : ''}`} onClick={() => void checkMail()} />}</p>;
}
/** What is wrong, in one sentence, and the one thing to do about it. */
function Notices() {
  const line = useMail((m) => m.line), box = useApp((s) => s.box), boxes = useMail((m) => m.me?.mailboxes), news = useApp((s) => s.news), old = useMail((m) => m.tooOld), waiting = useMail((m) => m.waiting.length);
  const mine = inView(boxes, box);
  return <>
    {news && <div className="notice" data-tone="review" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{news.title}</strong> {news.text}</p><button type="button" className="btn ghost small" onClick={() => set({ news: null })}>Got it</button></div>}
    {!line.up && <div className="notice" data-tone="neutral"><WifiOff size={16} strokeWidth={1.5} aria-hidden="true" />{old ? <p><strong>You were not here for 30 days.</strong> Your mail shows again when Email can be reached.</p> : <p><strong>{line.why === 'server' ? 'Email does not answer.' : 'You are offline.'}</strong> You can read, write and sort. {waiting ? `${waiting} ${waiting === 1 ? 'change goes' : 'changes go'} out` : 'It all goes out'} when {line.why === 'server' ? 'it is' : 'you are'} back.</p>}</div>}
    {line.up && mine.map(({ id, name, cannotSend, may, health }) => cannotSend && health.state !== 'signed-out' ? <div key={`${id} sending`} className="notice" data-tone="review" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>Sending from {name} does not work.</strong> {cannotSend.text} New mail still comes in.</p>{may === 'manage' ? <button type="button" className="btn primary small" onClick={() => set({ setup: { reconnect: id } })}>Sign in again</button> : null}</div> : null)}
    {line.up && mine.map(({ id, name, may, health }) => health.state === 'signed-out' ? <div key={id} className="notice" data-tone="review" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{name} is signed out.</strong> No new mail there since {when(health.since)}. {health.text}{may === 'manage' ? '' : ' The person who looks after it must sign in again.'}</p>{may === 'manage' && <button type="button" className="btn primary small" onClick={() => set({ setup: { reconnect: id } })}>Sign in again</button>}</div>
      : health.state === 'trouble' ? <div key={id} className="notice" data-tone="review"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{name}: {health.text}</strong> {health.fix}</p></div>
        : health.state === 'filling' ? <div key={id} className="notice column" data-tone="neutral"><p><strong>{health.done.toLocaleString('en-US')}{health.total ? ` of about ${health.total.toLocaleString('en-US')}` : ''}</strong> messages. Newest first, so you can start now.</p>{health.total !== null && <div className="progress" role="progressbar" aria-label={`Mail brought in for ${name}`} aria-valuemin={0} aria-valuemax={health.total} aria-valuenow={health.done}><span style={{ transform: `scaleX(${health.done / health.total})` }} /></div>}</div> : null)}
  </>;
}

function ChosenBar() {
  const n = useApp((s) => s.selected.size), rev = useMail((m) => m.book.rev), word = useMemo(() => archiveWord(), [n, rev]), menu = (kind: 'snooze' | 'move' | 'label') => () => set({ overlay: { kind, ids: targets() } }), phone = usePhone();
  return <div className="list-top chosen-bar"><h1 className="sr-only">Mail</h1><IconButton icon={X} label="Stop choosing" keys="Esc" onClick={() => set({ selected: new Set() })} /><p className="grow" role="status"><strong>{n}</strong><span className="long-word"> chosen</span></p>
    <IconButton icon={word === 'Archive' ? Archive : Inbox} label={word} keys="E" onClick={() => archive()} /><IconButton icon={Clock} label="Snooze" keys="B" onClick={menu('snooze')} /><IconButton icon={Mail} label="Mark read or unread" onClick={() => toggleUnread()} />{!phone && <IconButton icon={Star} label="Star" keys="S" onClick={() => toggleStar()} />}<IconButton icon={Tag} label="Label" keys="L" onClick={menu('label')} /><IconButton icon={MoveRight} label="Move to" keys="V" onClick={menu('move')} /><IconButton icon={Trash2} label="Delete" keys="#" onClick={() => moveTo(targets(), 'bin')} /></div>;
}

export function List() {
  const phone = usePhone(), { wide } = useWideMenu();
  const rev = useMail((m) => m.rev), where = useApp((s) => s.where), box = useApp((s) => s.box), label = useApp((s) => s.label), collapsed = useApp((s) => s.collapsed), search = useApp((s) => s.search), choosing = useApp((s) => s.selected.size > 0);
  const found = useApp((s) => s.found), chosen = useApp((s) => s.selected);
  const phase = useMail((m) => m.phase), labels = useMail((m) => m.book.labels), boxName = useMail((m) => (box ? m.mailbox(box)?.name : null)), written = where === 'drafts' || where === 'scheduled', filling = useMail((m) => !written && fills(m, box ?? (label ? m.book.labels.get(label)?.mailbox : null) ?? null)), known = useMail((m) => m.written || !m.line.up);
  useEffect(() => { if (phase === 'in') mail.look(queries({ where, box, label })); }, [phase, where, box, label]);
  // Its label was deleted, here or somewhere else.
  const gone = phase === 'in' && label !== null && !labels.has(label);
  useEffect(() => { if (gone) set({ where: 'inbox', label: null }); }, [gone]);
  const items = useSteady(useMemo(() => itemsOf(mail, { where, box, label }, collapsed), [rev, where, box, label, collapsed])); // eslint-disable-line react-hooks/exhaustive-deps
  // What has left the list is not chosen any more, before anybody can press something.
  useLayoutEffect(prune, [items, found, search, chosen]);
  const place = placeOf(where), name = label ? labels.get(label)?.name ?? 'Label' : place.name, flat = where !== 'inbox', drawer = phone || framed || !wide;
  const title = <h1 className="place-title ellipsis">{search?.trim() || (phone && search !== null) ? 'Search' : name}</h1>;
  const field = (!phone || search !== null) && (
    <div className="search" data-on={search !== null || undefined}><Search size={16} strokeWidth={1.5} aria-hidden="true" />
      <input id="mail-search" type="text" role="searchbox" aria-label="Search mail" placeholder="Search mail" autoComplete="off" spellCheck={false} value={search ?? ''} onFocus={() => { if (get().search === null) set({ search: '' }); }} onBlur={leave}
        onChange={(event) => set({ search: event.target.value })} onKeyDown={(event) => {
          if (event.key === 'Escape') { event.preventDefault(); set({ search: null }); event.currentTarget.blur(); }
          const text = search?.trim();
          if ((event.key !== 'ArrowDown' && event.key !== 'Enter') || event.nativeEvent.isComposing || !text) return;
          event.preventDefault();
          // A hit of what stands in the field now. Those of the question before may still be on the screen.
          const open = event.key === 'Enter', [first] = get().found?.text === text ? visible() : [];
          if (first) { event.currentTarget.blur(); show(first, open); } else enter.wants = { text, open };
        }} />
      {search !== null ? <IconButton icon={X} size={14} label="Close search" className="tiny" onClick={() => set({ search: null })} /> : <kbd aria-hidden="true">/</kbd>}</div>
  );
  const ready = phase === 'in' && (written ? known : isRead(mail, { where, box, label }));
  return (
    <section className="list" aria-label="Mail list">
      {choosing ? <ChosenBar /> : (
        <div className="list-top">
          <div className="grow">{drawer && search === null ? <button type="button" className="title-button" aria-haspopup="dialog" aria-label={`${name}, ${phone ? 'change mailbox' : 'places and mailboxes'}`} onClick={() => set({ overlay: { kind: phone ? 'boxes' : 'menu' } })}>{title}<ChevronDown size={16} aria-hidden="true" /></button> : title}<SyncLine /></div>
          {!phone && <button type="button" className="btn primary" data-tip="New message" data-keys="C" onClick={() => compose('new')}><PenLine size={14} aria-hidden="true" />New<span className="long-word">message</span></button>}
        </div>
      )}
      {field && <div className="search-wrap">{field}</div>}
      {search !== null ? <Results text={search} /> : <>
        <Notices />
        {items.length ? <Rows key={`${where} ${box} ${label}`} items={items} flat={flat} /> : !ready || filling ? <Skeleton />
          : <Empty title={where === 'inbox' ? (box ? `Nothing in ${boxName}` : 'Your inbox is empty') : label ? `Nothing in ${name}` : `Nothing in ${place.name}`} text={label ? 'Mail you put here is listed here.' : place.empty} />}
      </>}
    </section>
  );
}
/** The same rows in the same order stay the same list: a change elsewhere draws nothing again. */
function useSteady(items: Item[]): Item[] {
  const old = useRef(items), same = old.current.length === items.length && items.every((item, i) => { const was = old.current[i]!; return was.id === item.id && (item.kind === 'thread' ? (was as typeof item).row === item.row : item.kind === 'draft' ? (was as typeof item).draft === item.draft : item.kind === 'out' ? (was as typeof item).out === item.out : item.kind === 'head' ? (was as typeof item).count === item.count && (was as typeof item).unread === item.unread : item.kind === 'more' ? (was as typeof item).rows === item.rows : true); });
  if (!same) old.current = items;
  return old.current;
}
const Skeleton = () => <div className="skeletons" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <div key={i}><span className="skeleton" style={{ width: `${40 + (i * 13) % 30}%` }} /><span className="skeleton" style={{ width: `${65 + (i * 17) % 30}%` }} /></div>)}</div>;
export function Empty({ title, text }: { title: string; text: string }) {
  return <div className="empty"><span className="empty-icon"><Inbox size={20} strokeWidth={1.5} aria-hidden="true" /></span><div><h2>{title}</h2><p>{text}</p></div></div>;
}
