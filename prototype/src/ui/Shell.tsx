import { useEffect, useState } from 'react';
import { Archive, BookOpen, Calendar, CheckSquare, ChevronDown, ChevronRight, Clock, FileText, FolderOpen, Inbox, Mail, Mails, MoreHorizontal, Moon, PanelLeftClose, PanelLeftOpen, Search, Send, ShieldAlert, Sun, Trash2, Undo2, Users, X, CalendarClock, Keyboard, type LucideIcon } from 'lucide-react';
import { dismiss, set, useApp, type View, type Where } from '../lib/store';
import { inPlace, WHERE } from '../lib/lists';
import { goTo, STATES } from '../lib/actions';
import { MOD } from '../lib/commands';
import { MAILBOXES } from '../data/people';
import { asset, Avatar, IconButton, Kbd, MenuButton, useNarrow, usePhone, type MenuItem } from './bits';

const NAV: { view: View; name: string; icon: LucideIcon }[] = [
  { view: 'mail', name: 'Email', icon: Mail }, { view: 'tasks', name: 'Tasks', icon: CheckSquare }, { view: 'knowledge', name: 'Knowledge', icon: BookOpen },
  { view: 'calendar', name: 'Calendar', icon: Calendar }, { view: 'drive', name: 'Drive', icon: FolderOpen }, { view: 'contacts', name: 'Contacts', icon: Users },
];
const PLACE_ICON: Record<Where, LucideIcon> = { inbox: Inbox, snoozed: Clock, drafts: FileText, scheduled: CalendarClock, sent: Send, archive: Archive, spam: ShieldAlert, bin: Trash2 };

function useCounts() {
  const threads = useApp((s) => s.threads), drafts = useApp((s) => s.drafts);
  const all = Object.values(threads), needs: Record<string, number> = { all: 0 };
  let scheduled = 0, snoozed = 0;
  for (const one of all) { if (one.place === 'inbox' && one.group === 'needs') { needs.all++; needs[one.box] = (needs[one.box] ?? 0) + 1; } if (inPlace(one, 'scheduled')) scheduled++; if (one.place === 'snoozed') snoozed++; }
  return { needs, scheduled, snoozed, drafts: Object.keys(drafts).length };
}
/** The mail part of the side menu: places first, then mailboxes. Numbers only where something waits for the person. */
export function Places({ onGo }: { onGo?: () => void }) {
  const where = useApp((s) => s.where), box = useApp((s) => s.box), view = useApp((s) => s.view), expired = useApp((s) => s.expired), { needs, scheduled, snoozed, drafts } = useCounts(), phone = usePhone();
  const [more, setMore] = useState(false), open = more || ['archive', 'spam', 'bin'].includes(where);
  const go = (to: Where) => { goTo(to); onGo?.(); }, counts: Partial<Record<Where, number>> = { drafts, scheduled, snoozed };
  const row = (one: (typeof WHERE)[number]) => { const Icon = PLACE_ICON[one.id]; return <button key={one.id} type="button" className="nav-row" aria-current={view === 'mail' && where === one.id ? 'page' : undefined} onClick={() => go(one.id)}><Icon size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">{one.name}</span>{one.id === 'inbox' ? (needs[box] ?? 0) > 0 && <span className="count strong" title={`${needs[box]} need you`}>{needs[box]}<span className="sr-only"> need you</span></span> : counts[one.id] ? <span className="count">{counts[one.id]}</span> : null}</button>; };
  return <nav aria-label="Mail" className="places">
    {!phone && <p className="nav-label">Mail</p>}{WHERE.slice(0, 5).map(row)}
    <button type="button" className="nav-row" aria-expanded={open} onClick={() => setMore(!open)}>{open ? <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" /> : <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />}<span className="grow">More</span></button>{open && WHERE.slice(5).map(row)}
    <p className="nav-label">Mailboxes</p>
    {[{ id: 'all', name: 'All mailboxes', shared: false }, ...MAILBOXES].map((one) => <button key={one.id} type="button" className="nav-row" aria-current={box === one.id ? 'true' : undefined} data-all={one.id === 'all' || undefined} onClick={() => { set({ box: one.id, view: 'mail', selected: new Set() }); onGo?.(); }}>{one.id === 'all' ? <Mails size={16} strokeWidth={1.5} aria-hidden="true" /> : <span className="box-mark" data-box={one.id} aria-hidden="true">{one.name[0]}</span>}<span className="grow">{one.name}</span>{expired === one.id ? <span className="small-text tone-review">Signed out</span> : one.shared ? <Users size={13} strokeWidth={1.5} role="img" aria-label="Shared" /> : null}</button>)}
    {phone && onGo && <><p className="nav-label">Deft</p>{NAV.slice(1).map((one) => <button key={one.view} type="button" className="nav-row" aria-current={view === one.view ? 'page' : undefined} onClick={() => { set({ view: one.view }); onGo?.(); }}><one.icon size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">{one.name}</span></button>)}<PersonRow /></>}
  </nav>;
}
const personItems = (dark: boolean): MenuItem[] => [
  { label: dark ? 'Light mode' : 'Dark mode', icon: dark ? Sun : Moon, run: () => set({ dark: !dark }) }, { label: 'Keyboard shortcuts', icon: Keyboard, keys: ['?'], run: () => set({ overlay: { kind: 'help' } }) },
  { heading: 'Prototype: show a state' }, ...STATES.map((one) => ({ label: one.name, run: one.run }))];
export function PersonRow() {
  const dark = useApp((s) => s.dark);
  return <div className="person-row"><span className="online"><Avatar id="ines" size={32} /></span><div className="grow"><p>Ines Marlow</p><p className="quiet small-text">Online</p></div>
    <MenuButton label="More options" className="icon-button" aria-label="More options" data-tip="More options" align="start" items={() => personItems(dark)}><MoreHorizontal size={16} strokeWidth={1.5} aria-hidden="true" /></MenuButton></div>;
}
export function Sidebar() {
  const view = useApp((s) => s.view), { narrow, small } = useNarrow(), dark = useApp((s) => s.dark), first = useApp((s) => s.firstRun);
  const toggle = <IconButton icon={narrow ? PanelLeftOpen : PanelLeftClose} label={narrow ? 'Wide menu' : 'Narrow menu'} onClick={() => set({ narrowMenu: !narrow })} />;
  return <aside className="sidebar" data-narrow={narrow || undefined} aria-label="Deft">
    <div className="brand">{narrow ? <img src={asset('icon')} alt="Deft" height={22} /> : <img src={asset(dark ? 'wordmark-dark' : 'wordmark-light')} alt="Deft" height={28} />}{!small && toggle}</div>
    <button type="button" className={narrow ? 'icon-button' : 'side-search'} aria-label={narrow ? 'Search and commands' : undefined} data-tip={narrow ? 'Search and commands' : undefined} data-keys={`${MOD} K`} onClick={() => set({ overlay: { kind: 'palette' } })}><Search size={16} strokeWidth={1.5} aria-hidden="true" />{!narrow && <><span className="grow">Search</span><Kbd keys={[MOD, 'K']} /></>}</button>
    <div className="side-scroll"><nav aria-label="Deft places" className="places">{NAV.map((one) => <button key={one.view} type="button" className="nav-row" aria-current={view === one.view ? 'page' : undefined} aria-label={narrow ? one.name : undefined} data-tip={narrow ? one.name : undefined} onClick={() => (one.view === 'mail' && view === 'mail' ? goTo('inbox') : set({ view: one.view, openTask: null }))}><one.icon size={16} strokeWidth={1.5} aria-hidden="true" />{!narrow && <span className="grow">{one.name}</span>}</button>)}</nav>
      {view === 'mail' && !narrow && !first && <Places />}</div>
    {narrow ? <MenuButton label="More options" className="online narrow" aria-label="Ines Marlow, more options" data-tip="More options" items={() => personItems(dark)}><Avatar id="ines" size={32} /></MenuButton> : <PersonRow />}
  </aside>;
}

function Countdown({ until }: { until: number }) {
  const [left, setLeft] = useState(() => Math.ceil((until - Date.now()) / 1000));
  useEffect(() => { const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000))), 250); return () => clearInterval(timer); }, [until]);
  return <span className="num"> in {left} s</span>;
}
export function Toasts() {
  const toasts = useApp((s) => s.toasts), phone = usePhone();
  return <div className="toasts" role="region" aria-label="What just happened" aria-live="polite">{toasts.map((one, i) => <div key={one.id} className="toast"><p className="grow">{one.text}{one.sending && <Countdown until={one.until} />}</p>
    {one.action && <button type="button" className="toast-do" onClick={() => { dismiss(one.id); one.action!.run(); }}>{one.action.label}</button>}
    {one.undo && <button type="button" className="toast-do" onClick={() => { dismiss(one.id); one.undo!(); }}><Undo2 size={14} aria-hidden="true" />Undo{!phone && i === toasts.length - 1 && <kbd>Z</kbd>}</button>}
    <IconButton icon={X} size={14} label="Close this message" className="tiny" onClick={() => dismiss(one.id)} /></div>)}</div>;
}
