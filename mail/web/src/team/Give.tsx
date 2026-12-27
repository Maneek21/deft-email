/** "Give to": who may answer in this mailbox, and nobody. Typing narrows it, and one press gives it. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleDashed } from 'lucide-react';
import { mail, useMail } from '../lib/store.ts';
import { Avatar, usePhone } from '../ui/bits.tsx';
import { Menu } from '../ui/Floating.tsx';
import { give, takers } from './give.ts';
import './team.css';

const begins = (name: string, typed: string) => name.toLowerCase().split(/[\s@.]+/).some((_, i, all) => all.slice(i).join(' ').startsWith(typed));
export function Give({ ids, anchor, onClose }: { ids: string[]; anchor: DOMRect | null; onClose: () => void }) {
  const phone = usePhone(), me = useMail((m) => m.me?.person), [text, setText] = useState(''), typed = text.trim().toLowerCase().replace(/[@.]/g, ' '), list = useRef<HTMLDivElement>(null);
  // As they stand when it opens: nobody moves while one looks.
  const all = useMemo(() => [...takers(ids).map((one) => ({ ...one, says: one.id === me?.id ? 'Me' : one.name })), null], []), owners = new Set(ids.map((id) => mail.book.row(id)?.owner ?? null)); // eslint-disable-line react-hooks/exhaustive-deps
  const some = all.filter((one) => !typed || begins('Nobody', typed) && !one || (one && (begins(one.says, typed) || begins(one.name, typed) || begins(one.email, typed))));
  const has = (one: (typeof all)[number]) => owners.size === 1 && owners.has(one?.id ?? null), [at, setAt] = useState<number | null>(null);
  // Enter gives it to the first who does not have it. A finger needs no such mark, unless a name is typed.
  const here = Math.min(at ?? (phone && !typed ? -1 : Math.max(0, some.findIndex((one) => !has(one)))), some.length - 1);
  const run = (i: number) => { const one = some[i]; if (one === undefined) return; onClose(); give(ids, one?.id ?? null); };
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [here]);
  const boxes = new Set(ids.map((id) => mail.book.row(id)?.mailbox)).size, twice = (name: string) => all.filter((one) => one?.says === name).length > 1;
  return <Menu label="Give to" anchor={anchor} onClose={onClose} {...(phone ? { first: '.give-list' } : {})} items={[{ custom: <div className="give">
    <input className="input" role="combobox" aria-expanded="true" aria-controls="give-list" aria-activedescendant={here >= 0 ? `give-${here}` : undefined} aria-label="A name" placeholder="A name" autoComplete="off" autoCapitalize="off" spellCheck={false} value={text} onChange={(event) => { setText(event.target.value); setAt(null); }}
      onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (some.length) setAt(event.key === 'ArrowDown' ? (here + 1) % some.length : (Math.max(here, 0) || some.length) - 1); } if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); run(here); } }} />
    <div ref={list} id="give-list" className="give-list" role="listbox" aria-label="Who can have it" tabIndex={-1}>{some.map((one, i) => <div key={one?.id ?? ''} id={`give-${i}`} role="option" aria-selected={i === here} className="palette-row" onPointerMove={() => { if (!phone && here !== i) setAt(i); }} onClick={() => run(i)}>
      {one ? <Avatar who={one} size={24} /> : <CircleDashed size={24} strokeWidth={1.25} aria-hidden="true" />}<span className="grow ellipsis">{one?.says ?? 'Nobody'}{one && twice(one.says) && <span className="quiet small-text"> {one.email}</span>}</span>{has(one) && <span className="quiet small-text">{one ? 'Has it' : 'Now'}</span>}</div>)}</div>
    {!some.length && <p className="quiet small-text" role="status">Nobody of that name may answer {boxes > 1 ? 'in all of these mailboxes' : 'in this mailbox'}.</p>}
  </div> }]} />;
}
