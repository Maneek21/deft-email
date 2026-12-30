/** What was typed in a form and is not saved: that it is there, that it goes only after a question, that nothing is added while it is on its way, and that a late answer closes no other window. */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { nameOf } from '../data/copy.ts';
import { asks, get, mail, set, type Overlay } from '../lib/store.ts';
import { seenTo, useKept, written } from './forms.ts';

const count = (name: 'unsaved' | 'typed', by: number) => { set((s) => ({ [name]: (s[name] ?? 0) + by })); if (name === 'typed') { tell(); /* Another page is slow to come, and meanwhile something is typed in a form that does not go along. */ if (by > 0) halt(); } };
let free = () => {}, told = '';
/** Says to the other tabs what goes with this one, for whoever signs out there: forms with something typed, and notes that the browser had no room for. */
export const tell = (): void => {
  const who = mail.session?.who && nameOf(mail.session.who), n = who ? (get().typed ?? 0) + Object.values(mail.keeper.notesHere()[who] ?? {}).filter(Boolean).length : 0, now = n ? `typed ${mail.name} ${n} ${who}` : '';
  if (now === told) return;
  free(); told = now; free = (now && mail.world.tabs?.hold(now)) || (() => {});
};
mail.subscribe(tell);
/** A form is in the middle of something: a notice that is pressed does not take it away. */
export const useUnsaved = (on: boolean): void => useEffect(() => { if (!on) return; count('unsaved', 1); return () => count('unsaved', -1); }, [on]);
/** The person has typed or changed something in it, and it is not saved. Whatever leads away from it asks first, and when the sign-in runs out it is kept under its name (forms.ts). */
export const useTyped = (on: boolean, ...kept: Kept): void => { useUnsaved(on); useKept(on, ...kept); useEffect(() => { if (!on) return; count('typed', 1); return () => count('typed', -1); }, [on]); };
/** The one way out of a form without saving it: Escape, Cancel, a press beside it and the way back of a phone all come here. It asks when the person has typed or changed something, and only then. */
export function useLeave(changed: boolean, go: () => void, ...kept: Kept): () => unknown { useTyped(changed, ...kept); const out = () => { seenTo([kept[0]]); go(); }; return () => asks(changed, out) || out(); }
type Kept = [name: string, now: () => unknown, box?: string | null];
// The page is loaded anew, or the tab is closed: the browser asks in its own words. For drafts, which it keeps, write/index.tsx sees to that. Notes that the browser did not take for good lie in this tab alone.
let kept = 0, asked = false, halt = () => {}, before = () => {};
addEventListener('beforeunload', (event) => { const along = kept; kept = 0; if ((get().typed ?? 0) > along || Object.values(mail.keeper.notesHere()).some((one) => Object.values(one).some(Boolean))) { asked = true; event.preventDefault(); } });
/** Goes to another page for a permission. `goes`: the form that it is pressed in, when what was typed there is kept for the way back. So nothing is asked about that one, and it comes back in no other way. It takes until the page has gone, however slow the line is. Whoever was asked by the browser and is still here has stayed.
 * That counts for this one way out: whoever loads the page anew or closes the tab meanwhile is asked. And whoever closes the form does not go.
 * Where nothing goes along, the page can still be used, as the one where a mailbox is connected: whoever types there meanwhile stays.
 * After 20 seconds the form wakes, for whoever has pressed Stop. The page can still come then, but not any more once somebody types on.
 * `no`: they have pressed Cancel. */
export const goFor = (url: string, goes: string | null, no?: AbortSignal): Promise<void> => new Promise((done) => {
  let over = false;
  const end = () => { if (over) return; over = true; kept = 0; halt = before = () => {}; removeEventListener('input', stay); done(); }, stay = () => { if (over) return; window.stop(); end(); }, wake = () => { if (over) return; addEventListener('input', stay); done(); };
  before(); before = end;
  asked = false; halt = stay; no?.addEventListener('abort', stay);
  if (goes) seenTo([goes]);
  if (!goes) addEventListener('input', stay);
  addEventListener('pageshow', end, { once: true });
  void written().then(() => { if (over) return; kept = Number(goes !== null); location.assign(url); });
  setTimeout(() => { if (asked) wake(); }, 1500); setTimeout(wake, 20_000);
});
/** Whether the person has made something else of what stood there first. */
export const differs = <T extends object>(now: T, first: T): boolean => (Object.keys(now) as (keyof T)[]).some((one) => now[one] !== first[one]);

/**
 * A form that is being saved. Nothing more is typed in it (`fields`): that would be gone with the form. When it was not saved, the keyboard is where it was.
 * `here`: the form is still on the page. A late answer has nothing to close any more when it is not.
 */
export function useSaving(form: RefObject<HTMLElement | null>): { busy: boolean; setBusy: (on: boolean) => void; here: RefObject<boolean> } {
  const [busy, turn] = useState(false), at = useRef<Element | null>(null), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; halt(); }; }, []);
  useLayoutEffect(() => {
    // Meanwhile it is in the window, and Escape and Tab do there what they always do. Inline forms fall back to the form element itself so Space cannot scroll the page off it.
    const dialog = form.current?.closest<HTMLElement>('.dialog');
    const box = dialog ?? form.current;
    const was = at.current as HTMLElement | null;
    if (busy) {
      if (box && !dialog && !box.hasAttribute('tabindex')) { box.setAttribute('tabindex', '-1'); box.dataset.busyTab = ''; }
      box?.focus({ preventScroll: true });
      return;
    }
    if (box && 'busyTab' in box.dataset) { box.removeAttribute('tabindex'); delete box.dataset.busyTab; }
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
const same = (one: Overlay | undefined, other: Overlay) => one !== undefined && nameOfWindow(one) === nameOfWindow(other);
const without = (all: Overlay, gone: Overlay): Overlay | null => {
  if (same(all, gone)) return all.under ?? null;
  // The question whether to throw it away goes with it.
  if (all.kind === 'throw' && same(all.under, gone)) return all.under!.under ?? null;
  if (!all.under) return all;
  const { under: _, ...top } = all, rest = without(all.under, gone), now: Overlay = rest ? { ...top, under: rest } : top;
  names.set(now, nameOfWindow(all));
  return now;
};
/** Opens a window from a message at the foot. That lies over every window, also over one in which somebody types. */
export const openFromFoot = (one: Overlay): unknown => asks(get().overlay && get().typed, () => openFromFoot(one)) || set({ overlay: one });
/** Closes this window and no other. Meanwhile another one can lie over it, or it is closed already. */
export const closeWindow = (one: Overlay): void => set(({ overlay }) => { for (let it = overlay; it; it = it.under ?? null) if (same(it, one)) return { overlay: without(overlay!, one) }; return {}; });
