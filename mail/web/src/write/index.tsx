/**
 * Writing, from outside: starting a mail, opening a draft, sending it, stopping it, taking it back. The editor itself is in Writing.tsx, and what happens from Send on in going.ts:
 * both come with the thread and not with the first load, and so does what an answer begins with (answer.ts).
 * What is written is kept and sent through `mail.drafts`, `mail.uploads` and `mail.send`.
 */
import type { Address } from '../../../shared/types.ts';
import { fetched } from '../data/client.ts';
import type { Waiting } from '../data/waiting.ts';
import { show } from '../lib/actions.ts';
import { get, isPhone, mail, sends, set, subscribe, toast } from '../lib/store.ts';
import { many } from '../lib/text.ts';

export type Mode = 'new' | 'reply' | 'all' | 'forward';
/** A part of the page that was not here yet did not come. */
const away = () => { toast('Email could not be reached.', { fix: 'Try again in a moment.' }); };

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
export const asHtml = (text: string) => text.split(/\r?\n/).map((line) => `<div>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</div>`).join('');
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
  if (begins.answer) return begins.answer(id, mode, more.text);
  const go = soon(id, mode, (typed) => begins.answer!(id, mode, typed), more.text);
  void fetched(() => import('./answer.ts')).then(go, () => { begins.soon?.end(); away(); });
}
/** `answer` comes from answer.ts when that is loaded. `soon`: an answer was asked for and has not begun yet, so what is typed belongs to it. */
export const begins: { answer?: (thread: string, mode: Exclude<Mode, 'new'>, typed?: string) => void; soon: { typed: string; end: () => void } | null } = { soon: null };
/** What was typed for an answer that did not begin is said, and one press goes on with it. */
export const words = (id: string, mode: Mode, text: string) => toast(`“${text}” is in no reply yet.`, { ms: 15000, action: { label: 'Write it', run: () => { show(id, true); compose(mode, { text }); } } });
/** Until an answer to this thread can begin. The function that comes back begins it, and does nothing any more once the person has gone on to something else: another thread, a window, the settings, a search, or back to the list of a phone. */
export function soon(id: string, mode: Mode, begin: (typed: string) => void, typed = ''): () => void {
  begins.soon?.end();
  const was = get(), leave = () => { off(); if (begins.soon === one) begins.soon = null; }, one = { typed, end: () => { leave(); if (one.typed) words(id, mode, one.typed); } };
  const off = subscribe(() => { const now = get(); if (now.current !== id || (was.opened && !now.opened) || (['writing', 'overlay', 'setup', 'search', 'asking'] as const).some((what) => now[what] !== null && now[what] !== was[what])) one.end(); });
  begins.soon = one;
  return () => { if (begins.soon === one) { leave(); begin(one.typed); } };
}

/** The list was on the screen of the phone before, so it comes back after the editor. */
let fromList = false;
export const beginAlone = () => { if (!get().writing) fromList = !get().opened; };
/** Opens a draft, by its id in `mail.drafts`. */
export function openDraft(id: string): void {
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
