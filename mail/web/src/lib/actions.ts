/** What the buttons and keys do. */
import type { Group, Message, ThreadRow, Where } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Do } from '../data/rows.ts';
import { GROUPS, onScreen, queries, threadIds } from './lists.ts';
import { closeOverlay, dismiss, get, idle, isPhone, mail, maySort, set, toast, type State } from './store.ts';
import { whenIn } from './time.ts';
import { firstName, many } from './text.ts';

/** The threads of the list that is on the screen. While a search has nothing to show there are none, whatever list lies under it. */
export const visible = (): string[] => { const s = get(); return s.search !== null ? (s.search.trim() ? [...s.found?.hits.keys() ?? []] : []) : threadIds(onScreen(mail, s)); };
/** Whether the list is on the screen at all: on a phone the thread takes its place. */
export const listShown = (s: State = get()) => !(isPhone() && (s.opened || s.setup !== null));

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
const placeIn = (ids: string[], id: string) => (ids.includes(id) ? ids : stood.includes(id) ? stood : ids);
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
/** Whether there is a thread after the open one in the list, or before it. */
export function hasStep(by: number): boolean {
  const ids = visible(), { current } = get(), there = new Set(ids), all = current ? placeIn(ids, current) : ids, here = current ? all.indexOf(current) : -1;
  return here !== -1 && (by > 0 ? all.slice(here + 1) : all.slice(0, here)).some((id) => there.has(id));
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
export function goTo(where: Where, more: { box?: string | null; label?: string | null } = {}) {
  const box = more.box === undefined ? get().box : more.box;
  mail.current = null;
  set({ where, box, label: more.label ?? null, search: null, selected: new Set(), current: null, opened: false, writing: null, overlay: null, asking: null, setup: null, above: 0 });
  mail.look(queries(get()));
}
/** A notice was pressed: one thread, or the list of all when several are new, or the drafts. What the person has begun here is not taken from them: then a message leads there. */
export function toNew(thread: string | null, drafts = false): void {
  const { writing, overlay, setup, unsaved } = get(), begun = unsaved > 0 || (thread ? setup !== null && setup !== 'settings' && setup !== 'replies' : writing !== null || overlay !== null || setup !== null), go = () => { if (thread) location.hash = `/t/${encodeURIComponent(thread)}`; else goTo(drafts ? 'drafts' : 'inbox', { box: null }); };
  if (begun) toast(drafts ? 'A draft waits for you.' : 'Mail waits for you in the inbox.', { action: { label: 'Open', run: go } }); else go();
}
export function toggleSelect(id: string, range = false) {
  set((s) => {
    const selected = new Set(s.selected);
    const ids = range ? visible() : [];
    if (s.anchor && ids.includes(s.anchor)) { const [a = 0, b = 0] = [ids.indexOf(s.anchor), ids.indexOf(id)].sort((x, y) => x - y); ids.slice(Math.max(0, a), b + 1).forEach((one) => selected.add(one)); }
    else if (selected.has(id)) selected.delete(id); else selected.add(id);
    return { selected, anchor: id };
  });
}
/** A long press chooses, and never takes back. */
export const choose = (id: string) => set((s) => ({ selected: new Set([...s.selected, id]), anchor: id }));
export const chooseBy = (is: (row: ThreadRow) => boolean) => set({ selected: new Set(visible().filter((id) => { const row = mail.book.row(id); return row !== undefined && is(row); })) });

// ── Changes that can be taken back ──────────────────────────────
function change(ids: string[], what: Do, text: string | ((n: number) => string), leaves = false, then: 'next' | 'previous' = 'next') {
  // Whom one waits for touches no mail, so reading is enough for it.
  if (what.do !== 'remind') ids = ids.filter((id) => maySort(id));
  if (!ids.length) return;
  // What we wrote ourselves lies in Sent and nowhere else. Only the bin takes it from there.
  if ((what.do === 'move' && what.to !== 'bin') || what.do === 'snooze' || (what.do === 'label' && mail.book.labels.get(what.label)?.kind === 'folder')) { ids = ids.filter((id) => !onlySent(id)); if (!ids.length) { closeOverlay(); toast('Your own mail stays in Sent.', { ms: 4000 }); return; } }
  const s = get(), next = leaves ? after(ids, visible(), then) : undefined, wasOpen = s.current, done = mail.act(ids, what);
  if (!done) return;
  set({ selected: new Set(), overlay: null });
  // On a phone the list comes back; beside the list, the next thread opens.
  if (leaves && wasOpen && ids.includes(wasOpen)) { if (s.opened && isPhone()) { mail.current = null; set({ current: null, opened: false }); } else show(next ?? null); }
  toast(typeof text === 'string' ? text : text(ids.length), { acts: done.acts, undo: () => { done.undo(); if (wasOpen && ids.includes(wasOpen) && !isPhone()) show(wasOpen); } });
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
const stillHere = (to: string) => { const { where, label, search } = get(); return (Boolean(label) || Boolean(search) || ['starred', 'all', 'sent', 'waiting'].includes(where)) && to !== 'bin' && to !== 'spam'; };
const onlySent = (id: string) => mail.book.row(id)?.places.every((one) => one === 'sent') ?? false;
/** Archiving takes from the inbox. Where none of these is there, the same key and the same button bring them back to it, and say so. */
export const toInbox = (ids = targets()): boolean => { const some = ids.filter((id) => !onlySent(id)); return some.length > 0 && some.every((id) => !mail.book.row(id)?.places.includes('inbox')); };
export const archiveWord = (ids?: string[]) => (toInbox(ids) ? 'Back to the inbox' : 'Archive');
export const archive = (ids = targets(), then?: 'next' | 'previous') => moveTo(ids, toInbox(ids) ? 'inbox' : 'archive', then);
export const snooze = (ids: string[], until: number) => change(ids, { do: 'snooze', until }, `Snoozed until ${whenIn(until)}.`, !stillHere('snooze'));
/** Whether one waits for an answer here: the last mail is ours, and it has gone. As long as its copy does not lie in Sent, only the open thread knows of it. */
export const waitsFor = (id: string): boolean => {
  const row = mail.book.row(id), last = mail.threads.get(id)?.messages.at(-1), out = last?.outgoing && (mail.outgoing.get(last.outgoing.id) ?? last.outgoing), gone = !out || out.state === 'accepted' || out.state === 'partly';
  return Boolean(row && gone && (row.waits || row.places.every((one) => one === 'sent') || row.people.at(-1)?.me || (out && last?.mine)));
};
/** Says so when nobody has answered by then, or not any more. */
export const remind = (ids: string[], until: number | null) => change(ids, { do: 'remind', at: until }, until === null ? 'You are not reminded any more.' : `If nobody answers, you are reminded ${whenIn(until)}.`, until === null && get().where === 'waiting' && get().search === null);
export const regroup = (ids: string[], group: Group) => change(ids, { do: 'group', group }, `Moved to ${GROUPS.find((one) => one.id === group)!.name}.`);
export function markRead(ids: string[], read: boolean) {
  ids = ids.filter((id) => maySort(id));
  if (!ids.length) return;
  clearTimeout(readTimer);
  const done = mail.act(ids, { do: 'read', read });
  set({ selected: new Set(), overlay: null });
  if (done) toast(`${threads(ids.length)} marked ${read ? 'read' : 'unread'}.`, { ...done, ms: 4000 });
}
export const toggleUnread = (ids = targets()) => markRead(ids, ids.some((id) => mail.book.row(id)?.unread));
export function toggleStar(ids = targets()) {
  ids = ids.filter((id) => maySort(id));
  if (!ids.length) return;
  const star = ids.some((id) => !mail.book.row(id)?.starred), done = mail.act(ids, { do: 'star', star });
  set({ selected: new Set() });
  if (done) toast(star ? `${threads(ids.length)} starred.` : ids.length === 1 ? 'Star removed.' : 'Stars removed.', { ...done, ms: 4000 });
}
/** Moves them into a folder. */
export function putLabel(ids: string[], label: string) {
  const one = mail.book.labels.get(label);
  if (one) change(ids, { do: 'label', label, on: true }, `Moved to ${one.name}.`, get().label !== label);
}
/** Puts a label on or takes it off. The window with the labels stays, for the next one. */
export function toggleLabel(ids: string[], label: string, on: boolean) {
  const one = mail.book.labels.get(label), done = one && mail.act(ids.filter((id) => maySort(id)), { do: 'label', label, on });
  if (done) toast(`Label ${one.name} ${on ? 'added' : 'removed'}.`, { ...done, ms: 5000 });
}

// ── One message ─────────────────────────────────────────────────
/** Waits for an answer. What goes wrong is said, and gives nothing. */
export async function ask<T>(what: Promise<T>): Promise<T | null> {
  try { return await what; } catch (error) { if (error instanceof Trouble) toast(error.text, { fix: error.fix }); else throw error; return null; }
}
export function block(row: ThreadRow, email: string) {
  const turn = (on: boolean) => mail.later({ name: 'block', at: { id: row.mailbox }, in: { email, on } });
  // A name can be anybody's: the address says who it is.
  void turn(true).then((done) => { if (done) toast(`${email} is blocked. New mail from there goes to the bin.`, { undo: () => void turn(false) }); });
}
/** Saves something behind a signed address. */
export function download(url: string, name = '') { const link = document.createElement('a'); link.href = url; link.download = name; link.rel = 'noopener'; document.body.append(link); link.click(); link.remove(); }
export async function original(message: string) { const one = await ask(mail.call('source', { at: { id: message } })); if (one) download(one.save, 'message.eml'); }
/** `shared`: whether others could read the mailbox when it was written, as the page said it beside the field. */
export const addNote = (thread: string, text: string, shared: boolean) => mail.later({ name: 'addNote', at: { id: thread }, in: { key: crypto.randomUUID(), text, mentions: [], shared } }, thread);

/** So long a look may take before it is said that it does. */
const PATIENCE = 90_000;
export async function checkMail() {
  if (get().checking || !mail.me) return;
  // One that is signed out is asked too: this is the one press that tries its sign-in once more.
  const { box } = get(), boxes = mail.me.mailboxes.filter((one) => !box || one.id === box), looked = (id: string) => { const health = mail.mailbox(id)?.health; return health?.state === 'live' ? health.checkedAt : null };
  if (!boxes.length) return;
  if (boxes.some((one) => one.health.state === 'filling')) { toast('Your mail is still coming in. The newest is here first.'); return; }
  const { news, visit } = mail, before = boxes.map(({ id }) => ({ id, at: looked(id) })), live = before.filter((one) => one.at !== null), over = () => live.every(({ id, at }) => looked(id) !== at);
  set({ checking: true });
  let told: boolean | null = false;
  // The mailbox says itself when its look is over, and what is new has come before that. Whoever asked in a session that is over by now never gets an answer.
  await new Promise<void>((go) => {
    const end = () => { stop(); clearTimeout(clock); go(); }, look = () => { if (visit !== mail.visit || told === null || (told && (over() || !mail.line.up))) end(); }, stop = mail.subscribe(look), clock = setTimeout(end, PATIENCE);
    void ask(mail.check(boxes).then(() => true)).then((done) => { told = done; look(); });
  });
  set({ checking: false });
  // Why it could not be asked was said already.
  if (visit !== mail.visit || !mail.line.up || told === null) return;
  if (!over()) toast('This takes longer than usual.', { fix: 'New mail shows up by itself.' });
  else if (live.length === boxes.length && live.every(({ id }) => looked(id) !== null) && mail.news === news) toast('No new mail.', { ms: 2500 });
}
/** Deft opens where it is: around the frame, or beside this page. */
export const openInDeft = (url: string) => { if (window.parent !== window) window.open(url, '_top'); else window.open(url, '_blank', 'noopener'); };
export function setTheme() { void mail.setting({ theme: get().dark ? 'light' : 'dark' }); }
