/** When something comes back, goes out, or is said again: typed, as one of the ready times, or out of the calendar of the browser. */
import { useState } from 'react';
import { BellOff, Clock } from 'lucide-react';
import type { Remind } from '../../../shared/types.ts';
import { at, dayWhole, fromField } from '../lib/dates.ts';
import { clockFor, now, toField, twice, whenFull } from '../lib/time.ts';
import { timeOf } from '../lib/typed.ts';
import { usePhone, type MenuItem } from './bits.tsx';
import { Menu } from './Floating.tsx';

type Ready = Extract<MenuItem, { label: string }>;
const HINT = 'Type a time, such as fri 9';
/** "tom" and "mon mor" leave what begins like that. */
const fits = (typed: string, label: string) => typed.toLowerCase().split(/\s+/).filter(Boolean).every((word) => label.toLowerCase().split(' ').some((one) => one.startsWith(word)));

function PickTime({ verb, run }: { verb: string; run: (at: number) => void }) {
  const [value, setValue] = useState(() => toField(at(1, 9))), t = fromField(value), past = !(t > now()), what = verb === 'Snooze' ? 'It comes back' : verb === 'Send' ? 'It goes out' : 'You are reminded';
  // The clocks change: the hour that was chosen is not there that night, or it is there twice.
  const real = past ? '' : toField(t) !== value.slice(0, 16) ? `The clocks go forward then, and this hour is left out. ${what} at ${clockFor(t)}.` : twice(t) ? `The clocks go back then, and this hour comes twice. ${what} the first time, at ${clockFor(t)}.` : '';
  return <form className="pick-time" onSubmit={(event) => { event.preventDefault(); if (!past) run(t); }}><label htmlFor="pick-time">Another time</label><div><input id="pick-time" type="datetime-local" className="input" value={value} min={toField(now())} onChange={(event) => setValue(event.target.value)} /><button type="submit" className="btn secondary small" disabled={past}>{verb}</button></div><p className="small-text" role="status">{real}</p></form>;
}

/** The keyboard is in the field, and Enter takes the first line under it. On a phone the thumb finds the ready times first, and the field when it is pressed: a keyboard that comes up by itself would push them away. `more`: what stands at the foot. */
export function TimeMenu({ label, verb, ready, run, anchor, align, onClose, more = [] }: { label: string; verb: string; ready: Ready[]; run: (at: number) => void; anchor: DOMRect | null; align?: 'end'; onClose: () => void; more?: MenuItem[] }) {
  const phone = usePhone(), [typed, setTyped] = useState(''), means = timeOf(typed, now(), navigator.language), some = ready.filter((one) => fits(typed, one.label));
  const choices: Ready[] = [...(typeof means === 'number' ? [{ label: `${dayWhole(means)}, ${clockFor(means)}`, icon: Clock, keys: ['Enter'], run: () => run(means) }] : []), ...some];
  const wrong = !typed.trim() || choices.length ? '' : means === 'past' ? 'That time is over.' : 'Not understood. Try fri 9, 14:30 or jan 24.';
  const keys = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const all = [...event.currentTarget.closest('.menu')!.querySelectorAll<HTMLElement>('.menu-item')];
    // The first line is marked already while one types, so the arrow goes on to the one after it.
    if (event.key === 'Enter') { if (choices.length) all[0]!.click(); } else (event.key === 'ArrowUp' ? all.at(-1) : choices.length ? all[1] ?? all[0] : all[0])?.focus();
  };
  return <Menu label={label} anchor={anchor} {...(align ? { align } : {})} onClose={onClose} first={phone ? '.menu-item' : '.time-field'} items={[
    { custom: <input className="input time-field" aria-label={HINT} placeholder={HINT} aria-describedby="time-says" autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="done" maxLength={60} value={typed} onChange={(event) => setTyped(event.target.value)} onKeyDown={keys} />, bare: true },
    ...choices,
    // The room of the lines that are left out stays, so that nothing moves while one types.
    { custom: <p id="time-says" className="time-says" role="status" style={{ '--rows': Math.max(0, ready.length - choices.length) } as React.CSSProperties}>{wrong || (typeof means === 'number' && <span className="sr-only">Enter takes {choices[0]!.label}</span>)}</p>, bare: true },
    { custom: <PickTime verb={verb} run={(t) => { onClose(); run(t); }} /> }, ...more]} />;
}

/** The mornings that most mean. On a Sunday, Monday is tomorrow. */
export function readyTimes(run: (at: number) => void): Ready[] {
  const today = new Date(now()), monday = (8 - today.getDay()) % 7 || 7;
  const all: [string, number][] = [...(today.getHours() < 14 ? [['Later today', at(0, 15)] as [string, number]] : []), ['Tomorrow morning', at(1, 8)], ...(monday > 1 ? [['Monday morning', at(monday, 8)] as [string, number]] : [])];
  return all.map(([label, t]) => ({ label, note: whenFull(t).replace(/^(Today|Tomorrow|Mon), /, ''), icon: Clock, run: () => run(t) }));
}
/** When to say that nobody has answered. What was chosen before is marked, and can be taken away. `run` gets days, counted from when the mail goes, or a time of one's own. */
export function RemindMenu({ run, on, ...rest }: { run: (when: Remind | null) => void; on: Remind | null; anchor: DOMRect | null; align?: 'end'; onClose: () => void }) {
  const days: [string, number][] = [['Tomorrow morning', 1], ['In three days', 3], ['Next week', 7]];
  return <TimeMenu label="Remind me if nobody answers" verb="Remind me" {...rest} run={(t) => run({ at: t })} ready={[...days.map(([label, n]): Ready => ({ label, note: whenFull(at(n, 8)).replace(/^Tomorrow, /, ''), icon: Clock, on: on !== null && 'days' in on && on.days === n, run: () => run({ days: n }) })),
    ...(on ? [{ label: 'Do not remind me', icon: BellOff, run: () => run(null) }] : [])]} />;
}
