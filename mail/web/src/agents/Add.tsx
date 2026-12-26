/** "Add an agent": a name, the mailboxes and what it may do. Then its key, which is shown this once, with the lines to paste. */
import { useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import type { Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Out } from '../data/routes.ts';
import { mail, toast } from '../lib/store.ts';
import { Choice } from '../setup/Choice.tsx';
import { useUnsaved } from '../setup/unsaved.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { chosen, GOOGLE, onlyHere, RIGHTS, waysOf, type Agent, type May } from './words.ts';

export function Add({ boxes, onMade, onClose }: { boxes: Mailbox[]; onMade: (agent: Agent) => void; onClose: () => void }) {
  const [name, setName] = useState(''), [some, setSome] = useState<ReadonlySet<string>>(() => new Set(boxes.length === 1 ? [boxes[0]!.id] : [])), [may, setMay] = useState<ReadonlySet<May>>(() => new Set<May>(['read'])), [busy, setBusy] = useState(false), [wrong, setWrong] = useState(''), [made, setMade] = useState<Out<'newAgent'> | null>(null), [asked, setAsked] = useState(0), id = useId(), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useUnsaved(busy);
  if (made) return <Key made={made} onClose={onClose} />;
  const missing = !name.trim() ? 'Give it a name.' : !some.size ? 'Choose a mailbox.' : !may.size ? 'Choose what it may do.' : '';
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (missing) return setWrong(missing);
    setBusy(true); setWrong('');
    try {
      const one = await mail.call('newAgent', { in: { name: name.trim(), mailboxes: [...some], may: [...may] } });
      if (here.current) { onMade(one.agent); setMade(one); return; }
      // They left while it was made. Nobody has seen this key, and nobody ever will, so it ends.
      await mail.call('dropAgent', { at: { id: one.agent.id } });
      toast(`The key for ${one.agent.name} was not kept.`, { fix: 'You left before it was shown. Make it once more.' });
    } catch (error) { if (!(error instanceof Trouble)) throw error; setWrong(`${error.text} ${error.fix ?? ''}`.trim()); } finally { setBusy(false); }
  };
  // While the key is made the window stays, because it is shown only once. Drawn anew it is on top again, see below.
  const close = () => { if (busy) setAsked(asked + 1); else onClose(); };
  return <Dialog key={asked} title="Add an agent" onClose={close} width={480} first="input" className={asked ? 'agent-asked' : ''}><form className="card-form agent-form" onSubmit={(event) => void save(event)} noValidate>
    <p>An agent never sends. When a mail is ready it asks you, and you press Send.</p>
    <label>Name<input className="input" value={name} maxLength={60} autoComplete="off" placeholder="Claude Code" onChange={(event) => { setName(event.target.value); setWrong(''); }} /></label>
    <fieldset><legend>Mailboxes</legend>{boxes.map((one) => <div key={one.id}><label className="agent-choice"><input type="checkbox" checked={some.has(one.id)} aria-describedby={one.kind === 'gmail' ? `${id}-${one.id}` : undefined} onChange={(event) => { const next = new Set(some); if (event.target.checked) next.add(one.id); else next.delete(one.id); setSome(next); setWrong(''); }} /><span>{one.name}<span className="quiet small-text">{one.email}{one.shared ? ', shared' : ''}</span></span></label>
      {one.kind === 'gmail' && <p id={`${id}-${one.id}`} className="agent-terms small-text">From 1 February 2027 <a className="text-link" href={GOOGLE} target="_blank" rel="noopener noreferrer">Google’s terms<ExternalLink size={11} aria-hidden="true" /></a> let agents into this mailbox only through Google’s own tools, or when an admin of your Google Workspace has certified this server. Connected with an app password it would not use Google’s API, and Google has not said yet whether its terms cover that.</p>}</div>)}</fieldset>
    <fieldset><legend>What it may do</legend>{RIGHTS.map(([one, title, says]) => <label key={one} className="agent-choice"><input type="checkbox" checked={may.has(one)} onChange={(event) => { setMay(chosen(may, one, event.target.checked)); setWrong(''); }} /><span>{title}<span className="quiet small-text">{says}</span></span></label>)}</fieldset>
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
