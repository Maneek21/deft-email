import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AlertCircle, Archive, ArrowUp, Bell, ChevronDown, ChevronRight, Clock, Paperclip, PenLine, RefreshCw, Search, SquareCheck, Star, X } from 'lucide-react';
import type { Group, Mailbox, ThreadRow } from '../../../shared/types.ts';
import { fetched } from '../data/client.ts';
import { archive, archiveWord, checkMail, choose, keepPlace, prune, show, targets, toggleSelect, toInbox, visible } from '../lib/actions.ts';
import { intoThread } from '../lib/commands.ts';
import { letters, onLetters } from '../lib/letters.ts';
import { forTeam, GROUPS, isRead, itemsOf, placeOf, queries, type Item } from '../lib/lists.ts';
import { framed, get, inTeam, mail, maySort, set, useApp, useMail, useToday, whenBack, whoHas } from '../lib/store.ts';
import { clock, dayDiff, dueWord, when, whenIn } from '../lib/time.ts';
import { firstName, gist, names, pieces, unanswered } from '../lib/text.ts';
import { enter, leave } from '../search/enter.ts';
import { compose } from '../write/index.tsx';
import { Avatar, IconButton, usePhone } from './bits.tsx';
import { Later, part } from './Part.tsx';
import { LabelMark, useWideMenu } from './Shell.tsx';
import { STATE } from '../lib/sending.ts';

/** It comes right after the list, see App.tsx. */
export const Results = part(() => import('../search/index.tsx'), (it) => it.Results);
// Drafts, what is on its way, and the bar over chosen rows come after the first list.
/** What is wrong, and the automatic reply for as long as it is on. */
const Notices = part(() => import('./Notices.tsx'), (it) => it.Notices, { say: (it) => <Later {...it} /> });
/** On its way while the mail is read. The first rows are drawn together with it, so it pushes nothing down. They do not wait for it longer than a moment. */
const notices = { here: false, come: Promise.race([Notices.ahead(), new Promise((go) => { setTimeout(go, 3000); })]).then(() => { notices.here = true; }) };
/** What a place is for, while there is nothing in it. */
export const Nothing = part(() => import('./Empty.tsx'), (it) => it.Nothing, { say: (it) => <Later {...it} /> });
/** Whether there is anything of that to say. */
const isAmiss = (m: typeof mail, box: string | null) => !m.line.up || inView(m.me?.mailboxes, box).some((one) => one.away || one.cannotSend || one.health.state !== 'live');
const DraftRow = part(() => import('./Seldom.tsx'), (it) => it.DraftRow), OutRow = part(() => import('./Seldom.tsx'), (it) => it.OutRow), HeadBox = part(() => import('./Seldom.tsx'), (it) => it.HeadBox, { say: (it) => <Later {...it} /> });
export const ChosenBar = part(() => import('./Seldom.tsx'), (it) => it.ChosenBar, { wait: <div className="list-top chosen-bar" /> });

/** How rows follow a finger and close up. Asked for together with the first list, so that it is mostly here before a finger is. */
let motion: typeof import('./motion.ts') | null = null, finger: PointerEvent | null = null;
const bringMotion = () => fetched(() => import('./motion.ts')).then((it) => { motion = it; }, () => {});
void bringMotion();
for (const one of ['pointerup', 'pointercancel']) addEventListener(one, () => { finger = null; }, true);
/** How high a row is, with letters as they come. */
const SIZE = { desk: { big: 72, small: 54, head: 38, none: 40 }, phone: { big: 84, small: 64, head: 46, none: 48 } };
const isBig = (row: ThreadRow, flat: boolean) => !flat && row.group !== 'rest';

type RowProps = { row: ThreadRow; found: string | undefined; marks: RegExp | null | undefined; top: number; height: number; current: boolean; chosen: boolean; choosing: boolean; flat: boolean; box: string | null; label: string | null; draft: boolean; index: number; count: number; phone: boolean; tab: boolean; tall: boolean; /** In the list of what one waits for. */ waits: boolean };
const Row = memo(function Row({ row, found, marks, top, height, current, chosen, choosing, flat, box, label, draft, index, count, phone, tab, tall, waits }: RowProps) {
  const { id } = row;
  useToday();
  const writer = useMail((m) => { const [who] = m.writers.get(id) ?? []; return who && who !== m.me?.person.id ? m.person(who) : undefined; });
  // Send was pressed, so it is no draft. While it is still here that is said, and also when nobody can say yet whether it has gone.
  const held = useMail((m) => { const one = m.drafts.ofThread(id), sent = one && m.sending(one.id); return !sent ? null : m.inDoubt(sent) ? 'May have gone out' : !m.line.up || m.deftAway || m.uploads.of(one.id).length ? 'Waits to go out' : ''; });
  const mailbox = useMail((m) => (box ? undefined : m.mailbox(row.mailbox))), may = useMail((m) => maySort(id, m)), names_ = names(row);
  const state = row.sending && row.sending !== 'accepted' ? row.sending : null, wrong = state && STATE[state].wrong;
  const line: ReactNode = writer ? <span className="tone-progress"><PenLine size={12} aria-hidden="true" /> {firstName(writer)} is replying</span>
    : wrong ? <span className="tone-blocked"><AlertCircle size={12} aria-hidden="true" /> {state === 'refused' ? 'Your reply was not sent' : STATE[state].row}</span>
      : state ? <span>{STATE[state].row}</span>
        : row.asks ? `${row.asks.by} asks: ${row.asks.note}` : row.places.includes('snoozed') && row.snoozedUntil ? <span>Back {whenIn(row.snoozedUntil)}</span> : row.waits?.back ? unanswered(row.waits) : waits && row.waits ? <span>Reminds you {whenIn(row.waits.until)}</span> : row.why;
  const later = () => set({ overlay: { kind: waits ? 'remind' : 'snooze', ids: [id] } });
  /** The finger did more than press. */
  const moved = useRef(false);
  const down = (event: React.PointerEvent<HTMLElement>) => { if (!event.isPrimary) return; moved.current = false; const press = finger = event.nativeEvent, el = event.currentTarget, go = () => { if (finger === press) motion?.follow(press, el, moved, { right: () => archive([id]), left: later, long: () => choose(id) }); }; if (motion) go(); else void bringMotion().then(go); };
  const press = (event: React.MouseEvent) => {
    if (moved.current) return;
    if (event.shiftKey) return toggleSelect(id, true);
    if (event.metaKey || event.ctrlKey || (phone && choosing)) return toggleSelect(id);
    show(id, true);
    // Pressed with a key: the keyboard goes along.
    if (!event.detail) intoThread(id);
  };
  // The right button speaks of the row under it, or of all that are chosen when it is one of them. Pressed with a key it has no place of its own.
  const menu = (event: React.MouseEvent) => { event.preventDefault(); const { left, bottom } = event.currentTarget.getBoundingClientRect(), { clientX: x, clientY: y } = event; set({ overlay: { kind: 'more', ids: chosen ? targets() : [id], at: x || y ? new DOMRect(x, y, 0, 0) : new DOMRect(left + 24, bottom - 24, 0, 0) } }); };
  const asked = useApp(({ overlay }) => Boolean(overlay && 'at' in overlay && 'ids' in overlay && overlay.at && overlay.ids.includes(id)));
  const snippet = gist(row.snippet);
  return (
    <div role="listitem" {...(phone ? {} : { onContextMenu: menu })} aria-setsize={count} aria-posinset={index} className="row" data-at={id} data-row={id} data-current={current} data-chosen={chosen} data-asked={asked || undefined} data-choosing={choosing || undefined} data-unread={row.unread} data-tall={tall || undefined} style={{ transform: `translateY(${top}px)`, height }}>
      {phone && <div className="row-under" aria-hidden="true"><span><Archive size={18} strokeWidth={1.5} /> {toInbox([id]) ? 'To the inbox' : 'Archive'}</span><span>{waits ? <>Remind me <Bell size={18} strokeWidth={1.5} /></> : <>Snooze <Clock size={18} strokeWidth={1.5} /></>}</span></div>}
      <div className="row-slide" onPointerDown={phone && may ? down : undefined}>
        <button type="button" data-main className="row-main" tabIndex={tab ? 0 : -1} aria-current={current || undefined} onClick={press}>
          <span className="row-1"><span className="row-names"><span className="sr-only">{row.unread ? 'Unread. ' : ''}</span><bdi><Marked text={names_} marks={marks} /></bdi>{row.count > 1 && <span className="row-count"><span className="sr-only">, </span>{row.count}<span className="sr-only"> messages. </span></span>}</span>
            {row.owner && <Has id={row.owner} box={row.mailbox} />}{row.starred && <Star size={12} strokeWidth={1.7} className="row-star" role="img" aria-label="Starred" />}{row.files > 0 && <Paperclip size={12} strokeWidth={1.7} className="row-clip" role="img" aria-label="Has a file" />}<time dateTime={new Date(row.at).toISOString()}>{when(row.at)}</time></span>
          <span className="row-2"><span className="row-subject" dir="auto"><Marked text={row.subject || '(no subject)'} marks={marks} />{!tall && <span className="row-snippet"> {found !== undefined ? pieces(found).map(([words, is], i) => (is ? <mark key={i}>{words}</mark> : words)) : line ?? snippet}</span>}</span>
            {held ? <span className="row-box">{held}</span> : held === null && (draft || (row.draft && !mail.drafts.leaving.has(row.draft))) && <span className="row-draft">Draft</span>}<Labels ids={row.labels} not={label} />{row.muted && <span className="row-box">Muted</span>}{mailbox?.shared && <span className="row-box">{mailbox.name}</span>}</span>
          {tall && <span className="row-3"><span className="row-why" dir="auto">{line ?? snippet}</span>{row.due && !wrong ? <span className="due" data-soon={dayDiff(row.due) <= 1 || undefined}><Clock size={11} strokeWidth={2} aria-hidden="true" /><span className="sr-only">Due </span>{dueWord(row.due)}</span> : null}</span>}
        </button>
        <label className="row-check"><input type="checkbox" checked={chosen} tabIndex={tab ? 0 : -1} aria-label={`Choose ${row.subject}`} onChange={() => {}} onClick={(event) => toggleSelect(id, event.shiftKey)} /></label>
        {!phone && !choosing && <div className="row-actions">{may && <>
          <IconButton icon={Archive} label={archiveWord([id])} keys="E" tabIndex={-1} onClick={() => archive([id])} />
          {!waits && <IconButton icon={Clock} label="Snooze" keys="B" tabIndex={-1} onClick={later} />}</>}
          {waits && <IconButton icon={Bell} label="Remind me if nobody answers" keys="W" tabIndex={-1} onClick={later} />}
          <IconButton icon={SquareCheck} label="Make a task" keys="T" tabIndex={-1} onClick={() => set({ overlay: { kind: 'task', id } })} />
        </div>}
      </div>
    </div>
  );
});
/** Whose it is, in a shared mailbox. */
function Has({ id, box }: { id: string; box: string }) { const who = useMail((m) => m.person(id)), says = useMail((m) => m.book.whose.shared.has(box) && whoHas(id, m)); return says && <span className="row-has" role="img" aria-label={says} data-tip={says}><Avatar who={who ?? { name: '', email: '' }} size={18} /></span>; }
function Marked({ text, marks }: { text: string; marks: RegExp | null | undefined }) { return marks ? <>{text.split(marks).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</> : <>{text}</>; }
function Labels({ ids, not }: { ids: string[]; not: string | null }) {
  const known = useMail((m) => m.book.labels), mine = ids.flatMap((id) => (id === not ? [] : known.get(id) ?? []));
  return mine.length ? <span className="row-labels" style={{ '--n': mine.length } as React.CSSProperties}><span className="row-marks" aria-hidden="true"><span>{mine.map((one) => <LabelMark key={one.id} label={one} size={11} />)}</span></span><span className="row-labels-names">{mine.slice(0, 2).map((one) => <span key={one.id} className="row-box"><LabelMark label={one} size={11} />{one.name}</span>)}{mine.length > 2 && <span className="row-box">+{mine.length - 2}</span>}</span></span> : null;
}

function Head({ group, count, unread, top, height, float }: { group: Group; count: number; unread: number; top: number; height: number; float?: boolean }) {
  const shut = useApp((s) => s.collapsed[group]), name = GROUPS.find((one) => one.id === group)!.name;
  const toggle = () => set((s) => ({ collapsed: { ...s.collapsed, [group]: !s.collapsed[group] } }));
  const inside = <button type="button" className="group-head" onClick={toggle} aria-expanded={!shut} tabIndex={float ? -1 : 0}>{shut ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}<span>{name}</span><span className="group-count">{count.toLocaleString('en-US')}{unread > 0 && <span className="sr-only">, {unread} unread</span>}</span></button>;
  if (float) return inside;
  return <div role="listitem" className="group" data-at={`head-${group}`} style={{ transform: `translateY(${top}px)`, height }}><h2>{inside}</h2></div>;
}

/** Someone reads or points at the list right now, so nothing in it may move by itself. */
let touchedAt = 0;
/** Which list went last, and how far it was scrolled. On a phone a thread takes its place, and back from there it stands as before. */
let stood = ['', 0] as [string, number];
const touch = () => { touchedAt = Date.now(); };

/** The first of the rows in view that did not move by itself. One that did, such as an answered thread that leaves its group, stands on the other side of most of the others now, and the list must not go along with it. */
const stayed = <T extends { id: string }>(seen: T[], at: (id: string) => number) => seen.find((one, i) => seen.filter((other, n) => n !== i && n > i === at(other.id) > at(one.id)).length * 2 >= seen.length - 1);

/** Draws only the rows in view and a few around them, so 5,000 rows cost the same as 50. */
export function Rows({ items, flat, marks }: { items: Item[]; flat: boolean; marks?: RegExp | null }) {
  const phone = usePhone(), scroll = useRef<HTMLDivElement>(null), float = useRef<HTMLDivElement>(null);
  const current = useApp((s) => s.current), writing = useApp((s) => s.writing), selected = useApp((s) => s.selected), box = useApp((s) => s.box), label = useApp((s) => s.label), above = useApp((s) => s.above);
  // Who and until when: that takes a line more.
  const waits = useApp((s) => s.where === 'waiting' && s.search === null);
  const filling = useMail((m) => fills(m, box)), drafted = useMail((m) => m.drafts.all.size ? m.drafts.list().map((one) => one.body.thread ?? '').join(' ') : '');
  const up = useMail((m) => m.line.up);
  useEffect(() => { if (!motion) void bringMotion(); }, [up]);
  const k = useSyncExternalStore(onLetters, letters), size = useMemo(() => { const { big, small, head, none } = phone ? SIZE.phone : SIZE.desk; return { big: big * k, small: small * k, head: head * k, none: none * k }; }, [phone, k]);
  const { tops, heights, total, index } = useMemo(() => {
    const tops_ = new Float64Array(items.length), heights_ = new Float64Array(items.length), index_ = new Map<string, number>();
    let y = 0;
    items.forEach((item, i) => { const h = item.kind === 'head' ? size.head : item.kind === 'none' ? size.none : item.kind === 'more' ? item.rows * (waits ? size.big : size.small) : item.kind === 'thread' && (waits || isBig(item.row, flat)) ? size.big : size.small; tops_[i] = y; heights_[i] = h; index_.set(item.id, i); y += h; });
    return { tops: tops_, heights: heights_, total: y, index: index_ };
  }, [items, size, flat, waits]);
  const find = useCallback((y: number) => { let low = 0, high = tops.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (tops[mid]! <= y) low = mid; else high = mid - 1; } return low; }, [tops]);
  const [range, setRange] = useState({ from: 0, to: 24, first: 0, y: 0 });
  /** The rows in view and where they stand, to hold them there when the list changes around them. */
  const seen = useRef<{ id: string; y: number }[]>([]), drawn = useRef(items), was = useRef({ tops, index, scroll: 0 });
  const measure = useCallback(() => {
    const el = scroll.current; if (!el) return;
    const first = find(el.scrollTop), last = find(el.scrollTop + el.clientHeight);
    if (float.current) { let next = first + 1; while (next < items.length && next < first + 3 && items[next]!.kind !== 'head') next++; const gap = next < items.length && items[next]!.kind === 'head' ? tops[next]! - el.scrollTop - size.head : 0; float.current.style.transform = gap < 0 ? `translateY(${gap}px)` : ''; }
    const from = Math.max(0, first - 6), to = Math.min(items.length, last + 7), y = el.scrollTop > 2 ? 1 : 0;
    seen.current = [];
    for (let i = first; i <= Math.min(last, items.length - 1); i++) if (tops[i]! >= el.scrollTop && items[i]!.kind !== 'more') seen.current.push({ id: items[i]!.id, y: tops[i]! - el.scrollTop });
    for (let i = last; i < Math.min(items.length, last + 32); i++) { const item = items[i]!; if (item.kind === 'more') { if (item.run) item.run(); else void mail.load(item.q, true); break; } }
    if (!y && get().above) set({ above: 0 });
    setRange((old) => (old.from === from && old.to === to && old.first === first && old.y === y ? old : { from, to, first, y }));
  }, [find, items, tops, size]);
  const name = useApp((s) => [s.where, s.box, s.label, s.search].join());
  useLayoutEffect(() => { const el = scroll.current!; if (stood[0] === name) el.scrollTop = stood[1]; return () => { stood = [name, el.scrollTop]; }; }, [name]);
  // New mail, or a row that moves, must not pull the list away from under the reader. When nobody is there and the list stands at its top, it simply comes in.
  useLayoutEffect(() => {
    const el = scroll.current!;
    if (drawn.current !== items) {
      const before = drawn.current, held = el.scrollTop > 2 || Date.now() - touchedAt < 10_000 || el.matches(':hover');
      drawn.current = items;
      const anchor = held ? stayed(seen.current.filter((one) => index.has(one.id) && !one.id.startsWith('head-')), (id) => index.get(id)!) : undefined;
      if (anchor) {
        const move = tops[index.get(anchor.id)!]! - anchor.y - el.scrollTop;
        if (Math.abs(move) > 0.5) {
          el.scrollTop += move;
          if (move > 0) { const old = new Set(before.map((one) => one.id)), top = index.get(anchor.id)!; let fresh = 0; for (let i = 0; i < top; i++) { const item = items[i]!; if (item.kind === 'thread' && !old.has(item.id) && mail.arrived.has(item.id)) fresh++; } if (fresh) set((s) => ({ above: s.above + fresh })); }
        }
      }
      // A row that the person sent away closes, and one that comes back opens. What came by itself is just there.
      if (!filling) motion?.close(el, before, items, was.current, { tops, index, scroll: el.scrollTop });
    }
    was.current = { tops, index, scroll: el.scrollTop };
    measure();
  });
  // A line over the list that comes or goes moves nothing under the eyes of whoever has scrolled down, also when the rows change in the same moment.
  const look = useRef(measure);
  look.current = measure;
  useEffect(() => {
    const el = scroll.current!, place = () => el.getBoundingClientRect().top - el.closest('.list')!.getBoundingClientRect().top;
    let top = place();
    const watch = new ResizeObserver(() => { const by = place() - top; top += by; if (by && el.scrollTop > 2) el.scrollTop += by; look.current(); });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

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
    // In a frame of Deft the keyboard can be in Deft, outside of this page: new mail does not take it from there.
    if (current && (!framed || document.hasFocus()) && (active === document.body || active?.matches('.rows [data-main]'))) scroll.current?.querySelector<HTMLElement>('.row[data-current="true"] [data-main]')?.focus({ preventScroll: true });
  }, [current, range]);

  const group = !flat && range.y ? items.slice(0, range.first + 1).findLast((one) => one.kind === 'head') : undefined, drafts = useMemo(() => new Set(drafted.split(' ')), [drafted]);
  const shown = [], tabOn = current && index.has(current) ? current : items.find((one) => one.kind === 'thread')?.id;
  // The headings are always there: one that has the keyboard keeps it, however far the list grows.
  const to = Math.min(range.to, items.length), heads = flat ? [] : items.flatMap((one, i) => (one.kind === 'head' ? [i] : []));
  for (const i of [...heads.filter((one) => one < range.from), ...Array.from({ length: Math.max(0, to - range.from) }, (_, n) => range.from + n), ...heads.filter((one) => one >= to)]) {
    const item = items[i]!, top = tops[i]!, height = heights[i]!;
    if (item.kind === 'head') shown.push(<Head key={item.id} group={item.group} count={item.count} unread={item.unread} top={top} height={height} />);
    else if (item.kind === 'none') shown.push(<p key={item.id} role="listitem" className="group-none" data-at={item.id} style={{ transform: `translateY(${top}px)`, height }}>{item.below ? 'Not in the inbox' : item.away ? `This mail comes ${whenBack()}.` : filling ? 'Nothing here yet.' : 'Nothing needs you right now.'}</p>);
    else if (item.kind === 'more') shown.push(<More key={item.id} top={top} rows={item.rows} row={waits ? size.big : size.small} scroll={scroll} />);
    else if (item.kind === 'draft') shown.push(<DraftRow key={item.id} draft={item.draft} top={top} height={height} current={writing === item.id} />);
    else if (item.kind === 'out') shown.push(<OutRow key={item.id} out={item.out} top={top} height={height} current={(current === item.out.thread && current !== null) || writing === item.id} />);
    else shown.push(<Row key={item.id} row={item.row} found={item.found} marks={marks} top={top} height={height} current={current === item.id} chosen={selected.has(item.id)} choosing={selected.size > 0} flat={flat} box={box} label={label} draft={drafts.has(item.id)} index={i + 1} count={items.length} phone={phone} tab={tabOn === item.id} tall={waits || isBig(item.row, flat)} waits={waits} />);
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
  return <div role="listitem" className="row more" style={{ transform: `translateY(${top}px)`, height: rows * row }}><span className="sr-only">More mail is on its way.</span>{Array.from({ length: Math.min(12, rows - from) }, (_, i) => <span key={i} className="skeleton-row" aria-hidden="true" style={{ top: (from + i) * row, height: row }}><Bones i={from + i} /></span>)}</div>;
}

/** Whether mail still comes in for the first time where one looks. */
export const fills = (m: typeof mail, box: string | null) => inView(m.me?.mailboxes, box).some((one) => one.health.state === 'filling');
export const inView = (boxes: Mailbox[] | undefined, box: string | null) => (boxes ?? []).filter((one) => !box || one.id === box);
function SyncLine() {
  const line = useMail((m) => m.line), box = useApp((s) => s.box), checking = useApp((s) => s.checking), boxes = useMail((m) => m.me?.mailboxes), mine = inView(boxes, box);
  if (!boxes) return <p className="list-note"><span role="status">{line.up ? 'Opening your mail' : 'Email cannot be reached'}</span></p>;
  // Since when nobody answers has the line for itself: it has to be read whole.
  const name = boxes.length < 2 || !line.up ? null : box ? mine[0]?.name : 'All mailboxes', filling = mine.some((one) => one.health.state === 'filling'), times = mine.flatMap((one) => (one.health.state === 'live' ? [one.health.checkedAt] : []));
  const text = !line.up ? `${line.why === 'server' ? 'No answer' : 'Offline'} since ${clock(line.since)}` : checking ? 'Checking for new mail' : filling ? 'Your mail is coming in' : times.length ? `Checked ${when(Math.min(...times))}` : 'Not checked';
  return <p className="list-note">{name && <><span className="keep" data-all={!box || undefined}>{name}</span><span aria-hidden="true">·</span></>}<span role="status" className="ellipsis">{text}</span>
    {line.up && !filling && times.length > 0 && <IconButton icon={RefreshCw} size={13} label="Check for new mail" className={`tiny${checking ? ' spin' : ''}`} onClick={() => void checkMail()} />}</p>;
}

export function List() {
  const phone = usePhone(), { wide } = useWideMenu();
  const rev = useMail((m) => m.rev), where = useApp((s) => s.where), box = useApp((s) => s.box), label = useApp((s) => s.label), collapsed = useApp((s) => s.collapsed), search = useApp((s) => s.search), choosing = useApp((s) => s.selected.size > 0);
  const news = useApp((s) => s.news !== null), found = useApp((s) => s.found), chosen = useApp((s) => s.selected);
  const phase = useMail((m) => m.phase), labels = useMail((m) => m.book.labels), written = where === 'drafts' || where === 'scheduled', filling = useMail((m) => !written && fills(m, box ?? (label ? m.book.labels.get(label)?.mailbox : null) ?? null)), known = useMail((m) => m.written || !m.line.up);
  useEffect(() => { if (phase === 'in') mail.look(queries({ where, box, label })); }, [phase, where, box, label]);
  // Its label was deleted, here or somewhere else, or no mailbox is shared any more.
  const team = useMail(inTeam), gone = phase === 'in' && (label === null ? forTeam(where) && !team : !labels.has(label));
  useEffect(() => { if (gone) set({ where: 'inbox', label: null }); }, [gone]);
  const items = useSteady(useMemo(() => itemsOf(mail, { where, box, label }, collapsed), [rev, where, box, label, collapsed])); // eslint-disable-line react-hooks/exhaustive-deps
  // What has left the list is not chosen any more, before anybody can press something.
  useLayoutEffect(prune, [items, found, search, chosen]);
  const amiss = useMail((m) => isAmiss(m, box)) || news, [here, draw] = useState(notices.here), first = useRef(true);
  // They can come between the first drawing of the list and this.
  useEffect(() => { if (!here) void notices.come.then(() => draw(true)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (here || (items.length && !amiss)) first.current = false;
  const waits = amiss && first.current;
  const place = placeOf(where), mark = label ? labels.get(label) : undefined, name = label ? mark?.name ?? 'Label' : place.name, flat = where !== 'inbox', drawer = phone || framed || !wide;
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
          const open = event.key === 'Enter', { found, box } = get(), [first] = found?.text === text && found.box === box ? visible() : [];
          if (first) { event.currentTarget.blur(); show(first, open); } else enter.wants = { text, box, open };
        }} />
      {search !== null ? <IconButton icon={X} size={14} label="Close search" className="tiny" onClick={() => set({ search: null })} /> : <kbd aria-hidden="true">/</kbd>}</div>
  );
  const ready = phase === 'in' && (written ? known : isRead(mail, { where, box, label }));
  return (
    <section className="list" aria-label="Mail list">
      {!phone && <HeadBox />}
      {choosing ? <ChosenBar /> : (
        <div className="list-top">
          <div className="grow">{drawer && search === null ? <button type="button" className="title-button" aria-haspopup="dialog" aria-label={`${name}, ${phone ? 'change mailbox' : 'places and mailboxes'}`} onClick={() => set({ overlay: { kind: phone ? 'boxes' : 'menu' } })}>{title}<ChevronDown size={16} aria-hidden="true" /></button> : title}<SyncLine /></div>
          {!phone && <button type="button" className="btn primary" data-tip="New message" data-keys="C" onClick={() => compose('new')}><PenLine size={14} aria-hidden="true" />New<span className="long-word">message</span></button>}
        </div>
      )}
      {field && <div className="search-wrap">{field}</div>}
      {search !== null ? <Results text={search} /> : <>
        {amiss && !waits && <Notices />}
        {items.length && !waits ? <Rows key={`${where} ${box} ${label}`} items={items} flat={flat} /> : waits || !ready || filling ? <Skeleton flat={flat} />
          : <Nothing />}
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
/** Lines where the rows will stand, so that nothing moves when they come. `flat`: without groups. */
export const Skeleton = ({ flat, rows = 8 }: { flat: boolean; rows?: number }) => <div className="skeletons" data-flat={flat || undefined} aria-hidden="true">{Array.from({ length: rows }, (_, i) => <div key={i}><Bones i={i} />{!flat && <span className="skeleton" style={{ width: `${45 + (i * 11) % 30}%` }} />}</div>)}</div>;
const Bones = ({ i }: { i: number }) => <><span className="skeleton" style={{ width: `${32 + (i * 13) % 26}%` }} /><span className="skeleton" style={{ width: `${60 + (i * 17) % 34}%` }} /></>;
