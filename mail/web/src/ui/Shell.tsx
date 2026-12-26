import { useEffect, useRef, useState } from 'react';
import { Archive, Bell, CalendarClock, ChevronDown, ChevronRight, Clock, Command, FileText, Folder, Inbox, Keyboard, LogOut, Mails, Menu as MenuIcon, Moon, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pencil, Search, Send, Settings, ShieldAlert, Star, Sun, Tag, Trash2, Undo2, Users, X, type LucideIcon } from 'lucide-react';
import type { Label, Where } from '../../../shared/types.ts';
import { goTo, setTheme } from '../lib/actions.ts';
import { MOD, runCommand } from '../lib/commands.ts';
import { asksToSend, draftsOf, outgoing, waitingOf, WHERE } from '../lib/lists.ts';
import { dismiss, framed, holdToasts, mail, set, useApp, useMail } from '../lib/store.ts';
import { Avatar, IconButton, Kbd, LOGO, MenuButton, useMedia, usePhone, type MenuItem } from './bits.tsx';

export const ICON: Record<Where, LucideIcon> = { inbox: Inbox, starred: Star, snoozed: Clock, waiting: Bell, drafts: FileText, scheduled: CalendarClock, sent: Send, archive: Archive, all: Mails, spam: ShieldAlert, bin: Trash2 };
/** The page with names in its menu: by choice, and only when there is room. */
export function useWideMenu() { const chosen = useApp((s) => s.wide), room = useMedia('(min-width: 62.5625em)'); return { wide: chosen && room, room }; }

/** Beside each place stands how much is there, and first how much of it is for the person to do (`NOW`). */
const NOW: Partial<Record<Where, string>> = { inbox: ' need you', drafts: ' to send' };
type Counts = Partial<Record<Where, number>>;
function useCounts(): { now: Counts; rest: Counts } {
  const box = useApp((s) => s.box) ?? undefined;
  const ready = useMail((m) => m.phase === 'in');
  useEffect(() => { if (ready) mail.count([{ where: 'inbox', ...(box ? { mailbox: box } : {}), group: 'needs' }, { where: 'snoozed', ...(box ? { mailbox: box } : {}) }, { where: 'waiting', ...(box ? { mailbox: box } : {}) }]); }, [ready, box]);
  const needs = useMail((m) => m.book.total({ where: 'inbox', ...(box ? { mailbox: box } : {}), group: 'needs' }).count), snoozed = useMail((m) => m.book.total({ where: 'snoozed', ...(box ? { mailbox: box } : {}) }).count), waiting = useMail((m) => m.book.total({ where: 'waiting', ...(box ? { mailbox: box } : {}) }).count);
  const drafts = useMail((m) => draftsOf(m, box ?? null).length), asked = useMail((m) => draftsOf(m, box ?? null).filter(asksToSend).length), scheduled = useMail((m) => outgoing(m, box ?? null).filter((one) => one.state !== 'held' && one.state !== 'sending').length + waitingOf(m, box ?? null).length);
  return { now: { inbox: needs, drafts: asked }, rest: { snoozed, waiting, drafts: drafts - asked, scheduled } };
}
/** The letter of a mailbox, in a tint of its own. */
export function BoxMark({ id, name }: { id: string; name: string }) {
  const n = useMail((m) => Math.max(0, m.me?.mailboxes.findIndex((one) => one.id === id) ?? 0) % 6);
  return <span className="box-mark" aria-hidden="true" style={{ background: `var(--person-tint-${[3, 2, 1, 5, 4, 6][n]}-bg)`, color: `var(--person-tint-${[3, 2, 1, 5, 4, 6][n]}-fg)` }}>{(name[0] ?? '?').toUpperCase()}</span>;
}
export const LabelMark = ({ label, size = 16 }: { label: Label; size?: number }) => { const Icon = label.kind === 'folder' ? Folder : Tag; return <Icon size={size} strokeWidth={1.5} aria-hidden="true" className="label-mark" style={label.color ? { color: `color-mix(in oklab, ${/^#[0-9a-f]{3,8}$/i.test(label.color) ? label.color : 'currentColor'} 70%, var(--on-surface))` } : undefined} />; };

/** Places first, then mailboxes, then labels and folders. Numbers only where something waits for the person. */
export function Places({ onGo }: { onGo?: () => void }) {
  const where = useApp((s) => s.where), box = useApp((s) => s.box), label = useApp((s) => s.label), { now, rest } = useCounts(), phone = usePhone();
  const mailboxes = useMail((m) => m.me?.mailboxes), labels = useMail((m) => m.me?.labels);
  const [more, setMore] = useState(false), open = more || ['archive', 'all', 'spam', 'bin'].includes(where) && !label;
  const go = (to: Where) => { goTo(to); onGo?.(); };
  const row = (one: (typeof WHERE)[number]) => { const Icon = ICON[one.id], first = now[one.id], count = rest[one.id]; return <button key={one.id} type="button" className="nav-row" aria-current={where === one.id && !label ? 'page' : undefined} onClick={() => go(one.id)}><Icon size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">{one.name}</span>{first ? <span className="count strong">{first}<span className="sr-only">{NOW[one.id]}{count ? ', ' : ''}</span></span> : null}{count ? <span className="count">{count}</span> : null}</button>; };
  const mine = (labels ?? []).filter((one) => !box || one.mailbox === box), several = !box && new Set(mine.map((one) => one.mailbox)).size > 1, sorts = (mailboxes ?? []).some((one) => (!box || one.id === box) && one.may !== 'read');
  return <nav aria-label="Places" className="places">
    {!phone && !onGo && <p className="nav-label">Mail</p>}{WHERE.slice(0, 7).map(row)}
    <button type="button" className="nav-row" aria-expanded={open} onClick={() => setMore(!open)}>{open ? <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" /> : <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />}<span className="grow">More</span></button>{open && WHERE.slice(7).map(row)}
    {mailboxes && mailboxes.length > 0 && <><p className="nav-label">Mailboxes</p>
      {mailboxes.length > 1 && <button type="button" className="nav-row" aria-current={box === null ? 'true' : undefined} data-all onClick={() => { goTo(where, { box: null }); onGo?.(); }}><Mails size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">All mailboxes</span></button>}
      {mailboxes.map((one) => <button key={one.id} type="button" className="nav-row" aria-current={box === one.id ? 'true' : undefined} onClick={() => { goTo(where, { box: one.id }); onGo?.(); }}><BoxMark id={one.id} name={one.name} /><span className="grow ellipsis">{one.name}</span>{one.health.state === 'signed-out' ? <span className="small-text tone-review">Signed out</span> : one.shared ? <Users size={13} strokeWidth={1.5} role="img" aria-label="Shared" /> : null}</button>)}</>}
    {(mine.length > 0 || sorts) && <><div className="nav-head"><p className="nav-label">Labels and folders</p>{sorts && <button type="button" className="icon-button" aria-label="Change labels and folders" data-tip="New, rename, delete" onClick={() => set({ overlay: { kind: 'labels', ...(box ? { box } : {}) } })}><Pencil size={14} strokeWidth={1.5} aria-hidden="true" /></button>}</div>
      {mine.map((one) => <button key={one.id} type="button" className="nav-row" aria-current={label === one.id ? 'page' : undefined} onClick={() => { goTo('all', { box, label: one.id }); onGo?.(); }}><LabelMark label={one} /><span className="grow ellipsis">{one.name}</span>{several && <span className="quiet small-text ellipsis"><span className="sr-only">in </span>{mailboxes?.find((x) => x.id === one.mailbox)?.name}</span>}{one.unread > 0 && <span className="count">{one.unread}<span className="sr-only"> unread</span></span>}</button>)}</>}
    {onGo && <PersonRow />}
  </nav>;
}
const personItems = (dark: boolean): MenuItem[] => [
  { label: dark ? 'Light mode' : 'Dark mode', icon: dark ? Sun : Moon, run: setTheme }, { label: 'Keyboard shortcuts', icon: Keyboard, keys: ['?'], run: () => runCommand('help') }, { label: 'Out of office', icon: CalendarClock, run: () => set({ overlay: { kind: 'away' } }) }, { label: 'Settings', icon: Settings, run: () => set({ setup: 'settings', overlay: null }) },
  // In Deft's page the session goes with the one of Deft.
  ...(framed ? [] : [{ label: 'Sign out', icon: LogOut, run: () => set({ overlay: { kind: 'sign-out' } }) }]),
];
function PersonRow() {
  const dark = useApp((s) => s.dark), me = useMail((m) => m.me);
  if (!me) return null;
  return <div className="person-row"><Avatar who={me.person} size={32} /><div className="grow"><p className="ellipsis">{me.person.name}</p><p className="quiet small-text ellipsis">{me.workspace.name}</p></div>
    <MenuButton label="More options" className="icon-button" aria-label="More options" data-tip="More options" align="end" items={() => personItems(dark)}><MoreHorizontal size={16} strokeWidth={1.5} aria-hidden="true" /></MenuButton></div>;
}
/** The menu of the page at its own address. In Deft there is none: Deft has its own beside the frame. */
export function Sidebar() {
  const { wide, room } = useWideMenu(), dark = useApp((s) => s.dark), where = useApp((s) => s.where), label = useApp((s) => s.label), me = useMail((m) => m.me), { now, rest } = useCounts();
  // Without a mailbox there is no place to go to yet.
  if (me?.mailboxes.length === 0) return <aside className="sidebar" data-narrow aria-label="Menu"><div className="brand"><img src={LOGO.icon} alt="Deft" height={22} width={27} /></div><div className="side-scroll" /><MenuButton label="More options" className="me-button" aria-label={`${me.person.name}, more options`} data-tip="More options" items={() => personItems(dark)}><Avatar who={me.person} size={32} /></MenuButton></aside>;
  const toggle = <IconButton icon={wide ? PanelLeftClose : PanelLeftOpen} label={wide ? 'Narrow menu' : 'Wide menu'} onClick={() => set({ wide: !wide })} />;
  return <aside className="sidebar" data-narrow={!wide || undefined} aria-label="Menu">
    <div className="brand">{wide ? <img src={dark ? LOGO.dark : LOGO.light} alt="Deft" height={28} width={92} /> : <img src={LOGO.icon} alt="Deft" height={22} width={27} />}{room && toggle}</div>
    <button type="button" className={wide ? 'side-search' : 'icon-button'} aria-label={wide ? undefined : 'Commands'} data-tip={wide ? undefined : 'Commands'} data-keys={`${MOD} K`} onClick={() => runCommand('palette')}><Command size={16} strokeWidth={1.5} aria-hidden="true" />{wide && <><span className="grow">Commands</span><Kbd keys={[MOD, 'K']} /></>}</button>
    <div className="side-scroll">{wide ? <Places /> : <nav aria-label="Main places" className="places">
      {WHERE.slice(0, 8).map((one) => { const Icon = ICON[one.id], first = now[one.id], count = first || rest[one.id]; return <button key={one.id} type="button" className="nav-row" aria-current={where === one.id && !label ? 'page' : undefined} aria-label={count ? `${one.name}, ${count}${first ? NOW[one.id] : ''}` : one.name} data-tip={one.name} onClick={() => goTo(one.id)}><Icon size={16} strokeWidth={1.5} aria-hidden="true" />{count ? <span className={first ? 'count strong' : 'count'} aria-hidden="true">{count}</span> : null}</button>; })}
      <button type="button" className="nav-row" aria-label="All places, mailboxes and labels" data-tip="All places, mailboxes and labels" aria-haspopup="dialog" onClick={() => set({ overlay: { kind: 'menu' } })}><MenuIcon size={16} strokeWidth={1.5} aria-hidden="true" /></button></nav>}</div>
    {wide ? <PersonRow /> : me && <MenuButton label="More options" className="me-button" aria-label={`${me.person.name}, more options`} data-tip="More options" items={() => personItems(dark)}><Avatar who={me.person} size={32} /></MenuButton>}
  </aside>;
}

/** Said once to a screen reader, and seen going down. */
function Countdown({ until }: { until: number }) {
  const [left, setLeft] = useState(() => until - Date.now());
  useEffect(() => { const clock = setInterval(() => setLeft(until - Date.now()), 250); return () => clearInterval(clock); }, [until]);
  return <span className="num" aria-live="off"> in {Math.max(1, Math.ceil(left / 1000))} s</span>;
}
export function Toasts() {
  const toasts = useApp((s) => s.toasts), phone = usePhone(), all = useRef<HTMLDivElement>(null);
  // What stands under them makes room for as much as they need.
  useEffect(() => { const watch = new ResizeObserver(() => document.documentElement.style.setProperty('--toasts', `${all.current?.offsetHeight ?? 0}px`)); watch.observe(all.current!); return () => watch.disconnect(); }, []);
  return <div ref={all} className="toasts" role="region" aria-label="What just happened" aria-live="polite" onPointerEnter={() => holdToasts(true)} onPointerLeave={() => holdToasts(false)} onFocus={() => holdToasts(true)} onBlur={() => holdToasts(false)}>{toasts.map((one, i) => <div key={one.id} className="toast"><p className="grow">{one.text}{one.until !== undefined && <Countdown until={one.until} />}{one.fix && <span className="toast-fix"> {one.fix}</span>}</p>
    {one.action && <button type="button" className="toast-do" onClick={() => { dismiss(one.id); one.action!.run(); }}>{one.action.label}</button>}{one.no && <button type="button" className="toast-do" onClick={() => dismiss(one.id)}>No</button>}
    {one.undo && <button type="button" className="toast-do" onClick={() => { dismiss(one.id); one.undo!(); }}><Undo2 size={14} aria-hidden="true" />Undo{!phone && i === toasts.length - 1 && <kbd>Z</kbd>}</button>}
    <IconButton icon={X} size={14} label="Close this message" className="tiny" onClick={() => dismiss(one.id)} /></div>)}</div>;
}
