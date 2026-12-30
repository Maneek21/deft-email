/** Small focus, platform, and lazy-dispatch helpers shared by the first load without pulling the full command table or composer. */
import { flushSync } from 'react-dom';
import { load } from '../data/client.ts';
import type { Body } from '../data/versions.ts';
import { get, mail, set, toast } from './store.ts';

export const isMac = /mac|iphone|ipad/i.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';

// The field gets the keyboard within the same tap or key: a phone opens its keyboard only then, and no letter is lost.
export const searchFor = (text: string) => { flushSync(() => set({ opened: false, setup: null, search: text })); document.querySelector<HTMLInputElement>('#mail-search')?.focus(); };
export const focusSearch = () => searchFor(get().search ?? '');

/** The keyboard goes to the messages of this thread, as soon as they are drawn: Thread.tsx looks here. `named`: the thread that the address of the page asked for. `note`: the one whose private note is waited for, in Rail.tsx. */
export const into = { thread: null as string | null, named: null as string | null, note: null as string | null };
export const intoThread = (id: string) => { into.thread = id; const here = document.querySelector<HTMLElement>(`[data-thread-scroll="${CSS.escape(id)}"]`); if (here) { into.thread = null; here.focus(); } };

/** What the person has marked in one of the messages. Each has a page of its own. */
export const selected = () => [...document.querySelectorAll<HTMLIFrameElement>('.mail-frame')].flatMap((one) => { const text = one.contentDocument?.getSelection()?.toString().trim(); return text ? [{ text, message: Number(one.closest<HTMLElement>('[data-message]')?.dataset.message) - 1 }] : []; })[0];

export const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [role="textbox"]') || target.isContentEditable);

let cmds: Promise<typeof import('./commands.ts')> | null = null;
let onKey_: ((event: KeyboardEvent) => void) | null = null;
const pending: KeyboardEvent[] = [];
let typingAhead = false;
const loadCommands = () => (cmds ??= load(() => import('./commands.ts')).then((m) => {
  onKey_ = m.onKey;
  typingAhead = false;
  while (pending.length) m.onKey(pending.shift()!);
  return m;
}).catch((error: unknown) => { pending.length = 0; typingAhead = false; cmds = null; throw error; }));
export const warmCommands = () => { void loadCommands().catch(() => {}); };
export const runCommandSoon = (id: string) => { void loadCommands().then((m) => m.runCommand(id)).catch(() => { toast('Email could not be reached.', { fix: 'Try again in a moment.' }); }); };
export const onKeySoon = (event: KeyboardEvent) => {
  if (onKey_) return onKey_(event);
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || mail.phase !== 'in') return;
  const target = event.target as HTMLElement | null;
  const modK = (isMac ? event.metaKey : event.ctrlKey) && event.key.toLowerCase() === 'k';
  if (modK && target?.closest?.('[data-editor]')) return;
  if (isTyping(target) && event.key !== 'Escape' && !modK) return;
  if (!modK && !event.altKey && !(isMac ? event.ctrlKey : event.metaKey) && event.key === '/') {
    event.preventDefault();
    focusSearch();
    return;
  }
  if (event.key === 'Escape') { typingAhead = false; event.preventDefault(); }
  else if (modK) event.preventDefault();
  else if (typingAhead) event.preventDefault();
  else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'c') { typingAhead = true; event.preventDefault(); }
  const altGraph = event.getModifierState('AltGraph');
  const snap = {
    key: event.key, code: event.code, keyCode: event.keyCode, isComposing: event.isComposing,
    ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey,
    target: event.target, defaultPrevented: false,
    getModifierState: (k: string) => (k === 'AltGraph' ? altGraph : false),
    preventDefault: () => {},
  } as unknown as KeyboardEvent;
  pending.push(snap);
  void loadCommands().catch(() => {});
};

export const composeSoon = (mode: 'new' | 'reply' | 'all' | 'forward', more: Partial<Body> = {}) => { void load(() => import('../write/index.tsx')).then((m) => m.compose(mode, more)).catch(() => { toast('Email could not be reached.', { fix: 'Try again in a moment.' }); }); };
