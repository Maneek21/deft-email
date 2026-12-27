/** Every key of the mail screen, in one place. The names, the keyboard map and Ctrl K all come from this list. Their pictures are in ui/icons.ts. */
import { flushSync } from 'react-dom';
import { fetched } from '../data/client.ts';
import { begins, compose } from '../write/index.tsx';
import { archive, archiveWord, checkMail, chooseBy, goTo, listShown, markRead, moveTo, seen, setTheme, show, step, sortable, targets, toggleSelect, toggleStar, undoLast, visible, waitsFor } from './actions.ts';
import { closeTop, windowOpen } from './back.ts';
import { WHERE } from './lists.ts';
import { framed, get, isPhone, mail, maySend, railFits, sends, set, type State } from './store.ts';

export const isMac = /mac|iphone|ipad/i.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';
export type CommandGroup = 'Move' | 'Choose' | 'Sort' | 'Write' | 'With Deft' | 'Go to';
export type Command = { id: string; name: string; /** What it will do right now, when that is not always the same. */ says?: () => string; /** What to press: "shift+u", "g i". The first is the one that is shown. */ keys: string[]; group: CommandGroup; run: () => void; ready?: () => boolean; /** Only in the keyboard map. */ hidden?: boolean; /** What it is, where the name is a person's own. */ note?: string };

const any = () => targets().length > 0, sorts = () => sortable().length > 0, open = () => seen() !== null, answers = () => open() && maySend(get().current);
/** Help and the commands come over whatever is there, and what was there comes back as it was. */
const openOver = (kind: 'palette' | 'help') => set(({ overlay }) => (overlay?.kind === kind ? {} : { overlay: { kind, ...(overlay ? { under: overlay } : {}) } }));
export const openCommands = () => openOver('palette');
const waiting = () => (get().writing ? [] : targets().filter(waitsFor));
const over = (kind: 'snooze' | 'move' | 'label' | 'more' | 'remind') => () => { const ids = kind === 'more' ? targets() : kind === 'remind' ? waiting() : sortable(); if (ids.length) set({ overlay: { kind, ids } }); };

// The field gets the keyboard within the same tap or key: a phone opens its keyboard only then, and no letter is lost.
export const searchFor = (text: string) => { flushSync(() => set({ opened: false, setup: null, search: text })); document.querySelector<HTMLInputElement>('#mail-search')?.focus(); };
export const focusSearch = () => searchFor(get().search ?? '');
export const showDetails = () => { if (railFits()) set((s) => ({ rail: !s.rail })); else set({ overlay: { kind: 'details' } }); };
export function writeNote() { into.note = seen(); flushSync(() => set(railFits() ? { rail: true } : { overlay: { kind: 'details' } })); const field = document.querySelector<HTMLElement>('#team-note'); if (field) { into.note = null; field.focus(); } }
/** The panel closes nothing: whoever is writing a reply goes on with it below. */
export const askDefty = () => { const id = seen(); if (id && mail.deft?.defty) set({ asking: id }); };
/** The keyboard goes to the messages of this thread, as soon as they are drawn: Thread.tsx looks here. `named`: the thread that the address of the page asked for. `note`: the one whose private note is waited for, in Rail.tsx. */
export const into = { thread: null as string | null, named: null as string | null, note: null as string | null };
export const intoThread = (id: string) => { into.thread = id; const here = document.querySelector<HTMLElement>(`[data-thread-scroll="${CSS.escape(id)}"]`); if (here) { into.thread = null; here.focus(); } };
const inThread = (detail: string) => () => dispatchEvent(new CustomEvent('thread-key', { detail }));
// Archive is also what one does to a thread, and the two stand in one list.
export const place = (id: string, name: string, keys: string[] = []): Command => ({ id: `go-${id}`, name, keys, group: 'Go to', run: () => goTo(id as 'inbox') });
/** What the person has marked in one of the messages. Each has a page of its own. */
export const selected = () => [...document.querySelectorAll<HTMLIFrameElement>('.mail-frame')].flatMap((one) => { const text = one.contentDocument?.getSelection()?.toString().trim(); return text ? [{ text, message: Number(one.closest<HTMLElement>('[data-message]')?.dataset.message) - 1 }] : []; })[0];

export const COMMANDS: Command[] = [
  { id: 'next', name: 'Next thread', keys: ['j', 'ArrowDown'], group: 'Move', run: () => step(1), hidden: true },
  { id: 'previous', name: 'Previous thread', keys: ['k', 'ArrowUp'], group: 'Move', run: () => step(-1), hidden: true },
  { id: 'open', name: 'Go into the thread', keys: ['o', 'Enter'], group: 'Move', run: () => { const id = seen(); if (id) { show(id, true); intoThread(id); } }, hidden: true, ready: open },
  { id: 'back', name: 'Back to the list', keys: ['u', 'Escape'], group: 'Move', run: () => back(), hidden: true },
  { id: 'message-next', name: 'Next message', keys: ['n'], group: 'Move', run: inThread('next'), hidden: true, ready: open },
  { id: 'message-previous', name: 'Previous message', keys: ['p'], group: 'Move', run: inThread('previous'), hidden: true, ready: open },
  { id: 'unfold', name: 'Unfold all messages', keys: [';'], group: 'Move', run: inThread('unfold'), hidden: true, ready: open },
  { id: 'fold', name: 'Fold all messages', keys: [':'], group: 'Move', run: inThread('fold'), hidden: true, ready: open },

  { id: 'select', name: 'Choose this thread', keys: ['x'], group: 'Choose', run: () => { const id = get().current; if (id) toggleSelect(id); }, ready: () => open() && listShown() },
  { id: 'extend', name: 'Choose the next one too', keys: ['shift+j', 'shift+ArrowDown'], group: 'Choose', run: () => step(1, true), ready: listShown, hidden: true },
  { id: 'extend-up', name: 'Choose the one before too', keys: ['shift+k', 'shift+ArrowUp'], group: 'Choose', run: () => step(-1, true), ready: listShown, hidden: true },
  { id: 'all', name: 'Choose all', keys: ['* a', 'mod+a'], group: 'Choose', run: () => set({ selected: new Set(visible()) }), ready: listShown },
  { id: 'none', name: 'Choose none', keys: ['* n'], group: 'Choose', run: () => set({ selected: new Set() }), hidden: true },
  { id: 'all-unread', name: 'Choose all unread', keys: ['* u'], group: 'Choose', run: () => chooseBy((row) => row.unread), ready: listShown },
  { id: 'all-read', name: 'Choose all read', keys: ['* r'], group: 'Choose', run: () => chooseBy((row) => !row.unread), ready: listShown, hidden: true },
  { id: 'all-starred', name: 'Choose all starred', keys: ['* s'], group: 'Choose', run: () => chooseBy((row) => row.starred), ready: listShown, hidden: true },

  { id: 'archive', name: 'Archive, or back to the inbox', says: archiveWord, keys: ['e'], group: 'Sort', run: () => archive(), ready: sorts },
  { id: 'archive-next', name: 'Archive, then the next one', keys: [']'], group: 'Sort', run: () => archive(targets(), 'next'), ready: sorts, hidden: true },
  { id: 'archive-previous', name: 'Archive, then the one before', keys: ['['], group: 'Sort', run: () => archive(targets(), 'previous'), ready: sorts, hidden: true },
  { id: 'snooze', name: 'Snooze', keys: ['b'], group: 'Sort', run: over('snooze'), ready: sorts },
  { id: 'remind', name: 'Remind me if nobody answers', keys: ['w'], group: 'Sort', run: over('remind'), ready: () => waiting().length > 0 },
  { id: 'star', name: 'Star, or remove the star', keys: ['s'], group: 'Sort', run: () => toggleStar(), ready: sorts },
  { id: 'label', name: 'Label', keys: ['l'], group: 'Sort', run: over('label'), ready: sorts },
  { id: 'move', name: 'Move to', keys: ['v'], group: 'Sort', run: over('move'), ready: sorts },
  { id: 'read', name: 'Mark read', keys: ['shift+i'], group: 'Sort', run: () => markRead(targets(), true), ready: sorts },
  { id: 'unread', name: 'Mark unread', keys: ['shift+u'], group: 'Sort', run: () => markRead(targets(), false), ready: sorts },
  { id: 'spam', name: 'Mark as spam', keys: ['!'], group: 'Sort', run: () => moveTo(targets(), 'spam'), ready: sorts },
  { id: 'delete', name: 'Delete', keys: ['#', 'Delete'], group: 'Sort', run: () => moveTo(targets(), 'bin'), ready: sorts },
  { id: 'undo', name: 'Undo', keys: ['z'], group: 'Sort', run: undoLast },
  { id: 'more', name: 'More to do', keys: ['.'], group: 'Sort', run: over('more'), ready: any, hidden: true },

  { id: 'new', name: 'New message', keys: ['c'], group: 'Write', run: () => compose('new'), ready: () => !mail.me?.mailboxes.length || mail.me.mailboxes.some(sends) },
  { id: 'reply', name: 'Reply', keys: ['r'], group: 'Write', run: () => compose('reply'), ready: answers },
  { id: 'replyall', name: 'Reply all', keys: ['a'], group: 'Write', run: () => compose('all'), ready: answers },
  { id: 'forward', name: 'Forward', keys: ['f'], group: 'Write', run: () => compose('forward'), ready: answers },
  // The editor has its own keys. They stand here for the map.
  { id: 'send', name: 'Send', keys: ['mod+Enter'], group: 'Write', run: () => {}, ready: () => false, hidden: true },
  { id: 'send-later', name: 'Send later', keys: ['mod+shift+Enter'], group: 'Write', run: () => {}, ready: () => false, hidden: true },

  { id: 'defty', name: 'Ask Defty', keys: ['d'], group: 'With Deft', run: askDefty, ready: () => open() && Boolean(mail.deft?.defty) },
  { id: 'task', name: 'Make a task', keys: ['t'], group: 'With Deft', run: () => { const [id] = targets(); if (id) set({ overlay: { kind: 'task', id } }); }, ready: any },
  { id: 'save', name: 'Save to Knowledge', keys: ['shift+s'], group: 'With Deft', run: () => { const id = seen(), some = selected(); if (id) set({ overlay: { kind: 'save', id, ...(some ? { picked: { text: some.text, message: mail.threads.get(id)?.messages[some.message]?.id ?? null } } : {}) } }); }, ready: open },
  { id: 'event', name: 'Make an event', keys: [], group: 'With Deft', run: () => { const id = seen(); if (id) set({ overlay: { kind: 'event', id } }); }, ready: open },
  { id: 'note', name: 'Write a private note', keys: ['shift+n'], group: 'With Deft', run: writeNote, ready: open },
  { id: 'details', name: 'Show or hide details', keys: ['i'], group: 'With Deft', run: showDetails, ready: open },

  { id: 'search', name: 'Search mail', keys: ['/'], group: 'Go to', run: focusSearch },
  { id: 'palette', name: 'Commands', keys: ['mod+k'], group: 'Go to', run: () => openOver('palette'), hidden: true },
  place('inbox', 'Inbox', ['g i']), place('starred', 'Starred', ['g s']), place('snoozed', 'Snoozed', ['g b']), place('waiting', 'Waiting', ['g w']), place('drafts', 'Drafts', ['g d']), place('sent', 'Sent', ['g t']), place('all', 'All mail', ['g a']),
  ...WHERE.filter((one) => ['scheduled', 'archive', 'spam', 'bin'].includes(one.id)).map((one) => place(one.id, one.id === 'archive' ? 'Go to the archive' : one.name)),
  { id: 'check', name: 'Check for new mail', keys: [], group: 'Go to', run: () => void checkMail() },
  { id: 'dark', name: 'Light or dark', keys: [], group: 'Go to', run: setTheme, hidden: framed },
  { id: 'settings', name: 'Settings', keys: [], group: 'Go to', run: () => set({ setup: 'settings' }) },
  { id: 'help', name: 'Keyboard shortcuts', keys: ['?'], group: 'Go to', run: () => openOver('help') },
];
/** The mailboxes have the number keys, in the order of the menu. */
export const boxCommands = (): Command[] => [{ id: 'box-all', name: 'All mailboxes', keys: ['1'], group: 'Go to', run: () => goTo(get().where, { box: null }) }, ...(mail.me?.mailboxes ?? []).slice(0, 8).map((one, i): Command => ({ id: `box-${one.id}`, name: `Mailbox: ${one.name}`, keys: [String(i + 2)], group: 'Go to', run: () => goTo(get().where, { box: one.id }) }))];
export const command = (id: string) => COMMANDS.find((one) => one.id === id)!;
export function runCommand(id: string) { const one = command(id); if (!one.ready || one.ready()) one.run(); }

const byKey = (key: string): Pick<Command, 'run' | 'ready'> | undefined => COMMANDS.find((one) => one.keys.includes(key)) ?? (/^(shift\+)?h$|^g [mn]$/.test(key) ? { run: () => void fetched(() => import('../team/early.ts')).then(() => { runCommand(COMMANDS.find((one) => one.keys.includes(key))!.id); }, () => {}) } : undefined);
/** Some commands come with the windows. Whoever presses one of their keys before that waits for them a moment (`byKey`). */
export const add = (before: string, ...some: Command[]) => COMMANDS.splice(COMMANDS.findIndex((one) => one.id === before), 0, ...some);
const NAMES: Record<string, string> = { mod: MOD, shift: 'Shift', ArrowDown: '↓', ArrowUp: '↑', Escape: 'Esc' };
/** "shift+u" and "g i" as the caps to draw. */
export const caps = (key: string) => key.split(/[+ ](?=.)/).map((one) => NAMES[one] ?? (one.length === 1 ? one.toUpperCase() : one));

/** A sign that a keyboard has only behind AltGr, or behind the option key of a Mac. Windows says Ctrl and Alt for that key. */
const bySecondHand = (event: KeyboardEvent) => event.key.length === 1 && !/[\p{L}\p{N}\s]/u.test(event.key) && (event.getModifierState('AltGraph') || (event.altKey && (isMac || event.ctrlKey)));
/** A letter is the letter on the key, also on a keyboard that writes another alphabet. */
function named(event: KeyboardEvent): string {
  const letter = event.key.length === 1 && event.key.charCodeAt(0) > 0x24f && /^Key[A-Z]$/.test(event.code) ? event.code[3]! : event.key;
  const plain = letter.length === 1 ? letter.toLowerCase() : letter, isLetter = /^[a-z]$/.test(plain);
  return `${(isMac ? event.metaKey : event.ctrlKey) && !bySecondHand(event) ? 'mod+' : ''}${event.shiftKey && (isLetter || letter.length > 1) ? 'shift+' : ''}${plain}`;
}
export const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [role="textbox"]') || target.isContentEditable);
/** The list or the thread has the page: no window, no settings, no editor and no answer of Defty stands there. Only then a key does something to mail, wherever the keyboard is. */
const free = (s: State) => !s.overlay && !windowOpen() && !s.setup && !s.writing && !begins.soon && s.asking === null && mail.me?.mailboxes.length !== 0;
/** Where one is. */
const spot = (s: State) => [s.where, s.box, s.label, s.search === null, s.current, s.opened, s.selected.size > 0].join('|');
/** The first of two keys, and where it was pressed. */
let first: { key: string; at: number; spot: string } | null = null;
const SHIFTS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn']);
/** What a control does with its own keys. */
const press = 'button, a, input, select, summary, label, [role="option"]', walk = '[data-thread-scroll], .rail, input, select, [role="menu"], [role="radiogroup"], [role="toolbar"], [role="listbox"]';
/** What a key does is decided by what is on the screen. Escape, "?" and Ctrl K work everywhere, the rest only on the mail itself. */
export function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || mail.phase !== 'in' || SHIFTS.has(event.key)) return;
  const s = get(), target = event.target as HTMLElement, key = named(event), typing = isTyping(target), begun = first, { soon } = begins, at = (what: string) => Boolean(target.closest?.(what));
  first = null;
  const take = (one: Pick<Command, 'run' | 'ready'> | undefined) => { if (!one) return; event.preventDefault(); if (!one.ready || one.ready()) one.run(); };
  // In the text of a mail the editor decides: marked words become a link, and otherwise it opens the same list.
  if (key === 'mod+k') { if (at('[data-editor]')) return; event.preventDefault(); if (s.overlay?.kind === 'palette') closeTop(); else openOver('palette'); return; }
  if (key === 'Escape') { event.preventDefault(); return soon ? soon.end() : back(); }
  if (typing || (!bySecondHand(event) && (event.altKey || (isMac ? event.ctrlKey : event.metaKey)))) return;
  // An answer that has not begun yet: what is typed goes into it.
  if (soon) {
    const { key: sign } = event, { typed } = soon;
    if (sign === 'Backspace') soon.typed = typed.slice(0, -1); else if (sign === 'Enter') soon.typed += '\n'; else if (sign.length < 2 && !key.startsWith('mod+')) soon.typed += sign; else return;
    return event.preventDefault();
  }
  if (key === '?') return take(byKey(key));
  if (!free(s)) return;
  if (/^(shift\+)?(Enter| )$/.test(key) && at(press)) return;
  if (/^(shift\+)?(Arrow\w+|Home|End|Page\w+)$/.test(key) && at(walk)) return;
  // All of the text one reads, and not all of the list.
  if (key === 'mod+a' && (at('.reader, .rail') || !listShown(s))) { if (at('iframe, .rail')) return; event.preventDefault(); return inThread('mark')(); }
  if (begun && begun.spot === spot(s) && Date.now() - begun.at < 1200 && event.key.length === 1) return take(byKey(`${begun.key} ${key.replace('shift+', '')}`));
  if (key === 'g' || key === '*') { first = { key, at: Date.now(), spot: spot(s) }; return; }
  if (/^[1-9]$/.test(key)) return take(boxCommands()[Number(key) - 1]);
  take(byKey(key));
}
/** One step back: what lies on top, and at the end the keyboard goes to the list. */
export function back() {
  const s = get(), row = () => document.querySelector<HTMLElement>('[data-row][data-current="true"] [data-main]')?.focus();
  // Beside the list one comes out of the thread first, and the hits stay.
  if (!isPhone() && free(s) && !s.selected.size && document.activeElement?.closest('.reader, .rail')) return row();
  if (!closeTop()) row();
}
