/** "Add an agent": a name, the mailboxes and what it may do. Then its key, which is shown this once, with the lines to paste. */
import { useId, useRef, useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import type { Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Out } from '../data/routes.ts';
import { mail, toast } from '../lib/store.ts';
import { Choice } from '../setup/Choice.tsx';
import { useCame, useKept } from '../setup/forms.ts';
import { fields, useSaving, useUnsaved } from '../setup/unsaved.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Terms } from './Terms.tsx';
import { chosen, onlyHere, RIGHTS, waysOf, type Agent, type May } from './words.ts';

export function Add({ boxes, gmailApiAgents = true, onMade, onClose }: { boxes: Mailbox[]; gmailApiAgents?: boolean; onMade: (agent: Agent) => void; onClose: () => void }) {
  const usable = (one: Mailbox) => gmailApiAgents || one.kind !== 'gmail';
  const was = useCame<{ name: string; some: ReadonlySet<string>; may: ReadonlySet<May> }>('agent'), [name, setName] = useState(was?.name ?? ''), [first] = useState<ReadonlySet<string>>(() => new Set(boxes.length === 1 && usable(boxes[0]!) ? [boxes[0]!.id] : [])), [some, setSome] = useState(() => (was ? new Set([...was.some].filter((id) => boxes.some((one) => one.id === id && usable(one)))) : first)), [may, setMay] = useState<ReadonlySet<May>>(() => was?.may ?? new Set<May>(['read'])), form = useRef<HTMLFormElement>(null), { busy, setBusy, here } = useSaving(form), [wrong, setWrong] = useState(''), [made, setMade] = useState<Out<'newAgent'> | null>(null), [asked, setAsked] = useState(0), id = useId();
  useUnsaved(busy);
  // Its key is shown once and lies nowhere.
  useKept(!made && (was !== undefined || name !== '' || some !== first || [...may].join() !== 'read'), 'agent', () => ({ name, some, may }));
  if (made) return <Key made={made} onClose={onClose} />;
  const picked = [...some].filter((id) => boxes.some((one) => one.id === id && usable(one)));
  const missing = !name.trim() ? 'Give it a name.' : !picked.length ? 'Choose a mailbox.' : !may.size ? 'Choose what it may do.' : '';
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (missing) return setWrong(missing);
    setBusy(true); setWrong('');
    try {
      const one = await mail.call('newAgent', { in: { name: name.trim(), mailboxes: picked, may: [...may] } });
      if (here.current) { onMade(one.agent); setMade(one); return; }
      // They left while it was made. Nobody has seen this key, and nobody ever will, so it ends.
      await mail.call('dropAgent', { at: { id: one.agent.id } });
      toast(`The key for ${one.agent.name} was not kept.`, { fix: 'You left before it was shown. Make it once more.' });
    } catch (error) { if (!(error instanceof Trouble)) throw error; setWrong(`${error.text} ${error.fix ?? ''}`.trim()); } finally { setBusy(false); }
  };
  // While the key is made the window stays, because it is shown only once. Drawn anew it is on top again, see below.
  const close = () => { if (busy) setAsked(asked + 1); else onClose(); };
  return <Dialog key={asked} title="Add an agent" onClose={close} width={480} first="input" className={asked ? 'agent-asked' : ''}><form ref={form} data-form="agent" className="card-form agent-form" onSubmit={(event) => void save(event)} noValidate>
    <p>An agent never sends. When a mail is ready it asks you, and you press Send.</p>
    <div {...fields(busy)}><label>Name<input className="input" value={name} maxLength={60} autoComplete="off" placeholder="Claude Code" onChange={(event) => { setName(event.target.value); setWrong(''); }} /></label>
    <fieldset><legend>Mailboxes</legend>{boxes.map((one) => { const gmailOff = !gmailApiAgents && one.kind === 'gmail'; return <div key={one.id}><label className="agent-choice"><input type="checkbox" disabled={gmailOff} checked={!gmailOff && some.has(one.id)} aria-describedby={one.kind === 'gmail' ? `${id}-${one.id}` : undefined} onChange={(event) => { const next = new Set(some); if (event.target.checked) next.add(one.id); else next.delete(one.id); setSome(next); setWrong(''); }} /><span>{one.name}<span className="quiet small-text">{one.email}{one.shared ? ', shared' : ''}</span></span></label>
      {one.kind === 'gmail' && (gmailOff ? <p id={`${id}-${one.id}`} className="quiet small-text">Agents are switched off for mailboxes connected through Google. Connect with an app password, or ask the server owner.</p> : <Terms id={`${id}-${one.id}`} />)}</div>; })}</fieldset>
    <fieldset><legend>What it may do</legend>{RIGHTS.map(([one, title, says]) => <label key={one} className="agent-choice"><input type="checkbox" checked={may.has(one)} onChange={(event) => { setMay(chosen(may, one, event.target.checked)); setWrong(''); }} /><span>{title}<span className="quiet small-text">{says}</span></span></label>)}</fieldset></div>
    {wrong && <p className="wrong" role="alert">{wrong}</p>}{asked > 0 && busy && <p className="quiet small-text" role="status">Your key is being made. It is shown in a moment, and only once.</p>}
    <div className="card-foot"><button type="button" className="btn ghost" disabled={busy} onClick={close}>Cancel</button><button type="submit" className="btn primary" disabled={busy} aria-busy={busy}>Make a key</button></div></form></Dialog>;
}

/** Nobody can see it again, so the window does not close by a slip before the key was copied. The address alone is not the key. When it asks back it is drawn anew (`asked`): a window that was told to close is not on top any more, and the next Escape would be for the settings under it. */
function Key({ made: { agent, key, address }, onClose }: { made: Out<'newAgent'>; onClose: () => void }) {
  const ways = waysOf(address, key), [way, setWay] = useState(() => ways.find((one) => agent.name.toLowerCase().includes(one.name.toLowerCase()))?.id ?? ways[0]!.id), [copied, setCopied] = useState(false), [leaving, setLeaving] = useState(false), [asked, setAsked] = useState(0), one = ways.find((other) => other.id === way)!;
  useUnsaved(!copied);
  const close = () => { if (copied || leaving) onClose(); else { setLeaving(true); setAsked(asked + 1); } };
  return <Dialog key={asked} title={`The key of ${agent.name}`} onClose={close} width={560} first="input" className={asked ? 'agent-asked' : ''}><div className="card-form agent-form">
    <p><strong>It is shown only now.</strong> {agent.may.includes('read') ? 'Whoever has it can read that mail' : 'Whoever has it can work in that mailbox'}, so keep it like a password.</p>
    <Choice legend="Where do you use it?" value={way} options={ways.map((other): [string, string] => [other.id, other.name])} onChange={setWay} />
    <p>{one.where}</p>
    {one.lines.map((line) => <Paste key={`${way} ${line.label}`} {...line} onCopied={(what) => { if (what.includes(key)) { setCopied(true); setLeaving(false); } }} />)}
    <p className="quiet small-text">{onlyHere(address) && 'Only programs on this computer find this address. '}{one.guide && <>More in the <a className="text-link" href={one.guide} target="_blank" rel="noopener noreferrer">guide of {one.name}<ExternalLink size={11} aria-hidden="true" /></a>.</>}</p>
    {leaving && <p className="wrong" role="alert">You have not copied the key. Nobody can show it again. Close anyway?</p>}
    <div className="card-foot"><button type="button" className={`btn ${copied ? 'primary' : 'ghost'}`} onClick={close}>{leaving ? 'Close anyway' : 'Done'}</button></div></div></Dialog>;
}
/** Something to paste, and the button that takes it along. Where the browser does not let the page copy, the text is marked, so that a person can. */
function Paste({ label, text, onCopied }: { label: string; text: string; /** `what`: that is with the person now, by the button or by their keyboard. */ onCopied: (what: string) => void }) {
  const [said, setSaid] = useState(''), box = useRef<HTMLPreElement>(null), id = useId();
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setSaid('Copied'); onCopied(text); } catch { getSelection()?.selectAllChildren(box.current!); setSaid('It is marked. Copy it with your keyboard.'); }
  };
  return <div className="agent-paste" role="group" aria-labelledby={id}><div className="agent-paste-head"><span id={id} className="set-label">{label}</span><span className="quiet small-text" role="status">{said}</span><button type="button" className="btn secondary small" aria-label={`Copy: ${label}`} onClick={() => void copy()}>{said === 'Copied' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}Copy</button></div><pre ref={box} tabIndex={0} aria-label={label} onCopy={() => onCopied(getSelection()?.toString() ?? '')}>{text}</pre></div>;
}
