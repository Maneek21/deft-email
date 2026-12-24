import { useSyncExternalStore } from 'react';
import type { Attachment, Client, Draft, Event, FileItem, Group, Knowledge, Note, Place, Task, Thread } from './types';
import { THREADS } from '../data/threads';
import { EVENTS, FILES, KNOWLEDGE, NOTES, TASKS } from '../data/workspace';
import { CLIENTS } from '../data/people';
import { manyThreads } from '../data/many';
import { at, now } from './time';

export type View = 'mail' | 'tasks' | 'knowledge' | 'calendar' | 'drive' | 'contacts';
/** Snoozed, drafts and the rest are places too; drafts and scheduled are lists of their own. */
export type Where = Place | 'drafts' | 'scheduled';
export type Overlay =
  | { kind: 'palette' } | { kind: 'help' } | { kind: 'task'; ids: string[] } | { kind: 'save'; id: string; text?: string }
  | { kind: 'snooze'; ids: string[] } | { kind: 'move'; ids: string[] } | { kind: 'more'; ids: string[] }
  | { kind: 'files'; files: Attachment[]; at: number; thread?: string } | { kind: 'taskview'; key: string } | { kind: 'knowledge'; id: string } | { kind: 'details' } | { kind: 'menu' } | { kind: 'boxes' };
export type Toast = { id: number; text: string; undo?: () => void; action?: { label: string; run: () => void }; until: number; sending?: string };
export type FirstRun = { step: 'choose' } | { step: 'connect'; provider: Provider } | { step: 'opening'; provider: Provider };
export type Provider = 'google' | 'microsoft' | 'other';
export type Sync = { state: 'idle' | 'checking' | 'importing'; done: number; total: number; at: number };
export type DeftyState = { thread: string; phase: 'ask' | 'working' | 'answer'; question?: string; answer?: { text?: string; list?: { text: string; msg?: number }[]; read: string } };

export type State = {
  threads: Record<string, Thread>;
  tasks: Task[]; notes: Note[]; knowledge: Knowledge[]; files: FileItem[]; events: Event[]; clients: Client[];
  drafts: Record<string, Draft>;
  view: View; where: Where; box: string; current: string | null; opened: boolean; draftOpen: string | null;
  selected: Set<string>; anchor: string | null; collapsed: Record<Group, boolean>;
  search: string | null; overlay: Overlay | null; toasts: Toast[]; defty: DeftyState | null;
  online: boolean; offlineSince: number; sync: Sync; expired: string | null; expiredSince: number; reconnecting: boolean; firstRun: FirstRun | null; account: { email: string; team: boolean } | null;
  dark: boolean; rail: boolean; narrowMenu: boolean; keyboard: boolean; openTask: string | null;
};

const VERSION = 'deft-mail-prototype-1';
function stored<T>(key: string, other: T): T {
  try { const raw = localStorage.getItem(`${VERSION}:${key}`); return raw === null ? other : JSON.parse(raw) as T; } catch { return other; }
}
export function keep(key: string, value: unknown) { try { localStorage.setItem(`${VERSION}:${key}`, JSON.stringify(value)); } catch { /* A page opened from a file may have no storage. */ } }
export function forget() { try { Object.keys(localStorage).filter((key) => key.startsWith(VERSION)).forEach((key) => localStorage.removeItem(key)); } catch { /* the same */ } }

export const params = new URLSearchParams(location.search || location.hash.replace(/^#/, '?'));
const wants = params.get('state');
const rows = Math.min(20000, Number(params.get('rows') ?? 0));
const threads = Object.fromEntries((wants === 'firstrun' ? [] : wants === 'empty' ? THREADS.filter((one) => one.place !== 'inbox') : [...THREADS, ...(rows ? manyThreads(Math.max(0, rows - THREADS.filter((one) => one.place === 'inbox').length)) : [])]).map((one) => [one.id, one]));

const firstDraft: Draft = {
  id: 'draft-1', mode: 'new', box: 'ines', to: ['colette'], cc: [], bcc: [], subject: 'Labels for spring', signature: true, files: [], savedAt: at(-1, '18:20'), startedAt: at(-1, '18:02'),
  html: '<p>Hi Colette,</p><p>While the first six labels are at the printer, let us talk about spring. I was thinking of</p>',
};

let state: State = {
  threads, tasks: TASKS, notes: NOTES, knowledge: KNOWLEDGE, files: FILES, events: EVENTS, clients: CLIENTS,
  drafts: wants === 'firstrun' ? {} : stored('drafts', { [firstDraft.id]: firstDraft }),
  view: 'mail', where: 'inbox', box: 'all', current: null, opened: false, draftOpen: null,
  selected: new Set(), anchor: null, collapsed: stored('collapsed', { needs: false, waiting: false, rest: false }),
  search: null, overlay: null, toasts: [], defty: null,
  online: wants !== 'offline', offlineSince: at(0, '10:20'), sync: { state: wants === 'checking' ? 'checking' : 'idle', done: 0, total: 0, at: now() },
  expired: wants === 'expired' ? 'accounts' : null, expiredSince: at(0, '09:12'), reconnecting: false, firstRun: wants === 'firstrun' ? { step: 'choose' } : null, account: null,
  dark: params.has('theme') ? params.get('theme') === 'dark' : stored('dark', typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches),
  rail: stored('rail', true), narrowMenu: stored('narrowMenu', false), keyboard: params.has('keyboard'), openTask: null,
};

const listeners = new Set<() => void>();
export const get = () => state;
export function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  const before = state;
  state = { ...state, ...next };
  if (state.drafts !== before.drafts) keep('drafts', state.drafts);
  for (const key of ['dark', 'rail', 'narrowMenu', 'collapsed'] as const) if (state[key] !== before[key]) keep(key, state[key]);
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** One value out of the state. The selector must give the same thing back while nothing it reads has changed. */
export function useApp<T>(select: (s: State) => T): T { return useSyncExternalStore(subscribe, () => select(state)); }

export function patchThread(id: string, change: Partial<Thread> | ((t: Thread) => Partial<Thread>)) {
  set((s) => { const thread = s.threads[id]; return thread ? { threads: { ...s.threads, [id]: { ...thread, ...(typeof change === 'function' ? change(thread) : change) } } } : {}; });
}

let toastId = 1;
export function toast(text: string, more: { undo?: () => void; action?: Toast['action']; ms?: number; sending?: string } = {}) {
  const id = toastId++;
  const { ms = 6000, ...rest } = more;
  // Two at most: the newest thing and the one before it.
  set((s) => ({ toasts: [...s.toasts.slice(-1), { id, text, until: Date.now() + ms, ...rest }] }));
  setTimeout(() => dismiss(id), ms);
  return id;
}
export const dismiss = (id: number) => { if (state.toasts.some((one) => one.id === id)) set((s) => ({ toasts: s.toasts.filter((one) => one.id !== id) })); };
