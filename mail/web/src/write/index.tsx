/**
 * Writing, from outside: starting a mail, opening a draft, sending it, stopping it, taking it back. The editor itself is in Writing.tsx, and what happens from Send on in going.ts:
 * both come with the thread and not with the first load.
 * What is written is kept and sent through `mail.drafts`, `mail.uploads` and `mail.send`.
 */
import type { Address, Attachment, Message, Outgoing, Thread } from '../../../shared/types.ts';
import { same as sameMail, type Body, type Writing } from '../data/versions.ts';
import type { Waiting } from '../data/waiting.ts';
import { show } from '../lib/actions.ts';
import { get, isPhone, mail, sends, set, toast } from '../lib/store.ts';
import { many } from '../lib/text.ts';

export type Mode = 'new' | 'reply' | 'all' | 'forward';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const bare = (subject: string) => subject.replace(/^((re|fwd?|aw|wg|sv|vs|tr|rv|antw)\s*:\s*)+/i, '');
const subjectFor = (subject: string, mode: Mode) => (mode === 'forward' ? `Fwd: ${bare(subject)}` : /^\s*re\s*:/i.test(subject) ? subject : `Re: ${bare(subject)}`);
/** Nothing in it that a person wrote or chose. An answer and a mail that is passed on begin with people, a subject and files: they are empty as long as nothing differs from that. */
export function isBlank({ id, body, start }: Writing): boolean {
  const { html = '', files = [], to = [], cc = [], bcc = [], subject = '' } = body;
  if (/<img/i.test(html) || html.replace(/<[^>]+>|&nbsp;|\s/g, '') || mail.uploads.of(id).length) return false;
  return body.mode === 'new' ? !files.length && !subject.trim() && !(to.length + cc.length + bcc.length) : start !== undefined && sameMail({ ...start, html: '' }, { ...body, html: '' });
}

// Another tab has written in the same draft. What stands in this editor goes on as the other version of it.
mail.onParted = (from, to) => { const { writing } = get(); if (writing && mail.drafts.all.now(writing) === from) set({ writing: to }); };
// Said once for everything that this browser did not take: it is lost with the page.
addEventListener('beforeunload', (event) => {
  const n = mail.atRisk();
  if (!n) return;
  event.preventDefault();
  toast(`${many(n, 'thing')} you wrote or pressed ${n === 1 ? 'is' : 'are'} only in this page.`, { fix: 'This browser did not keep it. Stay until it is saved.' });
});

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
/** The words stay, and so do the people the person added, Bcc, and a subject they wrote. The rest follows the new kind. */
export function turnInto(id: string, mode: Exclude<Mode, 'new'>, thread: Thread): void {
  const one = mail.drafts.all.get(id), body = begin(thread, mode);
  if (!one || !body) return;
  const old = one.body, was: Partial<Body> | null = one.start ?? (old.mode === 'new' ? null : begin(thread, old.mode)), theirs = new Set(thread.messages.flatMap((message) => message.files.map((file) => file.id)));
  const known = [...was?.to ?? [], ...was?.cc ?? []], has = (all: Address[], who: Address) => all.some((x) => same(x.email, who.email)), added = (line: Address[] = []) => line.filter((who) => !has(known, who) && !has([...body.to, ...body.cc], who));
  const next = { mode, answers: body.answers, to: [...body.to, ...added(old.to)], cc: [...body.cc, ...added(old.cc)], bcc: old.bcc ?? [], subject: was && old.subject !== was.subject ? old.subject ?? '' : body.subject, quote: mode === 'forward' || (old.quote ?? true), files: [...(old.files ?? []).filter((file) => !theirs.has(file.id)), ...body.files] };
  mail.drafts.write(id, next);
  mail.drafts.begins(id, { ...old, ...next, to: body.to, cc: body.cc, bcc: [], subject: body.subject, quote: true, files: body.files, signature: true });
}

/** The list was on the screen of the phone before, so it comes back after the editor. */
let fromList = false;
/** Opens a draft, by its id in `mail.drafts`. */
export function openDraft(id: string): void {
  const thread = mail.drafts.all.get(id)?.body.thread ?? null;
  if (thread && (get().current !== thread || !get().opened)) show(thread, true);
  if (!get().writing) fromList = !thread && !get().opened;
  set({ writing: id, opened: true, asking: null, setup: null, overlay: null, selected: new Set() });
  // Another tab can have written in it since.
  void mail.catchUp();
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
  if (one && !one.body.thread && !isBlank(one) && !mail.sending(one.id)) toast(mail.drafts.state(one.id) === 'not' ? 'It is in Drafts, but not saved yet.' : 'Saved in Drafts.', { ms: 4000, action: { label: 'Open', run: () => openDraft(one.id) } });
}
/** Throws a draft away. For a few seconds it can come back. */
export function discard(id: string): void {
  const one = mail.drafts.all.get(id);
  if (!one) return;
  const blank = isBlank(one), back = mail.drafts.drop(id, blank ? 0 : 8000);
  set({ writing: null, ...(fromList && isPhone() ? { opened: false } : {}) });
  if (!blank) toast('Draft deleted.', { ms: 8000, undo: () => { if (back()) openDraft(id); } });
}

// ── Sending, for screens that are there before the editor ────────
type Going = typeof import('./going.ts');
const going = <K extends keyof Going>(name: K) => async (...all: Parameters<Going[K]>): Promise<Awaited<ReturnType<Going[K]>>> => ((await import('./going.ts'))[name] as (...all: unknown[]) => ReturnType<Going[K]>)(...all) as Awaited<ReturnType<Going[K]>>;
export const sendDraft = going('sendDraft'), stopSending = going('stopSending'), stopPress: (one: Waiting) => Promise<void> = going('stopPress'), answerInvite = going('answerInvite'), leaveList = going('leaveList');
