/** What an answer begins with: who gets it, its subject and its files. It comes with the thread. */
import type { Address, Attachment, Message, Thread } from '../../../shared/types.ts';
import type { Body } from '../data/versions.ts';
import { mail, sends, toast } from '../lib/store.ts';
import { asHtml, begins, early, openDraft, soon, words, type Mode } from './index.tsx';
import { whoGets } from './who.ts';

const NOT_HERE = 'The text of this thread is not here yet.';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const bare = (subject: string) => subject.replace(/^((re|fwd?|aw|wg|sv|vs|tr|rv|antw)\s*:\s*)+/i, '');
const subjectFor = (subject: string, mode: Mode) => (mode === 'forward' ? `Fwd: ${bare(subject)}` : /^\s*re\s*:/i.test(subject) ? subject : `Re: ${bare(subject)}`);
/** The mails of a thread that something can be done with. Our own mail that is still on its way has no place in the mailbox yet, so nothing can answer it. */
export const filed = (messages: Message[]): Message[] => messages.filter((one) => !one.outgoing || one.outgoing.copy === 'filed');
/** The one that a reply is for: the last one of somebody else. */
export const answeredOf = (here: Message[]): Message | undefined => here.findLast((one) => !one.mine) ?? here.at(-1);
/** What a kind of answer to this thread begins with. */
function begin(thread: Thread, mode: Exclude<Mode, 'new'>) {
  const box = mail.mailbox(thread.mailbox);
  const here = filed(thread.messages), answered = mode === 'forward' ? here.at(-1) : answeredOf(here);
  if (!box || !answered) return null;
  const ours = new Set([...box.sendAs, ...(mail.me?.mailboxes ?? []).filter((one) => one.mine).flatMap((one) => one.sendAs), mail.me!.person].map((one) => one.email.toLowerCase())), mine = (one: Address) => ours.has(one.email.toLowerCase());
  const from = [...answered.to, ...answered.cc, answered.from].find((one) => box.sendAs.some((other) => same(other.email, one.email)))?.email ?? box.sendAs[0]?.email ?? box.email;
  const people = mode === 'forward' ? { to: [], cc: [] } : whoGets(answered, mode, mine), files: Attachment[] = mode === 'forward' ? [...answered.files.filter((one) => !one.inline), ...(answered.original ? [answered.original] : [])] : [];
  return { mode, mailbox: thread.mailbox, thread: thread.id, answers: answered.id, from, ...people, bcc: [], subject: subjectFor(thread.subject, mode), files };
}
/** Starts an answer to this thread, or goes on with the one that is there. `typed`: what the person has written already, before there was a place for it. `late`: the text of the thread was waited for. */
export function answer(id: string, mode: Exclude<Mode, 'new'>, typed = '', late = false): void {
  const thread = mail.threads.get(id), at = thread ?? mail.book.row(id), here = () => Boolean(mail.threads.get(id)?.messages.length), waiting = mail.drafts.ofThread(id), turns = waiting && waiting.body.mode !== mode && !mail.sending(waiting.id);
  if (!waiting && at && !sends(mail.mailbox(at.mailbox))) { toast('You may not send from this mailbox.', { fix: 'Ask whoever shares it with you for more.' }); return; }
  // The key came before the text did. The answer begins as soon as it is here, and until then no key is one for the thread. Nobody waits for that longer than a moment: then it begins without the text when something was typed, and the next letter still goes into it.
  if (!here() && (!waiting || turns) && !late && mail.line.up && !mail.missing.has(id)) {
    const one = soon(id, mode, (all) => answer(id, mode, all, true), typed);
    const look = (late = mail.missing.has(id)) => {
      if (begins.soon === one && !here() && !late) return;
      stop(); clearTimeout(clock); one.begin();
    };
    const stop = mail.subscribe(() => look()), clock = setTimeout(() => look(true), 4000);
    void mail.open(id);
    return;
  }
  // One draft for each thread: going back to it opens what is there, and another kind of answer turns it into that.
  if (waiting) {
    // Without the text it stays the kind that it is. Then it is not opened for another one: what is typed next would go to other people than was meant.
    if (turns && here()) turnInto(waiting.id, mode, thread!);
    else if (turns) { if (typed) words(id, mode, typed); else toast(NOT_HERE, { action: { label: 'Open your draft', run: () => openDraft(waiting.id) } }); return; }
    if (typed && mail.sending(waiting.id)) words(id, mode, typed);
    else if (typed) mail.drafts.write(waiting.id, { html: `${waiting.body.html ?? ''}${asHtml(typed)}` });
    return openDraft(waiting.id);
  }
  const body = thread && begin(thread, mode);
  if (!body) { const one = typed && early(id, mode, typed); if (one) openDraft(one); else toast(NOT_HERE, { ms: 3000 }); return; }
  openDraft(mail.drafts.write(null, { ...body, html: typed && asHtml(typed), signature: true, quote: true }));
}
begins.answer = answer;
/** The words stay, and so do the people the person added, Bcc, and a subject they wrote. The rest follows the new kind. */
export function turnInto(id: string, mode: Exclude<Mode, 'new'>, thread: Thread): void {
  const one = mail.drafts.all.get(id), body = begin(thread, mode);
  if (!one || !body) return;
  const old = one.body, was: Partial<Body> | null = one.start ?? (old.mode === 'new' ? null : begin(thread, old.mode)), theirs = new Set(thread.messages.flatMap((message) => [...message.files, ...(message.original ? [message.original] : [])].map((file) => file.id)));
  const known = [...was?.to ?? [], ...was?.cc ?? []], has = (all: Address[], who: Address) => all.some((x) => same(x.email, who.email)), added = (line: Address[] = []) => line.filter((who) => !has(known, who) && !has([...body.to, ...body.cc], who));
  // One that was begun without the text has the bare subject of the list.
  const theirSubject = was !== null && old.subject !== was.subject && Boolean(old.answers || bare(old.subject ?? '') !== bare(thread.subject));
  const next = { mode, answers: body.answers, ...(!old.answers && (!one.start || old.from === one.start.from) ? { from: body.from } : {}), to: [...body.to, ...added(old.to)], cc: [...body.cc, ...added(old.cc)], bcc: old.bcc ?? [], subject: theirSubject ? old.subject ?? '' : body.subject, quote: mode === 'forward' || (old.quote ?? true), files: [...(old.files ?? []).filter((file) => !theirs.has(file.id)), ...body.files] };
  mail.drafts.write(id, next);
  mail.drafts.begins(id, { ...old, ...next, to: body.to, cc: body.cc, bcc: [], subject: body.subject, quote: true, files: body.files, signature: true });
}
