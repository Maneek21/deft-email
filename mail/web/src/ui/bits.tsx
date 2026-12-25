import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import type { Address } from '../../../shared/types.ts';
import { nameOf } from '../lib/text.ts';
import { useWindow } from '../lib/back.ts';
import { useApp, useMail } from '../lib/store.ts';
import icon from '../assets/icon.webp';
import wordmarkDark from '../assets/wordmark-dark.webp';
import wordmarkLight from '../assets/wordmark-light.webp';

export const LOGO = { icon, dark: wordmarkDark, light: wordmarkLight };

export function useMedia(query: string): boolean {
  const [is, setIs] = useState(() => matchMedia(query).matches);
  useEffect(() => { const media = matchMedia(query), on = () => setIs(media.matches); on(); media.addEventListener('change', on); return () => media.removeEventListener('change', on); }, [query]);
  return is;
}
export const usePhone = () => useMedia('(max-width: 720px)');

/** A person is a circle: a colleague with their picture, anyone else with a letter in the tint of their name. */
export function Avatar({ who, size = 32, label }: { who: Address; size?: number; label?: boolean }) {
  const face = useMail((m) => (who.email ? (m.me?.person.email === who.email ? m.me.person.picture : m.deft?.people.find((one) => one.email === who.email)?.picture) ?? null : null)), name = nameOf(who) || '?', [broken, setBroken] = useState<string | null>(null);
  if (face && face !== broken) return <img src={face} onError={() => setBroken(face)} alt={label ? name : ''} title={label ? name : undefined} className="avatar" style={{ width: size, height: size }} />;
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  const tint = (Math.abs(hash) % 6) + 1, named = label ? { role: 'img', 'aria-label': name, title: name } : { 'aria-hidden': true };
  return <span {...named} className="avatar" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)), background: `var(--person-tint-${tint}-bg)`, color: `var(--person-tint-${tint}-fg)` }}>{([...name.replace(/^(Dr|Prof)\. /, '')][0] ?? '?').toUpperCase()}</span>;
}
type Tip = { tip?: string; keys?: string };
export function IconButton({ icon: Icon, label, keys, tip = label, size = 16, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & Tip & { icon: LucideIcon; label: string; size?: number }) {
  return <button type="button" aria-label={label} data-tip={tip} data-keys={keys} className={`icon-button ${className}`} {...rest}><Icon size={size} strokeWidth={1.5} aria-hidden="true" /></button>;
}
export const Kbd = ({ keys }: { keys: string[] }) => <span className="keys">{keys.map((key, i) => <kbd key={i}>{key}</kbd>)}</span>;

/** The open windows, the last one on top. */
const boxes: HTMLElement[] = [];
/** Focus goes in when it opens, stays in, and goes back where it was. */
export function useFocusInside(ref: RefObject<HTMLElement | null>, onClose: () => void, first?: string) {
  const close = useRef(onClose);
  close.current = onClose;
  useWindow(onClose);
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null, box = ref.current!;
    // What the Tab key stops at. Of some choices in a row it is the one that is on.
    const list = () => [...box.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, iframe, [tabindex="0"], [contenteditable="true"]')].filter((one) => one.tabIndex >= 0 && !one.matches(':disabled') && one.getClientRects().length && !(one instanceof HTMLInputElement && one.type === 'radio' && !one.checked && box.querySelector(`input[name="${one.name}"]:checked`)));
    if (!box.contains(document.activeElement)) ((first && box.querySelector<HTMLElement>(first)) || list()[0] || box).focus({ preventScroll: true });
    boxes.push(box);
    // Heard from the whole page: a button that has the focus can go, and then the focus is nowhere.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented || boxes.at(-1) !== box) return;
      const all = list(), here = all.indexOf(document.activeElement as HTMLElement), last = all.length - 1;
      if (event.shiftKey ? here <= 0 : here === -1 ? !box.contains(document.activeElement) : here === last) { event.preventDefault(); (all[event.shiftKey ? last : 0] ?? box).focus(); }
    };
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close.current(); } };
    box.addEventListener('keydown', onEscape); document.addEventListener('keydown', onKey);
    return () => { boxes.splice(boxes.indexOf(box), 1); box.removeEventListener('keydown', onEscape); document.removeEventListener('keydown', onKey); if (before?.isConnected && (document.activeElement === document.body || box.contains(document.activeElement))) before.focus({ preventScroll: true }); };
  }, [ref, first]);
}

export type MenuItem = { label: string; note?: string; icon?: LucideIcon; keys?: string[]; run: () => void; danger?: boolean; on?: boolean; /** Can be on together with others: the menu stays open. */ many?: boolean; mark?: ReactNode } | { heading: string } | { custom: ReactNode };
/** A list of things to do, beside what opened it. On a phone it comes from below. */
export function Menu({ items, onClose, anchor, label, align = 'start' }: { items: MenuItem[]; onClose: () => void; anchor?: DOMRect | null; label: string; align?: 'start' | 'end' }) {
  const box = useRef<HTMLDivElement>(null), phone = usePhone(), form = items.some((one) => 'custom' in one);
  const [place, setPlace] = useState<CSSProperties>({ opacity: 0 });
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
            : <button key={i} type="button" role={form ? undefined : item.many ? 'menuitemcheckbox' : 'menuitem'} aria-checked={item.many && !form ? Boolean(item.on) : undefined} className={`menu-item${item.danger ? ' danger' : ''}`} data-on={item.on || undefined} onClick={() => { if (!item.many) onClose(); item.run(); }}>
              {item.mark}{item.icon && <item.icon size={16} strokeWidth={1.5} aria-hidden="true" />}<span className="grow">{item.label}{item.on && !item.many && <span className="sr-only">, chosen</span>}</span>
              {item.note && <span className="menu-note">{item.note}</span>}{item.keys && !phone && <Kbd keys={item.keys} />}
            </button>)}
      </div>
    </div>, (document.querySelector('.dialog') ? null : document.querySelector('main')) ?? document.body);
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
