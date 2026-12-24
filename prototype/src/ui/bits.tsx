import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { CircleCheck, CircleDashed, CircleDotDashed, Circle, FileArchive, FileSpreadsheet, FileText, Image as ImageIcon, X, type LucideIcon } from 'lucide-react';
import type { Kind, TaskStatus } from '../lib/types';
import { person } from '../data/people';
import { useApp } from '../lib/store';

const faces = import.meta.glob<string>('../assets/*.webp', { eager: true, import: 'default' });
export const asset = (name: string) => faces[`../assets/${name}.webp`];

export function useMedia(query: string): boolean {
  const [is, setIs] = useState(() => matchMedia(query).matches);
  useEffect(() => { const media = matchMedia(query), on = () => setIs(media.matches); on(); media.addEventListener('change', on); return () => media.removeEventListener('change', on); }, [query]);
  return is;
}
export const usePhone = () => useMedia('(max-width: 720px)');
/** The side menu as icons only: by choice, or because the window has no room for it. */
export function useNarrow() { const chosen = useApp((s) => s.narrowMenu), small = useMedia('(max-width: 1000px)'); return { narrow: chosen || small, small }; }

/** A person is a circle: a colleague with their picture, anyone else with a letter in the tint of their name. */
export function Avatar({ id, size = 32, label }: { id: string; size?: number; label?: boolean }) {
  const one = person(id), face = one.team ? asset(id) : undefined;
  const named = label ? { role: 'img', 'aria-label': one.name, title: one.name } : { 'aria-hidden': true };
  if (face) return <img src={face} alt={label ? one.name : ''} title={label ? one.name : undefined} className="avatar" style={{ width: size, height: size }} />;
  let hash = 0;
  for (let i = 0; i < one.name.length; i++) hash = one.name.charCodeAt(i) + ((hash << 5) - hash);
  const tint = (Math.abs(hash) % 6) + 1;
  return <span {...named} className="avatar" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)), background: `var(--person-tint-${tint}-bg)`, color: `var(--person-tint-${tint}-fg)` }}>{one.name.replace(/^Dr\. /, '')[0].toUpperCase()}</span>;
}
/** Defty's own mark: the square reversed, with Deft's slash. */
export const DeftyMark = ({ size = 24 }: { size?: number }) => (
  <span className="defty-mark" aria-hidden="true" style={{ width: size, height: size, borderRadius: size < 32 ? 6 : 10, fontSize: size * 0.5 }}>
    <svg viewBox="0 0 254 387" width="0.66em" height="1em" fill="currentColor"><path d="M153 0H254L100 387H0Z" /></svg>
  </span>
);

type Tip = { tip?: string; keys?: string };
export function IconButton({ icon: Icon, label, keys, tip = label, size = 16, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & Tip & { icon: LucideIcon; label: string; size?: number }) {
  return <button type="button" aria-label={label} data-tip={tip} data-keys={keys} className={`icon-button ${className}`} {...rest}><Icon size={size} strokeWidth={1.5} aria-hidden="true" /></button>;
}
export const Kbd = ({ keys }: { keys: string[] }) => <span className="keys">{keys.map((key, i) => <kbd key={i}>{key}</kbd>)}</span>;

const KINDS: Record<Kind, LucideIcon> = { pdf: FileText, image: ImageIcon, doc: FileText, sheet: FileSpreadsheet, zip: FileArchive };
export const KindIcon = ({ kind, size = 16 }: { kind: Kind; size?: number }) => { const Icon = KINDS[kind]; return <Icon size={size} strokeWidth={1.5} aria-hidden="true" />; };

export const STATUS: Record<TaskStatus, { name: string; icon: LucideIcon; tone: string }> = {
  todo: { name: 'To do', icon: Circle, tone: 'neutral' }, in_progress: { name: 'In progress', icon: CircleDotDashed, tone: 'progress' },
  in_review: { name: 'In review', icon: CircleDashed, tone: 'review' }, done: { name: 'Done', icon: CircleCheck, tone: 'done' },
};
export function StatusMark({ status, size = 14 }: { status: TaskStatus; size?: number }) { const { icon: Icon, name, tone } = STATUS[status]; return <span role="img" aria-label={name} title={name} className="status-mark" style={{ color: `var(--status-${tone}-fg)` }}><Icon size={size} aria-hidden="true" /></span>; }

/** Focus goes in when it opens, stays in, and goes back where it was. */
export function useFocusInside(ref: RefObject<HTMLElement | null>, onClose: () => void, first?: string) {
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null, box = ref.current!;
    const list = () => [...box.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select, textarea, [tabindex="0"], [contenteditable="true"]')].filter((one) => one.getClientRects().length);
    if (!box.contains(document.activeElement)) ((first && box.querySelector<HTMLElement>(first)) || list()[0] || box).focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close.current(); }
      if (event.key !== 'Tab') return;
      const all = list(), start = all[0], end = all[all.length - 1];
      if (event.shiftKey && document.activeElement === start) { event.preventDefault(); end?.focus(); } else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); start?.focus(); }
    };
    box.addEventListener('keydown', onKey);
    return () => { box.removeEventListener('keydown', onKey); if (before?.isConnected && (document.activeElement === document.body || box.contains(document.activeElement))) before.focus({ preventScroll: true }); };
  }, [ref, first]);
}

/** A window over the page; from below on a phone. */
export function Dialog({ title, onClose, children, width = 440, hideTitle, first, className = '' }: { title: string; onClose: () => void; children: ReactNode; width?: number; hideTitle?: boolean; first?: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null), id = useId();
  useFocusInside(box, onClose, first);
  return createPortal(
    <div className="scrim" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={`dialog ${className}`} style={{ '--width': `${width}px` } as CSSProperties}>
        <div className={hideTitle ? 'sr-only' : 'dialog-head'}><h2 id={id}>{title}</h2>{!hideTitle && <IconButton icon={X} label="Close" onClick={onClose} />}</div>
        {children}
      </div>
    </div>, document.body);
}

export type MenuItem = { label: string; note?: string; icon?: LucideIcon; keys?: string[]; run: () => void; danger?: boolean; on?: boolean } | { heading: string } | { custom: ReactNode };
/** A list of things to do, beside what opened it. On a phone it comes from below. */
export function Menu({ items, onClose, anchor, label, align = 'start' }: { items: MenuItem[]; onClose: () => void; anchor?: DOMRect | null; label: string; align?: 'start' | 'end' }) {
  const box = useRef<HTMLDivElement>(null), phone = usePhone(), form = items.some((one) => 'custom' in one);
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  useFocusInside(box, onClose);
  useLayoutEffect(() => {
    if (phone) return setPlace({});
    const { width, height } = box.current!.getBoundingClientRect(), gap = 6;
    if (!anchor) return setPlace({ left: (innerWidth - width) / 2, top: innerHeight * 0.2 });
    const left = Math.max(8, Math.min(innerWidth - width - 8, align === 'end' ? anchor.right - width : anchor.left));
    const below = anchor.bottom + gap + height < innerHeight - 8;
    setPlace({ left, top: below ? anchor.bottom + gap : Math.max(8, anchor.top - gap - height) });
  }, [anchor, align, phone]);
  const move = (event: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || (event.target as HTMLElement).matches('input')) return;
    event.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLElement>('.menu-item')], here = all.indexOf(document.activeElement as HTMLElement);
    all[event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (here + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return createPortal(
    <div className={phone ? 'scrim' : 'menu-back'} onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} role={form ? 'dialog' : 'menu'} aria-modal={form || undefined} aria-label={label} className="menu" style={place} onKeyDown={move}>
        {phone && <p className="menu-title" aria-hidden="true">{label}</p>}
        {items.map((item, i) => 'heading' in item ? <p key={i} role={form ? undefined : 'presentation'} className="menu-heading">{item.heading}</p>
          : 'custom' in item ? <div key={i} className="menu-custom">{item.custom}</div>
            : <button key={i} type="button" role={form ? undefined : 'menuitem'} className={`menu-item${item.danger ? ' danger' : ''}`} data-on={item.on || undefined} onClick={() => { onClose(); item.run(); }}>
              {item.icon && <item.icon size={16} strokeWidth={1.5} aria-hidden="true" />}<span className="grow">{item.label}{item.on && <span className="sr-only">, chosen</span>}</span>
              {item.note && <span className="menu-note">{item.note}</span>}{item.keys && !phone && <Kbd keys={item.keys} />}
            </button>)}
      </div>
    </div>, document.querySelector('main') ?? document.body);
}
/** A button that opens a Menu. */
export function MenuButton({ items, label, children, align, ...rest }: { items: () => MenuItem[]; label: string; children: ReactNode; align?: 'start' | 'end' } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { 'data-tip'?: string; 'data-keys'?: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return <><button type="button" aria-haspopup="menu" aria-expanded={Boolean(anchor)} {...rest} onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}>{children}</button>{anchor && <Menu label={label} items={items()} anchor={anchor} align={align} onClose={() => setAnchor(null)} />}</>;
}

/** Names for icon buttons, with their key, after a short rest of the pointer or on keyboard focus. */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; keys?: string; x: number; y: number; up: boolean } | null>(null);
  useEffect(() => {
    if (matchMedia('(pointer: coarse)').matches) return;
    let timer: ReturnType<typeof setTimeout> | undefined, warm = 0;
    const show = (host: HTMLElement) => { const r = host.getBoundingClientRect(); if (!r.width) return; const up = r.bottom + 40 > innerHeight; setTip({ text: host.dataset.tip!, keys: host.dataset.keys, x: Math.max(60, Math.min(innerWidth - 60, r.left + r.width / 2)), y: up ? r.top - 6 : r.bottom + 6, up }); };
    const hide = () => { clearTimeout(timer); setTip((old) => { if (old) warm = Date.now(); return null; }); };
    const over = (event: Event) => { const host = (event.target as Element).closest?.<HTMLElement>('[data-tip]'); hide(); if (host) timer = setTimeout(() => show(host), Date.now() - warm < 300 ? 60 : 450); };
    const focus = (event: FocusEvent) => { const host = (event.target as Element).closest?.<HTMLElement>('[data-tip]'); hide(); if (host && host.matches(':focus-visible')) show(host); };
    document.addEventListener('pointerover', over); document.addEventListener('focusin', focus); document.addEventListener('pointerdown', hide); document.addEventListener('keydown', hide); addEventListener('scroll', hide, true);
    return () => { clearTimeout(timer); document.removeEventListener('pointerover', over); document.removeEventListener('focusin', focus); document.removeEventListener('pointerdown', hide); document.removeEventListener('keydown', hide); removeEventListener('scroll', hide, true); };
  }, []);
  return tip && createPortal(<div className="tooltip" data-up={tip.up || undefined} aria-hidden="true" style={{ left: tip.x, top: tip.y }}>{tip.text}{tip.keys && <Kbd keys={tip.keys.split(' ')} />}</div>, document.body);
}
