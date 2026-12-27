/** The rules in the settings: the sentences in their order, what each has done this month, and everything one can do with them. */
import '../styles/later.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Label, Mailbox, Rule } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { dismiss, mail, set, toast, useMail } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { IconButton } from '../ui/bits.tsx';
import { takerName } from '../team/give.ts';
import { back, remove, rulesOf, why } from './do.ts';
import { inOne, namedIn, sentence } from './words.ts';

const BOXES: Mailbox[] = [], NONE: Label[] = [];
export function Rules() {
  const boxes = useMail((m) => m.me?.mailboxes) ?? BOXES, ids = boxes.map((one) => one.id).join(' '), ruled = useMail((m) => m.ruled), up = useMail((m) => m.line.up), server = useMail((m) => m.me?.server), names = useMail((m) => m.me?.labels.map((one) => `${one.id} ${one.name}`).join('\n')), turn = useRef(0), top = useRef<HTMLHeadingElement>(null);
  const [all, setAll] = useState<Record<string, Rule[]>>({}), [wrong, setWrong] = useState('');
  const look = async () => {
    const mine = ++turn.current;
    try { const some = await Promise.all((mail.me?.mailboxes ?? []).map(async ({ id }) => [id, await rulesOf(id)] as const)); if (mine === turn.current) { setAll(Object.fromEntries(some)); setWrong(''); } } catch (error) { if (mine === turn.current) setWrong(why(error)); }
  };
  useEffect(() => { void look(); return () => { turn.current++; }; }, [ids, ruled, up, server, names]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = boxes.filter((one) => all[one.id]?.length), manages = boxes.some((one) => one.may === 'manage'), known = Object.keys(all).length > 0;
  if (!manages && !shown.length) return null;
  return <section aria-labelledby="set-rules"><h2 id="set-rules" ref={top} tabIndex={-1}>Rules</h2><p className="quiet small-text">Mail that files itself when it comes in. Of two rules that want different things the upper one wins.</p>
    {shown.map((box) => <div key={box.id} role="group" aria-label={`Rules of ${box.name}`}>{boxes.length > 1 && <p className="set-label">{box.name}</p>}
      <ol className="kept-rules">{all[box.id]!.map((one, i, list) => <li key={one.id}><One rule={one} at={i} list={list} may={box.may === 'manage'} look={look} next={() => top.current?.focus()} /></li>)}</ol>{box.may !== 'manage' && <p className="quiet small-text">Whoever manages this mailbox changes them.</p>}</div>)}
    {!known && wrong ? <p className="quiet" role="status">{wrong}</p> : known && !shown.length && <p className="rules-none">There are none yet. The best place for one is a mail: choose “Always do this with such mail” in its menu.</p>}
    {manages && <button type="button" className="btn secondary" onClick={() => set({ overlay: { kind: 'rule', of: [], when: {}, then: { place: 'out' }, box: boxes.find((one) => one.may === 'manage')!.id } })}><Plus size={14} aria-hidden="true" />New rule</button>}</section>;
}

let moved = 0;
function One({ rule, at, list, may, look, next }: { rule: Rule; at: number; list: Rule[]; may: boolean; look: () => Promise<void>; /** Its line is gone: the keyboard goes on from there. */ next: () => void }) {
  const line = useRef<HTMLDivElement>(null), walks = useRef(false), label = namedIn(useMail((m) => m.me?.labels ?? NONE), rule, useMail((m) => m.mailbox(rule.mailbox))), taker = useMail((m) => takerName(rule.then.give, m)) ?? rule.gives?.name, says = inOne(sentence(rule, label, taker)), nothing = rule.gone || (rule.gives?.gone && Object.keys(rule.then).length === 1), after = (all: Rule[]) => all[all.findIndex((one) => one.id === rule.id) + 1]?.id ?? null;
  const run = async (what: () => Promise<unknown>) => { try { await what(); await look(); return true; } catch (error) { toast(why(error)); return false; } };
  const put = (before: string | null) => mail.call('changeRule', { at: { id: rule.id }, in: { before } });
  // At the end of the list the button that was pressed rests, so the keyboard goes to the other one. The stream can bring the new order before the answer does.
  useLayoutEffect(() => {
    if (!walks.current) return;
    walks.current = false;
    const [up, down] = line.current!.querySelectorAll<HTMLButtonElement>('[data-do="up"], [data-do="down"]'), here = document.activeElement as HTMLButtonElement | null;
    if (!here || here === document.body as HTMLElement || here.disabled) (up?.disabled ? down : up)?.focus();
  }, [at]);
  const move = async (by: -1 | 1) => {
    walks.current = true;
    const was = after(list), before = by === -1 ? list[at - 1]!.id : list[at + 2]?.id ?? null;
    if (!await run(() => put(before))) { walks.current = false; return; }
    dismiss(moved);
    moved = toast(`The rule moved ${by === -1 ? 'up' : 'down'}.`, { ms: 4000, undo: back(async () => { if (after(await rulesOf(rule.mailbox)) !== before) throw new Trouble('moved-since', 'Somebody has changed the order since.', null); await put(was); }) });
  };
  const turn = (on: boolean) => mail.call('changeRule', { at: { id: rule.id }, in: { on } });
  return <div ref={line} className="kept-rule" data-off={!rule.on || nothing || undefined}><p id={`says-${rule.id}`} className="grow">{says}</p>
    <p className="small-text kept-did">{rule.gone ? <span className="tone-blocked">{rule.labelName ? `${rule.labelName} is` : 'Its label is'} not there any more, so this rule does nothing.{may && ' Change it, or remove it.'}</span> : rule.gives?.gone ? <span className="tone-blocked">{rule.gives.name} may not answer in this mailbox any more, so {nothing ? 'this rule does nothing' : 'nobody is given these. The rest of the rule is done'}.{may && (nothing ? ' Change it, or remove it.' : ' Change it to choose somebody else.')}</span> : <span className="quiet">{rule.on ? '' : 'Off. '}{rule.filed ? `${many(rule.filed, 'mail')} filed this month` : 'Nothing filed this month'}</span>}</p>
    {may && <span className="kept-do" role="group" aria-label={`For: ${says}`}><button type="button" className="btn ghost small" aria-describedby={`says-${rule.id}`} onClick={() => void run(() => turn(!rule.on)).then((done) => { if (done) toast(rule.on ? 'The rule is off.' : 'The rule is on again.', { ms: 4000, undo: back(() => turn(rule.on)) }); })}>{rule.on ? 'Switch off' : 'Switch on'}</button><span className="grow" />
      {list.length > 1 && <><IconButton icon={ArrowUp} size={14} data-do="up" label="Move this rule up" tip="Up" disabled={at === 0} onClick={() => void move(-1)} /><IconButton icon={ArrowDown} size={14} data-do="down" label="Move this rule down" tip="Down" disabled={at === list.length - 1} onClick={() => void move(1)} /></>}
      <IconButton icon={Pencil} size={14} label="Change this rule" tip="Change" onClick={() => set({ overlay: { kind: 'rule', box: rule.mailbox, rule } })} /><IconButton icon={Trash2} size={14} label="Remove this rule" tip="Remove" onClick={() => void run(() => remove(rule, after(list))).then((done) => { if (done) next(); })} /></span>}</div>;
}
