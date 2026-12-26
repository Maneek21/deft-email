import '../styles/later.css';
import { useState } from 'react';
import { Trouble } from '../data/client.ts';
import { door } from '../data/door.ts';
import type { Names } from '../data/names.ts';
import { remember } from '../deft/place.ts';
import { mail, mainName, useApp, useMail } from '../lib/store.ts';
import { many, threadIn } from '../lib/text.ts';
import { LOGO } from './bits.tsx';

/** The thread in the address, for somebody who followed a link here and must sign in first. */
const named = () => threadIn(location);
/** A full page of its own. Deft asks for the password, not this page. */
export function SignIn() {
  const out = useMail((m) => m.out), dark = useApp((s) => s.dark), [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ text: string; fix: string | null } | null>(null);
  const go = async () => {
    setBusy(true); setProblem(null);
    try { const url = await mail.signIn(); remember(url, null, named()); location.assign(url); }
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
  </div></main>;
}
/** The window that opens for this person and nobody else (data/names.ts). A link and no script, so nothing stops it. */
const forThem = ({ person, workspace }: Names, back = '') => ({ href: `/for#${person}.${workspace}${back}`, target: '_blank', rel: 'noopener' });
/** In place of the mail, in a frame of Deft and in a window that Deft has opened for somebody. Somebody else can be signed in to Email in this browser, so nobody is called by name here. */
export function Gate() {
  const gate = useMail((m) => m.gate), dark = useApp((s) => s.dark);
  if (!gate) return null;
  const { is, names, said, pressed, again } = gate, sentence = (text: string) => text.replace(/\.$/, '');
  if (is === 'going') return <Center words="Going to Deft" />;
  const why = said && <p className="wrong" role="alert">{said.text} {said.fix}</p>;
  const [title, text] = is === 'said' ? [sentence(said!.text), said!.fix]
    : is === 'apart' ? ['This browser keeps Email apart inside of Deft', 'If you have signed in just now, only Email’s own window knows it.']
      : is === 'done' ? ['You are signed in', 'Go back to Deft; this tab can be closed.']
        : is === 'sign-in' ? ['Sign in to Email with your Deft account', 'Once in 30 days.'] : ['Sign in to Email', why ? '' : 'With your Deft account. Once in 30 days.'];
  return <main className="sign-in" aria-label={mainName}><div className="first-box" role={is === 'sign-in' || is === 'again' ? undefined : 'status'}>
    <img src={dark ? LOGO.dark : LOGO.light} alt="Deft" height={30} width={99} />
    <h1 className="page-title">{title}</h1>{text && <p className="lede">{text}</p>}
    {is !== 'said' && why}
    {is === 'sign-in' && <a className="btn primary wide" {...forThem(names!, '.back')} onClick={pressed}>Sign in</a>}
    {is === 'apart' && <><a className="btn primary wide" {...forThem(names!)}>Open Email in its own window</a><button type="button" className="btn secondary wide" onClick={again}>Look again</button></>}
    {is === 'again' && <button type="button" className="btn primary wide" onClick={again}>{why ? 'Try again' : 'Sign in with Deft'}</button>}
    {is === 'done' && <p className="quiet small-text">Or <a className="text-link" href="/">open Email here</a>.</p>}
  </div></main>;
}
/** The same place while it is not known yet whose mail may be shown. */
export function Asking() {
  const problem = useMail((m) => m.out.problem);
  return problem ? <main className="sign-in" aria-label={mainName}><div className="first-box center" role="status"><h1 className="place-title">{problem.text.replace(/\.$/, '')}</h1><p className="lede">{problem.fix}</p></div></main> : <Center words="Opening your mail" />;
}
const Center = ({ words }: { words: string }) => <main className="sign-in" aria-label={mainName}><div className="first-box center" role="status"><span className="ring big" aria-hidden="true" /><h1 className="sr-only">Email</h1><p className="lede">{words}</p></div></main>;
