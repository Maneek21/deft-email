/**
 * Writing, from outside: starting an answer, opening a draft, sending it and taking it back. The editor itself is in Writing.tsx, which comes with the thread and not with the first load.
 * What is written is kept and sent through `mail.drafts` and `mail.send`. New messages, forwarding, files and a richer editor are the next session's; see "Clean places" in web/README.md.
 */
import type { Address, Message, Outgoing } from '../../../shared/types.ts';
import { ask, show } from '../lib/actions.ts';
import { dismiss, get, mail, set, toast } from '../lib/store.ts';

export type Mode = 'new' | 'reply' | 'all' | 'forward';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Starts writing: a new message, or an answer to the open thread. `to`: a pressed mailto link. */
export function compose(mode: Mode, _more: { to?: Address[] } = {}): void {
  if (mode === 'new' || mode === 'forward') { toast(mode === 'new' ? 'New messages are not built yet.' : 'Forwarding is not built yet.', { ms: 3000 }); return; }
  const id = get().current, thread = id ? mail.threads.get(id) : undefined, box = thread && mail.mailbox(thread.mailbox), waiting = id ? mail.drafts.ofThread(id) : undefined;
  if (waiting) return openDraft(waiting.id);
  if (!thread || !box) { toast('The text of this thread is not here yet.', { ms: 3000 }); return; }
  // Our own mail that is still on its way has no place in the mailbox yet, so nothing can answer it.
  const here = thread.messages.filter((one) => !one.outgoing || one.outgoing.copy === 'filed'), answered = here.findLast((one) => !one.mine) ?? here.at(-1);
  if (!answered) return;
  const mine = (one: Address) => box.sendAs.some((other) => same(other.email, one.email)), { to, cc } = whoGets(answered, mode, mine);
  openDraft(mail.drafts.write(null, {
    mode, mailbox: thread.mailbox, thread: thread.id, answers: answered.id, from: [...answered.to, ...answered.cc].find(mine)?.email ?? box.sendAs[0]?.email ?? box.email,
    to, cc, bcc: [], subject: /^\s*re\s*:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`, html: '', signature: true,
  }));
}
/** The people of an answer, without ourselves and each of them once. */
function whoGets(one: Message, mode: 'reply' | 'all', mine: (who: Address) => boolean): { to: Address[]; cc: Address[] } {
  const to = one.mine ? one.to : one.replyTo.length ? one.replyTo : [one.from], seen = new Set(to.map((who) => who.email.toLowerCase()));
  const cc = mode === 'all' ? [...(one.mine ? [] : one.to), ...one.cc].filter((who) => { const email = who.email.toLowerCase(), first = !seen.has(email); seen.add(email); return first && !mine(who); }) : [];
  return { to, cc };
}

/** Opens a draft, by its id in `mail.drafts`. */
export function openDraft(id: string): void {
  const thread = mail.drafts.all.get(id)?.body.thread;
  if (!thread) { toast('New messages are not built yet.', { ms: 3000 }); return; }
  if (get().current !== thread || !get().opened) show(thread, true);
  set({ writing: id, opened: true, asking: null, setup: null, selected: new Set() });
}

/** Sends a draft and shows for how long it can be taken back. Pressed offline it waits, and so do the words. */
export async function sendDraft(id: string, how: { sure?: boolean } = {}): Promise<void> {
  set({ writing: null });
  const waits = mail.line.up ? 0 : toast('You are offline. This goes out when you are back.');
  const out = await mail.send(id, how);
  if (waits) dismiss(waits);
  // Why not was said already. What was written is still there.
  if (!out) { if (mail.drafts.all.has(id) && !get().writing) openDraft(id); return; }
  if (out.state !== 'held') return;
  toast('Sending', { undo: () => void takeBack(out), until: out.goesAt, ms: Math.max(1000, out.goesAt - Date.now()) });
  const stop = mail.subscribe(() => {
    const now = mail.outgoing.get(out.id);
    if (now?.state === 'held' || now?.state === 'sending') return;
    stop();
    // What went wrong stands in the thread, with what to do about it.
    if (now?.state === 'accepted') toast('Sent.', { ms: 2500 });
  });
}
export async function takeBack(out: Outgoing): Promise<void> {
  const draft = await ask(mail.call('takeBack', { at: { id: out.id } }));
  if (!draft) return;
  mail.drafts.told(draft); mail.outgoing.delete(out.id); mail.changed();
  get().toasts.filter((one) => one.until === out.goesAt).forEach((one) => dismiss(one.id));
  openDraft(draft.id);
  toast('Not sent. It is a draft again.');
}
