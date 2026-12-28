/** The settings: the mailboxes first, then how Email behaves, how the server is doing, and the way out. What is chosen counts at once. */
import '../styles/later.css';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, ChevronDown, ChevronRight, Plus, X } from 'lucide-react';
import { hasName, nameOutside } from '../../../shared/outside.ts';
import type { Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Out } from '../data/routes.ts';
import { kept } from '../hand/early.ts';
import { ask } from '../lib/deeds.ts';
import { allowed, askToNotify, canNotify } from '../lib/notify.ts';
import { leaveSetup } from '../lib/back.ts';
import { asks, framed, get, mail, set, toast, useMail, type State } from '../lib/store.ts';
import { why } from '../lib/why.ts';
import { whenIn } from '../lib/time.ts';
import { IconButton, usePhone } from '../ui/bits.tsx';
import { Agents } from '../agents/index.tsx';
import { AwaySet } from '../rules/Away.tsx';
import { Rules } from '../rules/Kept.tsx';
import { SavedReplies } from '../replies/Kept.tsx';
import { byHand } from '../team/gone.ts';
import { Shared } from '../team/People.tsx';
import { BoxMark } from '../ui/Places.tsx';
import { isAddress } from '../write/address.ts';
import { LinkForm, RichText, Tools, type Rich } from '../write/RichText.tsx';
import '../write/write.css';
import { Choice } from './Choice.tsx';
import { ThisDevice } from './ThisDevice.tsx';
import { came, useCame } from './forms.ts';
import { fields, useLeave, useSaving, useTyped } from './unsaved.ts';
import { FAR } from './words.ts';
import './setup.css';

type Choices = Out<'me'>['settings'];
/** From here to a mailbox that is connected. What was typed here would be gone with the settings. */
const goOn = (setup: State['setup']) => asks(get().typed, () => set({ setup })) || set({ setup });
/** `at`: the part that was asked for. */
export function Settings({ at }: { at: string | null }) {
  const me = useMail((m) => m.me), phone = usePhone(), top = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { const part = at ? document.getElementById(at) : null; part?.scrollIntoView({ block: 'start' }); (part ?? top.current)?.focus({ preventScroll: true }); }, [at]);
  if (!me) return null;
  const { settings, mailboxes } = me, put = (change: Partial<Choices>) => void mail.setting(change);
  return <section className="settings" aria-label="Settings">
    <div className="settings-top">{phone && <IconButton icon={ArrowLeft} size={20} label="Back to your mail" onClick={leaveSetup} />}<h1 className="page-title" ref={top} tabIndex={-1}>Settings</h1>{!phone && <IconButton icon={X} label="Close the settings" keys="Esc" onClick={leaveSetup} />}</div>
    <div className="settings-body">
      <section aria-labelledby="set-boxes"><h2 id="set-boxes" tabIndex={-1}>Mailboxes</h2><ul className="set-boxes">{mailboxes.map((one) => <Box key={one.id} box={one} open={mailboxes.length === 1} />)}</ul>
        <button type="button" className="btn secondary" onClick={() => goOn('connect')}><Plus size={14} aria-hidden="true" />Connect a mailbox</button></section>
      <section aria-labelledby="set-ways"><h2 id="set-ways" tabIndex={-1}>Preferences</h2>
        <Choice legend="Time to undo a send" value={settings.undoSeconds} options={[...new Set([5, 10, 20, 30, settings.undoSeconds])].sort((a, b) => a - b).map((n): [number, string] => [n, `${n} s`])} onChange={(undoSeconds) => put({ undoSeconds })} />
        <Choice legend="Archive a thread when I answer it" note="The button then says “Send and archive”." value={settings.archive ? 'on' : 'off'} options={[['off', 'Off'], ['on', 'On']]} onChange={(is) => put({ archive: is === 'on' })} />
        <Choice legend="Pictures from outside" note="They tell the sender that you opened the mail." value={settings.pictures} options={[['ask', 'Ask me'], ['show', 'Always show']]} onChange={(pictures) => put({ pictures })} />
        <Choice legend="Colours" {...(framed ? { note: 'Inside of Deft Email has the colours of Deft.' } : {})} value={settings.theme} options={[['system', 'Same as the device'], ['light', 'Light'], ['dark', 'Dark']]} onChange={(theme) => put({ theme })} />
        <Notifications value={settings.notify} onChange={(notify) => put({ notify })} /></section>
      <AwaySet />
      <Rules />
      <SavedReplies />
      <Agents />
      {!framed && <ThisDevice />}
      {(me.role === 'owner' || me.role === 'admin') && <Server />}
      <section aria-labelledby="set-you"><h2 id="set-you">You</h2><p>{me.person.name}, {me.person.email}, in {me.workspace.name}.</p>
        <button type="button" className="btn secondary" onClick={() => set({ overlay: { kind: 'sign-out' } })}>Sign out</button><p className="quiet small-text set-far">{FAR}</p></section>
    </div></section>;
}

function Notifications({ value, onChange }: { value: Choices['notify']; onChange: (value: Choices['notify']) => void }) {
  const [may, setMay] = useState(allowed), pick = (next: Choices['notify']) => { onChange(next); if (next !== 'none' && may === 'default') void askToNotify().then(setMay); };
  // Where the server tells the device, that choice counts, and this one is for the others.
  const told = useMail(() => !framed && kept.on());
  return <><Choice legend="Tell me about new mail" value={value} options={[['needs', 'When it needs me'], ['all', 'Always'], ['none', 'Never']]} onChange={pick} />
    {told ? <p className="set-note">On this device the choice under “This device” counts.</p> : value !== 'none' && may !== 'granted' && <p className="set-note" role="status">{!canNotify() ? (framed ? 'This does not work inside of Deft. Open Email in its own window.' : 'This browser cannot do that.') : may === 'denied' ? 'Your browser does not allow it. Change that beside the address of this page.' : <>Your browser has to allow it first. <button type="button" className="text-link" onClick={() => void askToNotify().then(setMay)}>Allow it</button></>}</p>}</>;
}

const HEALTH = (box: Mailbox): { text: string; tone?: 'review' } => (box.health.state === 'signed-out' ? { text: 'Signed out', tone: 'review' } : box.health.state === 'trouble' ? { text: box.health.text, tone: 'review' } : box.health.state === 'filling' ? { text: 'Your mail is coming in' } : { text: `Checked ${whenIn(box.health.checkedAt)}` });
function Box({ box, open: first }: { box: Mailbox; open: boolean }) {
  const [open, setOpen] = useState(() => first || ['name', 'signature', 'address'].some((one) => came(`${one} ${box.id}`) !== undefined)), [asking, setAsking] = useState(false), [lost, setLost] = useState<string | null>(null), { text, tone } = HEALTH(box), id = useId(), /** Something was typed when it was folded. It stays under it. */ holds = useRef(false);
  const remove = async () => {
    byHand.add(box.id);
    // What was written here goes with it, so the server says first how much that is.
    const gone = await ask(mail.call('removeMailbox', { at: { id: box.id }, in: lost ? { sure: 'yes' } : {} }).catch((error: unknown) => { if (error instanceof Trouble && error.code === 'has-writing') return error.text; throw error; })).finally(() => { byHand.delete(box.id); });
    if (typeof gone === 'string') return setLost(gone);
    if (gone) { mail.disconnected(box.id); toast(`${box.name} is disconnected. Your mail is still with your mail provider.`); }
    setAsking(false);
  };
  return <li className="set-box"><h3><button type="button" className="set-box-head" aria-expanded={open} aria-controls={id} onClick={() => { holds.current = Boolean(get().typed); setOpen(!open); }}><BoxMark id={box.id} name={box.name} /><span className="grow"><strong className="ellipsis">{box.name}</strong>{(box.name !== box.email || box.shared) && <span className="quiet ellipsis">{[box.name !== box.email && box.email, box.shared && 'shared'].filter(Boolean).join(', ')}</span>}</span><span className={`small-text ${tone ? 'tone-review' : 'quiet'}`}>{text}</span>{open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}</button></h3>
    <div id={id} hidden={!open}>{(open || holds.current) && <div className="set-box-body">
      {box.may === 'manage' && box.health.state !== 'signed-out' && box.cannotSend && <div className="notice" data-tone="review"><p><strong>Sending does not work.</strong> {box.cannotSend.text}</p><button type="button" className="btn secondary small" onClick={() => goOn({ reconnect: box.id, from: 'settings' })}>Sign in again</button></div>}
      {box.may === 'manage' && box.health.state === 'signed-out' && <div className="notice" data-tone="review"><p>{box.health.text}</p><button type="button" className="btn secondary small" onClick={() => goOn({ reconnect: box.id, from: 'settings' })}>Sign in again</button></div>}
      <Shared box={box} />
      {/* The rest is for whoever manages it. */}
      {box.may === 'manage' && <><Name box={box} />{box.shared && <NameOutside box={box} />}<Signature box={box} /><Addresses box={box} /><Blocked box={box} />
      {asking ? <div className="notice" data-tone="blocked" role="alert"><p><strong>{lost ? 'Disconnect it all the same?' : `Disconnect ${box.name}?`}</strong> {lost ?? 'Its mail, drafts and snoozes are deleted here. Nothing changes at your mail provider.'}</p><span className="set-row"><button type="button" className="btn ghost small" autoFocus onClick={() => { setAsking(false); setLost(null); }}>Keep it</button><button type="button" className="btn danger small" onClick={() => void remove()}>Disconnect</button></span></div>
        : <button type="button" className="btn ghost small set-remove tone-blocked" onClick={() => setAsking(true)}>Disconnect this mailbox</button>}</>}</div>}</div></li>;
}
function Name({ box }: { box: Mailbox }) {
  // As long as nobody has typed here it is the name of the mailbox, also when somebody gives it another one.
  const as = `name ${box.id}`, [typed, setName] = useState(useCame<string>(as) ?? null), name = typed ?? box.name, changed = name.trim() !== box.name;
  useTyped(changed, as, () => name, box.id);
  return <form data-form={as} className="card-form set-line" onSubmit={(event) => { event.preventDefault(); if (name.trim() && changed) void ask(mail.call('changeMailbox', { at: { id: box.id }, in: { name: name.trim() } })).then((now) => { if (now) { mail.connected(now); setName((then) => (then === name ? null : then)); toast('Saved.', { ms: 2500 }); } }); }}><label className="grow">{box.shared && box.names === 'mailbox' ? 'Name in the menu, and on its mail' : 'Name in the menu'}<input className="input" value={name} maxLength={200} onChange={(event) => setName(event.target.value)} /></label><button type="submit" className="btn secondary" disabled={!changed || !name.trim()}>Save</button></form>;
}
/** Whose name stands on mail out of a shared mailbox. As long as nobody has chosen, it is the one beside the address. */
function NameOutside({ box }: { box: Mailbox }) {
  const me = useMail((m) => m.me?.person.name ?? ''), now = box.names ?? 'address', address = box.sendAs[0]?.name ?? '', sees = nameOutside(box, address, me);
  const pick = async (names: 'mailbox' | 'writer' | 'address') => { if (names === 'address' || names === now) return; const one = await ask(mail.call('changeMailbox', { at: { id: box.id }, in: { names } })); if (one) mail.connected(one); };
  return <Choice legend="Name that others see" note={`On mail that you send from here they see ${sees ? `“${sees}”` : 'the address only'}.${hasName(box) ? '' : ' Give the mailbox a name, and it can stand there too.'}`} value={now} onChange={(names) => void pick(names)}
    options={[...(now === 'address' ? [['address', address || 'The address only'] as ['address', string]] : []), ...(hasName(box) || now === 'mailbox' ? [['mailbox', box.name] as ['mailbox', string]] : []), ['writer', 'Whoever sends it']]} />;
}
/** Written with the same tools as a mail. */
function Signature({ box }: { box: Mailbox }) {
  const as = `signature ${box.id}`, was = useCame<{ html: string }>(as), rich = useRef<Rich>(null), phone = usePhone(), start = useRef(was?.html ?? (/<[a-z][^>]*>/i.test(box.signature) ? box.signature : box.signature.split('\n').map((line) => { const one = document.createElement('div'); one.textContent = line; return one.outerHTML; }).join(''))), [marks, setMarks] = useState(''), [changed, setChanged] = useState(was !== undefined), id = useId();
  const save = async () => { const signature = rich.current!.html(), now = await ask(mail.call('changeMailbox', { at: { id: box.id }, in: { signature } })); if (now) { mail.connected(now); if (rich.current?.html() === signature) setChanged(false); toast('Saved.', { ms: 2500 }); } };
  useTyped(changed, as, () => ({ html: rich.current!.html() }), box.id);
  const [link, setLink] = useState<string | null>(null);
  return <div data-form={as} className="set-signature" role="group" aria-labelledby={id}><p id={id} className="set-label">Signature</p>
    <div className="signature-field"><RichText start={start.current} label="Signature" placeholder="Your name, and how to reach you" api={rich} onType={() => setChanged(true)} onMarks={setMarks} />
      {link !== null && <LinkForm start={link} onDone={(address) => { setLink(null); if (address === null) rich.current!.focus(); else rich.current!.setLink(address); }} />}
      <div className="composer-foot"><Tools marks={marks} run={(tool) => { if (tool === 'link') setLink(link === null ? rich.current!.link() ?? '' : null); else rich.current!.run(tool); }} phone={phone} /><span className="grow" /><button type="button" className="btn secondary small" disabled={!changed} onClick={() => void save()}>Save</button></div></div></div>;
}
function Addresses({ box }: { box: Mailbox }) {
  const as = `address ${box.id}`, was = useCame<{ name: string; email: string }>(as), first = box.sendAs[0]?.name ?? '', [adding, setAdding] = useState(was !== undefined), [name, setName] = useState(was?.name ?? first), [email, setEmail] = useState(was?.email ?? ''), [wrong, setWrong] = useState(''), field = useRef<HTMLInputElement>(null), more = useRef<HTMLButtonElement>(null), form = useRef<HTMLFormElement>(null), { busy, setBusy } = useSaving(form), /** This form, and not one that was opened since. */ turn = useRef(0);
  const close = () => { turn.current++; setBusy(false); setAdding(false); setName(first); setEmail(''); setWrong(''); };
  const leave = useLeave(adding && (email !== '' || name !== first), close, as, () => ({ name, email }), box.id);
  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!isAddress(email.trim())) { setWrong('That does not look like an email address.'); field.current!.focus(); return; }
    const mine = turn.current;
    setBusy(true);
    try { mail.connected(await mail.call('addSendAs', { at: { id: box.id }, in: { address: { name: name.trim(), email: email.trim() } } })); if (mine === turn.current) { flushSync(close); more.current?.focus(); } }
    catch (error) { const says = why(error); if (mine === turn.current) { setBusy(false); setWrong(says); } }
  };
  const drop = async (address: string) => { const now = await ask(mail.call('dropSendAs', { at: { id: box.id, email: address } })); if (now) { mail.connected(now); more.current?.focus(); } };
  return <div role="group" aria-label="Addresses you send from"><p className="set-label">Addresses you send from</p>
    <ul className="set-addresses">{box.sendAs.map((one, i) => <li key={one.email}><span className="grow"><span className="address">{one.email}</span>{one.name && <span className="quiet"> {one.name}</span>}</span>{i === 0 && <span className="quiet small-text">Main address</span>}{one.from === 'person' && <IconButton icon={X} size={13} className="tiny" label={`Remove ${one.email}`} onClick={() => void drop(one.email)} />}</li>)}</ul>
    {adding ? <form ref={form} data-form={as} className="card-form" onSubmit={(event) => void add(event)} noValidate><div {...fields(busy)}><div className="set-two"><label>Name<input className="input" value={name} maxLength={300} onChange={(event) => setName(event.target.value)} /></label><label>Email address<input ref={field} className="input" type="email" autoFocus autoCapitalize="off" value={email} aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? 'send-as-wrong' : undefined} onChange={(event) => { setEmail(event.target.value); setWrong(''); }} /></label></div></div>
      <p className="quiet small-text">Your mail server decides whether it lets you send from it.</p><p id="send-as-wrong" className="wrong" role="alert">{wrong}</p><div className="card-foot"><button type="button" className="btn ghost small" onClick={leave}>Cancel</button><button type="submit" className="btn secondary small" disabled={busy} aria-busy={busy}>Add</button></div></form>
      : <button ref={more} type="button" className="btn ghost small set-more" onClick={() => setAdding(true)}><Plus size={13} aria-hidden="true" />Add an address</button>}</div>;
}

/** Whose mail goes to the bin, and the way to take somebody off that list. */
function Blocked({ box }: { box: Mailbox }) {
  const [all, setAll] = useState<string[] | null>(null), top = useRef<HTMLParagraphElement>(null);
  const look = async () => { const now = await ask(mail.call('blocked', { at: { id: box.id } })); if (now) setAll(now.blocked); };
  const letIn = async (email: string) => { const now = await ask(mail.call('block', { at: { id: box.id }, in: { email, on: false } })); if (now) { setAll(now.blocked); top.current?.focus(); } };
  return <div role="group" aria-label="Blocked addresses"><p className="set-label" ref={top} tabIndex={-1}>Blocked addresses</p>
    {all === null ? <p className="team-line"><span className="grow">Their mail goes to the bin.</span><button type="button" className="btn secondary small" onClick={() => void look()}>Show them</button></p> : all.length ? <><ul className="set-addresses">{all.map((one) => <li key={one}><span className="grow address">{one}</span><button type="button" className="btn ghost small" aria-label={`Unblock ${one}`} onClick={() => void letIn(one)}>Unblock</button></li>)}</ul></> : <p className="team-line" role="status">Nobody is blocked.</p>}</div>;
}

/** For whoever runs the workspace: is everything kept twice, and where. */
function Server() {
  const [one, setOne] = useState<Out<'server'> | null>(null), [wrong, setWrong] = useState('');
  useEffect(() => { let mine = true; mail.call('server').then((now) => { if (mine) setOne(now); }, (error: unknown) => { if (!(error instanceof Trouble)) throw error; if (mine) setWrong(error.text); }); return () => { mine = false; }; }, []);
  const backup = one?.backup, late = backup?.lastAt != null && Date.now() - backup.lastAt > 86_400_000, bad = backup && (backup.problem ?? (!backup.to ? 'There is no backup. If the disk of the server breaks, drafts, notes and waiting mail are lost.' : backup.lastAt === null ? 'No backup has been made yet.' : late ? 'The last backup is more than a day old.' : backup.sameDisk ? 'The backup lies on the same disk as the data. If that disk breaks, both are lost.' : null));
  return <section aria-labelledby="set-server"><h2 id="set-server">Backup and server</h2><p className="quiet small-text">Only the owner and admins see this.</p>
    {wrong ? <p role="alert">{wrong}</p> : !one ? <p className="quiet" role="status">Asking the server</p> : <>
      {bad ? <div className="notice" data-tone="blocked" role="alert"><p><strong>{backup!.problem && !backup!.missing ? 'The backup does not work.' : 'Look at the backup.'}</strong> {bad}{!backup!.to && ' Whoever runs the server can choose a folder for it.'}</p></div> : <p className="set-good" role="status">Everything is backed up.</p>}
      <dl className="who"><dt>Last backup</dt><dd>{backup!.lastAt ? whenIn(backup!.lastAt).replace(/^./, (letter) => letter.toUpperCase()) : 'None'}</dd><dt>Where</dt><dd className="address">{backup!.to ?? 'Nowhere'}</dd>{one.restoredAt && <><dt>Brought back</dt><dd>From a backup, {whenIn(one.restoredAt)}</dd></>}<dt>Version</dt><dd>{one.version}</dd></dl></>}</section>;
}
