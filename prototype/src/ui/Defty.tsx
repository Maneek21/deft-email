import { useEffect, useRef, useState } from 'react';
import { ArrowUp, X } from 'lucide-react';
import type { Thread } from '../lib/types';
import { set, type DeftyState } from '../lib/store';
import { askDefty, stopDefty } from '../lib/actions';
import { DeftyMark, IconButton } from './bits';

export const jumpTo = (n: number) => dispatchEvent(new CustomEvent('go-to-message', { detail: n }));
const ASKS = ['Draft a reply', 'What is still open?', 'What was agreed?'];

/** Defty answers only when it is asked, about the thread that is open. A reply it writes goes into the editor, never out. */
export function DeftyDock({ state, thread }: { state: DeftyState; thread: Thread }) {
  const [text, setText] = useState(''), field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); }, [state.phase]);
  const ask = (question: string) => { if (question.trim()) { askDefty(thread.id, question.trim()); setText(''); } };
  const answer = state.answer;
  return <section className="defty" aria-label="Defty" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); set({ defty: null }); document.querySelector<HTMLElement>('[data-thread-scroll]')?.focus(); } }}>
    <div className="defty-head"><DeftyMark size={24} /><p className="grow"><strong>Defty</strong><span className="quiet"> reads this thread and what Deft knows about it</span></p><IconButton icon={X} size={14} label="Close Defty" onClick={() => set({ defty: null })} /></div>
    {state.phase === 'working' && <div className="defty-says" role="status"><p className="quiet"><span className="ring" aria-hidden="true" /> {state.question}</p><button type="button" className="btn ghost small" onClick={stopDefty}>Stop</button></div>}
    {state.phase === 'answer' && answer && <div className="defty-says column" role="status"><p className="defty-asked">{state.question}</p>{answer.text && <p>{answer.text}</p>}
      {answer.list && <ul>{answer.list.map((one, i) => <li key={i}>{one.text}{one.msg && <button type="button" className="cite" aria-label={`Go to message ${one.msg}`} onClick={() => jumpTo(one.msg!)}>Message {one.msg}</button>}</li>)}</ul>}<p className="quiet small-text">Read: {answer.read}</p></div>}
    <form className="defty-form" onSubmit={(event) => { event.preventDefault(); ask(text); }}><input ref={field} className="input" aria-label="Ask Defty about this thread" placeholder="Ask about this thread, or say what to reply" value={text} onChange={(event) => setText(event.target.value)} /><button type="submit" className="round-send" aria-label="Ask" disabled={!text.trim()}><ArrowUp size={16} aria-hidden="true" /></button></form>
    <div className="defty-asks">{ASKS.map((one) => <button key={one} type="button" className="pill" onClick={() => ask(one)}>{one}</button>)}</div>
  </section>;
}
