/** One line of people: To, Cc or Bcc. Addresses are chips; people who are known are offered while typing, and a pasted list becomes one chip for each. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { X } from 'lucide-react';
import type { Address } from '../../../shared/types.ts';
import { composing } from '../lib/commands.ts';
import { many, nameOf } from '../lib/text.ts';
import { nameHere, usePeople } from '../search/people.ts';
import { isAddress, newOnes, readList, same, withAddress } from './address.ts';

/** Somebody in a draft of an assistant: the name first, and the address beside it. Each keeps the direction of its own script. */
export const Named = ({ one: { name, email } }: { one: Address }) => <span className="named">{name && name !== email && <><bdi>{name}</bdi> </>}<bdi className={name && name !== email ? 'quiet' : undefined}>{email}</bdi></span>;
export function People({ label, start, value, others, whole = false, focus, wrong, typed, onChange }: { label: string; /** Letters that were typed before this line was there. */ start: string; value: Address[]; /** An assistant wrote the draft: everybody stands with their address. */ whole?: boolean; /** Who stands in the other lines. */ others: Address[]; /** Goes up when the field should take the keyboard. */ focus: number; /** Why this line stops the mail, in words. */ wrong: string | null; /** What takes in the letters that stand in the fields and are no chip yet. */ typed: RefObject<Set<() => void>>; onChange: (people: Address[]) => void }) {
  const [text, setText] = useState(start), [at, setAt] = useState(0), [open, setOpen] = useState(false), [said, setSaid] = useState(''), id = useId(), field = useRef<HTMLInputElement>(null), line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (focus) field.current?.focus(); }, [focus]);
  const say = whole ? withAddress : nameOf, offers = usePeople(open ? text : '').filter((one) => ![...value, ...others].some((x) => same(x.email, one.email))).slice(0, 6), shown = open && offers.length > 0;
  const add = (people: Address[]) => {
    const fresh = newOnes(people.map((one) => (one.name ? one : { name: nameHere(one.email), email: one.email })), value);
    if (fresh.length) { onChange([...value, ...fresh]); setSaid(fresh.length === 1 ? `${say(fresh[0]!)} added.` : `${many(fresh.length, 'person', 'people')} added.`); }
    setText(''); setAt(0);
  };
  const finish = () => { if (text.trim()) add(readList(text)); };
  // Whoever sends, closes or leaves asks for the letters first. The field answers as it is in that moment, not as it was drawn last.
  const now = useRef(finish);
  now.current = () => { const letters = field.current?.value ?? ''; if (letters.trim()) { field.current!.value = ''; add(readList(letters)); } };
  useEffect(() => { const all = typed.current, take = () => now.current(); all.add(take); return () => { all.delete(take); }; }, [typed]);
  const remove = (one: Address) => { onChange(value.filter((x) => x !== one)); setSaid(`${say(one)} removed.`); field.current?.focus(); };
  const chips = () => [...line.current!.querySelectorAll<HTMLElement>('.to-chip button')];
  const onChip = (event: React.KeyboardEvent, i: number) => {
    const { key } = event;
    if (key === 'ArrowLeft') { event.preventDefault(); chips()[Math.max(0, i - 1)]?.focus(); }
    else if (key === 'ArrowRight') { event.preventDefault(); (chips()[i + 1] ?? field.current)?.focus(); }
    else if (key === 'Backspace' || key === 'Delete') { event.preventDefault(); remove(value[i]!); }
  };
  const onKey = (event: React.KeyboardEvent) => {
    if (composing(event.nativeEvent)) return;
    const { key } = event, one = offers[at], step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? offers.length - 1 : 0;
    if (step && shown) { event.preventDefault(); setAt((at + step) % offers.length); }
    else if ((key === 'Enter' || key === 'Tab') && text.trim() && !event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); if (shown && one && !isAddress(text.trim())) add([one]); else finish(); }
    else if ((key === ',' || key === ';') && text.trim()) { event.preventDefault(); finish(); }
    else if (key === 'Backspace' && !text && value.length) remove(value.at(-1)!);
    else if (key === 'ArrowLeft' && field.current!.selectionEnd === 0 && value.length) { event.preventDefault(); chips().at(-1)?.focus(); }
    else if (key === 'Escape' && shown) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
    else if (key === 'Enter' && !event.metaKey && !event.ctrlKey) event.preventDefault();
  };
  const paste = (event: React.ClipboardEvent) => { const list = readList(event.clipboardData.getData('text')); if (list.length > 1 || (list.length === 1 && isAddress(list[0]!.email) && !text)) { event.preventDefault(); add([...(text.trim() ? readList(text) : []), ...list]); } };
  return <div className="to-row"><label htmlFor={`${id}-field`}>{label}{value.length > 9 && <span className="num"> {value.length}</span>}</label><div className="to-chips" ref={line} onClick={(event) => { if (event.target === event.currentTarget) field.current!.focus(); }}>
    {/* An address can stand there twice, so the place belongs to the key. */}
    {value.map((one, i) => { const bad = !isAddress(one.email); return <span key={`${i} ${one.email}`} className="chip to-chip" data-bad={bad || undefined} data-whole={whole || undefined} title={one.email}>
      <span className={whole ? undefined : 'ellipsis'} onClick={bad ? () => { onChange(value.filter((x) => x !== one)); setText(one.email); field.current!.focus(); } : undefined}>{whole ? <Named one={one} /> : nameOf(one)}{bad && <span className="sr-only">, not an email address</span>}</span>
      <button type="button" tabIndex={-1} aria-label={`Remove ${say(one)}`} onClick={() => remove(one)} onKeyDown={(event) => onChip(event, i)}><X size={12} aria-hidden="true" /></button></span>; })}
    <input ref={field} id={`${id}-field`} type="text" inputMode="email" role="combobox" aria-expanded={shown} aria-controls={`${id}-list`} aria-autocomplete="list" aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `${id}-wrong` : undefined} aria-activedescendant={shown && offers[at] ? `${id}-${at}` : undefined} autoComplete="off" autoCapitalize="off" spellCheck={false} value={text}
      onChange={(event) => { setText(event.target.value); setAt(0); setOpen(true); }} onBlur={(event) => { setOpen(false); if (!line.current!.contains(event.relatedTarget)) finish(); }} onKeyDown={onKey} onPaste={paste} />
    {wrong && <p id={`${id}-wrong`} className="to-wrong sr-only">{wrong}</p>}
    <span className="sr-only" role="status">{said}{shown && ` ${many(offers.length, 'person', 'people')} offered.`}</span></div>
    <ul id={`${id}-list`} role="listbox" aria-label="People" className="offers" hidden={!shown}>{shown && offers.map((one, i) => <li key={one.email} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(event) => event.preventDefault()} onClick={() => { add([one]); field.current!.focus(); }}><strong className="ellipsis">{nameOf(one)}</strong><span className="ellipsis">{one.name ? one.email : ''}{one.team ? ', works with you' : ''}</span></li>)}</ul>
  </div>;
}
