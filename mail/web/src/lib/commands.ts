/** Every key of the mail screen, in one place. The names, the keyboard map and Ctrl K all come from this list. */
import { Archive, BookPlus, CalendarPlus, CircleHelp, Clock, CornerUpLeft, Forward, Inbox, ListChecks, Lock, Mail, MailOpen, Moon, MoveRight, PanelRight, PenLine, RefreshCw, ReplyAll, Search, Send, Settings, ShieldAlert, Sparkles, SquareCheck, Star, Tag, Trash2, Undo2, type LucideIcon } from 'lucide-react';
import { flushSync } from 'react-dom';
import { compose } from '../write/index.tsx';
import { archive, checkMail, chooseBy, goTo, markRead, moveTo, setTheme, show, step, sortable, targets, toggleSelect, toggleStar, undoLast, visible } from './actions.ts';
import { WHERE } from './lists.ts';
import { get, isPhone, mail, maySend, sends, set } from './store.ts';

export const isMac = /mac|iphone|ipad/i.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';
export type CommandGroup = 'Move' | 'Choose' | 'Sort' | 'Write' | 'With Deft' | 'Go to';
export type Command = { id: string; name: string; /** What to press: "shift+u", "g i". The first is the one that is shown. */ keys: string[]; icon: LucideIcon; group: CommandGroup; run: () => void; ready?: () => boolean; /** Only in the keyboard map. */ hidden?: boolean };

const any = () => targets().length > 0, sorts = () => sortable().length > 0, open = () => Boolean(get().current && mail.book.row(get().current!)), answers = () => open() && maySend(get().current);
const over = (kind: 'snooze' | 'move' | 'label' | 'more') => () => { const ids = kind === 'more' ? targets() : sortable(); if (ids.length) set({ overlay: { kind, ids } }); };
const wide = () => matchMedia('(min-width: 1181px)').matches;

// The field gets the keyboard within the same tap or key: a phone opens its keyboard only then, and no letter is lost.
export const focusSearch = () => { flushSync(() => set({ opened: false, setup: null, search: get().search ?? '' })); document.querySelector<HTMLInputElement>('#mail-search')?.focus(); };
export const showDetails = () => { if (wide()) set((s) => ({ rail: !s.rail })); else set({ overlay: { kind: 'details' } }); };
export function writeNote() { flushSync(() => set(wide() ? { rail: true } : { overlay: { kind: 'details' } })); const go = () => document.querySelector<HTMLTextAreaElement>('#team-note')?.focus(); go(); if (document.activeElement?.id !== 'team-note') setTimeout(go, 50); }
export const askDefty = () => { const id = get().current; if (id && mail.deft?.canAskDefty) set({ asking: id, writing: null }); };
const inThread = (detail: string) => () => dispatchEvent(new CustomEvent('thread-key', { detail }));
const place = (id: string, name: string, keys: string[], icon: LucideIcon): Command => ({ id: `go-${id}`, name, keys, icon, group: 'Go to', run: () => goTo(id as 'inbox') });
/** What the person has marked in one of the messages. Each has a page of its own. */
export const selected = () => [...document.querySelectorAll<HTMLIFrameElement>('.mail-frame')].flatMap((one) => { const text = one.contentDocument?.getSelection()?.toString().trim(); return text ? [{ text, message: Number(one.closest<HTMLElement>('[data-message]')?.dataset.message) - 1 }] : []; })[0];

export const COMMANDS: Command[] = [
  { id: 'next', name: 'Next thread', keys: ['j', 'ArrowDown'], icon: MoveRight, group: 'Move', run: () => step(1), hidden: true },
  { id: 'previous', name: 'Previous thread', keys: ['k', 'ArrowUp'], icon: MoveRight, group: 'Move', run: () => step(-1), hidden: true },
  { id: 'open', name: 'Go into the thread', keys: ['o', 'Enter'], icon: MailOpen, group: 'Move', run: () => { const id = get().current; if (id) { show(id, true); setTimeout(() => document.querySelector<HTMLElement>('[data-thread-scroll]')?.focus(), 0); } }, hidden: true, ready: open },
  { id: 'back', name: 'Back to the list', keys: ['u', 'Escape'], icon: MoveRight, group: 'Move', run: () => back(), hidden: true },
  { id: 'message-next', name: 'Next message', keys: ['n'], icon: MoveRight, group: 'Move', run: inThread('next'), hidden: true, ready: open },
  { id: 'message-previous', name: 'Previous message', keys: ['p'], icon: MoveRight, group: 'Move', run: inThread('previous'), hidden: true, ready: open },
  { id: 'unfold', name: 'Unfold all messages', keys: [';'], icon: MoveRight, group: 'Move', run: inThread('unfold'), hidden: true, ready: open },
  { id: 'fold', name: 'Fold all messages', keys: [':'], icon: MoveRight, group: 'Move', run: inThread('fold'), hidden: true, ready: open },

  { id: 'select', name: 'Choose this thread', keys: ['x'], icon: ListChecks, group: 'Choose', run: () => { const id = get().current; if (id) toggleSelect(id); }, ready: open },
  { id: 'extend', name: 'Choose the next one too', keys: ['shift+j', 'shift+ArrowDown'], icon: ListChecks, group: 'Choose', run: () => step(1, true), hidden: true },
  { id: 'extend-up', name: 'Choose the one before too', keys: ['shift+k', 'shift+ArrowUp'], icon: ListChecks, group: 'Choose', run: () => step(-1, true), hidden: true },
  { id: 'all', name: 'Choose all', keys: ['* a', 'mod+a'], icon: ListChecks, group: 'Choose', run: () => set({ selected: new Set(visible()) }) },
  { id: 'none', name: 'Choose none', keys: ['* n'], icon: ListChecks, group: 'Choose', run: () => set({ selected: new Set() }), hidden: true },
  { id: 'all-unread', name: 'Choose all unread', keys: ['* u'], icon: ListChecks, group: 'Choose', run: () => chooseBy((row) => row.unread) },
  { id: 'all-read', name: 'Choose all read', keys: ['* r'], icon: ListChecks, group: 'Choose', run: () => chooseBy((row) => !row.unread), hidden: true },
  { id: 'all-starred', name: 'Choose all starred', keys: ['* s'], icon: ListChecks, group: 'Choose', run: () => chooseBy((row) => row.starred), hidden: true },

  { id: 'archive', name: 'Archive', keys: ['e'], icon: Archive, group: 'Sort', run: () => archive(), ready: sorts },
  { id: 'archive-next', name: 'Archive, then the next one', keys: [']'], icon: Archive, group: 'Sort', run: () => archive(targets(), 'next'), ready: sorts, hidden: true },
  { id: 'archive-previous', name: 'Archive, then the one before', keys: ['['], icon: Archive, group: 'Sort', run: () => archive(targets(), 'previous'), ready: sorts, hidden: true },
  { id: 'snooze', name: 'Snooze', keys: ['b'], icon: Clock, group: 'Sort', run: over('snooze'), ready: sorts },
  { id: 'star', name: 'Star, or take the star off', keys: ['s'], icon: Star, group: 'Sort', run: () => toggleStar(), ready: sorts },
  { id: 'label', name: 'Label', keys: ['l'], icon: Tag, group: 'Sort', run: over('label'), ready: sorts },
  { id: 'move', name: 'Move to', keys: ['v'], icon: MoveRight, group: 'Sort', run: over('move'), ready: sorts },
  { id: 'read', name: 'Mark read', keys: ['shift+i'], icon: MailOpen, group: 'Sort', run: () => markRead(targets(), true), ready: sorts },
  { id: 'unread', name: 'Mark unread', keys: ['shift+u'], icon: Mail, group: 'Sort', run: () => markRead(targets(), false), ready: sorts },
  { id: 'spam', name: 'Mark as spam', keys: ['!'], icon: ShieldAlert, group: 'Sort', run: () => moveTo(targets(), 'spam'), ready: sorts },
  { id: 'delete', name: 'Delete', keys: ['#'], icon: Trash2, group: 'Sort', run: () => moveTo(targets(), 'bin'), ready: sorts },
  { id: 'undo', name: 'Undo', keys: ['z'], icon: Undo2, group: 'Sort', run: undoLast },
  { id: 'more', name: 'More to do', keys: ['.'], icon: ListChecks, group: 'Sort', run: over('more'), ready: any, hidden: true },

  { id: 'new', name: 'New message', keys: ['c'], icon: PenLine, group: 'Write', run: () => compose('new'), ready: () => !mail.me?.mailboxes.length || mail.me.mailboxes.some(sends) },
  { id: 'reply', name: 'Reply', keys: ['r'], icon: CornerUpLeft, group: 'Write', run: () => compose('reply'), ready: answers },
  { id: 'replyall', name: 'Reply all', keys: ['a'], icon: ReplyAll, group: 'Write', run: () => compose('all'), ready: answers },
  { id: 'forward', name: 'Forward', keys: ['f'], icon: Forward, group: 'Write', run: () => compose('forward'), ready: answers },
  // The editor has its own keys. They stand here for the map.
  { id: 'send', name: 'Send', keys: ['mod+Enter'], icon: Send, group: 'Write', run: () => {}, ready: () => false, hidden: true },
  { id: 'send-later', name: 'Send later', keys: ['mod+shift+Enter'], icon: Clock, group: 'Write', run: () => {}, ready: () => false, hidden: true },

  { id: 'defty', name: 'Ask Defty', keys: ['d'], icon: Sparkles, group: 'With Deft', run: askDefty, ready: () => open() && Boolean(mail.deft?.canAskDefty) },
  { id: 'task', name: 'Make a task', keys: ['t'], icon: SquareCheck, group: 'With Deft', run: () => { const [id] = targets(); if (id) set({ overlay: { kind: 'task', id } }); }, ready: any },
  { id: 'save', name: 'Save to Knowledge', keys: ['shift+s'], icon: BookPlus, group: 'With Deft', run: () => { const id = get().current, some = selected(); if (id) set({ overlay: { kind: 'save', id, ...(some ? { picked: { text: some.text, message: mail.threads.get(id)?.messages[some.message]?.id ?? null } } : {}) } }); }, ready: open },
  { id: 'event', name: 'Make an event', keys: [], icon: CalendarPlus, group: 'With Deft', run: () => { const id = get().current; if (id) set({ overlay: { kind: 'event', id } }); }, ready: open },
  { id: 'note', name: 'Write a private note', keys: ['shift+n'], icon: Lock, group: 'With Deft', run: writeNote, ready: open },
  { id: 'details', name: 'Show or hide details', keys: ['i'], icon: PanelRight, group: 'With Deft', run: showDetails, ready: open },

  { id: 'search', name: 'Search mail', keys: ['/'], icon: Search, group: 'Go to', run: focusSearch },
  { id: 'palette', name: 'Commands', keys: ['mod+k'], icon: Search, group: 'Go to', run: () => set({ overlay: { kind: 'palette' } }), hidden: true },
  place('inbox', 'Inbox', ['g i'], Inbox), place('starred', 'Starred', ['g s'], Star), place('snoozed', 'Snoozed', ['g b'], Clock), place('drafts', 'Drafts', ['g d'], PenLine), place('sent', 'Sent', ['g t'], Send), place('all', 'All mail', ['g a'], Mail),
  ...WHERE.filter((one) => ['scheduled', 'archive', 'spam', 'bin'].includes(one.id)).map((one) => place(one.id, one.name, [], { scheduled: Clock, archive: Archive, spam: ShieldAlert, bin: Trash2 }[one.id as 'bin'])),
  { id: 'check', name: 'Check for new mail', keys: [], icon: RefreshCw, group: 'Go to', run: () => void checkMail() },
  { id: 'dark', name: 'Light or dark', keys: [], icon: Moon, group: 'Go to', run: setTheme },
  { id: 'settings', name: 'Settings', keys: [], icon: Settings, group: 'Go to', run: () => set({ setup: 'settings' }) },
  { id: 'help', name: 'Keyboard shortcuts', keys: ['?'], icon: CircleHelp, group: 'Go to', run: () => set({ overlay: { kind: 'help' } }) },
];
/** The mailboxes have the number keys, in the order of the menu. */
export const boxCommands = (): Command[] => [{ id: 'box-all', name: 'All mailboxes', keys: ['1'], icon: Mail, group: 'Go to', run: () => goTo(get().where, { box: null }) }, ...(mail.me?.mailboxes ?? []).slice(0, 8).map((one, i): Command => ({ id: `box-${one.id}`, name: `Mailbox: ${one.name}`, keys: [String(i + 2)], icon: Mail, group: 'Go to', run: () => goTo(get().where, { box: one.id }) }))];
export const labelCommands = (): Command[] => (mail.me?.labels ?? []).map((one) => ({ id: `label-${one.id}`, name: `${one.kind === 'folder' ? 'Folder' : 'Label'}: ${one.name}`, keys: [], icon: Tag, group: 'Go to', run: () => goTo('all', { box: one.mailbox, label: one.id }) }));
export const command = (id: string) => COMMANDS.find((one) => one.id === id)!;
export function runCommand(id: string) { const one = command(id); if (!one.ready || one.ready()) one.run(); }

const KEYS = new Map(COMMANDS.flatMap((one) => one.keys.map((key) => [key, one] as const)));
const NAMES: Record<string, string> = { mod: MOD, shift: 'Shift', ArrowDown: '↓', ArrowUp: '↑', Escape: 'Esc' };
/** "shift+u" and "g i" as the caps to draw. */
export const caps = (key: string) => key.split(/[+ ](?=.)/).map((one) => NAMES[one] ?? (one.length === 1 ? one.toUpperCase() : one));

/** A letter is the letter on the key, also on a keyboard that writes another alphabet. */
function named(event: KeyboardEvent): string {
  const letter = event.key.length === 1 && event.key.charCodeAt(0) > 0x24f && /^Key[A-Z]$/.test(event.code) ? event.code[3]! : event.key;
  const plain = letter.length === 1 ? letter.toLowerCase() : letter, isLetter = /^[a-z]$/.test(plain);
  return `${(isMac ? event.metaKey : event.ctrlKey) ? 'mod+' : ''}${event.shiftKey && (isLetter || letter.length > 1) ? 'shift+' : ''}${plain}`;
}
export const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [role="textbox"]') || target.isContentEditable);
let first = { key: '', at: 0 };
/** Fields, menus and windows keep their own keys. */
export function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || mail.phase !== 'in') return;
  const s = get(), target = event.target as HTMLElement, key = named(event);
  if (key === 'mod+k' && !target.closest?.('[data-editor]')) { event.preventDefault(); set({ overlay: s.overlay?.kind === 'palette' ? null : { kind: 'palette' } }); return; }
  // The window closes also when nothing in it has the keyboard.
  if (s.overlay && key === 'Escape') { event.preventDefault(); return set({ overlay: null }); }
  if (s.overlay || document.querySelector('.menu')) return;
  // The editor was asked for and is not there yet: what is typed belongs to it, and archives nothing.
  if (s.writing && !document.querySelector('.composer')) return;
  const typing = isTyping(target);
  if (typing || event.altKey || (isMac ? event.ctrlKey : event.metaKey)) return;
  const take = (one: Command | undefined) => { if (!one) return; event.preventDefault(); if (!one.ready || one.ready()) one.run(); };
  if (first.key && Date.now() - first.at < 1200) { const both = `${first.key} ${key}`; first = { key: '', at: 0 }; if (KEYS.has(both)) return take(KEYS.get(both)); if (event.key === 'Shift') return; }
  if (key === 'g' || key === '*') { first = { key, at: Date.now() }; return; }
  const inside = Boolean(target.closest?.('[data-thread-scroll], .rail'));
  if (/Arrow(Down|Up)$/.test(key) && (inside || target.closest?.('[role="menu"], [role="radiogroup"]'))) return;
  if (key === 'Enter' && target.closest?.('button, a, label, summary') && !target.closest('[data-row]')) return;
  if (/^[1-9]$/.test(key)) return take(boxCommands()[Number(key) - 1]);
  take(KEYS.get(key));
}
/** One step back: what is chosen, then Defty, then the thread, then the search. */
export function back() {
  const s = get(), row = () => document.querySelector<HTMLElement>('[data-row][data-current="true"] [data-main]')?.focus();
  if (s.selected.size) return set({ selected: new Set() });
  if (s.setup) return set({ setup: null });
  if (s.asking) return set({ asking: null });
  if (s.opened && isPhone()) { mail.current = null; return set({ opened: false, writing: null }); }
  if (document.activeElement?.closest('.reader, .rail')) return row();
  if (s.search !== null) return set({ search: null });
  row();
}
