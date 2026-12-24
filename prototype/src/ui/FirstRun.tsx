import { useState } from 'react';
import { ArrowLeft, Building, ChevronRight, Lock, Mail, Server, Users, type LucideIcon } from 'lucide-react';
import { set, useApp, type Provider } from '../lib/store';
import { connect } from '../lib/actions';

const PROVIDERS: { id: Provider; name: string; note: string; icon: LucideIcon }[] = [
  { id: 'google', name: 'Google', note: 'Gmail or Google Workspace', icon: Mail },
  { id: 'microsoft', name: 'Microsoft', note: 'Outlook or Microsoft 365', icon: Building },
  { id: 'other', name: 'Another provider', note: 'Anything with IMAP', icon: Server },
];
/** Choose, connect, read mail. One question at a time, and the way back is always there. */
export function FirstRun() {
  const run = useApp((s) => s.firstRun)!;
  const [email, setEmail] = useState('ines@saltmarsh.example'), [password, setPassword] = useState(''), [server, setServer] = useState('mail.saltmarsh.example'), [team, setTeam] = useState(false), [wrong, setWrong] = useState('');
  if (run.step === 'choose') return <div className="first-run"><div className="first-box"><h1 className="page-title">Bring in your mail</h1><p className="lede">Read and answer it here, next to your tasks and your clients. Your mail stays with your provider too.</p>
    <ul className="providers">{PROVIDERS.map((one) => <li key={one.id}><button type="button" onClick={() => set({ firstRun: { step: 'connect', provider: one.id } })}><span className="empty-icon"><one.icon size={18} strokeWidth={1.5} aria-hidden="true" /></span><span className="grow"><strong>{one.name}</strong><span>{one.note}</span></span><ChevronRight size={16} aria-hidden="true" /></button></li>)}</ul></div></div>;
  const provider = PROVIDERS.find((one) => one.id === run.provider)!;
  if (run.step === 'opening') return <div className="first-run"><div className="first-box center" role="status"><span className="ring big" aria-hidden="true" /><h1 className="page-title">{run.provider === 'other' ? `Asking ${server}` : `Waiting for ${provider.name}`}</h1><p className="lede">{run.provider === 'other' ? 'This takes a few seconds.' : 'In the real app you sign in on their page and come back here.'}</p><button type="button" className="btn ghost" onClick={() => set({ firstRun: { step: 'connect', provider: run.provider } })}>Cancel</button></div></div>;
  const go = (event: React.FormEvent) => {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setWrong('That does not look like an email address.');
    if (run.provider === 'other' && !password) return setWrong('Your provider needs a password. Many ask you to make one just for apps.');
    connect(run.provider, email, team);
  };
  return <div className="first-run"><form className="first-box" onSubmit={go} noValidate>
    <button type="button" className="btn ghost back" onClick={() => { setWrong(''); set({ firstRun: { step: 'choose' } }); }}><ArrowLeft size={14} aria-hidden="true" />Back</button>
    <h1 className="page-title">Connect {run.provider === 'other' ? 'your mailbox' : provider.name}</h1>
    {run.provider === 'other' ? <div className="card-form"><label>Email address<input className="input" type="email" autoComplete="off" value={email} aria-invalid={wrong.includes('address') || undefined} onChange={(event) => { setEmail(event.target.value); setServer(`mail.${event.target.value.split('@')[1] ?? ''}`); setWrong(''); }} /></label><label>Password<input className="input" type="password" autoComplete="off" value={password} aria-invalid={wrong.includes('password') || undefined} onChange={(event) => { setPassword(event.target.value); setWrong(''); }} /></label><label>Server<input className="input" value={server} onChange={(event) => setServer(event.target.value)} /></label></div>
      : <ul className="can"><li>Deft can read, sort and file your mail.</li><li>Deft sends a message only when you press Send.</li><li>You can disconnect at any time. Your mail stays with {provider.name}.</li></ul>}
    <fieldset className="who-reads"><legend>Who reads this mailbox?</legend>{([[false, 'Only me', 'For your own address', Lock], [true, 'The team', 'For an address like hello@', Users]] as const).map(([value, name, note, Icon]) => <label key={name} data-on={team === value || undefined}><input type="radio" name="who" checked={team === value} onChange={() => setTeam(value)} /><Icon size={16} strokeWidth={1.5} aria-hidden="true" /><span><strong>{name}</strong><span>{note}</span></span></label>)}</fieldset>
    {wrong && <p className="wrong" role="alert">{wrong}</p>}
    <button type="submit" className="btn primary wide">{run.provider === 'other' ? 'Connect' : `Continue with ${provider.name}`}</button>
  </form></div>;
}
