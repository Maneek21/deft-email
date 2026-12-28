import { useEffect } from 'react';
import { Archive, Bell, CalendarClock, Clock, Command, createLucideIcon, FileText, Folder, Inbox, Menu as MenuIcon, PanelLeftClose, PanelLeftOpen, Send, Star, Tag, UserRound, type LucideIcon } from 'lucide-react';
import type { Label } from '../../../shared/types.ts';
import type { Query } from '../data/rows.ts';
import { goTo } from '../lib/actions.ts';
import { MOD, runCommand } from '../lib/commands.ts';
import { asksToSend, draftsOf, forTeam, outgoing, waitingOf, WHERE } from '../lib/lists.ts';
import { framed, get, inTeam, LARGE, mail, set, useApp, useMail, type Place } from '../lib/store.ts';
import { Avatar, IconButton, Kbd, LOGO, MenuButton, useMedia } from './bits.tsx';
import { Later, part } from './Part.tsx';

/** A dashed circle: nobody. The one of the library has a line for each of its eight dashes, and that is much for the first load. */
export const NobodyIcon = createLucideIcon({ node: [['circle', { cx: 12, cy: 12, r: 10, strokeDasharray: '3.82 4.034', strokeDashoffset: 1.91, key: 'c' }]] });
/** Of the first places. Those behind "More" have theirs in Places.tsx. */
export const ICON: Partial<Record<Place, LucideIcon>> = { inbox: Inbox, mine: UserRound, nobody: NobodyIcon, starred: Star, snoozed: Clock, waiting: Bell, drafts: FileText, scheduled: CalendarClock, sent: Send, archive: Archive };
/** The page with names in its menu: by choice, and only when there is room. Before anybody has chosen, a large screen has them. */
const ROOM = '(min-width: 62.5625em)';
export function useWideMenu() { const chosen = useApp((s) => s.wide), large = useMedia(LARGE), room = useMedia(ROOM); return { wide: (chosen ?? large) && room, room }; }

/** Beside each place stands how much is there, and first how much of it is for the person to do (`NOW`). */
const NOW: Partial<Record<Place, string>> = { inbox: ' need you', drafts: ' to send' };
type Counts = Partial<Record<Place, number>>;
const TEAM = [{ where: 'mine' }, { where: 'nobody' }] as const;
function useCounts(): { now: Counts; rest: Counts; team: boolean } {
  const box = useApp((s) => s.box) ?? undefined;
  const ready = useMail((m) => m.phase === 'in'), team = useMail(inTeam), of = <T extends object>(q: T) => ({ ...q, ...(box ? { mailbox: box } : {}) }), needs = of({ where: 'inbox', group: 'needs' } as const), snooze = of({ where: 'snoozed' } as const), waits = of({ where: 'waiting' } as const);
  useEffect(() => { if (ready) mail.count([needs, snooze, waits, ...(team ? TEAM : [])]); }, [ready, box, team]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (q: Query) => useMail((m) => m.book.total(q).count);
  const drafts = useMail((m) => draftsOf(m, box ?? null).length), asked = useMail((m) => draftsOf(m, box ?? null).filter(asksToSend).length), scheduled = useMail((m) => outgoing(m, box ?? null).filter((one) => one.state !== 'held' && one.state !== 'sending').length + waitingOf(m, box ?? null).length);
  return { team, now: { inbox: count(needs), drafts: asked }, rest: { mine: count(TEAM[0]), nobody: count(TEAM[1]), snoozed: count(snooze), waiting: count(waits), drafts: drafts - asked, scheduled } };
}
export const LabelMark = ({ label, size = 16 }: { label: Label; size?: number }) => { const Icon = label.kind === 'folder' ? Folder : Tag; return <Icon size={size} strokeWidth={1.5} aria-hidden="true" className="label-mark" style={label.color ? { color: `color-mix(in oklab, ${/^#[0-9a-f]{3,8}$/i.test(label.color) ? label.color : 'currentColor'} 70%, var(--on-surface))` } : undefined} />; };

/** So many places stand in the menu at once. */
const MAIN = 10;
/** The first places, or `more`: those behind "More", with their pictures. With names, or only as pictures. */
export function MainPlaces({ named, more, onGo }: { named?: boolean; more?: typeof ICON; onGo?: (() => void) | undefined }) {
  const where = useApp((s) => s.where), label = useApp((s) => s.label), { now, rest, team } = useCounts();
  return (more ? WHERE.slice(MAIN) : WHERE.slice(0, MAIN).filter(({ id }) => team || !forTeam(id))).map(({ id, name }) => {
    const Icon = (more ?? ICON)[id]!, first = now[id], count = rest[id], one = first || count;
    return <button key={id} type="button" className="nav-row" data-to={id} aria-current={where === id && !label ? 'page' : undefined} {...(named ? {} : { 'aria-label': one ? `${name}, ${one}${first ? NOW[id] : ''}` : name, 'data-tip': name })} onClick={() => { onGo?.(); goTo(id); }}><Icon size={16} strokeWidth={1.5} aria-hidden="true" />{named && <span className="grow">{name}</span>}
      {first ? <span className="count strong">{first}{named && <span className="sr-only">{NOW[id]}{count ? ', ' : ''}</span>}</span> : null}{count && (named || !first) ? <span className="count">{count}</span> : null}</button>;
  });
}

/** The menu with names. The first places stand there from the beginning, and the rest comes below them. */
export const Places = part(() => import('./Places.tsx'), (it) => it.Places, { wait: <nav aria-label="Places" className="places"><p className="nav-label">Mail</p><MainPlaces named /></nav> }), PersonRow = part(() => import('./Places.tsx'), (it) => it.PersonRow, { say: (it) => <Later {...it} /> });
// On its way at once where it will stand.
if (!framed && matchMedia(ROOM).matches && (get().wide ?? matchMedia(LARGE).matches)) for (const one of [Places, PersonRow]) one.ahead();
/** The menu of the page at its own address. In Deft there is none: Deft has its own beside the frame. */
export function Sidebar() {
  const menu = useWideMenu(), dark = useApp((s) => s.dark), me = useMail((m) => m.me);
  // Without a mailbox there is no place to go to yet.
  const bare = me?.mailboxes.length === 0, wide = menu.wide && !bare;
  const toggle = <IconButton icon={wide ? PanelLeftClose : PanelLeftOpen} label={wide ? 'Narrow menu' : 'Wide menu'} onClick={() => set({ wide: !wide })} />;
  return <aside className="sidebar" data-narrow={!wide || undefined} aria-label="Menu">
    <div className="brand">{wide ? <img src={dark ? LOGO.dark : LOGO.light} alt="Deft" height={28} width={92} /> : <img src={LOGO.icon} alt="Deft" height={22} width={27} />}{menu.room && !bare && toggle}</div>
    {!bare && <button type="button" className={wide ? 'side-search' : 'icon-button'} aria-label={wide ? undefined : 'Commands'} data-tip={wide ? undefined : 'Commands'} data-keys={`${MOD} K`} onClick={() => runCommand('palette')}><Command size={16} strokeWidth={1.5} aria-hidden="true" />{wide && <><span className="grow">Commands</span><Kbd keys={[MOD, 'K']} /></>}</button>}
    <div className="side-scroll">{bare ? null : wide ? <Places /> : <nav aria-label="Main places" className="places">
      <MainPlaces />
      <button type="button" className="nav-row" aria-label="All places, mailboxes and labels" data-tip="All places, mailboxes and labels" aria-haspopup="dialog" onClick={() => set({ overlay: { kind: 'menu' } })}><MenuIcon size={16} strokeWidth={1.5} aria-hidden="true" /></button></nav>}</div>
    {wide ? <PersonRow /> : me && <MenuButton label="More options" className="me-button" aria-label={`${me.person.name}, more options`} data-tip="More options" items="person"><Avatar who={me.person} size={32} /></MenuButton>}
  </aside>;
}
