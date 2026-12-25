/**
 * Writing, from outside: starting a mail, opening a draft, sending it, stopping it, taking it back. The editor itself is in Writing.tsx, which comes with the thread and not with the first load.
 * What is written is kept and sent through `mail.drafts`, `mail.uploads` and `mail.send`.
 */
import type { Address, Attachment, Message, Outgoing, Thread } from '../../../shared/types.ts';
import type { Writing } from '../data/drafts.ts';
import type { LaterAsk, Waiting } from '../data/waiting.ts';
import { ask, show } from '../lib/actions.ts';
import { dismiss, get, isPhone, mail, sends, set, toast } from '../lib/store.ts';
import { firstName } from '../lib/text.ts';
import { whenIn } from '../lib/time.ts';

export type Mode = 'new' | 'reply' | 'all' | 'forward';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const bare = (subject: string) => subject.replace(/^((re|fwd?|aw|wg|sv|vs|tr|rv|antw)\s*:\s*)+/i, '');
const subjectFor = (subject: string, mode: Mode) => (mode === 'forward' ? `Fwd: ${bare(subject)}` : /^\s*re\s*:/i.test(subject) ? subject : `Re: ${bare(subject)}`);
/** Nothing in it that a person wrote. */
export const isBlank = ({ id, body: { html = '', files = [], mode, to = [], cc = [], bcc = [], subject = '' } }: Writing) =>
  !/<img/i.test(html) && !html.replace(/<[^>]+>|&nbsp;|\s/g, '') && !mail.uploads.of(id).length && (mode === 'new' ? !files.length && !subject.trim() && !(to.length + cc.length + bcc.length) : mode === 'forward' ? !(to.length + cc.length + bcc.length) : !files.length);

// ── Starting ────────────────────────────────────────────────────
/** What a kind of answer to this thread begins with. */
function begin(thread: Thread, mode: Exclude<Mode, 'new'>) {
  const box = mail.mailbox(thread.mailbox);
  // Our own mail that is still on its way has no place in the mailbox yet, so nothing can answer it.
  const here = thread.messages.filter((one) => !one.outgoing || one.outgoing.copy === 'filed'), answered = mode === 'forward' ? here.at(-1) : here.findLast((one) => !one.mine) ?? here.at(-1);
  if (!box || !answered) return null;
  const ours = new Set([...box.sendAs, ...(mail.me?.mailboxes ?? []).filter((one) => one.mine).flatMap((one) => one.sendAs), mail.me!.person].map((one) => one.email.toLowerCase())), mine = (one: Address) => ours.has(one.email.toLowerCase());
  const from = [...answered.to, ...answered.cc, answered.from].find((one) => box.sendAs.some((other) => same(other.email, one.email)))?.email ?? box.sendAs[0]?.email ?? box.email;
  const people = mode === 'forward' ? { to: [], cc: [] } : whoGets(answered, mode, mine), files: Attachment[] = mode === 'forward' ? answered.files.filter((one) => !one.inline) : [];
  return { mode, mailbox: thread.mailbox, thread: thread.id, answers: answered.id, from, ...people, bcc: [], subject: subjectFor(thread.subject, mode), files };
}
/** The people of an answer, without ourselves and each of them once. */
function whoGets(one: Message, mode: 'reply' | 'all', mine: (who: Address) => boolean): { to: Address[]; cc: Address[] } {
  const seen = new Set<string>(), first = (who: Address) => { const email = who.email.toLowerCase(), fresh = !seen.has(email); seen.add(email); return fresh; };
  const from = (one.mine ? one.to : one.replyTo.length ? one.replyTo : [one.from]).filter(first), others = (people: Address[]) => people.filter((who) => !mine(who) && first(who));
  return mode === 'reply' ? { to: from, cc: [] } : { to: [...from, ...(one.mine ? [] : others(one.to))], cc: others(one.cc) };
}

/** The words of a link as words, never as looks. */
const asHtml = (text: string) => text.split(/\r?\n/).map((line) => `<div>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</div>`).join('');
/** Starts writing: a new message, or an answer to the open thread. What a pressed mailto link brings along (`to`, `subject`, `text`) stands in the editor, and nothing is sent by it. */
export function compose(mode: Mode, more: { to?: Address[]; subject?: string; text?: string } = {}): void {
  if (mode === 'new') {
    const boxes = (mail.me?.mailboxes ?? []).filter(sends), box = boxes.find((one) => one.id === get().box) ?? boxes.find((one) => one.mine) ?? boxes[0];
    if (!box) { if (mail.me?.mailboxes.length) toast('You may not send from this mailbox.', { fix: 'Ask whoever shares it with you for more.' }); else set({ setup: 'connect' }); return; }
    return openDraft(mail.drafts.write(null, { mode, mailbox: box.id, thread: null, answers: null, from: box.sendAs[0]?.email ?? box.email, to: more.to ?? [], cc: [], bcc: [], subject: more.subject?.replace(/\s+/g, ' ').trim().slice(0, 2000) ?? '', html: more.text?.trim() ? asHtml(more.text.slice(0, 100_000)) : '', files: [], signature: true, quote: true }));
  }
  const id = get().current, thread = id ? mail.threads.get(id) : undefined, waiting = id ? mail.drafts.ofThread(id) : undefined;
  // One draft for each thread: going back to it opens what is there, and another kind of answer turns it into that.
  if (waiting) { if (waiting.body.mode !== mode && thread && !mail.sending(waiting.id)) turnInto(waiting.id, mode, thread); return openDraft(waiting.id); }
  if (thread && !sends(mail.mailbox(thread.mailbox))) { toast('You may not send from this mailbox.', { fix: 'Ask whoever shares it with you for more.' }); return; }
  const body = thread && begin(thread, mode);
  if (!body) { toast('The text of this thread is not here yet.', { ms: 3000 }); return; }
  openDraft(mail.drafts.write(null, { ...body, html: '', signature: true, quote: true }));
}
/** The words stay. The people, the subject and the files of the other mail follow the new kind. */
export function turnInto(id: string, mode: Exclude<Mode, 'new'>, thread: Thread): void {
  const old = mail.drafts.all.get(id)?.body, body = begin(thread, mode);
  if (!old || !body) return;
  const theirs = new Set(thread.messages.flatMap((one) => one.files.map((file) => file.id)));
  mail.drafts.write(id, { mode, answers: body.answers, to: body.to, cc: body.cc, bcc: [], subject: body.subject, quote: true, files: [...(old.files ?? []).filter((file) => !theirs.has(file.id)), ...body.files] });
}

/** The list was on the screen of the phone before, so it comes back after the editor. */
let fromList = false;
/** Opens a draft, by its id in `mail.drafts`. */
export function openDraft(id: string): void {
  const thread = mail.drafts.all.get(id)?.body.thread ?? null;
  if (thread && (get().current !== thread || !get().opened)) show(thread, true);
  if (!get().writing) fromList = !thread && !get().opened;
  set({ writing: id, opened: true, asking: null, setup: null, overlay: null, selected: new Set() });
}
/** Our mail on its way: in its thread, or by itself when it has none yet. */
export function openOut(out: Outgoing): void {
  if (out.thread && mail.book.row(out.thread)) { show(out.thread, true); return; }
  if (!get().writing) fromList = !get().opened;
  set({ writing: out.id, opened: true, asking: null, setup: null });
}
/** Puts the editor away. What was written stays in Drafts. */
export function closeWriting(): void {
  const id = get().writing, one = id ? mail.drafts.all.get(id) : undefined;
  set({ writing: null, ...(fromList && isPhone() ? { opened: false } : {}) });
  if (one && !one.body.thread && !isBlank(one) && !mail.sending(one.id)) toast('Saved in Drafts.', { ms: 4000, action: { label: 'Open', run: () => openDraft(one.id) } });
}
/** Throws a draft away. For a few seconds it can come back. */
export function discard(id: string): void {
  const one = mail.drafts.all.get(id);
  if (!one) return;
  const blank = isBlank(one), back = mail.drafts.drop(id, blank ? 0 : 8000);
  set({ writing: null, ...(fromList && isPhone() ? { opened: false } : {}) });
  if (!blank) toast('Draft deleted.', { ms: 8000, undo: () => { if (back()) openDraft(id); } });
}

// ── Sending ─────────────────────────────────────────────────────
/** The message with the way back, for each mail that is held. */
const bars = new Map<string, number>();
/** Until when it can be taken back, by the clock of this device: the server's may go wrong by minutes. */
const heldUntil = (out: Outgoing) => { const most = Date.now() + (mail.me?.settings.undoSeconds ?? 10) * 1000; return out.goesAt > Date.now() && out.goesAt < most ? out.goesAt : most; };

/** Sends a draft and shows for how long it can be taken back. Without a line, or while a file goes up, it waits, and says so. */
export async function sendDraft(id: string, how: { sure?: boolean; goAt?: number; people?: number } = {}): Promise<void> {
  const fresh = !mail.drafts.all.get(id)?.body.thread;
  set({ writing: null, ...(fresh && isPhone() ? { opened: false } : {}) });
  // An answer that waits says so at the foot of its thread.
  const stop = () => stopSending(id), waits = !fresh ? 0 : !mail.line.up ? toast('You are offline. This goes out when you are back.', { undo: stop }) : mail.uploads.of(id).length ? toast('This goes out when its files are up.', { undo: stop }) : 0;
  const out = await mail.send(id, how);
  if (waits) dismiss(waits);
  // Why not was said already. What was written is still there.
  if (!out) { if (mail.drafts.all.has(id) && !get().writing && !stopped.delete(id)) openDraft(id); return; }
  sayOut(out);
}
const stopped = new Set<string>();
/** Stops a send that still waits on this device, and opens the words again. */
export async function stopSending(id: string): Promise<void> {
  stopped.add(id);
  if (await mail.unsend(id)) { openDraft(id); return; }
  stopped.delete(id);
  toast('It may be on its way already.', { fix: 'You can take it back when Email answers again.' });
}
/** Says what became of a press, with the way back. */
export function sayOut(out: Outgoing, words = 'Sending'): void {
  if (out.state === 'scheduled') { toast(`Goes out ${whenIn(out.goesAt)}.`, { undo: () => void takeBack(out) }); return; }
  if (out.state === 'on-hold') { toast(`Not sent yet. ${out.text ?? ''}`.trim(), { fix: out.fix, action: { label: 'Look', run: () => openOut(out) } }); return; }
  if (out.state !== 'held') return;
  const until = heldUntil(out);
  bars.set(out.id, toast(words, { undo: () => void takeBack(out), until, ms: Math.max(1000, until - Date.now()) }));
  const stop = mail.subscribe(() => {
    const now = mail.outgoing.get(out.id);
    if (now?.state === 'held' || now?.state === 'queued' || now?.state === 'sending') return;
    stop(); bars.delete(out.id);
    // What went wrong stands in the thread and in Scheduled, with what to do about it.
    if (now?.state === 'accepted') toast('Sent.', { ms: 2500 });
    else if (now) toast(now.state === 'unsure' ? 'Nobody can say whether this was sent.' : now.state === 'partly' ? 'Not sent to everyone.' : 'Not sent.', { action: { label: 'Look', run: () => openOut(now) } });
  });
}
/** Somebody else wrote it, so the draft is theirs again. */
export const backWith = (writer: string) => `Not sent. ${writer} wrote it and has the draft again.`;
/** Back to a draft. An answer to an invitation and a mail to a list are only stopped: there is nothing to write on. */
export async function takeBack(out: Outgoing, then: 'open' | 'quiet' = 'open') {
  const done = await ask(mail.call('takeBack', { at: { id: out.id } }));
  if (!done) return null;
  const { draft, writer } = done;
  const bar = bars.get(out.id);
  if (bar) dismiss(bar);
  mail.outgoing.delete(out.id);
  if (!draft) { mail.changed(); if (get().writing === out.id) set({ writing: null }); toast(writer ? backWith(writer) : 'Not sent.', { ms: writer ? 6000 : 3000 }); return null; }
  mail.drafts.told(draft); mail.changed();
  const { id } = mail.drafts.list().find((one) => one.draft?.id === draft.id)!;
  if (then === 'open') { openDraft(id); toast('Not sent. It is a draft again.', { ms: 4000 }); }
  return id;
}
/** A mail made by one press: the answer to an invitation, or the one that leaves a list. The page showed who it goes to. */
function press<A extends Extract<LaterAsk, { name: 'answerInvite' | 'unsubscribe' }>>(what: A, thread: string) {
  const answer = mail.later(what, thread), one = mail.waitingFor(thread, what.name).at(-1);
  if (one && !mail.line.up) { const bar = toast('You are offline. This goes out when you are back.', { undo: () => stopPress(one) }); void answer.then(() => dismiss(bar)); }
  return answer;
}
export async function stopPress(one: Waiting): Promise<void> {
  const now = mail.waiting.find((x) => x.n === one.n);
  if (now && !await mail.stop(now)) toast('It may be on its way already.', { fix: 'You can take it back when Email answers again.' });
}
/** The answer that went last, for each invitation. */
const said = new Map<string, string>();
export async function answerInvite(thread: string, message: Message, answer: 'yes' | 'maybe' | 'no') {
  // Another answer than before: only the last one counts, so the bar of the first one goes.
  const old = bars.get(said.get(message.id) ?? '');
  if (old) dismiss(old);
  const out = await press({ name: 'answerInvite', at: { id: message.id }, in: { key: crypto.randomUUID(), answer } }, thread);
  if (!out) return;
  said.set(message.id, out.id);
  sayOut(out, `${{ yes: 'You said yes', maybe: 'You said maybe', no: 'You said no' }[answer]}. ${firstName(message.invite!.organiser)} gets your answer by mail.`);
}
export async function leaveList(message: string, thread: string, to: string) {
  set({ overlay: null });
  const done = await press({ name: 'unsubscribe', at: { id: message }, in: { key: crypto.randomUUID(), to } }, thread);
  if (!done) return;
  if ('outgoing' in done) { mail.outgoing.set(done.outgoing.id, done.outgoing); mail.changed(); sayOut(done.outgoing, `A mail goes to ${to}. Leaving can take a few days.`); }
  else if ('goTo' in done) toast('This list wants you to leave on its own page.', { action: { label: 'Open page', run: () => window.open(done.goTo, '_blank', 'noopener,noreferrer') } });
  else toast('You have left this list. It can take a few days.');
}
/** Another time for a mail that waits for its hour. It is taken back and pressed once more, so it never goes twice. */
export async function changeTime(out: Outgoing, goAt: number): Promise<void> {
  const id = await takeBack(out, 'quiet');
  if (id) await sendDraft(id, { goAt, ...(mail.drafts.all.get(id)?.mayHaveGone ? { sure: true } : {}), people: out.people.length });
}
