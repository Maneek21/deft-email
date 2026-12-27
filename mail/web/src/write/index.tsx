/**
 * Writing, from outside: starting a mail, opening a draft, sending it, stopping it, taking it back. The editor itself is in Writing.tsx, and what happens from Send on in going.ts:
 * both come with the thread and not with the first load, and so does what an answer begins with (answer.ts).
 * What is written is kept and sent through `mail.drafts`, `mail.uploads` and `mail.send`.
 */
import type { Address, Outgoing } from '../../../shared/types.ts';
import { fetched } from '../data/client.ts';
import { same as sameMail, type Writing } from '../data/versions.ts';
import type { Waiting } from '../data/waiting.ts';
import { show } from '../lib/actions.ts';
import { get, isPhone, mail, sends, set, toast } from '../lib/store.ts';
import { many } from '../lib/text.ts';

export type Mode = 'new' | 'reply' | 'all' | 'forward';
/** A part of the page that was not here yet did not come. */
const away = () => { toast('Email could not be reached.', { fix: 'Try again when you are back online.' }); };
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
/** The words of a link as words, never as looks. */
const asHtml = (text: string) => text.split(/\r?\n/).map((line) => `<div>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</div>`).join('');
/** Starts writing: a new message, or an answer to the open thread. What a pressed mailto link brings along (the people, `subject`, `text`) stands in the editor, and nothing is sent by it. */
export function compose(mode: Mode, more: { to?: Address[]; cc?: Address[]; bcc?: Address[]; subject?: string; text?: string } = {}): void {
  if (mode === 'new') {
    const boxes = (mail.me?.mailboxes ?? []).filter(sends), box = boxes.find((one) => one.id === get().box) ?? boxes.find((one) => one.mine) ?? boxes[0];
    if (!box) { if (mail.me?.mailboxes.length) toast('You may not send from this mailbox.', { fix: 'Ask whoever shares it with you for more.' }); else set({ setup: 'connect' }); return; }
    return openDraft(mail.drafts.write(null, { mode, mailbox: box.id, thread: null, answers: null, from: box.sendAs[0]?.email ?? box.email, to: more.to ?? [], cc: more.cc ?? [], bcc: more.bcc ?? [], subject: more.subject?.replace(/\s+/g, ' ').trim().slice(0, 2000) ?? '', html: more.text?.trim() ? asHtml(more.text.slice(0, 100_000)) : '', files: [], signature: true, quote: true }));
  }
  const id = get().current;
  if (!id) return;
  // It is here as soon as a thread is, and begins at once: the next key is not one for the thread any more.
  if (begins.answer) return begins.answer(id, mode);
  begins.soon = true;
  void fetched(() => import('./answer.ts')).then(({ answer }) => { begins.soon = false; if (get().current === id) answer(id, mode); }, () => { begins.soon = false; away(); });
}
/** Filled by answer.ts when it is loaded. `soon`: an answer was asked for and has not begun yet, so what is typed belongs to it. */
export const begins: { answer?: (thread: string, mode: Exclude<Mode, 'new'>) => void; soon: boolean } = { soon: false };

/** The list was on the screen of the phone before, so it comes back after the editor. */
let fromList = false;
/** Opens a draft, by its id in `mail.drafts`. */
export function openDraft(id: string): void {
  const thread = mail.drafts.all.get(id)?.body.thread ?? null;
  if (thread && (get().current !== thread || !get().opened)) show(thread, true);
  if (!get().writing) fromList = !thread && !get().opened;
  // The panel of Defty stays above what is written in its thread.
  set({ writing: id, opened: true, ...(get().asking === thread ? {} : { asking: null }), setup: null, overlay: null, selected: new Set() });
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
  const { writing: id, alone } = get(), one = id ? mail.drafts.all.get(id) : undefined;
  // Its thread is not here, so there is nothing to go back to but the list.
  if (alone && one?.body.thread) mail.current = null;
  set({ writing: null, ...(alone && one?.body.thread ? { current: null, opened: false } : fromList && isPhone() ? { opened: false } : {}) });
  if (one && !one.body.thread && !isBlank(one) && !mail.sending(one.id)) toast(mail.drafts.state(one.id) === 'not' ? 'It is in Drafts, but not saved yet.' : 'Saved in Drafts.', { ms: 4000, action: { label: 'Open', run: () => openDraft(one.id) } });
}
/** Throws a draft away. For a few seconds it can come back. */
export function discard(id: string): void {
  const one = mail.drafts.all.get(id);
  if (!one) return;
  const blank = isBlank(one), back = mail.drafts.drop(id, blank ? 0 : 8000), lost = get().alone && one.body.thread !== null;
  if (lost) mail.current = null;
  set({ writing: null, ...(lost ? { current: null, opened: false } : fromList && isPhone() ? { opened: false } : {}) });
  // By its own name: the one it was opened by can belong to the draft it was begun anew from, and that can be back by then.
  if (!blank) toast('Draft deleted.', { ms: 8000, undo: () => { if (back()) openDraft(one.id); } });
}

// ── Sending, for screens that are there before the editor ────────
type Going = typeof import('./going.ts');
const going = <K extends keyof Going>(name: K) => async (...all: Parameters<Going[K]>): Promise<Awaited<ReturnType<Going[K]>> | undefined> => { const how = await fetched(() => import('./going.ts')).catch(away); return how ? await (how[name] as (...all: unknown[]) => ReturnType<Going[K]>)(...all) as Awaited<ReturnType<Going[K]>> : undefined; };
export const sendDraft = going('sendDraft'), stopSending = going('stopSending'), stopPress: (one: Waiting) => Promise<void> = going('stopPress'), answerInvite = going('answerInvite'), leaveList = going('leaveList');
