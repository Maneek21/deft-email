/**
 * Asking Defty about the open thread: what is read and where the words go, one field, three buttons, and the answer. It stands above whatever is written in the thread and closes nothing.
 * One press is one question. The last answer about a thread is there again when the panel is opened again, as long as the page is. What was typed and not asked stays with the thread, like a private note. A reply becomes a draft of the person, unless they have one here already.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Check, Copy, CornerDownLeft, Square, X } from 'lucide-react';
import { OWN_WORDS, type Want } from '../../../shared/defty.ts';
import type { Message } from '../../../shared/types.ts';
import { Terms } from '../agents/Terms.tsx';
import { Trouble } from '../data/client.ts';
import type { Out } from '../data/routes.ts';
import { allow, askPlaces, brought, WHY } from '../deft/allow.ts';
import { useBegun } from '../deft/begun.ts';
import { usePlaces } from '../deft/look.ts';
import { noting, questionOf } from '../deft/notes.ts';
import { editor, windowOpen } from '../lib/back.ts';
import { composing, isTyping } from '../lib/commands.ts';
import { get, isPhone, mail, maySend, set, toast, useApp, useMail } from '../lib/store.ts';
import { firstName, many } from '../lib/text.ts';
import { whenIn } from '../lib/time.ts';
import { answeredOf, filed } from '../write/answer.ts';
import { compose, openDraft } from '../write/index.tsx';
import { IconButton } from './bits.tsx';
import { DeftyMark } from './Dialog.tsx';

/** So many messages can be named in one question. */
const MOST = 50;
const NAMES: Record<Want, string> = { reply: 'Draft a reply', agreed: 'What was agreed?', ask: 'Ask' };
type Asked = { want: Want; words: string };
type Now = null | Asked & ({ is: 'asks' } | { is: 'says'; text: string; notes: string[]; /** It lies in the editor below as a draft. */ below: boolean } | { is: 'no'; text: string; /** What is pressed to ask the same once more. */ again: string | null; why?: string });

/** It has cost something, so closing the panel or a look at another mail does not throw it away. It is written down nowhere, and goes with the page and with the sign-in. `last`: the newest message then. After another one it may not be true any more. */
const answers = new Map<string, { now: Now; last: string | undefined }>();
mail.onForget(() => answers.clear());
const answerTo = (id: string, messages: Message[] | undefined): Now => { const one = answers.get(id); return one && (!messages || messages.at(-1)?.id === one.last) ? one.now : null; };

const whose = ({ from, mine }: Message) => (mine ? 'your own' : `${firstName(from)}'s`);
/** The messages that one question names, and among them the one that a reply is for. */
function given(messages: Message[]) {
  const here = filed(messages), answered = answeredOf(here), last = here.slice(-MOST);
  return { here, answered, last, read: answered && !last.includes(answered) ? [answered, ...last.slice(1)] : last };
}
/** When the line breaks nobody can say here how far the question got, and it may have cost something. */
const LOST = 'The answer was lost, and it may have cost something. Ask again?';
const AGAIN: Record<string, string> = { 'defty-lost': 'Ask again', 'defty-moved': 'Ask again' };
/** After these Deft offers something else than what stands here. */
const OTHER = new Set(['defty-moved', 'defty-off', 'defty-guest', 'defty-not-you']);
/** After these there is nothing to ask, until somebody changes that in Deft. */
const NONE = new Set(['defty-off', 'defty-guest', 'defty-not-you']);
function noOf({ code, text, fix, at }: Trouble): { text: string; again: string | null; why?: string } {
  if (code === 'offline' || code === 'later') return { text: LOST, again: 'Ask again' };
  return { text: `${text} ${at === null ? fix ?? '' : `You can ask again ${whenIn(at)}.`}`.trim(), again: AGAIN[code] ?? null, why: code };
}

const pane = (id: string) => document.querySelector<HTMLElement>(`[data-thread-scroll="${CSS.escape(id)}"]`);
/** Whether somebody has read to the end. Nobody has as long as no message stands there. Asked before the panel is on the page: it makes the editor below it smaller too, so afterwards nobody can tell. */
const atEnd = (mails: HTMLElement | null, near: number) => Boolean(mails?.querySelector('.message')) && mails!.scrollHeight - mails!.scrollTop - mails!.clientHeight < near;

export function Defty({ id }: { id: string }) {
  const offer = useMail((m) => (m.deft ? m.deft.defty : undefined)), messages = useMail((m) => m.threads.get(id)?.messages), up = useMail((m) => m.line.up), away = useMail((m) => m.line.why === 'server'), sends = useMail((m) => maySend(id, m)), gmail = useMail((m) => m.mailbox(m.book.row(id)?.mailbox ?? '')?.kind === 'gmail'), theirs = useMail((m) => m.drafts.ofThread(id) !== undefined), draftOpen = useApp((s) => s.writing !== null && mail.drafts.all.get(s.writing)?.body.thread === id), under = useApp((s) => s.setup !== null);
  const [back] = useState(() => (brought.defty?.thread === id ? brought.defty : null)), kept = questionOf(id), [text, write] = useBegun(kept, true), [now, setNow] = useState<Now>(back?.told ? { is: 'no', want: 'reply', words: '', text: back.told, again: null } : answerTo(id, messages)), [copied, setCopied] = useState(false);
  const box = useRef<HTMLElement>(null), field = useRef<HTMLTextAreaElement>(null), says = useRef<HTMLParagraphElement>(null), running = useRef<AbortController>(null), allowed = useRef(false), name = useId();
  usePlaces();
  // Without the permission nothing can be typed or asked here: on the way to Deft it would be lost, or have to be written down.
  // Before it is known whether it is there, there is no field either, and when nothing is offered any more, what was known last counts.
  if (offer) allowed.current = !offer.ask;
  const locked = offer?.ask === true, may = allowed.current, aim = () => ((isPhone() ? null : field.current) ?? box.current!).focus();
  // It goes with the panel: nobody would see the answer. So does the question, here and at Deft.
  useEffect(() => { brought.defty = null; return () => running.current?.abort(); }, []);
  // What was said when nothing was offered is not true any more as soon as something is.
  const none = offer === null;
  useEffect(() => { if (!none) setNow((old) => (old?.is === 'no' && NONE.has(old.why ?? '') ? null : old)); }, [none]);
  // One that stood here before the newest message had come goes with it.
  const [stood] = useState(now), newest = messages?.at(-1)?.id;
  useEffect(() => { if (stood?.is === 'says') setNow((old) => (old === stood ? answerTo(id, messages) : old)); }, [newest]); // eslint-disable-line react-hooks/exhaustive-deps
  // On a phone the keyboard would cover what stands here. The field has it as soon as it is pressed. The same when the settings go that lay over it.
  useEffect(() => { if (!under) aim(); }, [under]);
  // The panel takes its room from the end of the mail, when it opens and again when an answer makes it higher. What stood there moves up with it. Whoever reads further up stays where they are.
  const [ended] = useState(() => atEnd(pane(id), 20));
  useEffect(() => {
    const mails = pane(id)!;
    let low = ended, top = mails.scrollTop, high = 0, put = 0;
    // The browser scrolls too, when there is less to scroll than before. That says nothing about where somebody wants to be.
    const look = () => { if (mails.clientHeight !== high || mails.scrollTop === put) return; top = put = mails.scrollTop; low = atEnd(mails, 8); };
    const room = new ResizeObserver(() => { high = mails.clientHeight; mails.scrollTop = low ? mails.scrollHeight : Math.max(top, mails.scrollTop); put = mails.scrollTop; });
    mails.addEventListener('scroll', look); room.observe(mails);
    return () => { mails.removeEventListener('scroll', look); room.disconnect(); };
  }, []);
  // A button that goes with its own press leaves the keyboard on what has come in its place. Whoever writes a reply below stays there.
  const is = now?.is ?? null, before = useRef({ is, may });
  useEffect(() => {
    const was = before.current;
    if (is === was.is && may === was.may) return;
    before.current = { is, may };
    if (document.activeElement !== document.body && !box.current!.contains(document.activeElement)) return;
    if (is === was.is) aim(); else if (is === null) (field.current ?? box.current!).focus(); else (is === 'asks' ? box.current!.querySelector<HTMLElement>('[data-stop]') : says.current)?.focus();
  }, [is, may]);

  const { here, answered, last, read } = given(messages ?? []), busy = is === 'asks', words = text.trim(), one = read.length === 1 && here.length === 1;
  const ask = async (want: Want, what: string) => {
    if (!offer || offer.ask || !answered || busy || !up) return;
    const key = crypto.randomUUID(), stop = running.current = new AbortController(), asked = { want, words: what };
    answers.delete(id);
    setCopied(false); setNow({ is: 'asks', ...asked });
    try {
      // The mark goes with the name that stands on this page in this moment. When the text would go somewhere else by now, Deft says so.
      const answer = await mail.call('askDefty', { at: { id }, signal: stop.signal, in: { key, messages: (want === 'reply' ? read : last).map((it) => it.id), want, answers: want === 'reply' ? answered.id : null, text: what, to: offer.to, begun: want === 'reply' && mail.drafts.ofThread(id) !== undefined } });
      if (!stop.signal.aborted) take(answer, key, asked);
    } catch (error) {
      if (stop.signal.aborted) return;
      if (!(error instanceof Trouble)) throw error;
      // It was taken back in Deft. What was typed stays here while the panel asks for it once more.
      if (error.code === 'needs-defty' && mail.deft?.defty) { mail.deft = { ...mail.deft, defty: { ...mail.deft.defty, ask: true } }; mail.changed(); setNow(null); return; }
      setNow({ is: 'no', ...asked, ...noOf(error) });
      if (OTHER.has(error.code)) void askPlaces();
    }
  };
  const take = ({ text: said, draft, notes }: Out<'askDefty'>, key: string, asked: Asked) => {
    // They began a reply meanwhile, and the server could not know of it yet. Theirs stays, and this one goes.
    const begun = draft !== null && [...mail.drafts.all.values()].some((it) => (it.body.thread === draft.thread || it.body.thread === id) && it.key !== key && it.draft?.id !== draft.id);
    // Unless somebody has gone on writing in it on another device. The server knows that, and tells the pages what became of it.
    if (begun) void mail.call('dropDraft', { at: { id: draft.id }, in: { seen: draft.revision } }).catch(() => { /* it lies in Drafts */ });
    else if (draft) mail.drafts.told(draft);
    const below = draft !== null && !begun, more = [...notes, ...(below && answered !== here.at(-1) ? [`It answers ${whose(answered!)} mail of ${whenIn(answered!.at)}. Newer mail stands below that one.`] : [])];
    // It has done its work, unless it was gone on with in another window. It stands in the field until this closes.
    if (mail.begun().get(kept)?.trim() === asked.words) noting(mail, kept, '');
    // Meanwhile they can have opened a card, or have begun a note. Nothing is closed over them, and what they type goes on where it was.
    const at = document.activeElement, opens = below && !get().overlay && !get().setup && !windowOpen() && (box.current!.contains(at) || !isTyping(at));
    if (opens) openDraft(draft.id);
    // The draft itself says who has written it. Without anything more to say nothing stands in its way.
    if (opens && !more.length) { set({ asking: null }); return; }
    const says: Now = { is: 'says', ...asked, text: said, notes: more, below };
    if (!below) answers.set(id, { now: says, last: messages?.at(-1)?.id });
    setNow(says);
  };
  const stop = () => { running.current?.abort(); setNow(null); };
  const close = () => { set({ asking: null }); document.querySelector<HTMLElement>(get().writing ? '[data-editor]' : '[data-thread-scroll]')?.focus(); };
  const copy = async (what: string) => { try { await navigator.clipboard.writeText(what); setCopied(true); } catch { getSelection()?.selectAllChildren(box.current!.querySelector('.defty-text')!); toast('It is marked. Copy it with your keyboard.'); } };
  const put = (what: string) => {
    const there = mail.drafts.ofThread(id), { writing } = get();
    if (!writing) flushSync(() => { if (there) openDraft(there.id); else compose('reply'); });
    // Two versions to choose from, or a mail that is about to go: there is no text to put it into.
    if (!editor.put) { toast('Your reply can not be changed right now.', { fix: 'Copy the text instead.' }); return; }
    flushSync(() => set({ asking: null }));
    // It stands in the reply now.
    answers.delete(id);
    editor.put(what);
  };

  return <section ref={box} className="defty" aria-label="Defty" tabIndex={-1} aria-describedby={`${name}-goes`} onKeyDown={(event) => { if (event.key === 'Escape' && !composing(event.nativeEvent)) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <div className="defty-head"><DeftyMark size={24} /><h3 className="grow">Ask Defty</h3><IconButton icon={X} label="Close Defty" keys="Esc" onClick={close} /></div>
    <div className="defty-body">
      <p id={`${name}-goes`}>{offer === null ? 'Defty can not be asked right now.' : !messages || offer === undefined ? 'Asking Deft whose AI would write.' : <>Defty reads {one ? 'this message' : read.length < here.length ? `the newest ${read.length} of these ${many(here.length, 'message')}` : `these ${read.length} messages`}. {one ? 'Its' : 'Their'} text goes to <strong>{offer.provider}</strong>{/your workspace/.test(offer.provider) ? '' : ', the AI provider of your workspace'}.</>}</p>
      {offer && sends && answered && answered !== here.at(-1) && !(now?.is === 'says' && now.below) && <p className="quiet">A reply answers {whose(answered)} mail of {whenIn(answered.at)}. Newer mail stands below that one.</p>}
      {offer && gmail && <Terms />}
      {now?.is === 'no' && <div className="notice defty-no" data-tone="review" role="alert"><p ref={says} tabIndex={-1}>{now.text}</p>{now.again && !locked && <button type="button" className="btn secondary small" disabled={!up || !offer} onClick={() => void ask(now.want, now.words)}>{now.again}</button>}</div>}
      {now?.is === 'says' && <div className="defty-says">
        {(now.want !== 'reply' || now.words) && <p className="defty-asked">{now.want === 'ask' ? now.words : `${NAMES[now.want]}${now.words ? `${now.want === 'reply' ? ':' : ''} ${now.words}` : ''}`}</p>}
        <p ref={says} tabIndex={-1} className={now.below ? undefined : 'defty-text'} dir="auto" role="status">{now.below ? 'Your draft is below. Nothing was sent.' : now.text}</p>
        {now.below && theirs && !draftOpen && <div className="defty-asks"><button type="button" className="btn primary small" onClick={() => { const draft = mail.drafts.ofThread(id); if (draft) openDraft(draft.id); }}>Open draft</button></div>}
        {now.notes.length > 0 && <div className="notice" data-tone="review" role="note"><ul className="defty-notes">{now.notes.map((note) => <li key={note}>{note}</li>)}</ul></div>}
        {!now.below && <p className="quiet">Written by Defty. {now.want === 'reply' ? `Read it before you send it.${theirs ? ' You have a reply here already, and it stays as it is.' : ''}` : 'Check it in the mail.'}</p>}
        {!now.below && <div className="defty-asks">{sends && <button type="button" className={`btn ${now.want === 'reply' ? 'primary' : 'secondary'} small`} onClick={() => put(now.text)}><CornerDownLeft size={14} aria-hidden="true" />Put it into my reply</button>}<button type="button" className="btn secondary small" onClick={() => void copy(now.text)}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}</button></div>}
      </div>}
      {locked && !busy ? <><p>{WHY.defty}</p><div className="defty-asks"><button type="button" className="btn primary small" disabled={!up} onClick={() => void allow('defty', { is: 'defty' }, id, () => box.current !== null)}>Allow in Deft</button></div></> : (may || busy) && <>
      <label className="defty-field" htmlFor={`${name}-field`}>What should Defty do?</label>
      <textarea ref={field} id={`${name}-field`} className="input" rows={2} maxLength={OWN_WORDS} placeholder="Say yes, and propose Friday" value={text} readOnly={busy} onChange={(event) => write(event.target.value)} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.repeat && event.key === 'Enter' && !composing(event.nativeEvent)) { event.preventDefault(); if (up && offer && answered && !busy) void ask(words ? 'ask' : sends ? 'reply' : 'agreed', words); } }} />
      {busy ? <div className="defty-asks"><p className="grow defty-busy" role="status"><span className="ring" aria-hidden="true" />Defty is reading and writing. This can take a minute.</p><button type="button" data-stop className="btn secondary small" onClick={stop}><Square size={12} aria-hidden="true" />Stop</button></div>
        : <div className="defty-asks">{(['reply', 'agreed', 'ask'] as const).filter((want) => want !== 'reply' || sends).map((want) => <button key={want} type="button" className={`btn small ${want === 'reply' ? 'primary' : 'secondary'}`} disabled={!up || !offer || !answered || (want === 'ask' && !words)} onClick={() => void ask(want, words)}>{NAMES[want]}</button>)}</div>}
      </>}
      {!up && !busy && <p className="quiet" role="status">{away ? 'Email does not answer right now. Defty can be asked when it does.' : 'You are offline. Defty needs a connection.'}</p>}
    </div>
  </section>;
}
