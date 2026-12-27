/** What just happened, at the foot of the list, with the way back. */
import { useEffect, useRef, useState } from 'react';
import { Undo2, X } from 'lucide-react';
import { dismiss, holdToasts, mail, toast, useApp } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { IconButton, usePhone } from './bits.tsx';

// Said once for everything that this browser did not take: it is lost with the page.
addEventListener('beforeunload', (event) => {
  const n = mail.atRisk();
  if (!n) return;
  event.preventDefault();
  toast(`${many(n, 'thing')} you wrote or pressed ${n === 1 ? 'is' : 'are'} only in this page.`, { fix: 'This browser did not keep it. Stay until it is saved.' });
});

/** Said once to a screen reader, and seen going down. */
function Countdown({ until }: { until: number }) {
  const [left, setLeft] = useState(() => until - Date.now());
  useEffect(() => { const clock = setInterval(() => setLeft(until - Date.now()), 250); return () => clearInterval(clock); }, [until]);
  return <span className="num" aria-live="off"> in {Math.max(1, Math.ceil(left / 1000))} s</span>;
}
export function Toasts() {
  const toasts = useApp((s) => s.toasts), phone = usePhone(), all = useRef<HTMLDivElement>(null);
  // What stands under them makes room for as much as they need.
  useEffect(() => { const watch = new ResizeObserver(() => document.documentElement.style.setProperty('--toasts', `${all.current?.offsetHeight ?? 0}px`)); watch.observe(all.current!); return () => watch.disconnect(); }, []);
  return <div ref={all} className="toasts" role="region" aria-label="What just happened" aria-live="polite" onPointerEnter={() => holdToasts(true)} onPointerLeave={() => holdToasts(false)} onFocus={() => holdToasts(true)} onBlur={() => holdToasts(false)}>{toasts.map((one, i) => <div key={one.id} className="toast"><p className="grow">{one.text}{one.until !== undefined && <Countdown until={one.until} />}{one.fix && <span className="toast-fix"> {one.fix}</span>}</p>
    {one.action && <button type="button" className="toast-do" onClick={() => { dismiss(one.id); one.action!.run(); }}>{one.action.label}</button>}{one.no && <button type="button" className="toast-do" onClick={() => dismiss(one.id)}>No</button>}
    {one.undo && <button type="button" className="toast-do" onClick={() => { dismiss(one.id); one.undo!(); }}><Undo2 size={14} aria-hidden="true" />Undo{!phone && i === toasts.length - 1 && <kbd>Z</kbd>}</button>}
    <IconButton icon={X} size={14} label="Close this message" className="tiny" onClick={() => dismiss(one.id)} /></div>)}</div>;
}
