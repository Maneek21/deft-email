/**
 * What lies over the list, and how it goes away: one thing at a time, the top one first. Escape and the phone's own way back (a swipe, a button) ask the same order.
 *
 * On a phone each of them is one step in the history of the browser. The browser goes back a while after it was asked to, so every entry carries the number of its step,
 * and the history follows the page until both say the same.
 */
import { useLayoutEffect, useRef } from 'react';
import { load } from '../data/client.ts';
import type { Command } from './commands.ts';
import { asks, closeOverlay, get, isPhone, mail, PHONE, set, subscribe, toast, type State } from './store.ts';

/** The settings, or a mailbox that is being connected. What was opened out of the settings goes back to them. Without any mailbox there is nothing under it. */
export const leaveSetup = (): unknown => asks(get().typed, leaveSetup) || set(({ setup }) => ({ setup: (typeof setup === 'object' ? setup?.from : setup === 'connect' && mail.me?.mailboxes.length ? 'settings' : null) ?? null }));
/** The editor puts itself away when it is there: it takes in what stands in its fields. */
export const editor: { close: (() => void) | null; /** What can be done with what is written. Ctrl K shows it first. */ commands: (() => Command[]) | null; /** Puts plain words where the cursor stood last. */ put: ((text: string) => void) | null } = { close: null, commands: null, put: null };
/** On a phone: back to the list, whatever stands under the thread. */
export const leaveThread = (): void => { mail.current = null; set({ opened: false, writing: null, asking: null }); };
/** From the bottom to the top. The windows come over all of them. */
const LAYERS: { on: (s: State) => boolean; away: () => unknown }[] = [
  { on: (s) => s.search !== null, away: () => set({ search: null }) },
  { on: (s) => s.selected.size > 0, away: () => set({ selected: new Set() }) },
  // Beside the list a thread covers nothing.
  { on: (s) => isPhone() && s.opened && !s.alone, away: leaveThread },
  { on: (s) => s.asking !== null, away: () => set({ asking: null }) },
  { on: (s) => s.writing !== null, away: () => (editor.close ? editor.close() : void load(() => import('../write/index.tsx')).then((m) => m.putAway()).catch(() => { toast('Email could not be reached.', { fix: 'Try again in a moment.' }); })) },
  { on: (s) => s.setup !== null, away: leaveSetup },
  // A window that was asked for and is not there yet.
  { on: (s) => s.overlay !== null && !windows.length, away: closeOverlay },
];
/** Menus and dialogs, as they were opened. */
const windows: (() => unknown)[] = [];
const open = () => LAYERS.flatMap(({ on, away }) => (on(get()) ? [away] : [])).concat(windows);
/** It counts as closed from this moment, however long the page takes to draw that. One that asks first has its place again. */
const close = (one: () => unknown) => { const was = drop(one); if (one() && was) windows.push(one); };
const drop = (one: () => unknown) => windows.includes(one) && windows.splice(windows.indexOf(one), 1);
/** Closes what is on top. False when there is only the list. */
export function closeTop(): boolean { const top = open().at(-1); if (top) close(top); return top !== undefined; }
/** What the open ones look like on the page, the last one on top. The keyboard stays inside of that. */
export const boxes: HTMLElement[] = [];
export const windowOpen = () => windows.length > 0;
/** A menu or a dialog: it is on top from the moment it is there until it is gone. */
export function useWindow(close: () => unknown): void {
  const now = useRef(close);
  now.current = close;
  useLayoutEffect(() => {
    const one = () => now.current();
    windows.push(one); soon();
    return () => { drop(one); soon(); };
  }, []);
}

// ── The history of a phone ──────────────────────────────────────
const here = () => (history.state as { step?: number } | null)?.step;
/** The step the browser stands at, and the one it is on its way to. */
let at = here() ?? 0, goal: number | null = null, asked = false, late: ReturnType<typeof setTimeout> | undefined;
/** So long may the browser take to go back. In a tab that was copied or brought back there can be nothing to go back to, and then it says nothing. */
const LATE = 500;

/** Not before the address of the page was read: a step back can take it away. */
let begun = false;
export const followHistory = () => { begun = true; soon(); };
function soon() { if (begun && !asked) { asked = true; queueMicrotask(follow); } }
const push = (n: number) => { while (at < n) history.pushState({ step: ++at }, ''); };
function follow() {
  asked = false;
  // What is added now would land beside the place it is going to, and a later step back would leave the page.
  if (goal !== null) return;
  if (here() === undefined) history.replaceState({ step: at }, '');
  at = here()!;
  const wants = isPhone() ? open().length : 0;
  if (at <= wants) return push(wants);
  goal = wants;
  history.go(wants - at);
  late = setTimeout(() => {
    goal = null; at = 0;
    history.replaceState({ step: 0 }, '');
    push(isPhone() ? open().length : 0);
  }, LATE);
}
addEventListener('popstate', () => {
  const to = here(), from = goal ?? at;
  // Without a number it is a new address in the same place, and no way back. One that was asked for is still to come.
  if (to === undefined) return soon();
  clearTimeout(late);
  goal = null;
  at = to;
  // One press of the person closes one thing. What the page itself asked for has closed already.
  for (const away of open().slice(Math.min(0, to - from) || Infinity).reverse()) close(away);
  // What stayed open has its step again.
  soon();
});
subscribe(soon);
matchMedia(PHONE).addEventListener('change', soon);
