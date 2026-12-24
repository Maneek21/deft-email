/** One line of people: To, Cc or Bcc. Addresses are chips; people who are known are offered while typing, and a pasted list becomes one chip for each. */
import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Address } from '../../../shared/types.ts';
import { mail } from '../lib/store.ts';
import { many, nameOf } from '../lib/text.ts';
import { isAddress, newOnes, readList, same } from './address.ts';

type Known = Address & { team: boolean; count: number };
let known: { rev: number; all: Map<string, Known> } | null = null, whose = '';
const heard = new Map<string, Known[]>();
/** What one person knows is not for the next one who signs in here. */
function forWhom(): string { const now = mail.me?.person.id ?? ''; if (now !== whose) { whose = now; known = null; heard.clear(); } return now; }
/** Everyone this device has mail from, and the colleagues. Enough to offer someone before the server has answered, and without a line. */
function here(): Map<string, Known> {
  forWhom();
  if (known && mail.book.rev - known.rev < 50) return known.all;
  const all = new Map<string, Known>(), ours = new Set(mail.me?.mailboxes.map((one) => one.email.toLowerCase()));
  const add = (one: Address, team: boolean, count: number) => { const key = one.email.toLowerCase(), old = all.get(key); if (!isAddress(one.email) || ours.has(key)) return; all.set(key, { name: old?.name || one.name, email: one.email, team: team || (old?.team ?? false), count: (old?.count ?? 0) + count }); };
  for (const one of mail.deft?.people ?? []) add(one, true, 1);
  for (const row of mail.book.base.values()) for (const one of row.people) if (!one.me) add(one, one.team, 1);
  known = { rev: mail.book.rev, all };
  return all;
}
const fits = (one: Address, q: string) => [...one.name.toLowerCase().split(/[\s.]+/), one.name.toLowerCase(), one.email.toLowerCase(), one.email.toLowerCase().split('@')[1] ?? ''].some((part) => part.startsWith(q));
/** People for these letters: at once from this device, then what the server knows. */
export function usePeople(text: string): Known[] {
  const q = text.trim().toLowerCase(), [, again] = useState(0);
  useEffect(() => {
    const who = forWhom();
    if (!q || heard.has(q) || !mail.line.up) return;
    let mine = true;
    // Not for each letter of a quick hand. A server that cannot answer is no reason to say anything: the people of this device are there.
    const timer = setTimeout(() => void mail.call('people', { in: { q } }).then(({ people }) => { if (who !== forWhom()) return; if (heard.size > 200) heard.clear(); heard.set(q, people); if (mine) again((n) => n + 1); }, () => {}), 120);
    return () => { mine = false; clearTimeout(timer); };
  }, [q]);
  if (!q) return [];
  const all = new Map<string, Known>();
  for (const one of [...heard.get(q) ?? [], ...[...here().values()].filter((one) => fits(one, q))]) { const key = one.email.toLowerCase(), old = all.get(key); if (!old || one.count > old.count) all.set(key, one); }
  const mine = new Set([mail.me?.person.email ?? '', ...(mail.me?.mailboxes ?? []).map((one) => one.email)].map((one) => one.toLowerCase()));
  // The server may find people by words this page does not know. Whoever begins with these letters comes first.
  return [...all.values()].filter((one) => !mine.has(one.email.toLowerCase())).sort((a, b) => Number(fits(b, q)) - Number(fits(a, q)) || Number(b.team) - Number(a.team) || b.count - a.count || nameOf(a).localeCompare(nameOf(b)));
}

export function People({ label, value, others, focus, onChange }: { label: string; value: Address[]; /** Who stands in the other lines. */ others: Address[]; /** Goes up when the field should take the keyboard. */ focus: number; onChange: (people: Address[]) => void }) {
  const [text, setText] = useState(''), [at, setAt] = useState(0), [open, setOpen] = useState(false), [said, setSaid] = useState(''), id = useId(), field = useRef<HTMLInputElement>(null), line = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focus) field.current?.focus(); }, [focus]);
  const offers = usePeople(open ? text : '').filter((one) => ![...value, ...others].some((x) => same(x.email, one.email))).slice(0, 6), shown = open && offers.length > 0;
  const add = (people: Address[]) => {
    const fresh = newOnes(people.map((one) => (one.name ? one : { name: here().get(one.email.toLowerCase())?.name ?? '', email: one.email })), value);
    if (fresh.length) { onChange([...value, ...fresh]); setSaid(fresh.length === 1 ? `${nameOf(fresh[0]!)} added.` : `${many(fresh.length, 'person', 'people')} added.`); }
    setText(''); setAt(0);
  };
  const finish = () => { if (text.trim()) add(readList(text)); };
  const remove = (one: Address) => { onChange(value.filter((x) => x !== one)); setSaid(`${nameOf(one)} taken out.`); field.current?.focus(); };
  const chips = () => [...line.current!.querySelectorAll<HTMLElement>('.to-chip button')];
  const onChip = (event: React.KeyboardEvent, i: number) => {
    const { key } = event;
    if (key === 'ArrowLeft') { event.preventDefault(); chips()[Math.max(0, i - 1)]?.focus(); }
    else if (key === 'ArrowRight') { event.preventDefault(); (chips()[i + 1] ?? field.current)?.focus(); }
    else if (key === 'Backspace' || key === 'Delete') { event.preventDefault(); remove(value[i]!); }
  };
  const onKey = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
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
  return <div className="to-row"><label htmlFor={`${id}-field`}>{label}</label><div className="to-chips" ref={line} onClick={(event) => { if (event.target === event.currentTarget) field.current!.focus(); }}>
    {value.map((one, i) => { const bad = !isAddress(one.email); return <span key={one.email} className="chip to-chip" data-bad={bad || undefined} title={one.email}>
      <span className="ellipsis" onClick={bad ? () => { onChange(value.filter((x) => x !== one)); setText(one.email); field.current!.focus(); } : undefined}>{nameOf(one)}{bad && <span className="sr-only">, not an email address</span>}</span>
      <button type="button" tabIndex={-1} aria-label={`Remove ${nameOf(one)}`} onClick={() => remove(one)} onKeyDown={(event) => onChip(event, i)}><X size={12} aria-hidden="true" /></button></span>; })}
    <input ref={field} id={`${id}-field`} type="text" inputMode="email" role="combobox" aria-expanded={shown} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={shown && offers[at] ? `${id}-${at}` : undefined} autoComplete="off" autoCapitalize="off" spellCheck={false} value={text}
      onChange={(event) => { setText(event.target.value); setAt(0); setOpen(true); }} onBlur={(event) => { setOpen(false); if (!line.current!.contains(event.relatedTarget)) finish(); }} onKeyDown={onKey} onPaste={paste} />
    <span className="sr-only" role="status">{said}{shown && ` ${many(offers.length, 'person', 'people')} offered.`}</span></div>
    <ul id={`${id}-list`} role="listbox" aria-label="People" className="offers" hidden={!shown}>{shown && offers.map((one, i) => <li key={one.email} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(event) => event.preventDefault()} onClick={() => { add([one]); field.current!.focus(); }}><strong className="ellipsis">{nameOf(one)}</strong><span className="ellipsis">{one.name ? one.email : ''}{one.team ? ', works with you' : ''}</span></li>)}</ul>
  </div>;
}
