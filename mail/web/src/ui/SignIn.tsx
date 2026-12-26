import '../styles/later.css';
import { useState } from 'react';
import { Trouble } from '../data/client.ts';
import { door } from '../data/door.ts';
import { signIn } from '../data/start.ts';
import { remember } from '../deft/place.ts';
import { framed, mail, useApp, useMail } from '../lib/store.ts';
import { many, threadIn } from '../lib/text.ts';
import { LOGO } from './bits.tsx';

/** The thread in the address, for somebody who followed a link here and must sign in first. */
const named = () => threadIn(location);
/** A full page of its own. Deft asks for the password, not this page. */
export function SignIn() {
  const out = useMail((m) => m.out), dark = useApp((s) => s.dark), [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ text: string; fix: string | null } | null>(null);
  const go = async () => {
    setBusy(true); setProblem(null);
    try { if (mail.signInAgain) mail.signInAgain(); else await signIn(mail, { search: '', clean: () => {}, go: (url) => { remember(url, null, named()); location.assign(url); } }); }
    catch (error) { if (!(error instanceof Trouble)) throw error; setProblem(error); setBusy(false); }
  };
  const [opens] = useState(() => door() !== null), { locked } = out, first = locked?.name.split(' ')[0];
  const [title, text] = out.why === 'refused' ? ['You cannot use Email here any more', 'Deft no longer lets you in. Your mail was deleted from this device, and is still with your mail provider.']
    : out.why === 'by-hand' ? ['You are signed out', 'Nothing of your mail is left on this device.']
      : locked ? [`Welcome back${first ? `, ${first}` : ''}`, `You were signed out, so your mail is locked here.${locked.unsent ? ` ${many(locked.unsent, 'thing')} you wrote or changed ${locked.unsent === 1 ? 'is' : 'are'} kept on this device and ${locked.unsent === 1 ? 'comes' : 'come'} back when you sign in.` : ''}`]
        : opens ? ['Open Email for your workspace', 'Sign in as an owner or admin of your workspace in Deft. From then on everybody in it can use Email here.']
          : ['Your mail, next to your work', ''];
  // Nothing is tried again here by itself: the button does it.
  const said = problem ?? out.problem, wrong = said && { ...said, fix: said.fix?.replace(/ ?It tries again by itself\./, ' Then try again.') ?? null };
  return <main className="sign-in"><div className="first-box">
    <img src={dark ? LOGO.dark : LOGO.light} alt="Deft" height={30} width={99} />
    <h1 className="page-title">{title}</h1>{text && <p className="lede">{text}</p>}
    {wrong && <p className="wrong" role="alert">{wrong.text} {wrong.fix}</p>}
    <button type="button" className="btn primary wide" aria-busy={busy} disabled={busy} onClick={() => void go()}>{busy ? 'Going to Deft' : out.why === 'refused' ? 'Try again with Deft' : 'Sign in with Deft'}</button>
    {framed && <a className="btn secondary wide" href={location.origin} target="_blank" rel="noopener">Open Email in its own tab</a>}
  </div></main>;
}
/** In a frame, before Deft and the session agree on who is there. */
export function Asking() {
  const problem = useMail((m) => m.out.problem);
  return <main className="sign-in"><div className="first-box center" role="status">{problem ? <><h1 className="place-title">{problem.text.replace(/\.$/, '')}</h1><p className="lede">{problem.fix}</p></> : <><span className="ring big" aria-hidden="true" /><h1 className="sr-only">Email</h1><p className="lede">Opening your mail</p></>}</div></main>;
}
