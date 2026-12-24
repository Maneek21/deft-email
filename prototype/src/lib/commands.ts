import { Archive, Bell, BookPlus, Calendar, Check, CheckSquare, CircleHelp, Clock, CornerUpLeft, FolderOpen, Forward, Inbox, ListChecks, Lock, Mail, MailOpen, Moon, MoveRight, PanelRight, PenLine, RefreshCw, ReplyAll, Search, ShieldAlert, Sparkles, Trash2, Undo2, Users, BookOpen, Send, FileText, SquareCheck, type LucideIcon } from 'lucide-react';
import { archive, checkMail, compose, goTo, moveTo, show, startAgain, STATES, step, targets, toggleSelect, toggleUnread, undoLast, visible } from './actions';
import { flushSync } from 'react-dom';
import { get, set } from './store';
import { MAILBOXES } from '../data/people';
import { WHERE } from './lists';

export const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';
export type Command = { id: string; name: string; keys?: string[]; icon: LucideIcon; group: 'Move' | 'Sort' | 'Write' | 'With Deft' | 'Go to' | 'Prototype'; run: () => void; ready?: () => boolean; hidden?: boolean };
const any = () => targets().length > 0, open = () => Boolean(get().current && get().threads[get().current!]);
const over = (kind: 'snooze' | 'move' | 'more' | 'task') => () => set({ overlay: { kind, ids: targets() } });
export const phone = () => matchMedia('(max-width: 720px)').matches;

// The field gets the keyboard within the same tap or key: a phone opens its keyboard only then, and no letter is lost.
export const focusSearch = () => { flushSync(() => set({ view: 'mail', opened: false, search: get().search ?? '' })); document.querySelector<HTMLInputElement>('#mail-search')?.focus(); };
export function showDetails() { if (phone() || matchMedia('(max-width: 1180px)').matches) set({ overlay: { kind: 'details' } }); else set((s) => ({ rail: !s.rail })); }
export function writeNote() { const go = () => document.querySelector<HTMLTextAreaElement>('#team-note')?.focus(); if (matchMedia('(max-width: 1180px)').matches) flushSync(() => set({ overlay: { kind: 'details' } })); else flushSync(() => set({ rail: true })); go(); if (document.activeElement?.id !== 'team-note') setTimeout(go, 30); }
export const startDefty = () => { const id = get().current; if (id) set({ defty: { thread: id, phase: 'ask' }, draftOpen: null }); };

export const COMMANDS: Command[] = [
  { id: 'defty', name: 'Ask Defty', keys: ['D'], icon: Sparkles, group: 'With Deft', run: startDefty, ready: open },
  { id: 'task', name: 'Make a task', keys: ['T'], icon: SquareCheck, group: 'With Deft', run: over('task'), ready: any },
  { id: 'save', name: 'Save to Knowledge', keys: ['S'], icon: BookPlus, group: 'With Deft', run: () => { const id = get().current; if (id) set({ overlay: { kind: 'save', id, text: selectedText() } }); }, ready: open },
  { id: 'note', name: 'Write a private note', keys: ['N'], icon: Lock, group: 'With Deft', run: writeNote, ready: open },
  { id: 'details', name: 'Show or hide details', keys: ['I'], icon: PanelRight, group: 'With Deft', run: showDetails, ready: open },

  { id: 'new', name: 'New message', keys: ['C'], icon: PenLine, group: 'Write', run: () => compose('new') },
  { id: 'reply', name: 'Reply', keys: ['R'], icon: CornerUpLeft, group: 'Write', run: () => compose('reply'), ready: open },
  { id: 'replyall', name: 'Reply all', keys: ['A'], icon: ReplyAll, group: 'Write', run: () => compose('all'), ready: open },
  { id: 'forward', name: 'Forward', keys: ['F'], icon: Forward, group: 'Write', run: () => compose('forward'), ready: open },
  { id: 'send', name: 'Send', keys: [MOD, 'Enter'], icon: Send, group: 'Write', run: () => {}, hidden: true },
  { id: 'later', name: 'Send later', keys: [MOD, 'Shift', 'Enter'], icon: Clock, group: 'Write', run: () => {}, hidden: true },

  { id: 'archive', name: 'Archive', keys: ['E'], icon: Archive, group: 'Sort', run: () => archive(), ready: any },
  { id: 'snooze', name: 'Snooze', keys: ['B'], icon: Clock, group: 'Sort', run: over('snooze'), ready: any },
  { id: 'unread', name: 'Mark read or unread', keys: ['U'], icon: Mail, group: 'Sort', run: () => toggleUnread(), ready: any },
  { id: 'move', name: 'Move to another group', keys: ['V'], icon: MoveRight, group: 'Sort', run: over('move'), ready: any },
  { id: 'spam', name: 'Mark as spam', keys: ['!'], icon: ShieldAlert, group: 'Sort', run: () => moveTo(targets(), 'spam'), ready: any },
  { id: 'delete', name: 'Delete', keys: ['#'], icon: Trash2, group: 'Sort', run: () => moveTo(targets(), 'bin'), ready: any },
  { id: 'undo', name: 'Undo', keys: ['Z'], icon: Undo2, group: 'Sort', run: undoLast },

  { id: 'next', name: 'Next thread', keys: ['J'], icon: MoveRight, group: 'Move', run: () => step(1), hidden: true },
  { id: 'previous', name: 'Previous thread', keys: ['K'], icon: MoveRight, group: 'Move', run: () => step(-1), hidden: true },
  { id: 'open', name: 'Go into the thread', keys: ['Enter'], icon: MailOpen, group: 'Move', run: () => { const id = get().current; if (id) { show(id, true); setTimeout(() => document.querySelector<HTMLElement>('[data-thread-scroll]')?.focus(), 0); } }, hidden: true, ready: open },
  { id: 'back', name: 'Back to the list', keys: ['Esc'], icon: MoveRight, group: 'Move', run: () => {}, hidden: true },
  { id: 'select', name: 'Choose this thread', keys: ['X'], icon: ListChecks, group: 'Move', run: () => { const id = get().current; if (id) toggleSelect(id); }, ready: open },
  { id: 'extend', name: 'Choose several', keys: ['Shift', 'J'], icon: ListChecks, group: 'Move', run: () => step(1, true), hidden: true },
  { id: 'all', name: 'Choose all', keys: [MOD, 'A'], icon: ListChecks, group: 'Move', run: () => set({ selected: new Set(visible()) }) },

  { id: 'search', name: 'Search mail', keys: ['/'], icon: Search, group: 'Go to', run: focusSearch },
  { id: 'palette', name: 'Commands', keys: [MOD, 'K'], icon: Search, group: 'Go to', run: () => set({ overlay: { kind: 'palette' } }), hidden: true },
  { id: 'inbox', name: 'Inbox', keys: ['G', 'I'], icon: Inbox, group: 'Go to', run: () => goTo('inbox') },
  ...WHERE.filter((one) => one.id !== 'inbox').map((one): Command => ({ id: `go-${one.id}`, name: one.name, icon: { snoozed: Clock, drafts: FileText, scheduled: Clock, sent: Send, archive: Archive, spam: ShieldAlert, bin: Trash2 }[one.id as string] ?? Inbox, group: 'Go to', run: () => goTo(one.id) })),
  { id: 'box-all', name: 'All mailboxes', keys: ['1'], icon: Mail, group: 'Go to', run: () => goTo('inbox', 'all') },
  ...MAILBOXES.map((one, i): Command => ({ id: `box-${one.id}`, name: `Mailbox: ${one.name}`, keys: [String(i + 2)], icon: Mail, group: 'Go to', run: () => goTo('inbox', one.id) })),
  { id: 'tasks', name: 'Tasks', keys: ['G', 'T'], icon: CheckSquare, group: 'Go to', run: () => set({ view: 'tasks', overlay: null }) },
  { id: 'knowledge', name: 'Knowledge', keys: ['G', 'K'], icon: BookOpen, group: 'Go to', run: () => set({ view: 'knowledge', overlay: null }) },
  { id: 'calendar', name: 'Calendar', keys: ['G', 'L'], icon: Calendar, group: 'Go to', run: () => set({ view: 'calendar', overlay: null }) },
  { id: 'drive', name: 'Drive', icon: FolderOpen, group: 'Go to', run: () => set({ view: 'drive', overlay: null }) },
  { id: 'contacts', name: 'Contacts', icon: Users, group: 'Go to', run: () => set({ view: 'contacts', overlay: null }) },
  { id: 'help', name: 'Keyboard shortcuts', keys: ['?'], icon: CircleHelp, group: 'Go to', run: () => set({ overlay: { kind: 'help' } }) },
  { id: 'check', name: 'Check for new mail', icon: RefreshCw, group: 'Go to', run: checkMail },
  { id: 'dark', name: 'Light or dark', icon: Moon, group: 'Go to', run: () => set((s) => ({ dark: !s.dark })) },
  ...STATES.map((one): Command => ({ id: `state-${one.id}`, name: `Show: ${one.name.toLowerCase()}`, icon: one.id === 'reset' ? RefreshCw : Bell, group: 'Prototype', run: one.run })),
];
void Check; void startAgain;
export const command = (id: string) => COMMANDS.find((one) => one.id === id)!;
export function runCommand(id: string) { const one = command(id); if (one.ready && !one.ready()) return; one.run(); }
export const selectedText = () => { const picked = getSelection(); const scroll = document.querySelector('[data-thread-scroll]'); return picked && !picked.isCollapsed && scroll?.contains(picked.anchorNode) ? picked.toString().trim() : undefined; };

const SINGLE = new Map(COMMANDS.flatMap((one) => (one.keys?.length === 1 ? [[one.keys[0].toLowerCase(), one.id] as const] : [])));
const CHORD = new Map(COMMANDS.flatMap((one) => (one.keys?.length === 2 && one.keys[0] === 'G' ? [[one.keys[1].toLowerCase(), one.id] as const] : [])));
let chord = 0;
/** Every key of the mail screen, in one place. Fields, menus and dialogs keep their own keys. */
export function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return;
  const s = get(), target = event.target as HTMLElement, mod = isMac ? event.metaKey : event.ctrlKey, key = event.key.toLowerCase();
  if (mod && key === 'k' && !target.closest('[data-editor]')) { event.preventDefault(); set({ overlay: s.overlay?.kind === 'palette' ? null : { kind: 'palette' } }); return; }
  if (s.overlay || s.firstRun || document.querySelector('[role="menu"]')) return;
  const typing = target.matches('input:not([type="checkbox"]), textarea, select') || target.isContentEditable;
  if (event.key === 'Escape') { if (!typing) back(); return; }
  if (typing || event.altKey) return;
  if (mod) {
    if (key === 'a' && s.view === 'mail') { event.preventDefault(); runCommand('all'); }
    return;
  }
  const take = (id: string) => { event.preventDefault(); runCommand(id); };
  if (Date.now() - chord < 1200) { chord = 0; const id = CHORD.get(key); if (id) take(id); return; }
  if (key === 'g') { chord = Date.now(); return; }
  if (key === '?' || key === '/') return take(key === '?' ? 'help' : 'search');
  if (s.view !== 'mail') { if (key === 'c') take('new'); return; }
  const inThread = Boolean(target.closest('[data-thread-scroll]'));
  if (event.shiftKey && (key === 'j' || key === 'k')) { event.preventDefault(); step(key === 'j' ? 1 : -1, true); return; }
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !inThread) { event.preventDefault(); step(event.key === 'ArrowDown' ? 1 : -1, event.shiftKey); return; }
  if (event.key === 'Enter') { if (target.closest('button, a') && !target.closest('[data-row]')) return; return take('open'); }
  if (event.shiftKey && !['#', '!'].includes(event.key)) return;
  const id = SINGLE.get(key);
  if (id) take(id);
}
/** Escape takes one step back: the choice, then Defty, then the thread, then the search. */
export function back() {
  const s = get();
  if (s.selected.size) return set({ selected: new Set() });
  if (s.defty) return set({ defty: null });
  const inside = document.activeElement?.closest('[data-thread-scroll]');
  if (inside && !phone()) { document.querySelector<HTMLElement>('[data-row][data-current="true"] [data-main]')?.focus(); return; }
  if (s.opened && phone()) return set({ opened: false, draftOpen: null });
  if (s.search !== null) return set({ search: null });
}
