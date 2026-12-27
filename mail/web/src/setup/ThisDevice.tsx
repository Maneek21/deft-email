/** What Email can do on this device: be an app of its own, open the addresses of other programs, and say that new mail has come, or that a thread is back, while it is closed. */
import { useEffect, useId, useRef, useState } from 'react';
import type { Device, Notices } from '../../../shared/api.ts';
import { Trouble } from '../data/client.ts';
import { howTo, onHome } from '../hand/device.ts';
import { kept, offer } from '../hand/early.ts';
import { canOpen, openHere } from '../hand/link.ts';
import { can, forget, switchOn, takeAway, type Can } from '../hand/push.ts';
import { askToNotify } from '../lib/notify.ts';
import { mail, toast, useMail } from '../lib/store.ts';
import { clock } from '../lib/time.ts';
import { whatToDo } from '../lib/why.ts';
import { Choice } from './Choice.tsx';

export function ThisDevice() {
  return <section aria-labelledby="set-here"><h2 id="set-here" tabIndex={-1}>This device</h2><Installed /><Links /><WhileClosed /></section>;
}

function Installed() {
  const [here, setHere] = useState(onHome), [now, setNow] = useState(offer.now);
  useEffect(() => { offer.changed = () => { setNow(offer.now); setHere(onHome()); }; return () => { offer.changed = () => {}; }; }, []);
  // Each offer is good for one question. The browser makes another one when it asks again.
  const install = async () => { const one = now!; await one.prompt().catch(() => {}); await one.userChoice; if (offer.now === one) offer.now = null; offer.changed(); };
  return <div className="set-part" role="group" aria-label="Email as an app"><p className="set-title">Email as an app</p>{here ? <p className="quiet small-text">Email is an app on this device.</p>
    : <><p className="quiet small-text">With an icon and a window of its own. {!now && howTo()}</p>{now && <button type="button" className="btn secondary" onClick={() => void install()}>Install Email</button>}</>}</div>;
}

function Links() {
  const [asked, setAsked] = useState(false);
  if (!canOpen()) return null;
  return <div className="set-part" role="group" aria-label="Email addresses on other pages"><p className="set-title">Email addresses on other pages</p><p className="quiet small-text">When you press one, a new mail to it can open here. It is sent only when you send it.</p>
    <button type="button" className="btn secondary" onClick={() => { try { openHere(); setAsked(true); } catch { toast('Your browser did not take this.', { fix: 'Look in its settings for what opens email addresses.' }); } }}>Open them in Email</button>
    {asked && <p className="set-note" role="status">Your browser asks you once whether you agree. In its settings you can change that.</p>}</div>;
}

const START: Notices = { says: 'that', which: 'needs', quiet: null }, NIGHT = { from: '22:00', to: '07:00' };
const why = (may: Exclude<Can, 'yes'>): string => ({
  no: 'This browser cannot do that.', home: 'On an iPhone or iPad this works when Email is on the Home Screen. Open it from there.',
  // An app has no address to press beside.
  denied: onHome() ? 'Your device does not allow it. Change that in its settings, under notifications.' : 'Your browser does not allow it. Change that beside the address of this page.',
})[may];
const said = (hour: string) => clock(new Date(`2000-01-01T${hour}`).getTime());
/** What a device hears, in a few words. */
const heard = ({ says, which, quiet }: Notices) => `${says === 'who' ? 'Who and what about' : 'Only that there is mail'}, ${which === 'needs' ? 'when it needs you' : 'for everything in the inbox'}${quiet ? `, quiet from ${said(quiet.from)} to ${said(quiet.to)}` : ''}`;

function WhileClosed() {
  const [all, setAll] = useState<Device[] | null>(null), [may, setMay] = useState(can), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<Trouble | null>(null), top = useRef<HTMLParagraphElement>(null);
  const up = useMail((m) => m.line.up);
  useEffect(() => { let mine = true; mail.call('devices').then(({ devices }) => { if (mine) setAll((now) => now ?? devices); }, () => { /* without a line nothing can be changed here, and the first press says so */ }); return () => { mine = false; }; }, [up]);
  // Until the server has answered it is as this device remembers it.
  const known = kept.get(), here = all?.find((one) => one.here), on = all ? here !== undefined : kept.on(), is: Notices = here ?? known ?? START;
  const put = (one: Device) => setAll((now) => [...(now ?? []).filter((it) => it.id !== one.id), one].sort((a, b) => a.madeAt - b.madeAt));
  /** One thing after the other, and what goes wrong is said here. False when something did. */
  const run = async (work: () => Promise<void>) => { setBusy(true); setWrong(null); try { await work(); return true; } catch (error) { if (!(error instanceof Trouble)) throw error; setWrong(error); return false; } finally { setBusy(false); } };
  /** This device as the server has it. Settings that were opened without a line ask for it when something is pressed. */
  const its = async () => { if (all) return here; const { devices } = await mail.call('devices'); setAll(devices); return devices.find((one) => one.here); };
  const start = () => run(async () => { const says = await askToNotify(); setMay(can()); if (says === 'granted') put(await switchOn(START)); });
  const end = (which?: Device) => run(async () => { const one = which ?? await its(); if (one) { await mail.call('dropDevice', { at: { id: one.id } }); setAll((now) => now?.filter((it) => it.id !== one.id) ?? null); } if (!one || one.here) { await forget(); await takeAway(); } });
  const change = (what: Partial<Notices>) => run(async () => { const at = await its(); if (!at) return; const one = await mail.call('changeDevice', { at: { id: at.id }, in: what }), was = kept.get(); put(one); if (was) kept.set({ ...was, says: one.says, which: one.which, quiet: one.quiet }); });
  const offered = on || may === 'yes';
  return <div className="set-part">
    {offered ? <Choice legend="Tell me also while Email is closed" value={on ? 'on' : 'off'} options={[['off', 'No'], ['on', 'Yes']]} onChange={(next) => { if (busy) return; if (next === 'on') void start(); else void end(); }} />
      : <div role="group" aria-label="Tell me also while Email is closed"><p className="set-title">Tell me also while Email is closed</p><p className="quiet small-text">{why(may as Exclude<Can, 'yes'>)}</p></div>}
    {busy && !on && <p className="set-note" role="status">Asking your browser</p>}
    {wrong && <p className="wrong" role="alert">{wrong.text} {whatToDo(wrong.fix)}</p>}
    {on && <><Choice legend="What it says" note="It can stand on a locked screen." value={is.says} options={[['that', 'Only that there is mail'], ['who', 'Who and what about']]} onChange={(says) => void change({ says })} />
      <Choice legend="Which mail" note="A thread that comes back by itself is told too: a snooze that is over, or no answer." value={is.which} options={[['needs', 'What needs me'], ['all', 'All in the inbox']]} onChange={(which) => void change({ which })} />
      <Choice legend="Quiet hours" note="Mail that comes meanwhile is told in one notice afterwards." value={is.quiet ? 'on' : 'off'} options={[['off', 'None'], ['on', 'Every day']]} onChange={(next) => void change({ quiet: next === 'on' ? { ...NIGHT, zone: Intl.DateTimeFormat().resolvedOptions().timeZone } : null })} />
      {is.quiet && <Hours key={`${is.quiet.from} ${is.quiet.to}`} from={is.quiet.from} to={is.quiet.to} onChange={(hours) => void change({ quiet: { ...hours, zone: Intl.DateTimeFormat().resolvedOptions().timeZone } })} />}</>}
    {all && all.length > 0 && <div role="group" aria-label="Devices that hear of new mail"><p className="set-label set-devices" ref={top} tabIndex={-1}>Devices that hear of new mail</p><ul className="set-addresses">{all.map((one) => <li key={one.id}><span className="grow">{one.name}{one.here && <span className="quiet"> This device</span>}<span className="quiet small-text set-heard">{heard(one)}</span></span>
      <button type="button" className="btn ghost small" aria-label={`End it on ${one.name}`} onClick={() => void end(one).then((done) => { if (!done) return; top.current?.focus(); toast(`${one.name} hears of new mail no more.`, { ms: 4000 }); })}>End</button></li>)}</ul></div>}
  </div>;
}
/** A time counts when the person leaves the field, not while they type it. */
function Hours({ from, to, onChange }: { from: string; to: string; onChange: (hours: { from: string; to: string }) => void }) {
  const [now, setNow] = useState({ from, to }), id = useId(), done = () => { if (/\d/.test(now.from) && /\d/.test(now.to) && now.from !== now.to && (now.from !== from || now.to !== to)) onChange(now); };
  const field = (which: 'from' | 'to', label: string) => <label htmlFor={`${id}-${which}`}>{label}<input id={`${id}-${which}`} className="input" type="time" required value={now[which]} onChange={(event) => { const { value } = event.target; setNow((was) => ({ ...was, [which]: value })); }} onBlur={done} onKeyDown={(event) => { if (event.key === 'Enter') done(); }} /></label>;
  return <div className="set-hours" role="group" aria-label="Quiet hours, from and to">{field('from', 'From')}{field('to', 'To')}{now.from === now.to && now.from !== '' && <p className="wrong" role="alert">Choose two different times.</p>}</div>;
}
