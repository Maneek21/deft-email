/** What the buttons and keys do. */
import type { ThreadRow } from '../../../shared/types.ts';
import { fetched } from '../data/client.ts';
import type { Do } from '../data/rows.ts';
import { forTeam, onScreen, queries, threadIds } from './lists.ts';
import { asks, closeOverlay, dismiss, get, idle, isPhone, mail, maySort, set, toast, type Place, type State, type Toast } from './store.ts';
import { many } from './text.ts';

/** The threads of the list that is on the screen. While a search has nothing to show there are none, whatever list lies under it. */
export const visible = (): string[] => { const s = get(); return s.search !== null ? (s.search.trim() ? [...s.found?.hits.keys() ?? []] : []) : threadIds(onScreen(mail, s)); };
/** Whether the list is on the screen at all: on a phone the thread takes its place. */
export const listShown = (s: State = get()) => !(isPhone() && (s.opened || s.setup !== null));

// ── Moving through mail ─────────────────────────────────────────
let readTimer: ReturnType<typeof setTimeout> | undefined, openTimer: ReturnType<typeof setTimeout> | undefined;
/** Shows a thread. It counts as read after a second, so passing through does not mark everything read. */
export function show(id: string | null, open = false) {
  const s = get();
  if (asks(s.setup && s.typed, () => show(id, open))) return;
  clearTimeout(readTimer); clearTimeout(openTimer);
  set({ current: id, writing: null, opened: open || (s.opened && id !== null), asking: s.asking === id ? id : null, setup: null });
  mail.current = id;
  if (!id) return;
  mail.arrived.delete(id);
  // What is on this device is shown at once. The server is asked when the person stays.
  if (open) void mail.open(id); else { void mail.bring(id); openTimer = setTimeout(() => void mail.open(id), 90); }
  const reads = () => { if (mail.book.row(id)?.unread && maySort(id)) readTimer = setTimeout(() => { if (get().current === id && mail.book.row(id)?.unread) mail.act([id], { do: 'read', read: true }); }, open ? 300 : 1000); };
  // One that was opened by its address, out of a notice or a task, can be here before its row is.
  if (mail.book.row(id)) reads(); else { const stop = mail.subscribe(() => { if (get().current !== id) stop(); else if (mail.book.row(id)) { stop(); reads(); } }); }
  const ids = visible(), i = ids.indexOf(id);
  keepPlace(ids);
  if (i >= 0) idle(() => { for (const next of [ids[i + 1], ids[i - 1], ids[i + 2]]) if (next) void mail.bring(next); });
}
/** The list as it was when the open thread last stood in it. When it has left the list, one goes on from its place there. */
let stood: string[] = [];
export function keepPlace(ids: string[] = visible()) { const { current } = get(); if (current !== null && ids.includes(current)) stood = ids; }
/** The place of a thread in the list, or where it was. */
export const placeIn = (ids: string[], id: string) => (ids.includes(id) ? ids : stood.includes(id) ? stood : ids);
/** Drafts and what is on its way have no open thread to go on from: there the keyboard itself goes from row to row. */
function stepRows(by: number) {
  const rows = [...document.querySelectorAll<HTMLElement>('.rows .row [data-main]')], here = rows.indexOf(document.activeElement as HTMLElement), next = rows[here === -1 ? (by > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, here + by))];
  next?.focus();
}
export function step(by: number, extend = false) {
  const ids = visible(), s = get();
  if (s.search === null && (s.where === 'drafts' || s.where === 'scheduled')) return stepRows(by);
  if (!ids.length) return;
  const all = s.current ? placeIn(ids, s.current) : ids, here = s.current ? all.indexOf(s.current) : -1, there = new Set(ids), end = by > 0 ? ids.at(-1)! : ids[0]!;
  const next = here === -1 ? (by > 0 ? ids[0]! : ids.at(-1)!) : (by > 0 ? all.slice(here + 1).find((id) => there.has(id)) : all.slice(0, here).findLast((id) => there.has(id))) ?? end;
  if (extend) { const selected = new Set(s.selected); if (s.current && there.has(s.current)) selected.add(s.current); selected.add(next); set({ selected }); }
  show(next);
}
/** The same, without what the person may only read. */
export const sortable = (s: State = get()): string[] => targets(s).filter((id) => maySort(id));
/** The thread one sees: open in the reader and not hidden by the settings, a new message or, on a phone, the list. There it is the one that is marked in the list. */
export function seen(s: State = get()): string | null {
  const id = s.current;
  if (!id || !mail.book.row(id) || s.setup || s.alone) return null;
  return !isPhone() || s.opened || visible().includes(id) ? id : null;
}
/** What an action is for: the chosen rows, or else the open thread. Never what nobody sees. */
export function targets(s: State = get()): string[] {
  if (s.selected.size && listShown(s)) { const there = new Set(visible()); return [...s.selected].filter((id) => there.has(id)); }
  const id = seen(s);
  return id ? [id] : [];
}
/** Of what was chosen only what the list still shows stays chosen. */
export function prune() { const { selected } = get(); if (!selected.size) return; const there = new Set(visible()); if ([...selected].some((id) => !there.has(id))) set({ selected: new Set([...selected].filter((id) => there.has(id))) }); }
export function goTo(where: Place, more: { box?: string | null; label?: string | null } = {}) {
  if (asks(get().typed, () => goTo(where, more))) return;
  const box = more.box === undefined && !forTeam(where) ? get().box : more.box ?? null, label = more.label ?? null;
  // A mailbox that is chosen there opens its own inbox.
  if (box && forTeam(where)) where = 'inbox';
  mail.current = null;
  set({ where, box, label, search: null, selected: new Set(), current: null, opened: false, writing: null, overlay: null, asking: null, setup: null, above: 0 });
  mail.look(queries(get()));
}
/** A notice was pressed: one thread, or the list of all when several are new, or the drafts. What the person has begun here is not taken from them: then a message leads there. */
export function toNew(thread: string | null, where: 'inbox' | 'drafts' = 'inbox'): void {
  const { writing, overlay, setup, unsaved } = get(), begun = unsaved || (thread ? setup === 'connect' || (setup && typeof setup === 'object') : writing ?? overlay ?? setup), go = () => { if (thread) location.hash = `/t/${encodeURIComponent(thread)}`; else goTo(where, { box: null }); };
  if (begun) toast(`Mail waits for you in the ${where}.`, { action: { label: 'Open', run: go } }); else go();
}
export function toggleSelect(id: string, range = false) {
  set((s) => {
    const selected = new Set(s.selected);
    // From the last one that was chosen, or from the open one when none is.
    const ids = range ? visible() : [], from = s.selected.size && s.anchor && ids.includes(s.anchor) ? s.anchor : s.current;
    if (from && ids.includes(from)) { const [a = 0, b = 0] = [ids.indexOf(from), ids.indexOf(id)].sort((x, y) => x - y); ids.slice(Math.max(0, a), b + 1).forEach((one) => selected.add(one)); }
    else if (selected.has(id)) selected.delete(id); else selected.add(id);
    return { selected, anchor: id };
  });
}
/** A long press chooses, and never takes back. */
export const choose = (id: string) => set((s) => ({ selected: new Set([...s.selected, id]), anchor: id }));
export const chooseBy = (is: (row: ThreadRow) => boolean) => set({ selected: new Set(visible().filter((id) => { const row = mail.book.row(id); return row !== undefined && is(row); })) });

// ── Changes that can be taken back ──────────────────────────────
export function change(ids: string[], what: Do, text: string | ((n: number) => string), leaves = false, then: 'next' | 'previous' = 'next', more: Pick<Toast, 'action'> = {}) {
  // Whom one waits for touches no mail, so reading is enough for it.
  if (what.do !== 'remind') ids = ids.filter((id) => maySort(id));
  if (!ids.length) return;
  // What we wrote ourselves lies in Sent and nowhere else. Only the bin takes it from there.
  if ((what.do === 'move' && what.to !== 'bin') || what.do === 'snooze' || (what.do === 'label' && mail.book.labels.get(what.label)?.kind === 'folder')) { ids = ids.filter((id) => !onlySent(id)); if (!ids.length) { closeOverlay(); toast('Your own mail stays in Sent.', { ms: 4000 }); return; } }
  const go = leaves && onward(ids, then), wasOpen = get().current, done = mail.act(ids, what);
  if (!done) return;
  set({ selected: new Set(), overlay: null });
  if (go) go();
  toast(typeof text === 'string' ? text : text(ids.length), { ...more, acts: done.acts, undo: () => { done.undo(); if (wasOpen && ids.includes(wasOpen) && !isPhone()) show(wasOpen); } });
}
/** Where one goes when these leave the list, asked before they do. On a phone the list comes back; beside the list, the next thread opens. */
export function onward(ids: string[], then: 'next' | 'previous' = 'next'): () => void {
  const next = after(ids, visible(), then), { current } = get();
  return () => { if (current && ids.includes(current)) { if (get().opened && isPhone()) { mail.current = null; set({ current: null, opened: false }); } else show(next ?? null); } };
}
function after(ids: string[], list: string[], then: 'next' | 'previous') {
  // What has left the list already is looked for where it stood.
  const base = ids.reduce((all, id) => (all.includes(id) ? all : placeIn(list, id)), list), there = new Set(list), fits = (id: string) => there.has(id) && !ids.includes(id);
  const from = Math.max(0, ...ids.map((id) => base.indexOf(id))), below = base.slice(from).find(fits), above = base.slice(0, from).findLast(fits);
  return then === 'next' ? below ?? above : above ?? below;
}
export function undoLast() { const last = get().toasts.findLast((one) => one.undo); if (last) { dismiss(last.id); last.undo!(); } else toast('Nothing to undo.', { ms: 2500 }); }
const threads = (n: number) => (n === 1 ? 'Thread' : many(n, 'thread'));

const DONE = { archive: 'archived', bin: 'moved to the bin', spam: 'marked as spam', inbox: 'back in the inbox' };
export function moveTo(ids: string[], to: keyof typeof DONE, then?: 'next' | 'previous') { change(ids, { do: 'move', to }, (n) => `${threads(n)} ${DONE[to]}.`, stillHere(to) ? false : true, then); }
/** In a list that shows mail wherever it is, a moved thread stays on the screen. */
export const stillHere = (to: string) => { const { where, label, search } = get(); return (Boolean(label) || Boolean(search) || ['starred', 'all', 'sent', 'waiting'].includes(where)) && to !== 'bin' && to !== 'spam'; };
const onlySent = (id: string) => mail.book.row(id)?.places.every((one) => one === 'sent') ?? false;
/** Archiving takes from the inbox. Where none of these is there, the same key and the same button bring them back to it, and say so. */
export const toInbox = (ids = targets()): boolean => { const some = ids.filter((id) => !onlySent(id)); return some.length > 0 && some.every((id) => !mail.book.row(id)?.places.includes('inbox')); };
export const archiveWord = (ids?: string[]) => (toInbox(ids) ? 'Back to the inbox' : 'Archive');
export const archive = (ids = targets(), then?: 'next' | 'previous') => moveTo(ids, toInbox(ids) ? 'inbox' : 'archive', then);
/** Whether one waits for an answer here: the last mail is ours, and it has gone. As long as its copy does not lie in Sent, only the open thread knows of it. */
export const waitsFor = (id: string): boolean => {
  const row = mail.book.row(id), last = mail.threads.get(id)?.messages.at(-1), out = last?.outgoing && (mail.outgoing.get(last.outgoing.id) ?? last.outgoing), gone = !out || out.state === 'accepted' || out.state === 'partly';
  return Boolean(row && gone && (row.waits || row.places.every((one) => one === 'sent') || row.people.at(-1)?.me || (out && last?.mine)));
};
export function markRead(ids: string[], read: boolean) {
  ids = ids.filter((id) => maySort(id));
  if (!ids.length) return;
  clearTimeout(readTimer);
  const done = mail.act(ids, { do: 'read', read });
  set({ selected: new Set(), overlay: null });
  if (done) toast(`${threads(ids.length)} marked ${read ? 'read' : 'unread'}.`, { ...done, ms: 4000 });
}
export const lacksStar = (ids: string[]) => ids.some((id) => maySort(id) && !mail.book.row(id)?.starred);
export function toggleStar(ids = targets()) {
  ids = ids.filter((id) => maySort(id));
  if (!ids.length) return;
  const star = lacksStar(ids), done = mail.act(ids, { do: 'star', star });
  set({ selected: new Set() });
  if (done) toast(star ? `${threads(ids.length)} starred.` : ids.length === 1 ? 'Star removed.' : 'Stars removed.', { ...done, ms: 4000 });
}
/** A button that is pressed now and then: what it does comes with the first press. */
export const checkMail = () => fetched(() => import('./check.ts')).then((it) => it.checkMail(), () => toast('A part of Email could not be loaded.', { fix: 'Try it again.' }));
export function setTheme() { void mail.setting({ theme: get().dark ? 'light' : 'dark' }); }
