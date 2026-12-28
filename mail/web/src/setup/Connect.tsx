/** Bringing in a mailbox: the address, how to sign in there, and then the mail itself. One question at a time, and the way back is always there. */
import '../styles/later.css';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import type { Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { In, Out } from '../data/routes.ts';
import { goTo } from '../lib/actions.ts';
import { leaveSetup } from '../lib/back.ts';
import { framed, get, mail, set, toast, useMail } from '../lib/store.ts';
import { usePhone } from '../ui/bits.tsx';
import { isAddress } from '../write/address.ts';
import { arriving } from './arrive.ts';
import { goThere, handIn, notTheOneTyped } from './going.ts';
import { seenTo, useCame, useKept, useTurn } from './forms.ts';
import { goFor } from './unsaved.ts';
import './setup.css';

type Guess = Out<'guess'>; type Known = Guess & { of: string };
type Door = { host: string; port: string; tls: 'tls' | 'starttls' };
type Said = { text: string; fix: string | null };
const PORTS = { imap: { tls: '993', starttls: '143' }, smtp: { tls: '465', starttls: '587' } };
const said = (error: unknown): Said => { if (!(error instanceof Trouble)) throw error; return error; };

/** A long address goes on in the next line behind its @ or a dot, and not in the middle of a name. */
const again_ = ({ name }: Mailbox) => <>Sign in to {name.split(/(?<=[@.])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)} again</>;

/** Servers are typed for one mailbox, and stand in the form of no other. */
const serversOf = (again: Mailbox | undefined, email: string) => `servers ${again?.id ?? email}`;
/** `again`: a mailbox that was signed out. Its address is known. */
export function Connect({ again }: { again?: Mailbox }) { return <Way key={useTurn()} again={again} />; }
function Way({ again }: { again: Mailbox | undefined }) {
  const was = useCame<{ email: string; known: Known | null }>('connect');
  // The address that Deft knows is mostly the one of the mailbox. It stands there marked, and the first letter takes its place. Back from a page that said no, the one that was typed stands there again.
  const [email, setEmail] = useState(() => was?.email ?? again?.email ?? arriving()?.typed ?? (mail.me?.mailboxes.length ? '' : mail.me?.person.email ?? '')), /** What was found, and for which address. */ [known, setKnown] = useState<Known | null>(was?.known ?? null), [first] = useState(email), [busy, setBusy] = useState<'asking' | 'signing' | 'arriving' | null>(() => (arriving() ? 'arriving' : again ? 'asking' : null)), [wrong, setWrong] = useState<Said | null>(null);
  useKept(!again && (was !== undefined || email !== first || known !== null), 'connect', () => ({ email, known }));
  const phone = usePhone(), person = useMail((m) => m.me?.person.name ?? ''), others = useMail((m) => (m.me?.mailboxes.length ?? 0) > 0), stop = useRef<AbortController | null>(null), here = useRef(true), /** What was open when this began. */ began = useRef(get().setup), signing = useRef(false), top = useRef<HTMLHeadingElement>(null), provider = useRef(arriving()?.provider ?? ''), typed = useRef(arriving()?.typed);
  const leave = () => { stop.current?.abort(); leaveSetup(); };
  const cancel = () => { stop.current?.abort(); setBusy(null); };
  /** The mailbox is there, and its mail comes in while one looks. */
  const done = (box: Mailbox) => {
    const first = !others && !again;
    mail.connected(box);
    // When the stream was first, this form stands beside the list by now, as another one. It is closed too, as long as the person has gone nowhere else.
    if (here.current || (began.current !== null && get().setup === began.current)) goTo('inbox', { box: first ? null : box.id });
    const other = again ? null : notTheOneTyped(typed.current, box.email);
    if (other) toast(`${box.email} is connected, not ${other}.`, { fix: `You chose that account at ${provider.current}. The other one can be connected in Settings.`, ms: 15_000 });
    // The first mailbox needs no message: its mail comes in before one's eyes, and the message would lie on it.
    else if (!first) toast(again ? `${box.name} is connected again.` : `${box.email} is connected.`, { ms: 5000 });
  };
  const run = async (what: 'asking' | 'signing' | 'arriving', work: (signal: AbortSignal) => Promise<void>) => {
    const mine = stop.current = new AbortController();
    signing.current = what === 'signing'; setBusy(what); setWrong(null);
    try { await work(mine.signal); if (!mine.signal.aborted) setBusy(null); } catch (error) { if (mine.signal.aborted) return; setBusy(null); setWrong(said(error)); }
  };
  const ask = (address: string) => run('asking', async (signal) => {
    try { const guess = await mail.call('guess', { in: { email: address }, signal }); setKnown({ ...guess, of: address }); }
    // A server that cannot say whose mail this is still takes a password, and finds the servers by itself.
    catch (error) { if (!(error instanceof Trouble) || error.status !== 501) throw error; setKnown({ of: address, provider: address.split('@')[1] ?? '', way: 'password', alsoPassword: false, steps: [], servers: null }); }
  });
  useEffect(() => {
    const reply = arriving()?.away;
    if (reply) void run('arriving', async () => {
      const box = await handIn().catch((error: unknown) => { toast(said(error).text, { fix: said(error).fix }); });
      if (box) mail.connected(box); else if (box === null) toast(`${provider.current} did not allow it.`, { fix: 'What you wrote is still here.' });
      set({ setup: null, overlay: { kind: 'away', box: reply.box, kept: reply.kept } });
    }); else if (arriving()) void run('arriving', async () => { const box = await handIn(); if (box) done(box); else setWrong({ text: `${provider.current} did not let us in.`, fix: 'Try again, or use another way to sign in.' }); });
    else if (again) void ask(again.email);
    here.current = true;
    // The stream can bring the new mailbox before the answer is here, and then the list stands in this place already. What was asked for is still said.
    return () => { here.current = false; if (!signing.current) stop.current?.abort(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // With the page and not after it: whoever is quick is in the field already, and stays there.
  useLayoutEffect(() => { if (known) top.current?.focus(); }, [known]);

  const signIn = (given: Extract<In<'connect'>, { kind: 'password' }>) => run('signing', async (signal) => {
    const answer = again ? await mail.call('reconnect', { at: { id: again.id }, in: given, signal }) : await mail.call('connect', { in: given, signal });
    if ('mailbox' in answer) done(answer.mailbox);
  });
  const away = (kind: 'google' | 'microsoft') => run('signing', async (signal) => {
    const url = await goThere(kind, known!.provider, again?.id ?? null, email.trim(), signal);
    // Their page does not open inside of Deft's.
    if (framed) { window.open(url, '_blank', 'noopener'); setWrong({ text: 'Go on in the new tab.', fix: 'Your mail shows up here when you are done there.' }); }
    // Whoever comes back from there has connected it, or gets the address back from `arriving`.
    else { seenTo(['connect', serversOf(again, known!.of)]); void goFor(url, null, signal); }
    await new Promise((go) => setTimeout(go, 1500));
  });

  if (busy === 'arriving') return <div className="first-run"><div className="first-box center" role="status"><span className="ring big" aria-hidden="true" /><h1 className="page-title">Coming back from {provider.current}</h1><p className="lede">This takes a few seconds.</p></div></div>;
  if (!known) {
    const go = (event: React.FormEvent) => { event.preventDefault(); const address = email.trim(); if (!isAddress(address)) { setWrong({ text: 'That does not look like an email address.', fix: 'Write it like ines@studio.example.' }); return; } void ask(address); };
    return <div className="first-run"><form data-form="connect" className="first-box" onSubmit={go} noValidate aria-label="Your address">
      {(others || again) && <button type="button" className="btn ghost back" onClick={leave}><ArrowLeft size={14} aria-hidden="true" />Back</button>}
      <div className="first-words"><h1 className="page-title">{again ? again_(again) : others ? 'Connect another mailbox' : 'Bring in your mail'}</h1><p className="lede">{again ? 'Nothing that is here is lost.' : 'Your mail stays with your mail provider. You can disconnect at any time.'}</p></div>
      <div className="card-form"><label>Email address<input className="input big-input" type="email" name="email" autoComplete="email" autoCapitalize="off" spellCheck={false} autoFocus={!again} onFocus={(event) => { if (!again) event.target.select(); }} readOnly={Boolean(again)} value={email} aria-invalid={wrong !== null || undefined} aria-describedby={wrong ? 'connect-wrong' : undefined} onChange={(event) => { setEmail(event.target.value); setWrong(null); cancel(); }} /></label></div>
      <Wrong said={wrong} />
      <button type="submit" className="btn primary wide" disabled={busy !== null} aria-busy={busy !== null}>{busy ? 'Looking up your mail provider' : 'Continue'}</button>
      {!others && !again && (framed || phone) && <p className="center-line signed-in-as">{person}. <button type="button" className="text-link" onClick={() => set({ overlay: { kind: 'sign-out' } })}>Sign out</button></p>}
    </form></div>;
  }
  return <How key={known.of} email={known.of} known={known} again={again} busy={busy === 'signing'} wrong={wrong} top={top} onBack={() => { cancel(); setWrong(null); if (again) leave(); else setKnown(null); }} onCancel={cancel} onPassword={signIn} onAway={away} onClear={() => setWrong(null)} />;
}

const Wrong = ({ said: one }: { said: Said | null }) => <p id="connect-wrong" className="wrong" role="alert">{one && <>{one.text} {one.fix?.split(/(https:\/\/\S+)/).map((part, i) => (i % 2 ? <a key={i} className="text-link" href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part))}</>}</p>;
const BRAND = { google: 'Google', microsoft: 'Microsoft' };
/** How one signs in there, with the steps of that provider. */
function How({ email, known, again, busy, wrong, top, onBack, onCancel, onPassword, onAway, onClear }: { email: string; known: Guess; again: Mailbox | undefined; busy: boolean; wrong: Said | null; top: React.RefObject<HTMLHeadingElement | null>; onBack: () => void; onCancel: () => void; onPassword: (given: Extract<In<'connect'>, { kind: 'password' }>) => void; onAway: (kind: 'google' | 'microsoft') => void; onClear: () => void }) {
  const as = serversOf(again, email), was = useCame<{ byPassword: boolean; byHand: boolean; user: string; imap: Door; smtp: Door }>(as), page = known.way === 'google' || known.way === 'microsoft' ? known.way : null, [byPassword, setByPassword] = useState(was?.byPassword ?? !page), [byHand, setByHand] = useState(was?.byHand ?? (known.way === 'servers' && !again));
  const [password, setPassword] = useState(''), [seen, setSeen] = useState(false), [user, setUser] = useState(was?.user ?? ''), [missing, setMissing] = useState<{ text: string; at: 'imap' | 'smtp' | 'password' } | null>(null), field = useRef<HTMLInputElement>(null);
  // What was found stands in the fields already: the person looks at it and presses Connect.
  const start = (kind: 'imap' | 'smtp'): Door => { if (was) return was[kind]; const one = known.servers?.[kind]; return one ? { ...one, port: String(one.port) } : { host: '', port: PORTS[kind].tls, tls: 'tls' }; };
  const [imap, setImap] = useState<Door>(() => start('imap')), [smtp, setSmtp] = useState<Door>(() => start('smtp'));
  const its = JSON.stringify([byPassword, byHand, user, imap, smtp]), [first] = useState(its);
  // The password is typed once more: it is kept nowhere.
  useKept(was !== undefined || its !== first || password !== '', as, () => ({ byPassword, byHand, user, imap, smtp }), again?.id);
  const change = <T,>(put: (value: T) => void) => (value: T) => { put(value); setMissing(null); onClear(); };
  const go = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const doors = [['imap', imap], ['smtp', smtp]] as const, empty = byHand ? doors.find(([, one]) => !one.host.trim() || !(Number(one.port) > 0 && Number(one.port) < 65_536)) : undefined;
    if (empty) { setMissing({ at: empty[0], text: `The server for ${empty[0] === 'imap' ? 'incoming' : 'outgoing'} mail needs a name and a port.` }); document.querySelector<HTMLInputElement>(`#${empty[0]}-server`)?.focus(); return; }
    if (!password) { setMissing({ at: 'password', text: 'Type the password for this mailbox.' }); field.current?.focus(); return; }
    const door = ({ host, port, tls }: Door) => ({ host: host.trim(), port: Number(port), tls });
    onPassword({ kind: 'password', email, password, ...(byHand ? { servers: { imap: door(imap), smtp: door(smtp), ...(user.trim() ? { user: user.trim() } : {}) } } : {}) });
  };
  // What went wrong is mostly the password. It is put right where the cursor already stands.
  useLayoutEffect(() => { if (wrong && byPassword) field.current?.focus(); }, [wrong]); // eslint-disable-line react-hooks/exhaustive-deps
  const problem = missing ? { text: missing.text, fix: null } : wrong, steps = again && known.way === 'servers' && !byHand ? [] : byPassword || known.way === 'microsoft' ? known.steps : [];
  const cannot = page === 'microsoft' && known.steps.length > 0;
  return <div className="first-run"><form data-form={as} className="first-box" onSubmit={go} noValidate aria-label={`Sign in at ${known.provider}`}>
    <button type="button" className="btn ghost back" onClick={onBack}><ArrowLeft size={14} aria-hidden="true" />Back</button>
    <div className="first-words"><h1 className="page-title" ref={top} tabIndex={-1}>{again ? again_(again) : byHand ? 'Connect your mailbox' : `Connect ${known.provider}`}</h1><p className="lede address">{email}</p></div>
    {again && again.health.state === 'signed-out' && <p>{again.health.text} {page ? '' : again.health.fix}</p>}
    {steps.length > 0 && <ol className="steps">{steps.map((one, i) => <li key={i}>{one.text}{one.url && <> <a className="text-link" href={/^https:\/\//.test(one.url) ? one.url : undefined} target="_blank" rel="noopener noreferrer">Open<ExternalLink size={12} aria-hidden="true" /><span className="sr-only"> step {i + 1} in a new tab</span></a></>}</li>)}</ol>}
    {byPassword && <div className="card-form">
      {byHand && <><Doors name="Incoming mail (IMAP)" kind="imap" door={imap} wrong={missing?.at === 'imap'} onChange={change(setImap)} /><Doors name="Outgoing mail (SMTP)" kind="smtp" door={smtp} wrong={missing?.at === 'smtp'} onChange={change(setSmtp)} />
        <label>User name, if it is not your address<input className="input" autoCapitalize="off" autoComplete="off" spellCheck={false} value={user} onChange={(event) => change(setUser)(event.target.value)} /></label></>}
      {/* So that a password manager knows whose password this is. */}
      <input className="sr-only" type="text" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" readOnly value={email} />
      <div className="field"><label htmlFor="connect-password">{known.steps.length > 1 ? 'The password you made' : 'Password'}</label><span className="with-button"><input ref={field} id="connect-password" className="input" type={seen ? 'text' : 'password'} name="password" autoComplete="current-password" autoCapitalize="off" spellCheck={false} value={password} aria-invalid={(missing ? missing.at === 'password' : wrong !== null) || undefined} aria-describedby={problem ? 'connect-wrong' : undefined} onChange={(event) => change(setPassword)(event.target.value)} /><button type="button" className="btn ghost small" aria-pressed={seen} onClick={() => setSeen(!seen)}>{seen ? 'Hide' : 'Show'}<span className="sr-only"> the password</span></button></span></div>
    </div>}
    {/* Right under the field that it is about. */}
    <Wrong said={problem} />
    {byPassword ? <button type="submit" className="btn primary wide" aria-busy={busy} disabled={busy}>{busy ? `Asking ${byHand ? imap.host : !again && known.servers?.imap.host || 'your mail server'}` : again ? 'Sign in' : 'Connect'}</button>
      : !cannot && page && <button type="button" className="btn primary wide" aria-busy={busy} disabled={busy} onClick={() => onAway(page)}>{busy ? `Going to ${BRAND[page]}` : `Continue with ${BRAND[page]}`}</button>}
    {busy && <p className="center-line" role="status">This takes a few seconds. <button type="button" className="text-link" onClick={onCancel}>Cancel</button></p>}
    {/* Email knows them, also when a person typed them. At Google and Microsoft there are no others. */}
    {!busy && byPassword && !byHand && !page && <p className="center-line"><button type="button" className="text-link" onClick={() => setByHand(true)}>Use other servers</button></p>}
    {!busy && page && known.alsoPassword && <p className="center-line"><button type="button" className="text-link" onClick={() => { setByPassword(!byPassword); setMissing(null); onClear(); top.current?.focus(); }}>{byPassword ? `Sign in with ${BRAND[page]} instead` : 'Use an app password instead'}</button></p>}
    {byPassword && <p className="kept-safe">The password is kept locked, and used for this mailbox only.</p>}
  </form></div>;
}
function Doors({ name, kind, door, wrong, onChange }: { name: string; kind: 'imap' | 'smtp'; door: Door; wrong: boolean; onChange: (door: Door) => void }) {
  return <fieldset className="doors"><legend>{name}</legend>
    <label>Server<input id={`${kind}-server`} className="input" aria-invalid={wrong || undefined} aria-describedby={wrong ? 'connect-wrong' : undefined} autoCapitalize="off" autoComplete="off" spellCheck={false} placeholder={`${kind}.studio.example`} value={door.host} onChange={(event) => onChange({ ...door, host: event.target.value })} /></label>
    <label>Port<input className="input" inputMode="numeric" value={door.port} onChange={(event) => onChange({ ...door, port: event.target.value.replace(/\D/g, '') })} /></label>
    <label>Security<select className="input" value={door.tls} onChange={(event) => { const tls = event.target.value as Door['tls']; onChange({ ...door, tls, port: Object.values(PORTS[kind]).includes(door.port) ? PORTS[kind][tls] : door.port }); }}><option value="tls">TLS</option><option value="starttls">STARTTLS</option></select></label>
  </fieldset>;
}
