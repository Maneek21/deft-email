/** The saved replies whose names begin with what was typed after "/", beside the line. The keyboard stays in the text: `keys` is asked for each key before the text gets it. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Reply } from '../../../shared/types.ts';
import { many } from '../lib/text.ts';
import { usePhone } from '../ui/bits.tsx';
import { glance, matching } from './words.ts';

const MOST = 6;
export type Typed = { word: string; at: DOMRect };
export function Slash({ typed, replies, keys, field, onPick, onLeave }: { typed: Typed; replies: Reply[]; keys: RefObject<((key: string) => boolean) | null>; /** Where one types. */ field: () => HTMLElement | null; onPick: (reply: Reply) => void; onLeave: () => void }) {
  const [here, setHere] = useState(0), id = useId(), phone = usePhone(), box = useRef<HTMLUListElement>(null), [place, setPlace] = useState<CSSProperties>({ opacity: 0 });
  const shown = matching(replies, typed.word).slice(0, MOST), at = Math.min(here, shown.length - 1), one = shown[at];
  useEffect(() => { setHere(0); }, [typed.word]);
  useLayoutEffect(() => {
    keys.current = (key) => {
      const step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? shown.length - 1 : 0;
      if (!one) return false;
      if (step) setHere((at + step) % shown.length); else if (key === 'Enter' || key === 'Tab') onPick(one); else if (key === 'Escape') onLeave(); else return false;
      return true;
    };
    return () => { keys.current = null; };
  });
  // Under the line, or over it where there is no room. The keyboard of a phone takes some of it.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect(), view = visualViewport, bottom = view ? view.offsetTop + view.height : innerHeight, below = typed.at.bottom + 6;
    setPlace({ left: phone ? 8 : Math.max(8, Math.min(innerWidth - width - 8, typed.at.left - 10)), top: below + height < bottom - 8 ? below : Math.max(8, typed.at.top - 6 - height) });
  }, [typed, shown.length, phone]);
  // A screen reader hears of the list from the text itself.
  useEffect(() => { const el = field(); if (!el || !one) return; el.setAttribute('aria-controls', `${id}-list`); el.setAttribute('aria-activedescendant', `${id}-${at}`); return () => { el.removeAttribute('aria-controls'); el.removeAttribute('aria-activedescendant'); }; }, [at, one, id, field]);
  return <><span className="sr-only" role="status">{shown.length ? `${many(shown.length, 'saved reply', 'saved replies')}. Enter takes the one that is marked.` : ''}</span>
    {shown.length > 0 && createPortal(<ul ref={box} id={`${id}-list`} role="listbox" aria-label="Saved replies" className="slash" style={place}>{shown.map((reply, i) => <li key={reply.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(event) => event.preventDefault()} onPointerMove={() => { if (at !== i) setHere(i); }} onClick={() => onPick(reply)}><strong className="ellipsis">{reply.name}</strong><span className="ellipsis">{glance(reply)}</span></li>)}</ul>, document.querySelector('main') ?? document.body)}</>;
}
