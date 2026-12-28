/** Where one can go, with names: in the wide menu, and in the window that opens from the narrow one and on a phone. */
import { useState } from 'react';
import { ChevronDown, ChevronRight, Mails, MoreHorizontal, Pencil, ShieldAlert, Trash2, Users } from 'lucide-react';
import { goTo } from '../lib/actions.ts';
import { set, useApp, useMail, type Place } from '../lib/store.ts';
import { Avatar, MenuButton, usePhone } from './bits.tsx';
import { ICON, LabelMark, MainPlaces } from './Shell.tsx';

/** The pictures of the places behind "More". */
const MORE = { all: Mails, spam: ShieldAlert, bin: Trash2 };
export const iconFor = (where: Place) => ({ ...ICON, ...MORE })[where]!;

/** The letter of a mailbox, in a tint of its own. */
export function BoxMark({ id, name }: { id: string; name: string }) {
  const n = useMail((m) => Math.max(0, m.me?.mailboxes.findIndex((one) => one.id === id) ?? 0) % 6);
  return <span className="box-mark" aria-hidden="true" style={{ background: `var(--person-tint-${[3, 2, 1, 5, 4, 6][n]}-bg)`, color: `var(--person-tint-${[3, 2, 1, 5, 4, 6][n]}-fg)` }}>{(name[0] ?? '?').toUpperCase()}</span>;
}
/** Places first, then mailboxes, then labels and folders. Numbers only where something waits for the person. */
export function Places({ onGo }: { onGo?: () => void }) {
  const where = useApp((s) => s.where), box = useApp((s) => s.box), label = useApp((s) => s.label), phone = usePhone();
  const mailboxes = useMail((m) => m.me?.mailboxes), labels = useMail((m) => m.me?.labels);
  const [more, setMore] = useState(false), open = more || ['all', 'spam', 'bin'].includes(where) && !label;
  const mine = (labels ?? []).filter((one) => !box || one.mailbox === box), several = !box && new Set(mine.map((one) => one.mailbox)).size > 1, sorts = (mailboxes ?? []).some((one) => (!box || one.id === box) && one.may !== 'read');
  return <nav aria-label="Places" className="places">
    {!phone && !onGo && <p className="nav-label">Mail</p>}<MainPlaces named onGo={onGo} />
    <button type="button" className="nav-row" aria-expanded={open} onClick={() => setMore(!open)}>{open ? <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" /> : <ChevronRight size={16} strokeWidth={1.5} aria-hidden="true" />}<span className="grow">More</span></button>{open && <MainPlaces named more={MORE} onGo={onGo} />}
    {mailboxes && mailboxes.length > 0 && <><p className="nav-label">Mailboxes</p>
      {mailboxes.length > 1 && <button type="button" className="nav-row" aria-current={box === null ? 'true' : undefined} data-all onClick={() => { onGo?.(); goTo(where, { box: null }); }}><Mails size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">All mailboxes</span></button>}
      {mailboxes.map((one) => <button key={one.id} type="button" className="nav-row" aria-current={box === one.id ? 'true' : undefined} onClick={() => { onGo?.(); goTo(where, { box: one.id }); }}><BoxMark id={one.id} name={one.name} /><span className="grow ellipsis">{one.name}</span>{one.health.state === 'signed-out' ? <span className="small-text tone-review">Signed out</span> : one.shared ? <Users size={13} strokeWidth={1.5} role="img" aria-label="Shared" /> : null}</button>)}</>}
    {(mine.length > 0 || sorts) && <><div className="nav-head"><p className="nav-label">Labels and folders</p>{sorts && <button type="button" className="icon-button" aria-label="Change labels and folders" data-tip="New, rename, delete" onClick={() => set({ overlay: { kind: 'labels', ...(box ? { box } : {}) } })}><Pencil size={14} strokeWidth={1.5} aria-hidden="true" /></button>}</div>
      {mine.map((one) => <button key={one.id} type="button" className="nav-row" data-to={`label:${one.id}`} aria-current={label === one.id ? 'page' : undefined} onClick={() => { onGo?.(); goTo('all', { box, label: one.id }); }}><LabelMark label={one} /><span className="grow ellipsis">{one.name}</span>{several && <span className="quiet small-text ellipsis"><span className="sr-only">in </span>{mailboxes?.find((x) => x.id === one.mailbox)?.name}</span>}{one.unread > 0 && <span className="count">{one.unread}<span className="sr-only"> unread</span></span>}</button>)}</>}
    {onGo && <PersonRow />}
  </nav>;
}
export function PersonRow() {
  const me = useMail((m) => m.me);
  if (!me) return null;
  return <MenuButton label="More options" className="person-row" items="person"><Avatar who={me.person} size={32} /><span className="grow"><span className="ellipsis">{me.person.name}</span><span className="quiet small-text ellipsis">{me.workspace.name}</span><span className="sr-only">, more options</span></span><MoreHorizontal size={16} strokeWidth={1.5} aria-hidden="true" /></MenuButton>;
}
