/** What the buttons and keys do. */
import type { Group, Message, ThreadRow, Where } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Do } from '../data/rows.ts';
import { GROUPS, onScreen, queries, threadIds } from './lists.ts';
import { dismiss, get, idle, isPhone, mail, set, toast, type State } from './store.ts';
import { whenIn } from './time.ts';
import { firstName, many } from './text.ts';

export const visible = () => { const s = get(); return s.search?.trim() ? [...s.found?.keys() ?? []] : threadIds(onScreen(mail, s)); };

// ── Moving through mail ─────────────────────────────────────────
let readTimer: ReturnType<typeof setTimeout> | undefined, openTimer: ReturnType<typeof setTimeout> | undefined;
/** Shows a thread. It counts as read after a second, so passing through does not mark everything read. */
export function show(id: string | null, open = false) {
  const s = get();
  clearTimeout(readTimer); clearTimeout(openTimer);
  set({ current: id, writing: null, opened: open || (s.opened && id !== null), asking: s.asking === id ? id : null, setup: null });
  mail.current = id;
  if (!id) return;
  mail.arrived.delete(id);
  // What is on this device is shown at once. The server is asked when the person stays.
  if (open) void mail.open(id); else { void mail.bring(id); openTimer = setTimeout(() => void mail.open(id), 90); }
  if (mail.book.row(id)?.unread) readTimer = setTimeout(() => { if (get().current === id && mail.book.row(id)?.unread) mail.act([id], { do: 'read', read: true }); }, open ? 300 : 1000);
  const ids = visible(), i = ids.indexOf(id);
  if (i >= 0) idle(() => { for (const next of [ids[i + 1], ids[i - 1], ids[i + 2]]) if (next) void mail.bring(next); });
}
export function step(by: number, extend = false) {
  const ids = visible(), s = get();
  if (!ids.length) return;
  const here = s.current ? ids.indexOf(s.current) : -1, next = ids[Math.max(0, Math.min(ids.length - 1, here === -1 ? (by > 0 ? 0 : ids.length - 1) : here + by))]!;
  if (extend) { const selected = new Set(s.selected); if (s.current) selected.add(s.current); selected.add(next); set({ selected }); }
  show(next);
}
/** What an action is for: the chosen rows, or else the open thread. */
export const targets = (s: State = get()): string[] => (s.selected.size ? [...s.selected] : s.current && mail.book.row(s.current) ? [s.current] : []);
export function goTo(where: Where, more: { box?: string | null; label?: string | null } = {}) {
  const box = more.box === undefined ? get().box : more.box;
  mail.current = null;
  set({ where, box, label: more.label ?? null, search: null, selected: new Set(), current: null, opened: false, writing: null, overlay: null, asking: null, setup: null, above: 0 });
  mail.look(queries(get()));
}
export function toggleSelect(id: string, range = false) {
  set((s) => {
    const selected = new Set(s.selected);
    if (range && s.anchor) { const ids = visible(), [a = 0, b = 0] = [ids.indexOf(s.anchor), ids.indexOf(id)].sort((x, y) => x - y); ids.slice(Math.max(0, a), b + 1).forEach((one) => selected.add(one)); }
    else if (selected.has(id)) selected.delete(id); else selected.add(id);
    return { selected, anchor: id };
  });
}
export const chooseBy = (is: (row: ThreadRow) => boolean) => set({ selected: new Set(visible().filter((id) => is(mail.book.row(id)!))) });

// ── Changes that can be taken back ──────────────────────────────
function change(ids: string[], what: Do, text: string, leaves = false, then: 'next' | 'previous' = 'next') {
  if (!ids.length) return;
  const s = get(), next = leaves ? after(ids, visible(), then) : undefined, wasOpen = s.current, done = mail.act(ids, what);
  if (!done) return;
  set({ selected: new Set(), overlay: null });
  // On a phone the list comes back; beside the list, the next thread opens.
  if (leaves && wasOpen && ids.includes(wasOpen)) { if (s.opened && isPhone()) { mail.current = null; set({ current: null, opened: false }); } else show(next ?? null); }
  toast(text, { acts: done.acts, undo: () => { done.undo(); if (wasOpen && ids.includes(wasOpen) && !isPhone()) show(wasOpen); } });
}
function after(ids: string[], list: string[], then: 'next' | 'previous') {
  const gone = new Set(ids), from = Math.max(0, ...ids.map((id) => list.indexOf(id))), below = list.slice(from).find((id) => !gone.has(id)), above = list.slice(0, from).findLast((id) => !gone.has(id));
  return then === 'next' ? below ?? above : above ?? below;
}
export function undoLast() { const last = get().toasts.findLast((one) => one.undo); if (last) { dismiss(last.id); last.undo!(); } else toast('Nothing to undo.', { ms: 2500 }); }
const threads = (ids: string[]) => (ids.length === 1 ? 'Thread' : many(ids.length, 'thread'));

const DONE = { archive: 'archived', bin: 'moved to the bin', spam: 'marked as spam', inbox: 'back in the inbox' };
export function moveTo(ids: string[], to: keyof typeof DONE, then?: 'next' | 'previous') { change(ids, { do: 'move', to }, `${threads(ids)} ${DONE[to]}.`, stillHere(to) ? false : true, then); }
/** In a list that shows mail wherever it is, a moved thread stays on the screen. */
const stillHere = (to: string) => { const { where, label, search } = get(); return (Boolean(label) || Boolean(search) || ['starred', 'all', 'sent'].includes(where)) && to !== 'bin' && to !== 'spam'; };
const isIn = (id: string, place: 'inbox' | 'archive') => mail.book.row(id)?.places.includes(place);
/** Away from the inbox. What is not there comes back to it. */
export const archive = (ids = targets(), then?: 'next' | 'previous') => moveTo(ids, ids.every((id) => !isIn(id, 'inbox')) ? 'inbox' : 'archive', then);
export const snooze = (ids: string[], until: number) => change(ids, { do: 'snooze', until }, `Snoozed until ${whenIn(until)}.`, !stillHere('snooze'));
export const regroup = (ids: string[], group: Group) => change(ids, { do: 'group', group }, `Moved to ${GROUPS.find((one) => one.id === group)!.name}.`);
export function markRead(ids: string[], read: boolean) {
  if (!ids.length) return;
  clearTimeout(readTimer);
  const done = mail.act(ids, { do: 'read', read });
  set({ selected: new Set(), overlay: null });
  if (done) toast(`${threads(ids)} marked ${read ? 'read' : 'unread'}.`, { ...done, ms: 4000 });
}
export const toggleUnread = (ids = targets()) => markRead(ids, ids.some((id) => mail.book.row(id)?.unread));
export function toggleStar(ids = targets()) {
  if (!ids.length) return;
  const star = ids.some((id) => !mail.book.row(id)?.starred);
  mail.act(ids, { do: 'star', star });
  set({ selected: new Set() });
  if (ids.length > 1) toast(`${threads(ids)} ${star ? 'starred' : 'not starred any more'}.`, { ms: 3000 });
}
export function putLabel(ids: string[], label: string, on: boolean) {
  const one = mail.book.labels.get(label);
  if (one) change(ids, { do: 'label', label, on }, one.kind === 'folder' ? (on ? `Moved to ${one.name}.` : `Out of ${one.name}, back in the inbox.`) : `Label ${one.name} ${on ? 'added' : 'taken off'}.`, one.kind === 'folder' && get().label !== (on ? label : ''));
}

// ── One message ─────────────────────────────────────────────────
/** Waits for an answer. What goes wrong is said, and gives nothing. */
export async function ask<T>(what: Promise<T>): Promise<T | null> {
  try { return await what; } catch (error) { if (error instanceof Trouble) toast(error.text, { fix: error.fix }); else throw error; return null; }
}
export function block(row: ThreadRow, email: string, name: string) {
  const turn = (on: boolean) => mail.later({ name: 'block', at: { id: row.mailbox }, in: { email, on } });
  void turn(true).then((done) => { if (done) toast(`From now on mail from ${name} goes to the bin.`, { undo: () => void turn(false) }); });
}
/** Saves something behind a signed address. */
export function download(url: string, name = '') { const link = document.createElement('a'); link.href = url; link.download = name; link.rel = 'noopener'; document.body.append(link); link.click(); link.remove(); }
export async function original(message: string) { const one = await ask(mail.call('source', { at: { id: message } })); if (one) download(one.save, 'message.eml'); }
export function answerInvite(thread: string, message: Message, answer: 'yes' | 'maybe' | 'no') {
  void mail.later({ name: 'answerInvite', at: { id: message.id }, in: { key: crypto.randomUUID(), answer } }, thread).then((done) => { if (done) toast(`${{ yes: 'You said yes', maybe: 'You said maybe', no: 'You said no' }[answer]}. ${firstName(message.invite!.organiser)} gets your answer by mail.`); });
}
export async function leaveList(message: string, thread: string, to: string) {
  set({ overlay: null });
  const done = await mail.later({ name: 'unsubscribe', at: { id: message }, in: { key: crypto.randomUUID(), to } }, thread);
  if (!done) return;
  if ('goTo' in done) toast('This list wants you to leave on its own page.', { action: { label: 'Open page', run: () => window.open(done.goTo, '_blank', 'noopener,noreferrer') } });
  else toast('done' in done ? 'You have left this list. It can take a few days.' : `A mail goes to ${to}. It can take a few days.`);
}
export const addNote = (thread: string, text: string) => void mail.later({ name: 'addNote', at: { id: thread }, in: { key: crypto.randomUUID(), text, mentions: [] } }, thread);

export async function checkMail() {
  if (get().checking || !mail.me) return;
  const { box } = get(), boxes = mail.me.mailboxes.filter((one) => (!box || one.id === box) && one.health.state !== 'signed-out');
  set({ checking: true });
  const before = mail.book.base.size;
  await ask(mail.check(boxes));
  await new Promise((go) => setTimeout(go, 600));
  set({ checking: false });
  if (mail.line.up && mail.book.base.size === before) toast('No new mail.', { ms: 2500 });
}
export async function keepFile(thread: string, message: string, file: { id: string; name: string }) {
  const link = await mail.later({ name: 'keepFile', at: { id: thread }, in: { key: crypto.randomUUID(), message, file: file.id } }, thread);
  if (link) toast(`${file.name} is in Drive.`, { action: { label: 'Open', run: () => openInDeft(link.url) } });
}
/** Deft opens where it is: around the frame, or beside this page. */
export const openInDeft = (url: string) => { if (window.parent !== window) window.open(url, '_top'); else window.open(url, '_blank', 'noopener'); };
export function setTheme() { void mail.setting({ theme: get().dark ? 'light' : 'dark' }); }
