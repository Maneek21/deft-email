/** What floats over the page: menus, and the names of buttons. And how the keyboard stays inside of what is open. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { boxes, closeTop, useWindow } from '../lib/back.ts';
import { useApp } from '../lib/store.ts';
import { Kbd, usePhone, type MenuItem } from './bits.tsx';
import { personItems } from './person.ts';

/** Focus goes in when it opens, stays in, and goes back where it was. */
export function useFocusInside(ref: RefObject<HTMLElement | null>, onClose: () => void, first?: string) {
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
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); closeTop(); } };
    box.addEventListener('keydown', onEscape); document.addEventListener('keydown', onKey);
    return () => { boxes.splice(boxes.indexOf(box), 1); box.removeEventListener('keydown', onEscape); document.removeEventListener('keydown', onKey); if (before?.isConnected && (document.activeElement === document.body || box.contains(document.activeElement))) before.focus({ preventScroll: true }); };
  }, [ref, first]);
}

/** A list of things to do, beside what opened it. On a phone it comes from below. */
export function Menu({ items: given, onClose, anchor, label, align = 'start', first }: { items: MenuItem[] | 'person'; onClose: () => void; anchor?: DOMRect | null; label: string; align?: 'start' | 'end'; /** What gets the keyboard, when it is not what comes first. */ first?: string }) {
  const dark = useApp((s) => s.dark), items = given === 'person' ? personItems(dark) : given, box = useRef<HTMLDivElement>(null), phone = usePhone(), form = items.some((one) => 'custom' in one), marked = items.some((one) => 'label' in one && (one.mark || one.icon)), over = Boolean(document.querySelector('.dialog'));
  const [place, setPlace] = useState<CSSProperties>({ opacity: 0 });
  useFocusInside(box, onClose, first);
  useLayoutEffect(() => {
    if (phone) return setPlace({});
    const { width, height } = box.current!.getBoundingClientRect(), gap = 6;
    if (!anchor) return setPlace({ left: (innerWidth - width) / 2, top: innerHeight * 0.2 });
    const left = Math.max(8, Math.min(innerWidth - width - 8, align === 'end' ? anchor.right - width : anchor.left));
    const below = anchor.bottom + gap + height < innerHeight - 8;
    setPlace({ left, top: below ? anchor.bottom + gap : Math.max(8, anchor.top - gap - height) });
  }, [anchor, align, phone]);
  const move = (event: React.KeyboardEvent) => {
    // A letter on one of the choices belongs in the field over them, where there is one.
    if (/^[\p{L}\p{N}]$/u.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey && (event.target as HTMLElement).matches('.menu-item')) return box.current!.querySelector<HTMLElement>('.time-field')?.focus();
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || (event.target as HTMLElement).matches('input')) return;
    event.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLElement>('.time-field, .menu-item')], here = all.indexOf(document.activeElement as HTMLElement);
    all[event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (here + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return createPortal(
    // Over a window it stands outside of the page, and needs a place of its own there.
    <div className={phone ? 'scrim' : 'menu-back'} onContextMenu={(event) => { if (event.target === event.currentTarget) event.preventDefault(); }} {...(over ? { role: 'region', 'aria-label': label } : {})} onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} role={form ? 'dialog' : 'menu'} aria-modal={form || undefined} aria-label={label} className="menu" style={place} onKeyDown={move}>
        {phone && <p className="menu-title" aria-hidden="true">{label}</p>}
        {items.map((item, i) => 'heading' in item ? <p key={i} role={form ? undefined : 'presentation'} className="menu-heading">{item.heading}</p>
          : 'custom' in item ? <div key={i} className={item.bare ? 'menu-bare' : 'menu-custom'}>{item.custom}</div>
            : <button key={i} type="button" role={form ? undefined : item.many ? 'menuitemcheckbox' : 'menuitem'} aria-checked={item.many && !form ? Boolean(item.on) : undefined} className={`menu-item${item.danger ? ' danger' : ''}`} data-on={item.on || undefined} onClick={() => { if (!item.many) onClose(); item.run(); }}>
              {item.mark}{item.icon && <item.icon size={16} strokeWidth={1.5} aria-hidden="true" />}{marked && !item.mark && !item.icon && <span className="menu-blank" />}<span className="grow">{item.label}{item.on && !item.many && <span className="sr-only">, chosen</span>}</span>
              {item.note && <span className="menu-note">{item.note}</span>}{item.keys && !phone && <Kbd keys={item.keys} />}
            </button>)}
      </div>
    </div>, (over ? null : document.querySelector('main')) ?? document.body);
}
/** Names for icon buttons, with their key, after a short rest of the pointer or on keyboard focus. */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; keys?: string; x: number; y: number; at: 'under' | 'over' | 'beside' } | null>(null);
  useEffect(() => {
    if (matchMedia('(pointer: coarse)').matches) return;
    let timer: ReturnType<typeof setTimeout> | undefined, warm = 0, pressed = '';
    const show = (host: HTMLElement) => { const r = host.getBoundingClientRect(); if (!r.width) return;
      // In the narrow menu the next picture stands right under this one.
      const at = host.closest('.sidebar[data-narrow]') ? 'beside' : r.bottom + 40 > innerHeight ? 'over' : 'under';
      setTip({ text: host.dataset.tip!, keys: host.dataset.keys, at, x: at === 'beside' ? r.right + 8 : Math.max(60, Math.min(innerWidth - 60, r.left + r.width / 2)), y: at === 'beside' ? r.top + r.height / 2 : at === 'over' ? r.top - 6 : r.bottom + 6 });
    };
    const hide = () => { clearTimeout(timer); setTip((old) => { if (old) warm = Date.now(); return null; }); };
    // What comes under a pointer that rests where it has pressed was not pointed at.
    const place = ({ clientX, clientY }: PointerEvent) => `${clientX} ${clientY}`, down = (event: PointerEvent) => { pressed = place(event); hide(); };
    const over = (event: PointerEvent) => { const host = (event.target as Element).closest?.<HTMLElement>('[data-tip]'); hide(); if (host && place(event) !== pressed) timer = setTimeout(() => show(host), Date.now() - warm < 300 ? 60 : 450); };
    const focus = (event: FocusEvent) => { const host = (event.target as Element).closest?.<HTMLElement>('[data-tip]'); hide(); if (host && host.matches(':focus-visible')) show(host); };
    document.addEventListener('pointerover', over); document.addEventListener('focusin', focus); document.addEventListener('pointerdown', down); document.addEventListener('keydown', hide); addEventListener('scroll', hide, true);
    return () => { clearTimeout(timer); document.removeEventListener('pointerover', over); document.removeEventListener('focusin', focus); document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', hide); removeEventListener('scroll', hide, true); };
  }, []);
  return tip && createPortal(<div className="tooltip" data-at={tip.at} aria-hidden="true" style={{ left: tip.x, top: tip.y }}>{tip.text}{tip.keys && <Kbd keys={tip.keys.split(' ')} />}</div>, document.body);
}
