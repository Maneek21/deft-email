import type { DeftyRead, Thread } from './types';
import { firstName, person } from '../data/people';
import { oneLine, toText } from './html';

// There is no model behind this prototype. Threads that matter have a draft written for them; for the rest Defty works
// from the thread's own sentences, so what it says can always be found in the mail.
const sentences = (text: string) => text.replace(/\n+/g, ' ').split(/(?<=[.!?])\s+/).map((one) => one.trim()).filter((one) => one.length > 8);
const theirs = (thread: Thread) => [...thread.msgs].reverse().find((one) => !person(one.from).team) ?? thread.msgs[thread.msgs.length - 1];
/** Who the thread is with: the last person from outside who wrote, or else who we wrote to. */
export const threadWith = (thread: Thread) => { const { from, to } = theirs(thread); return person(from).team ? to.find((id) => !person(id).team) ?? from : from; };

export function readBy(thread: Thread): DeftyRead[] {
  return thread.defty?.read ?? [{ label: `${thread.msgs.length} message${thread.msgs.length === 1 ? '' : 's'} in this thread`, kind: 'messages' }];
}
export function draftFor(thread: Thread, tone: 'first' | 'short' | 'warm', question = ''): string {
  const known = thread.defty;
  const wants = `${tone} ${question}`.toLowerCase();
  if (known?.draft) return /short|brief/.test(wants) ? known.short ?? firstTwo(known.draft) : /warm|friendl|kind|thank/.test(wants) ? known.warm ?? known.draft : known.draft;
  const them = theirs(thread), asked = sentences(oneLine(them.html)).find((one) => one.endsWith('?'));
  const hello = `Hi ${firstName(them.from)},`;
  if (/\bno\b|declin|not now|refuse/.test(wants)) return `${hello}\n\nThank you for asking. This does not fit for us right now, so I have to say no.\n\nIf that changes I will write to you.`;
  if (asked) return `${hello}\n\nThank you for your message. You asked: "${asked}"\n\n[Your answer]\n\nTell me if you need anything else from us.`;
  return tone === 'short' ? `${hello}\n\nThank you, got it.` : `${hello}\n\nThank you for letting us know about "${thread.subject.replace(/^Re: /, '')}". Nothing else is needed from our side.`;
}
const firstTwo = (text: string) => { const [hello, ...rest] = text.split('\n\n'); return `${hello}\n\n${rest[0]}`; };

export type Answer = { text?: string; list?: { text: string; msg?: number }[]; read: string };
export function answer(thread: Thread, question: string): Answer {
  const read = readBy(thread).map((one) => one.label).join(', ');
  const q = question.toLowerCase();
  if (/open|left|need|todo|to do|answer/.test(q)) {
    if (thread.defty?.open) return { list: thread.defty.open, read };
    const lastMine = Math.max(-1, ...thread.msgs.map((one, i) => (person(one.from).team ? i : -1)));
    const list = thread.msgs.flatMap((one, i) => (i > lastMine ? sentences(toText(one.html)).filter((s) => s.endsWith('?')).map((text) => ({ text, msg: i + 1 })) : []));
    return list.length ? { list, read } : { text: 'Nothing is open. The last question in this thread has an answer.', read };
  }
  if (/agree|decid|settled/.test(q)) {
    if (thread.defty?.agreed) return { list: thread.defty.agreed, read };
    const list = thread.msgs.flatMap((one, i) => sentences(toText(one.html)).filter((s) => /\b(yes|agreed|signed|we accept|it is|works|paid|perfect)\b/i.test(s) && !s.endsWith('?')).map((text) => ({ text, msg: i + 1 }))).slice(0, 4);
    return list.length ? { list, read } : { text: 'Nothing has been agreed in this thread yet.', read };
  }
  // Any other question: the sentences that share the most words with it.
  const words = q.split(/\W+/).filter((one) => one.length > 3 && !['what', 'when', 'where', 'which', 'about', 'does', 'have', 'they', 'this', 'that', 'with'].includes(one));
  const scored = thread.msgs.flatMap((one, i) => sentences(toText(one.html)).map((text) => ({ text, msg: i + 1, score: words.filter((word) => text.toLowerCase().includes(word.slice(0, 5))).length }))).filter((one) => one.score).sort((a, b) => b.score - a.score || b.msg - a.msg).slice(0, 3);
  return scored.length ? { list: scored, read } : { text: 'I did not find that in this thread.', read };
}
/** Whether what the person typed asks for a reply to be written, and not for an answer. */
export const asksForDraft = (text: string) => /\b(draft|reply|write|answer (him|her|them)|respond|say (yes|no)|tell (him|her|them)|decline)\b/i.test(text);
