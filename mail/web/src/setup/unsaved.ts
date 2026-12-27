/** What was typed in a form and is not saved: that it is there, that nothing is added while it is on its way, and that a late answer closes no other window. */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { set, type Overlay } from '../lib/store.ts';

/** Something in the settings was changed and is not saved: a notice that is pressed does not take it away. */
export const useUnsaved = (changed: boolean): void => useEffect(() => { if (!changed) return; set((s) => ({ unsaved: s.unsaved + 1 })); return () => set((s) => ({ unsaved: s.unsaved - 1 })); }, [changed]);

/**
 * A form that is being saved. Nothing more is typed in it (`fields`): that would be gone with the form. When it was not saved, the keyboard is where it was.
 * `here`: the form is still on the page. A late answer has nothing to close any more when it is not.
 */
export function useSaving(form: RefObject<HTMLElement | null>): { busy: boolean; setBusy: (on: boolean) => void; here: RefObject<boolean> } {
  const [busy, turn] = useState(false), at = useRef<Element | null>(null), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useLayoutEffect(() => {
    // Meanwhile it is in the window, and Escape and Tab do there what they always do.
    const box = form.current?.closest<HTMLElement>('.dialog'), was = at.current as HTMLElement | null;
    if (busy) { box?.focus({ preventScroll: true }); return; }
    at.current = null;
    if (was?.isConnected && (document.activeElement === document.body || document.activeElement === box)) was.focus({ preventScroll: true });
  }, [busy, form]);
  return { busy, setBusy: (on) => { if (on) at.current = document.activeElement; turn(on); }, here };
}
/** Around the fields of a form. They look as they do, and take nothing while it is being saved. */
export const fields = (busy: boolean) => ({ inert: busy, style: { display: 'contents' } }) as const;

// ── One window among others ─────────────────────────────────────
let n = 0;
const names = new WeakMap<Overlay, number>();
/** Each window keeps its name for as long as it is open, whatever is opened over it or goes from under it. */
export const nameOfWindow = (one: Overlay): number => { const name = names.get(one) ?? ++n; names.set(one, name); return name; };
const without = (all: Overlay, gone: Overlay): Overlay | null => {
  if (all === gone) return all.under ?? null;
  if (!all.under) return all;
  const { under: _, ...top } = all, rest = without(all.under, gone), now: Overlay = rest ? { ...top, under: rest } : top;
  names.set(now, nameOfWindow(all));
  return now;
};
/** Closes this window and no other. Meanwhile another one can lie over it, or it is closed already. */
export const closeWindow = (one: Overlay): void => set(({ overlay }) => { for (let it = overlay; it; it = it.under ?? null) if (it === one) return { overlay: without(overlay!, one) }; return {}; });
