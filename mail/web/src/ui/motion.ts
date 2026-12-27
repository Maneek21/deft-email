/** How the rows of the list move: under a finger, and when one of them leaves or comes back. */
import type { Item } from '../lib/lists.ts';
import { mail } from '../lib/store.ts';

/** So long a finger rests on a row until that chooses it. */
const LONG = 480;
/** Right archives, left snoozes, a long press starts choosing. The row follows the finger and springs back under a third. */
export function follow(down: PointerEvent, el: HTMLElement, moved: { current: boolean }, { right, left, long }: { right: () => void; left: () => void; long: () => void }): void {
  const row = el.parentElement!, over = new AbortController(), wide = el.offsetWidth;
  let live = false;
  const place = (x: number, ease = false) => { el.style.transition = ease ? 'transform var(--motion-base) var(--ease-enter)' : 'none'; el.style.transform = x ? `translateX(${x}px)` : ''; row.dataset.swipe = x > 0 ? 'right' : x < 0 ? 'left' : ''; row.dataset.far = String(Math.abs(x) > wide * 0.3); };
  const leave = () => { clearTimeout(timer); over.abort(); };
  const choose = () => { if (live) return; moved.current = true; long(); }, timer = setTimeout(choose, LONG - (performance.now() - down.timeStamp));
  const move = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId || (moved.current && !live)) return;
    const x = event.clientX - down.clientX, y = event.clientY - down.clientY;
    if (!live) { if (Math.abs(y) > 10) return leave(); if (Math.abs(x) < 10) return; live = moved.current = true; clearTimeout(timer); el.setPointerCapture(down.pointerId); }
    place(x);
  };
  const end = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    leave();
    // A browser that is busy hears of the finger before it hears of the clock.
    if (event.type === 'pointerup' && !moved.current && event.timeStamp - down.timeStamp >= LONG) choose();
    // The press that ends a long one is no press of its own, however long the finger stayed.
    if (moved.current) setTimeout(() => { moved.current = false; }, 50);
    if (!live) return;
    const x = event.clientX - down.clientX;
    if (event.type === 'pointerup' && x > wide * 0.3) { place(wide, true); setTimeout(right, 160); setTimeout(() => place(0), 400); }
    else { place(0, true); if (event.type === 'pointerup' && x < -wide * 0.3) setTimeout(left, 120); }
  };
  el.addEventListener('pointermove', move, over);
  for (const one of ['pointerup', 'pointercancel'] as const) el.addEventListener(one, end, over);
}

type Stand = { tops: Float64Array; index: Map<string, number>; scroll: number };
/** The rows around a few that left or came back slide to their new place. */
export function close(list: HTMLElement, before: Item[], items: Item[], was: Stand, now: Stand) {
  const left = before.filter((one) => one.kind !== 'more' && !now.index.has(one.id)), came = items.filter((one) => one.kind !== 'more' && !was.index.has(one.id));
  if (!(left.length + came.length) || left.length + came.length > 5 || came.some((one) => mail.arrived.has(one.id)) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const el of list.querySelectorAll<HTMLElement>('[data-at]')) {
    const id = el.dataset.at!, old = was.index.get(id), here = now.index.get(id);
    if (old === undefined || here === undefined) continue;
    const from = was.tops[old]! - was.scroll + now.scroll, to = now.tops[here]!;
    if (Math.abs(from - to) > 0.5 && Math.abs(from - to) < list.clientHeight) el.animate({ transform: [`translateY(${from}px)`, `translateY(${to}px)`] }, { duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
  }
}
