/** What the screen shows right now. The mail itself is in `data/`. */
import { useSyncExternalStore } from 'react';
import type { Attachment, Away, Group, Invite, Mailbox, Remind, Reply, Rule, RuleThen, RuleWhen, Where } from '../../../shared/types.ts';
import { fetched } from '../data/client.ts';
import { Mail } from '../data/mail.ts';
import { placeOf } from '../data/session.ts';
import { firstName } from './text.ts';
import { day, now } from './time.ts';
import { tabsOf } from '../data/tabs.ts';
import type { MenuItem } from '../ui/bits.tsx';
import type { EventDraft, PageDraft, TaskDraft } from '../deft/drafts.ts';

export type Overlay = Shown & { /** What stood there before this was opened over it. It comes back as it was. */ under?: Overlay };
type Shown =
  | { kind: 'palette' } | { kind: 'help' } | { kind: 'details' } | { kind: 'menu' } | { kind: 'boxes' } | { kind: 'sign-out' }
  /** `at`: where the right button was pressed. */
  | { kind: 'snooze' | 'move' | 'label' | 'more' | 'remind' | 'give'; ids: string[]; at?: DOMRect }
  /** The labels and folders themselves, of one mailbox or of all. `chosen`: a new one is for these threads. */
  | { kind: 'labels'; box?: string; chosen?: string[] }
  | { kind: 'files'; files: Attachment[]; at: number; message: string; thread: string; /** What Deft had to say, when the person comes back from there. */ told?: string }
  | { kind: 'leave-list'; message: string; thread: string; way: 'press' | 'mail' | 'page'; to: string; from: string }
  /** `kept`: what stood in the card before, when it is opened again. */
  | { kind: 'task'; id: string; kept?: TaskDraft } | { kind: 'save'; id: string; picked?: { text: string; message: string | null }; kept?: PageDraft } | { kind: 'event'; id: string; invite?: Invite; kept?: EventDraft; told?: string }
  /** A time for a mail to go out. `once`: another way for it to go, at once and for this one time. */
  | { kind: 'later'; title: string; verb: string; anchor: DOMRect | null; run: (at: number) => void; once?: MenuItem }
  /** When to say that nobody has answered. `on`: what was chosen before, and null takes it away. */
  | { kind: 'if-nobody'; anchor: DOMRect | null; on: Remind | null; run: (when: Remind | null) => void }
  /** The saved replies that can be called from this mailbox. */
  | { kind: 'replies'; anchor: DOMRect | null; box: string; run: (reply: Reply) => void; keep: () => void }
  | { kind: 'save-reply'; html: string; lost: number; box: string }
  /** A rule. `of`: for mail like these threads, and with none for what was just done. `rule`: this one is changed. `when` and `then`: what it begins with. */
  | { kind: 'rule'; box?: string; of?: string[]; rule?: string | Rule; when?: RuleWhen; then?: RuleThen }
  /** The automatic reply. `kept`: what stood there before the way to the provider. */
  | { kind: 'away'; box?: string; kept?: Partial<Away> }
  /** Something was typed under it. `go` lets it go. */
  | { kind: 'throw'; go: () => void };
export type Toast = { id: number; text: string; fix?: string | null | undefined; undo?: (() => void) | undefined; action?: { label: string; run: () => void } | undefined; /** The actions it speaks of. When one is refused, the message goes. */ acts?: string[]; /** Counts down to this moment behind the text. */ until?: number; /** It asks something, and this is the no. */ no?: true };

/** What the list shows. What one has lies in two lists, and they stand on one screen. */
export type Place = Exclude<Where, 'mine-elsewhere'>;
/** The settings, at one of their parts. */
export type SetPart = 'boxes' | 'ways' | 'replies' | 'rules' | 'agents' | 'here';
export type State = {
  where: Place; box: string | null; label: string | null;
  current: string | null; /** On a phone the thread takes the whole screen. */ opened: boolean;
  /** The draft in the editor, by its id in `mail.drafts`. `alone`: it does not stand under a thread, as it is a new message or its thread is not here. */
  writing: string | null; alone: boolean;
  selected: ReadonlySet<string>; anchor: string | null; collapsed: Record<Group, boolean>;
  search: string | null; /** The threads a search found and still shows, in their order, each with the message where the words stand. `text` and `box`: what they answer and where it was looked for, which can be an older question than the one in the field. */ found: { text: string; box: string | null; hits: ReadonlyMap<string, string>; /** There are more than these. */ more?: boolean } | null; overlay: Overlay | null; toasts: Toast[]; asking: string | null;
  rail: boolean; /** The menu with names, not only pictures. Null: nobody has chosen. */ wide: boolean | null; dark: boolean;
  /** Settings, or connecting a mailbox. */
  setup: 'settings' | SetPart | 'connect' | { reconnect: string; /** Opened from the settings, and goes back to them. */ from?: 'settings' } | null;
  /** So many forms, in windows and in the settings, are in the middle of something. Nothing is begun over them. */
  unsaved: number;
  /** In so many of them the person has typed or changed something that is not saved. */
  typed?: number;
  /** They have just said that it may go. */
  sure?: boolean;
  /** Mail that came in above what is seen. */
  above: number; checking: boolean;
  /** Something the person must know, until they say so. */
  news: { title: string; text: string; /** Words of theirs that they can take along. */ copy?: string } | null;
  /** The day it is here. */
  day: number;
};

const KEY = 'deft-email:look';
type Look = Pick<State, 'rail' | 'wide' | 'collapsed'> & { theme: 'system' | 'light' | 'dark' };
const look: Look = { rail: true, wide: null, collapsed: { needs: false, waiting: false, rest: false }, theme: 'system', ...(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Look>; } catch { return {}; } })() };
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(look)); } catch { /* this browser keeps nothing */ } };
const system = matchMedia('(prefers-color-scheme: dark)');
/** The colours of Deft, in a frame there. */
let around: boolean | null = null;
const isDark = () => around ?? (look.theme === 'system' ? system.matches : look.theme === 'dark');

let state: State = {
  where: 'inbox', box: null, label: null, current: null, opened: false, writing: null, alone: false, selected: new Set(), anchor: null, collapsed: look.collapsed,
  search: null, found: null, overlay: null, toasts: [], asking: null, rail: look.rail, wide: look.wide, dark: isDark(), setup: null, unsaved: 0, above: 0, checking: false, news: null, day: day(now()),
};
const listeners = new Set<() => void>();
export const get = () => state;
export function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const before = state;
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  // What was chosen belongs to the list it was chosen in.
  if (state.writing !== before.writing) state.alone = state.writing !== null && !mail.drafts.all.get(state.writing)?.body.thread;
  if (state.selected.size && (state.where !== before.where || state.box !== before.box || state.label !== before.label || (state.search === null) !== (before.search === null))) Object.assign(state, { selected: new Set<string>(), anchor: null });
  if (state.rail !== before.rail || state.wide !== before.wide || state.collapsed !== before.collapsed) { Object.assign(look, { rail: state.rail, wide: state.wide, collapsed: state.collapsed }); keep(); }
  listeners.forEach((listener) => listener());
}
export const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** One value out of the state. The selector must give the same thing back while nothing it reads has changed. */
export const useApp = <T>(select: (s: State) => T): T => useSyncExternalStore(subscribe, () => select(state));
/** What shows times is drawn anew when another day begins: a page stays open overnight, and then today is yesterday. */
export const useToday = () => useApp((s) => s.day);
setInterval(() => { const today = day(now()); if (today !== state.day) set({ day: today }); }, 30_000);

/** The colours at once from this device, then from the person's settings. The page has them before anybody hears of it: a mail that is open takes its own from there. */
export function theme(next: Look['theme']) { if (look.theme !== next) { look.theme = next; keep(); } if (state.dark !== isDark()) { document.documentElement.className = isDark() ? 'dark' : 'light'; set({ dark: isDark() }); } }
system.addEventListener('change', () => theme(look.theme));
export const lookLike = (dark: boolean) => { around = dark; theme(look.theme); };

export const mail = new Mail({
  // Looked up at each call: the stand-in puts itself in the way.
  fetch: (...args) => window.fetch(...args), upload: async (...args) => (await fetched(() => import('../data/upload.ts'))).upload(...args),
  // A browser can refuse each of these, in a frame or by a setting.
  storage: placeOf(() => window.localStorage), second: placeOf(() => window.sessionStorage), indexedDB: placeOf(() => window.indexedDB), tabs: tabsOf(placeOf(() => navigator.locks) ?? undefined), now: () => Date.now(), online: () => navigator.onLine,
});
/** One value out of the mail, under the same rule. */
export const useMail = <T>(select: (m: Mail) => T): T => useSyncExternalStore(mail.subscribe, () => select(mail));

/** Why nothing goes out right now, and until when: the device has no line, or Email itself does not answer. */
export const noLine = (m: Mail = mail) => (m.line.why === 'server' ? 'Email does not answer' : 'You are offline'), whenBack = (m: Mail = mail) => (m.line.why === 'server' ? 'when Email answers again' : 'when you are back online');
/** In a mailbox of others somebody may only read, or only read and sort. */
export const sends = (box: Mailbox | undefined) => box?.may !== 'read' && box?.may !== 'sort';
/** Somebody else uses one of these mailboxes too. Without that nobody hears of whose a thread is. */
export const inTeam = (m: Mail = mail) => m.me?.mailboxes.some((one) => one.shared) ?? false;
/** What a colleague is called: by the first name, and by all of it when two of them have that one. */
export const callName = (id: string, m: Mail = mail): string | null => { const who = m.person(id), first = who && firstName(who); return first ? (m.me!.mailboxes.some(({ people = [] }) => people.some((one) => one.id !== id && firstName(one) === first)) ? who!.name : first) : null; };
export const whoHas = (id: string, m: Mail = mail) => (id === m.me?.person.id ? 'You have it' : `${callName(id, m) ?? 'A colleague'} has it`);
/** Whether the person may answer in the mailbox of this thread, and whether they may sort it. What the server would refuse is not offered. */
export const maySend = (id: string | null | undefined, m: Mail = mail) => { const row = id ? m.book.row(id) : undefined; return !row || sends(m.mailbox(row.mailbox)); };
export const maySort = (id: string | null | undefined, m: Mail = mail) => { const row = id ? m.book.row(id) : undefined; return !row || m.mailbox(row.mailbox)?.may !== 'read'; };

let toastId = 1;
const clocks = new Map<number, ReturnType<typeof setTimeout>>();
export function toast(text: string, more: Omit<Toast, 'id' | 'text'> & { ms?: number } = {}): number {
  const id = toastId++, { ms = more.undo || more.action || more.fix ? 8000 : 5000, ...rest } = more;
  // Two at most: the newest thing and the one before it.
  set((s) => ({ toasts: [...s.toasts.slice(-1), { id, text, ...rest }] }));
  clocks.set(id, setTimeout(() => dismiss(id), ms));
  return id;
}
export const dismiss = (id: number) => { clearTimeout(clocks.get(id)); clocks.delete(id); if (state.toasts.some((one) => one.id === id)) set((s) => ({ toasts: s.toasts.filter((one) => one.id !== id) })); };
/** What was said about these actions is not true any more. */
export const unsay = (acts: string[]) => state.toasts.filter((one) => one.acts?.some((id) => acts.includes(id))).forEach((one) => dismiss(one.id));
/** A message stays while a person is on it. */
export const holdToasts = (on: boolean) => { for (const { id } of state.toasts) { clearTimeout(clocks.get(id)); if (!on) clocks.set(id, setTimeout(() => dismiss(id), 4000)); } };

/** When the browser has nothing else to do. Safari does not know the word. */
export const idle = (run: () => void) => { if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 400 }); else setTimeout(run, 150); };
/** Room is counted in letters, not in points: whoever has larger letters has less of it, as if the page was enlarged. 720 and 1180 px with letters as they come. The details need more of it beside the menu with names, or the mail between them has none. */
export const PHONE = '(max-width: 45em)', WIDE = '(min-width: 73.8125em)', WIDER = '(min-width: 85.3125em)', LARGE = '(min-width: 100em)';
export const isPhone = () => matchMedia(PHONE).matches;
/** Whether the details stand beside the mail. Otherwise they come over it. */
export const railFits = (s: State = state) => matchMedia((s.wide ?? matchMedia(LARGE).matches) && !framed ? WIDER : WIDE).matches;
/** One window less: the one that was under it is there again. */
export const closeOverlay = () => set((s) => ({ overlay: s.overlay?.under ?? null }));
/** Where something was typed the person is asked before it goes (ThrowAway in ui/Overlays.tsx). True: they are being asked, and it stays for now. What they have said yes to is not asked about once more on its way. */
export const asks = (typed: unknown, go: () => unknown): unknown => typed && !state.sure && (state.overlay?.kind === 'throw' || set(({ overlay }) => ({ overlay: { kind: 'throw', go, under: overlay! } })), true);
export const framed = window.parent !== window;
/** Deft has a main part too, and this one lies in it. By its name a screen reader tells them apart. */
export const mainName = framed ? 'Email' : undefined;
/** The first name of a thread that got another one while it was open. What stands on the screen, and what is being written in it, stays as it is. */
export const calledBefore = new Map<string, string>();
