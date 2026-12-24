import type { Attachment, Draft, Group, Message, Place, Task, TaskStatus, Thread } from './types';
import { get, keep, patchThread, set, toast, type State, type Where, type Provider } from './store';
import { itemsOf, lastAt, rowIds } from './lists';
import { ARRIVALS, THREADS } from '../data/threads';
import { byEmail, client, firstName, mailbox, ME, person } from '../data/people';
import { ago, at, now, stamp, whenFull } from './time';
import { isEmpty, md, oneLine, toText } from './html';
import { answer, asksForDraft, draftFor, readBy } from './defty';

const UNDO_MS = 10_000;
export const visible = () => rowIds(itemsOf(get()));
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// ── Moving through mail ─────────────────────────────────────────
let readTimer: ReturnType<typeof setTimeout> | undefined;
/** Shows a thread. It counts as read after a second, so passing through does not mark everything read. */
export function show(id: string | null, open = false) {
  const s = get();
  clearTimeout(readTimer);
  set({ current: id, draftOpen: null, opened: open || (s.opened && id !== null), defty: s.defty?.thread === id ? s.defty : null, view: 'mail' });
  if (id && s.threads[id]?.unread) readTimer = setTimeout(() => { if (get().current === id) patchThread(id, { unread: false }); }, open ? 300 : 1000);
}
export function step(by: number, extend = false) {
  const ids = visible(), s = get();
  if (!ids.length) return;
  const here = s.current ? ids.indexOf(s.current) : -1;
  const next = ids[Math.max(0, Math.min(ids.length - 1, here === -1 ? (by > 0 ? 0 : ids.length - 1) : here + by))];
  if (extend) { const selected = new Set(s.selected); if (s.current) selected.add(s.current); selected.add(next); set({ selected }); }
  show(next);
}
/** What an action is for: the chosen rows, or else the open thread. */
export function targets(s: State = get()): string[] { return s.selected.size ? [...s.selected] : s.current && s.threads[s.current] ? [s.current] : []; }
export function goTo(where: Where, box?: string) {
  set((s) => ({ view: 'mail', where, box: box ?? s.box, search: null, selected: new Set(), current: null, opened: false, draftOpen: null, overlay: null, defty: null }));
}
export function toggleSelect(id: string, range = false) {
  set((s) => {
    const selected = new Set(s.selected);
    if (range && s.anchor) { const ids = visible(); const [a, b] = [ids.indexOf(s.anchor), ids.indexOf(id)].sort((x, y) => x - y); ids.slice(Math.max(0, a), b + 1).forEach((one) => selected.add(one)); }
    else if (selected.has(id)) selected.delete(id); else selected.add(id);
    return { selected, anchor: id };
  });
}

// ── Changes that can be taken back ──────────────────────────────
function change(ids: string[], text: string, edit: (t: Thread) => Partial<Thread>, leaves = false) {
  const before = get().threads, list = visible(), s = get();
  const next = leaves ? nextAfter(ids, list) : undefined;
  const threads = { ...before };
  for (const id of ids) if (threads[id]) threads[id] = { ...threads[id], ...edit(threads[id]) };
  const wasOpen = s.current;
  set({ threads, selected: new Set(), overlay: null });
  if (leaves && s.current && ids.includes(s.current)) {
    // On a phone the list comes back; beside the list, the next thread opens.
    if (s.opened && matchMedia('(max-width: 720px)').matches) set({ current: null, opened: false }); else show(next ?? null);
  }
  const undo = () => { set((now_) => { const back = { ...now_.threads }; for (const id of ids) if (before[id]) back[id] = before[id]; return { threads: back }; }); if (wasOpen && ids.includes(wasOpen) && !matchMedia('(max-width: 720px)').matches) show(wasOpen); };
  toast(text, { undo });
}
function nextAfter(ids: string[], list: string[]) {
  const gone = new Set(ids), from = Math.max(0, ...ids.map((id) => list.indexOf(id)));
  return list.slice(from).find((id) => !gone.has(id)) ?? list.slice(0, from).reverse().find((id) => !gone.has(id));
}
export const undoLast = () => { const last = [...get().toasts].reverse().find((one) => one.undo); if (last) { set((s) => ({ toasts: s.toasts.filter((one) => one !== last) })); last.undo!(); } else toast('Nothing to undo.', { ms: 2500 }); };

const DONE: Record<string, string> = { archive: 'archived', bin: 'moved to the bin', spam: 'marked as spam', inbox: 'back in the inbox' };
export function moveTo(ids: string[], place: Place) {
  if (!ids.length) return;
  change(ids, `${ids.length === 1 ? 'Thread' : many(ids.length, 'thread')} ${DONE[place]}.`, () => ({ place, snoozedUntil: undefined, ...(place === 'inbox' ? {} : { unread: false }) }), true);
}
export const archive = (ids = targets()) => { const all = get().threads; moveTo(ids, ids.every((id) => all[id]?.place === 'archive') ? 'inbox' : 'archive'); };
export function snooze(ids: string[], until: number) { change(ids, `Snoozed until ${whenFull(until).replace(/^(Today|Tomorrow)/, (word) => word.toLowerCase())}.`, () => ({ place: 'snoozed', snoozedUntil: until }), true); }
export function regroup(ids: string[], group: Group) {
  const name = { needs: 'Needs you', waiting: 'Waiting on others', rest: 'Everything else' }[group];
  change(ids, `Moved to ${name}.`, (t) => ({ group, place: 'inbox', why: group === 'rest' ? undefined : t.group === group ? t.why : group === 'needs' ? 'You moved it here' : 'You are waiting for an answer' }));
}
export function toggleUnread(ids = targets()) {
  const s = get(), unread = ids.every((id) => !s.threads[id]?.unread);
  clearTimeout(readTimer);
  set({ threads: { ...s.threads, ...Object.fromEntries(ids.map((id) => [id, { ...s.threads[id], unread }])) }, selected: new Set() });
  if (ids.length > 1) toast(`${many(ids.length, 'thread')} marked ${unread ? 'unread' : 'read'}.`, { ms: 3000 });
}

// ── Writing ─────────────────────────────────────────────────────
let draftId = Date.now() % 100000;
const boxPeople = new Set(['hello@saltmarsh.example', 'accounts@saltmarsh.example']);
export function recipients(thread: Thread, mode: 'reply' | 'all'): { to: string[]; cc: string[] } {
  const last = [...thread.msgs].reverse().find((one) => one.from !== ME && !one.delivery) ?? thread.msgs[thread.msgs.length - 1];
  const self = (id: string) => id === ME || boxPeople.has(id);
  if (last.from === ME) return { to: last.to.filter((id) => !self(id)), cc: mode === 'all' ? (last.cc ?? []).filter((id) => !self(id)) : [] };
  const to = mode === 'reply' ? [last.from] : [...new Set([last.from, ...last.to])].filter((id) => !self(id));
  return { to, cc: mode === 'all' ? (last.cc ?? []).filter((id) => !self(id) && !to.includes(id)) : [] };
}
export function compose(mode: Draft['mode'], over: Partial<Draft> = {}) {
  const s = get(), thread = s.current ? s.threads[s.current] : undefined;
  if (mode !== 'new' && !thread) return;
  if (mode !== 'new' && thread) {
    // One draft for each thread: going back to it opens what is there.
    const open = Object.values(s.drafts).find((one) => one.thread === thread.id);
    if (open && !over.html) {
      const people = mode === 'forward' ? { to: [], cc: [] } : recipients(thread, mode);
      set({ drafts: { ...s.drafts, [open.id]: open.mode === mode ? open : { ...open, mode, ...people } }, draftOpen: open.id, defty: null });
      return;
    }
    const id = open?.id ?? `d${++draftId}`;
    const last = thread.msgs[thread.msgs.length - 1];
    const forward = mode === 'forward';
    const draft: Draft = {
      id, thread: thread.id, mode, box: thread.box, bcc: [], subject: `${forward ? 'Fwd' : 'Re'}: ${thread.subject.replace(/^(Re|Fwd): /, '')}`,
      ...(forward ? { to: [], cc: [] } : recipients(thread, mode)), files: forward ? last.files ?? [] : [], signature: true, savedAt: 0, startedAt: now(),
      html: forward ? `<p></p><p>Forwarded from ${person(last.from).name}, ${stamp(last.at)}:</p><blockquote>${last.html}</blockquote>` : '', ...over,
    };
    set({ drafts: { ...s.drafts, [id]: draft }, draftOpen: id, opened: true, defty: null });
    return;
  }
  const id = `d${++draftId}`;
  set({ drafts: { ...s.drafts, [id]: { id, mode: 'new', box: s.box === 'all' ? 'ines' : s.box, to: [], cc: [], bcc: [], subject: '', html: '', files: [], signature: true, savedAt: 0, startedAt: now(), ...over } }, draftOpen: id, current: null, opened: true, view: 'mail', overlay: null, defty: null });
}
export function editDraft(id: string, patch: Partial<Draft>) {
  set((s) => { const draft = s.drafts[id]; return draft ? { drafts: { ...s.drafts, [id]: { ...draft, ...patch, savedAt: now(), ...(draft.defty && 'html' in patch ? { defty: { ...draft.defty, edited: true } } : {}) } } } : {}; });
}
const blank = (draft: Draft) => isEmpty(draft.html) && !draft.files.length && (draft.mode !== 'new' || (!draft.to.length && !draft.subject));
/** Puts the editor away. What is written stays as a draft; an empty one goes without a word. */
export function closeDraft(id: string) {
  const s = get(), draft = s.drafts[id];
  if (!draft) return;
  const drafts = { ...s.drafts };
  if (blank(draft)) delete drafts[id];
  set({ drafts, draftOpen: null, opened: draft.thread ? s.opened : false });
  if (!blank(draft) && draft.mode === 'new') toast('Saved in Drafts.', { action: { label: 'Open', run: () => openDraft(id) } });
}
export function openDraft(id: string) {
  const draft = get().drafts[id];
  if (!draft) return;
  set({ draftOpen: id, current: draft.thread ?? null, opened: true, view: 'mail', overlay: null, defty: null });
}
export function discardDraft(id: string) {
  const draft = get().drafts[id];
  if (!draft) return;
  set((s) => { const drafts = { ...s.drafts }; delete drafts[id]; return { drafts, draftOpen: null, opened: draft.thread ? s.opened : false }; });
  if (!blank(draft)) toast('Draft deleted.', { undo: () => { set((s) => ({ drafts: { ...s.drafts, [id]: draft } })); openDraft(id); } });
}

/** What stands in the way of sending, if anything. Each is said once, beside Send. */
export function check(draft: Draft, thread?: Thread): { text: string; anyway: boolean } | null {
  const people = [...draft.to, ...draft.cc, ...draft.bcc];
  if (!people.length) return { text: 'Add someone to send this to.', anyway: false };
  const wrong = people.find((id) => !/^\S+@\S+\.\S+$/.test(person(id).email));
  if (wrong) return { text: `"${person(wrong).email}" is not an email address.`, anyway: false };
  if (/\[Your answer\]/.test(draft.html)) return { text: 'There is still a gap in the text: [Your answer].', anyway: true };
  if (thread?.replying) return { text: `${firstName(thread.replying.who)} is still writing a reply to this.`, anyway: true };
  if (!draft.files.length && /\b(attached|attachment|attaching)\b/i.test(toText(draft.html))) return { text: 'You write that something is attached, but nothing is.', anyway: true };
  if (draft.mode === 'new' && !draft.subject.trim()) return { text: 'There is no subject.', anyway: true };
  return null;
}
const timers = new Map<string, ReturnType<typeof setTimeout>>();
function deliver(thread: string, message: string) {
  patchThread(thread, (t) => ({ msgs: t.msgs.map((one) => (one.id === message ? { ...one, delivery: undefined } : one)) }));
}
export function send(id: string, later?: number) {
  const s = get(), draft = s.drafts[id];
  if (!draft) return;
  const message: Message = {
    id: `${id}-${Date.now()}`, from: ME, to: draft.to, cc: draft.cc.length ? draft.cc : undefined, at: now(), files: draft.files.length ? draft.files : undefined,
    html: draft.html + (draft.signature ? signature(draft.box) : ''), byDefty: undefined,
    delivery: later ? { state: 'scheduled', at: later } : s.online ? { state: 'sending', until: now() + UNDO_MS } : { state: 'queued' },
  };
  const asks = toText(draft.html).includes('?'), whom = draft.to[0] ? firstName(draft.to[0]) : '';
  const threadId = draft.thread ?? `t${Date.now()}`;
  const before = s.threads[threadId];
  const place: Place = before ? (before.place === 'snoozed' || before.place === 'archive' ? 'inbox' : before.place) : asks ? 'inbox' : 'sent';
  const thread: Thread = before
    ? { ...before, place, msgs: [...before.msgs, message], unread: false, group: asks ? 'waiting' : 'rest', why: asks ? `You asked ${whom} just now` : undefined, due: undefined }
    : { id: threadId, subject: draft.subject || '(no subject)', box: draft.box, group: asks ? 'waiting' : 'rest', place, unread: false, msgs: [message], why: asks ? `You asked ${whom} just now` : undefined, client: s.clients.find((one) => one.contacts.includes(draft.to[0]))?.id };
  const drafts = { ...s.drafts };
  delete drafts[id];
  set({ threads: { ...s.threads, [threadId]: thread }, drafts, draftOpen: null, current: threadId, opened: true, overlay: null });
  const takeBack = () => {
    clearTimeout(timers.get(message.id));
    set((x) => { const threads = { ...x.threads }; if (before) threads[threadId] = before; else delete threads[threadId]; return { threads, drafts: { ...x.drafts, [id]: draft }, draftOpen: id, current: draft.thread ?? null, opened: true, view: 'mail' }; });
  };
  if (later) toast(`Will be sent ${whenFull(later).replace(/^(Today|Tomorrow)/, (word) => word.toLowerCase())}.`, { undo: takeBack });
  else if (!s.online) toast('You are offline. This goes out when you are back.', { undo: takeBack });
  else {
    toast('Sending', { undo: takeBack, ms: UNDO_MS, sending: message.id });
    timers.set(message.id, setTimeout(() => { deliver(threadId, message.id); toast('Sent.', { ms: 2500 }); }, UNDO_MS));
  }
}
export const signature = (box: string) => box === 'accounts' ? '<p class="sig">Ines Marlow<br>Saltmarsh Studio, Accounts</p>' : '<p class="sig">Ines Marlow<br>Saltmarsh Studio, Ropewalk Yard 4</p>';
/** A message that did not go out: once more, or with a link in place of the file that was too big. */
export function resend(thread: string, message: string, link: boolean) {
  const s = get(), t = s.threads[thread], failed = t.msgs.find((one) => one.id === message)!;
  const files = link ? undefined : failed.files;
  const html = link ? `${failed.html}<p>Download: <a href="https://files.saltmarsh.example/labels-print">labels-print.zip, 47 MB</a></p>` : failed.html;
  const failure = failed.delivery;
  patchThread(thread, { msgs: t.msgs.map((one) => (one.id === message ? { ...one, html, files, at: now(), delivery: { state: 'sending', until: now() + 2500 } } : one)), why: undefined });
  setTimeout(() => {
    if (link) { patchThread(thread, (x) => ({ group: 'rest', msgs: x.msgs.map((one) => (one.id === message ? { ...one, delivery: undefined } : one)) })); toast('Sent with a link to the file.'); }
    else { patchThread(thread, (x) => ({ why: 'Your reply was not sent', msgs: x.msgs.map((one) => (one.id === message ? { ...one, delivery: failure } : one)) })); toast('Still not sent. The file is too big for their server.'); }
  }, 2500);
}
export function editFailed(thread: string, message: string) { backToDraft(thread, message, 'reply'); }
/** Takes a message of ours out of the thread and opens it as a draft again. */
function backToDraft(threadId: string, messageId: string, mode: Draft['mode']) {
  const s = get(), t = s.threads[threadId], message = t.msgs.find((one) => one.id === messageId)!;
  const id = `d${++draftId}`, alone = t.msgs.length === 1;
  const html = message.html.replace(/<p class="sig">.*?<\/p>/, '');
  const draft: Draft = { id, thread: alone ? undefined : threadId, mode: alone ? 'new' : mode, box: t.box, to: message.to, cc: message.cc ?? [], bcc: [], subject: alone ? t.subject : `Re: ${t.subject}`, html, files: message.files ?? [], signature: true, savedAt: now(), startedAt: now() };
  const threads = { ...s.threads };
  if (alone) delete threads[threadId]; else threads[threadId] = { ...t, msgs: t.msgs.filter((one) => one !== message) };
  set({ threads, drafts: { ...s.drafts, [id]: draft }, draftOpen: id, current: alone ? null : threadId, opened: true });
}
export const cancelScheduled = (thread: string, message: string) => backToDraft(thread, message, 'reply');

// ── Tasks, Knowledge, notes, calendar ───────────────────────────
export function addTask(input: { title: string; who: string; due?: number; client?: string; thread?: string }) {
  const s = get(), prefix = client(input.client)?.prefix ?? 'STU';
  const key = `${prefix}-${Math.max(0, ...s.tasks.filter((one) => one.key.startsWith(`${prefix}-`)).map((one) => Number(one.key.split('-')[1]))) + 1}`;
  const task: Task = { key, status: 'todo', at: now(), ...input };
  set({ tasks: [task, ...s.tasks], overlay: null, selected: new Set() });
  toast(`${key} is in ${client(input.client)?.project ?? 'Studio'}.`, { undo: () => set((x) => ({ tasks: x.tasks.filter((one) => one.key !== key) })), action: { label: 'Open task', run: () => set({ overlay: { kind: 'taskview', key } }) } });
}
export const setTask = (key: string, patch: Partial<Task> & { status?: TaskStatus }) => set((s) => ({ tasks: s.tasks.map((one) => (one.key === key ? { ...one, ...patch } : one)) }));
export function addKnowledge(input: { title: string; text: string; client?: string; thread?: string }) {
  const id = `k${Date.now()}`;
  set((s) => ({ knowledge: [{ id, who: ME, at: now(), ...input }, ...s.knowledge], overlay: null }));
  toast(`Saved in Knowledge${input.client ? `, ${client(input.client)!.name}` : ''}.`, { undo: () => set((s) => ({ knowledge: s.knowledge.filter((one) => one.id !== id) })), action: { label: 'Open', run: () => set({ view: 'knowledge', openTask: id }) } });
}
export const addNote = (thread: string, text: string) => set((s) => ({ notes: [...s.notes, { id: `n${Date.now()}`, thread, who: ME, at: now(), text }] }));
export function keepFile(file: Attachment, thread?: string) {
  const s = get();
  if (s.files.some((one) => one.id === file.id)) return;
  const from = thread ? s.threads[thread] : undefined;
  set({ files: [{ ...file, client: from?.client, who: ME, at: now(), thread }, ...s.files] });
  toast(`${file.name} is in Drive.`, { undo: () => set((x) => ({ files: x.files.filter((one) => one.id !== file.id) })) });
}
export function answerInvite(threadId: string, messageId: string, reply: 'yes' | 'maybe' | 'no') {
  const t = get().threads[threadId], invite = t.msgs.find((one) => one.id === messageId)!.invite!;
  patchThread(threadId, { msgs: t.msgs.map((one) => (one.id === messageId ? { ...one, invite: { ...invite, answer: reply } } : one)), group: 'rest', why: undefined, due: undefined });
  set((s) => ({ events: [...s.events.filter((one) => one.thread !== threadId), ...(reply === 'no' ? [] : [{ id: `e-${threadId}`, title: invite.title, start: invite.start, end: invite.end, thread: threadId }])] }));
  toast(`${{ yes: 'You said yes', maybe: 'You said maybe', no: 'You said no' }[reply]}. ${firstName(invite.organiser)} has been told${reply === 'no' ? '' : ', and it is in your calendar'}.`, { ms: 4500 });
}
export function addContact(id: string) {
  const one = person(id);
  const made = { id: `c-${id}`, name: one.org || one.name, contacts: [id], about: 'Added from mail. Nothing else is known yet.', project: undefined };
  set((s) => ({ clients: [...s.clients, made] }));
  toast(`${made.name} is in Contacts.`, { undo: () => set((s) => ({ clients: s.clients.filter((x) => x.id !== made.id) })) });
}

// ── Defty ───────────────────────────────────────────────────────
let run = 0;
export function askDefty(threadId: string, question: string) {
  const mine = ++run;
  set({ defty: { thread: threadId, phase: 'working', question } });
  setTimeout(() => {
    const s = get(), thread = s.threads[threadId];
    if (mine !== run || !thread || s.defty?.thread !== threadId || s.defty.phase !== 'working') return;
    if (asksForDraft(question)) {
      const kept = Object.values(s.drafts).find((one) => one.thread === threadId);
      const { to, cc } = recipients(thread, 'all');
      const files = threadId === 'po' ? [{ id: 'f-2041b', name: 'Invoice 2041, PO 88213.pdf', size: 97 * 1024, kind: 'pdf' as const, preview: 'invoice-po' }] : [];
      compose('all', { html: md(draftFor(thread, 'first', question)) + (kept && !isEmpty(kept.html) ? kept.html : ''), to, cc, files, defty: { read: readBy(thread), edited: false }, savedAt: now() });
    } else set({ defty: { thread: threadId, phase: 'answer', question, answer: answer(thread, question) } });
  }, 900);
}
export const stopDefty = () => { run++; set((s) => ({ defty: s.defty ? { thread: s.defty.thread, phase: 'ask' } : null })); };
export function redraft(id: string, tone: 'first' | 'short' | 'warm') {
  const s = get(), draft = s.drafts[id], thread = draft?.thread ? s.threads[draft.thread] : undefined;
  if (!thread || !draft.defty) return;
  set({ drafts: { ...s.drafts, [id]: { ...draft, html: md(draftFor(thread, tone)), savedAt: now(), defty: { ...draft.defty, edited: false } } } });
}

// ── Getting mail ────────────────────────────────────────────────
export function checkMail() {
  const s = get();
  if (!s.online || s.sync.state !== 'idle') return;
  set({ sync: { ...s.sync, state: 'checking' } });
  setTimeout(() => {
    const fresh = ARRIVALS.filter((one) => !get().threads[one.id]);
    set((x) => ({ sync: { state: 'idle', done: 0, total: 0, at: now() }, threads: fresh.length ? { ...x.threads, ...Object.fromEntries(fresh.map((one) => [one.id, one])) } : x.threads }));
    if (!fresh.length) toast('No new mail.', { ms: 2500 });
  }, 1100);
}
export function goOffline() { if (get().online) set({ online: false, offlineSince: now() }); }
export function goOnline() {
  if (get().online) return;
  set({ online: true });
  const waiting = Object.values(get().threads).flatMap((t) => t.msgs.filter((one) => one.delivery?.state === 'queued').map((one) => [t.id, one.id] as const));
  waiting.forEach(([thread, message]) => { patchThread(thread, (t) => ({ msgs: t.msgs.map((one) => (one.id === message ? { ...one, delivery: { state: 'sending', until: now() + 1500 } } : one)) })); setTimeout(() => deliver(thread, message), 1500); });
  if (waiting.length) setTimeout(() => toast(`Back online. ${many(waiting.length, 'message')} sent.`), 1600);
  checkMail();
}
export function reconnect() {
  const box = get().expired;
  if (!box) return;
  set({ reconnecting: true });
  setTimeout(() => { set({ reconnecting: false, expired: null }); toast(`${mailbox(box).name} is connected again. Nothing was lost.`); checkMail(); }, 1600);
}
export function connect(provider: Provider, email: string, team: boolean) {
  set({ firstRun: { step: 'opening', provider }, account: { email, team } });
  setTimeout(() => { if (get().firstRun?.step === 'opening') importMail(); }, 1500);
}
const TOTAL = 4310;
/** The first sync: the newest mail is there at once and can be used while the rest comes in. */
export function importMail() {
  const all = [...THREADS].sort((a, b) => lastAt(b) - lastAt(a));
  set({ firstRun: null, threads: {}, sync: { state: 'importing', done: 0, total: TOTAL, at: now() }, where: 'inbox', box: 'all', view: 'mail', current: null, opened: false });
  let shown = 0;
  const tick = () => {
    if (get().sync.state !== 'importing') return;
    const next = all.slice(shown, shown + 2);
    shown += next.length;
    const done = Math.min(TOTAL, Math.round((shown / all.length) * TOTAL));
    set((s) => ({ threads: next.length ? { ...s.threads, ...Object.fromEntries(next.map((one) => [one.id, one])) } : s.threads, sync: shown < all.length ? { ...s.sync, done } : { state: 'idle', done: 0, total: 0, at: now() } }));
    if (shown < all.length) setTimeout(tick, 170); else toast('All your mail is here.');
  };
  setTimeout(tick, 350);
}
export function startAgain() { keep('drafts', null); try { Object.keys(localStorage).filter((key) => key.startsWith('deft-mail-prototype')).forEach((key) => localStorage.removeItem(key)); } catch { /* no storage */ } location.reload(); }

/** The ways the prototype can be shown, for whoever looks at it. Not part of the design. */
export const STATES: { id: string; name: string; run: () => void }[] = [
  { id: 'firstrun', name: 'First run', run: () => set({ firstRun: { step: 'choose' }, view: 'mail', threads: {}, drafts: {}, current: null, opened: false, draftOpen: null, search: null, overlay: null }) },
  { id: 'syncing', name: 'First sync', run: () => importMail() },
  { id: 'offline', name: 'Offline', run: () => (get().online ? goOffline() : goOnline()) },
  { id: 'expired', name: 'Sign-in expired', run: () => set({ expired: 'accounts', expiredSince: at(0, '09:12'), view: 'mail', where: 'inbox' }) },
  { id: 'empty', name: 'Empty inbox', run: () => set((s) => ({ threads: Object.fromEntries(Object.entries(s.threads).filter(([, t]) => t.place !== 'inbox')), current: null, opened: false, view: 'mail', where: 'inbox', box: 'all', search: null })) },
  { id: 'reset', name: 'Start again', run: startAgain },
];
export { ago, byEmail, oneLine };
