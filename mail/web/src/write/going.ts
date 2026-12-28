/** From the press of Send on: what waits, what can be stopped or taken back, and what became of it. The same for the mails that one press makes: an answer to an invitation, and leaving a list. */
import { flushSync } from 'react-dom';
import type { Message, Outgoing } from '../../../shared/types.ts';
import { stop, unsend } from '../data/stopping.ts';
import { pressOf, type LaterAsk, type Waiting } from '../data/waiting.ts';
import { onward, stillHere } from '../lib/actions.ts';
import { ask } from '../lib/deeds.ts';
import { dismiss, get, isPhone, mail, noLine, set, toast, whenBack } from '../lib/store.ts';
import { firstName } from '../lib/text.ts';
import { whenIn } from '../lib/time.ts';
import { openOut } from './away.ts';
import { openDraft } from './index.tsx';

/** The message with the way back, for each mail that is held. */
const bars = new Map<string, number>();
/** Until when it can be taken back, by the clock of this device: the server's may go wrong by minutes. */
const heldUntil = (out: Outgoing) => { const most = Date.now() + (mail.me?.settings.undoSeconds ?? 10) * 1000; return out.goesAt > Date.now() && out.goesAt < most ? out.goesAt : most; };

/** The drafts whose editor goes because they are sent. */
export const goes = new Set<string>();
/** Sends a draft and shows for how long it can be taken back. Without a line, or while a file goes up, it waits, and says so. */
export async function sendDraft(id: string, how: { sure?: boolean; goAt?: number; people?: number; archive?: boolean } = {}): Promise<void> {
  // An answered thread that leaves the list with this press: one goes on as after archiving.
  const thread = mail.drafts.all.get(id)?.body.thread, fresh = !thread, on = thread && how.archive && !how.goAt && !stillHere('archive') ? onward([thread]) : null;
  // An answer without a word that goes on purpose is no draft that was left, and the editor drops those when it goes.
  goes.add(id);
  flushSync(() => set({ writing: null, ...(fresh && isPhone() ? { opened: false } : {}) }));
  // An answer that waits says so at the foot of its thread, as long as that stays open.
  const stop = () => stopSending(id), waits = !fresh && !on ? 0 : !mail.line.up ? toast(`${noLine()}. This goes out ${whenBack()}.`, { undo: stop }) : mail.uploads.of(id).length ? toast('This goes out when its files are uploaded.', { undo: stop }) : 0;
  const sent = mail.send(id, how);
  goes.delete(id);
  if (on) flushSync(on);
  // The editor had the keyboard. It goes to the thread in the list, so that the next key goes on from there.
  if (document.activeElement === document.body) document.querySelector<HTMLElement>('.row[data-current="true"] [data-main], [data-thread-scroll]')?.focus({ preventScroll: true });
  const out = await sent;
  if (waits) dismiss(waits);
  // Another tab has seen to it, or it was taken back by the time the answer came.
  if (out === undefined) return;
  // Why not was said already. What was written is still there, and so is the hour (`refused` in data/out.ts).
  if (!out) { const left = mail.drafts.all.get(id); if (left && !get().writing && !stopped.delete(id)) openDraft(id); return; }
  sayOut(out);
}
const stopped = new Set<string>();
/** Stops a send that still waits on this device, and opens the words again. */
export async function stopSending(id: string): Promise<void> {
  stopped.add(id);
  if (await unsend(mail, id)) { openDraft(id); return; }
  stopped.delete(id);
  toast('It may be on its way already.', { fix: 'You can take it back when Email answers again.' });
}
/** Says what became of a press, with the way back. */
export function sayOut(out: Outgoing, words = out.archive ? 'Sending and archiving' : 'Sending'): void {
  if (out.state === 'scheduled') { toast(`Goes out ${whenIn(out.goesAt)}.${out.archive ? ' The thread is archived then.' : ''}`, { undo: () => void takeBack(out) }); return; }
  if (out.state === 'on-hold') { toast(`Not sent yet. ${out.text ?? ''}`.trim(), { fix: out.fix, action: { label: 'Look', run: () => openOut(out) } }); return; }
  if (out.state !== 'held') return;
  const until = heldUntil(out);
  if (bars.has(out.id)) return;
  bars.set(out.id, toast(words, { undo: () => void takeBack(out), until, ms: Math.max(1000, until - Date.now()) }));
  const stop = mail.subscribe(() => {
    const now = mail.outgoing.get(out.id);
    if (now?.state === 'held' || now?.state === 'queued' || now?.state === 'sending') return;
    stop(); bars.delete(out.id);
    // What went wrong stands in the thread and in Scheduled, with what to do about it.
    // An answer that came in meanwhile keeps the thread in the inbox.
    if (now?.state === 'accepted') toast(out.archive && !mail.book.row(out.thread ?? '')?.places.includes('inbox') ? 'Sent and archived.' : 'Sent.', { ms: 2500 });
    else if (now) toast(now.state === 'unsure' ? 'Nobody can say whether this was sent.' : now.state === 'partly' ? 'Not sent to everyone.' : 'Not sent.', { action: { label: 'Look', run: () => openOut(now) } });
  });
}
/** Somebody else wrote it, so the draft is theirs again. */
export const backWith = (writer: string) => `Not sent. ${writer} wrote it and has the draft again.`;
/** Back to a draft. An answer to an invitation and a mail to a list are only stopped: there is nothing to write on. */
export async function takeBack(out: Outgoing) {
  const done = await ask(mail.call('takeBack', { at: { id: out.id } }));
  if (!done) return null;
  const { draft, writer } = done;
  const bar = bars.get(out.id);
  if (bar) dismiss(bar);
  mail.outgoing.delete(out.id);
  if (!draft) { mail.changed(); if (get().writing === out.id) set({ writing: null }); toast(writer ? backWith(writer) : 'Not sent.', { ms: writer ? 6000 : 3000 }); return null; }
  mail.drafts.told(draft); mail.changed();
  const { id } = mail.drafts.list().find((one) => one.draft?.id === draft.id)!;
  openDraft(id); toast('Not sent. It is a draft again.', { ms: 4000 });
  return id;
}
/** A mail made by one press: the answer to an invitation, or the one that leaves a list. The page showed who it goes to. */
function press<A extends Extract<LaterAsk, { name: 'answerInvite' | 'unsubscribe' }>>(what: A, thread: string) {
  const answer = mail.later(what, thread), one = mail.waitingFor(thread, what.name).at(-1);
  if (one && !mail.line.up) { const bar = toast(`${noLine()}. This goes out ${whenBack()}.`, { undo: () => stopPress(one) }); void answer.then(() => dismiss(bar)); }
  return answer;
}
export async function stopPress(one: Waiting): Promise<void> {
  const now = mail.waiting.find((x) => pressOf(x.what) === pressOf(one.what));
  if (now && !await stop(mail, now)) toast('It may be on its way already.', { fix: 'You can take it back when Email answers again.' });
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
  sayOut(out, `${{ yes: 'You said yes', maybe: 'You said maybe', no: 'You said no' }[answer]}. The mail to ${firstName(message.invite!.organiser)} goes`);
}
export async function leaveList(message: string, thread: string, to: string) {
  set({ overlay: null });
  const done = await press({ name: 'unsubscribe', at: { id: message }, in: { key: crypto.randomUUID(), to } }, thread);
  if (!done) return;
  if ('outgoing' in done) { mail.took(done.outgoing); mail.changed(); sayOut(done.outgoing, `You leave this list. The mail to ${to} goes`); }
  else if ('goTo' in done) toast('You can only leave this list on its own page.', { action: { label: 'Open page', run: () => window.open(done.goTo, '_blank', 'noopener,noreferrer') } });
  else toast('You have left this list. Mail can still come for a few days.');
}
/** Another time for a mail that waits for its hour. Without one it goes now, with the time to take it back. It stays the same mail, also when somebody else wrote it. */
export async function changeTime(out: Outgoing, at?: number): Promise<void> {
  const asked = mail.beat, done = await ask(mail.call('hour', { at: { id: out.id }, in: at === undefined ? {} : { at } })), now = done && mail.took(done, asked);
  mail.changed();
  if (now) sayOut(now);
}
export const sendNow = (out: Outgoing): Promise<void> => changeTime(out);
