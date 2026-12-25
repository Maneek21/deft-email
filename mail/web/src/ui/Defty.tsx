import { useRef, useState } from 'react';
import { ArrowUp, X } from 'lucide-react';
import { mail, set, useMail } from '../lib/store.ts';
import { IconButton } from './bits.tsx';
import { DeftyMark } from './Dialog.tsx';

/** Shown only where Deft can run Defty. Defty reads the messages of this thread and nothing else. */
export function Defty({ id }: { id: string }) {
  const answer = useMail((m) => m.defty.get(id)), waiting = useMail((m) => m.waitingFor(id, 'askDefty').length > 0), messages = useMail((m) => m.threads.get(id)?.messages), [text, setText] = useState(''), [asked, setAsked] = useState(''), field = useRef<HTMLInputElement>(null);
  const busy = waiting || answer?.state === 'working';
  const go = (want: 'summary' | 'question' | 'reply', words: string) => { if (busy || !messages) return; setAsked(words); setText(''); void mail.later({ name: 'askDefty', at: { id }, in: { key: crypto.randomUUID(), messages: messages.slice(-50).map((one) => one.id), want, text: words } }, id); };
  return <section className="defty" aria-label="Defty" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); set({ asking: null }); } }}>
    <div className="defty-head"><DeftyMark size={24} /><p className="grow"><strong>Defty</strong> <span className="quiet">reads {messages?.length === 1 ? 'this message' : `these ${messages?.length ?? ''} messages`}, nothing else</span></p><IconButton icon={X} label="Close Defty" keys="Esc" onClick={() => set({ asking: null })} /></div>
    {(busy || answer) && <div className="defty-says column" role="status">{asked && <p className="defty-asked">{asked}</p>}{busy ? <p className="quiet"><span className="ring" aria-hidden="true" /> Reading</p> : answer?.state === 'failed' ? <p>{answer.problem ?? 'Defty could not answer.'}</p> : <p>{answer?.text ?? 'The reply is in Drafts. Nothing was sent.'}</p>}</div>}
    <form className="defty-form" onSubmit={(event) => { event.preventDefault(); if (text.trim()) go('question', text.trim()); }}><input ref={field} autoFocus className="input" aria-label="Ask Defty about this thread" placeholder="Ask about this thread" value={text} onChange={(event) => setText(event.target.value)} /><button type="submit" className="round-send" aria-label="Ask" disabled={!text.trim() || busy}><ArrowUp size={16} aria-hidden="true" /></button></form>
    <div className="defty-asks"><button type="button" className="pill" onClick={() => go('summary', 'What was agreed?')}>What was agreed?</button><button type="button" className="pill" onClick={() => go('reply', 'Draft a reply')}>Draft a reply</button></div>
  </section>;
}
