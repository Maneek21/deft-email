/**
 * Writing, from outside: starting a mail, opening a draft, sending it, stopping it, taking it back. The editor itself is in Writing.tsx, and what happens from Send on in going.ts:
 * both come with the thread and not with the first load, and so does what an answer begins with (answer.ts).
 * What is written is kept and sent through `mail.drafts`, `mail.uploads` and `mail.send`.
 */
import type { Address, Mailbox } from '../../../shared/types.ts';
import { fetched } from '../data/client.ts';
import type { Body } from '../data/versions.ts';
import type { Waiting } from '../data/waiting.ts';
import { show } from '../lib/actions.ts';
import { isTyping } from '../lib/commands.ts';
import { calledBefore, get, isPhone, mail, sends, set, subscribe, toast } from '../lib/store.ts';

export type Mode = 'new' | 'reply' | 'all' | 'forward';
/** A part of the page that was not here yet did not come. */
const away = () => { toast('Email could not be reached.', { fix: 'Try again in a moment.' }); };

// Another tab has written in the same draft. What stands in this editor goes on as the other version of it.
mail.onParted = (from, to) => { const { writing } = get(); if (writing && mail.drafts.all.now(writing) === from) set({ writing: to }); };

// ── Starting ────────────────────────────────────────────────────
/** The words of a link as words, never as looks. */
export const asHtml = (text: string) => text.split(/\r?\n/).map((line) => `<div>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</div>`).join('');
/** Starts writing: a new message, or an answer to the open thread. What a pressed mailto link brings along (the people, `subject`, `text`) stands in the new message, and nothing is sent by it. */
export function compose(mode: Mode, more: { to?: Address[]; cc?: Address[]; bcc?: Address[]; subject?: string; text?: string } = {}): void {
  if (mode === 'new') {
    const box = home();
    if (!box) { if (mail.me?.mailboxes.length) toast('You may not send from this mailbox.', { fix: 'Ask whoever shares it with you for more.' }); else set({ setup: 'connect' }); return; }
    return openDraft(fresh(box, { to: more.to ?? [], cc: more.cc ?? [], bcc: more.bcc ?? [], subject: more.subject?.replace(/\s+/g, ' ').trim().slice(0, 2000) ?? '', html: more.text?.trim() ? asHtml(more.text.slice(0, 100_000)) : '' }));
  }
  const id = get().current;
  if (!id) return;
  // It is here as soon as a thread is, and begins at once: the next key is not one for the thread any more.
  // Asked for once more, while it is waited for: what was typed by then goes along.
  const typed = begins.soon?.typed;
  if (typed) begins.soon!.typed = '';
  if (begins.answer) return begins.answer(id, mode, typed);
  const go = soon(id, mode, (all) => begins.answer!(id, mode, all), typed);
  void fetched(() => import('./answer.ts')).then(go.begin, () => { if (begins.soon === go) go.end(); away(); });
}
/** `answer` comes from answer.ts when that is loaded. `soon`: an answer was asked for and has not begun yet, so what is typed belongs to it. */
export const begins: { answer?: (thread: string, mode: Exclude<Mode, 'new'>, typed?: string) => void; soon: { typed: string; end: () => void } | null } = { soon: null };
/** The mailbox a new mail begins in, where the person may send. */
const home = (want = get().box) => { const boxes = (mail.me?.mailboxes ?? []).filter(sends); return boxes.find((one) => one.id === want) ?? boxes.find((one) => one.mine) ?? boxes[0]; };
const fresh = (box: Mailbox, change: Partial<Body>) => mail.drafts.write(null, { mode: 'new', mailbox: box.id, thread: null, answers: null, from: box.sendAs[0]?.email ?? box.email, to: [], cc: [], bcc: [], subject: '', html: '', files: [], signature: true, quote: true, ...change });
/** What was typed for an answer that could not begin is a draft like any other, and nothing of it is lost with the page. Whom it goes to and what it answers come with the text of the mail, in the editor. Where there is an answer already, or no such mail, it is a new message. */
export function early(id: string, mode: Exclude<Mode, 'new'>, text: string): string | null {
  const { current } = get(), thread = current && calledBefore.get(current) === id ? current : id, row = mail.book.row(thread), box = home(row?.mailbox);
  // Whoever has signed out by now leaves nothing to the next one.
  return box && mail.phase === 'in' ? fresh(box, { html: asHtml(text), subject: row?.subject ?? '', ...(row?.mailbox === box.id && !mail.drafts.ofThread(thread) ? { mode, thread } : {}) }) : null;
}
/** The same for somebody who has gone on to something else: it is said, and one press goes back to it. */
export const words = (id: string, mode: Exclude<Mode, 'new'>, text: string) => { const draft = early(id, mode, text); if (draft) toast(`“${text}” is kept as a draft.`, { action: { label: 'Open it', run: () => openDraft(draft) } }); };
/** Until an answer to this thread can begin. `begin` does nothing any more once the person has gone on to something else: another thread, a window, the settings, a search, a field to write in, or back to the list of a phone. */
export function soon(id: string, mode: Exclude<Mode, 'new'>, begins_: (typed: string) => void, typed = '') {
  begins.soon?.end();
  const was = get(), field = (event: Event) => { if (isTyping(event.target)) one.end(); };
  const leave = () => { off(); removeEventListener('focusin', field); if (begins.soon === one) begins.soon = null; };
  const one = { typed, end: () => { leave(); if (one.typed) words(id, mode, one.typed); }, begin: () => { if (begins.soon === one) { leave(); begins_(one.typed); } } };
  const off = subscribe(() => { const now = get(); if (now.current !== id || (was.opened && !now.opened) || (['writing', 'overlay', 'setup', 'search', 'asking'] as const).some((what) => now[what] !== null && now[what] !== was[what])) one.end(); });
  addEventListener('focusin', field);
  return begins.soon = one;
}

/** The list was on the screen of the phone before, so it comes back after the editor. */
let fromList = false;
export const beginAlone = () => { if (!get().writing) fromList = !get().opened; };
/** Opens a draft, by its id in `mail.drafts`. */
export function openDraft(id: string): void {
  // A message at the foot can offer it over settings that somebody is in the middle of.
  if (get().unsaved) return void toast('Save what you changed here first.');
  const thread = mail.drafts.all.get(id)?.body.thread ?? null;
  if (thread && (get().current !== thread || !get().opened)) show(thread, true);
  if (!thread) beginAlone();
  else if (!get().writing) fromList = false;
  // The panel of Defty stays above what is written in its thread.
  set({ writing: id, opened: true, ...(get().asking === thread ? {} : { asking: null }), setup: null, overlay: null, selected: new Set() });
  // Another tab can have written in it since.
  void mail.catchUp();
}
/** Puts the editor away. Its draft is `one`. */
export function putAway(one = mail.drafts.all.get(get().writing ?? '')): void {
  // Its thread is not here, so there is nothing to go back to but the list.
  const lost = get().alone && Boolean(one?.body.thread);
  if (lost) mail.current = null;
  set({ writing: null, ...(lost ? { current: null, opened: false } : fromList && isPhone() ? { opened: false } : {}) });
}

// ── Sending, for screens that are there before the editor ────────
type Going = Omit<typeof import('./going.ts'), 'goes'>;
const going = <K extends keyof Going>(name: K) => async (...all: Parameters<Going[K]>): Promise<Awaited<ReturnType<Going[K]>> | undefined> => { const how = await fetched(() => import('./going.ts')).catch(away); return how ? await (how[name] as (...all: unknown[]) => ReturnType<Going[K]>)(...all) as Awaited<ReturnType<Going[K]>> : undefined; };
export const sendDraft = going('sendDraft'), stopSending = going('stopSending'), stopPress: (one: Waiting) => Promise<void> = going('stopPress'), answerInvite = going('answerInvite'), leaveList = going('leaveList');
