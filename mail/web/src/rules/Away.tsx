/** Out of office: the one window for the automatic reply, and its place in the settings. The provider answers, and what is set there is what stands here. */
import '../styles/later.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { Away, Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Out } from '../data/routes.ts';
import { asks, closeOverlay, framed, get, mail, set, useMail, type Overlay } from '../lib/store.ts';
import { toField, whenIn } from '../lib/time.ts';
import { at, dayWhole, fromField, working } from '../lib/dates.ts';
import { Choice } from '../setup/Choice.tsx';
import { goThere } from '../setup/going.ts';
import { cameLike, useCame } from '../setup/forms.ts';
import { closeWindow, differs, fields, goFor, useSaving, useTyped } from '../setup/unsaved.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { isOn, off, say, unsaid, until, useClock, write } from './AwayLine.tsx';
import { back, why } from './do.ts';

type Answers = Out<'away'>;
const BOXES: Mailbox[] = [];
const managed = (all: Mailbox[]) => all.filter((one) => one.may === 'manage');
/** In the settings, for each mailbox that the person manages. */
export function AwaySet() {
  const boxes = managed(useMail((m) => m.me?.mailboxes) ?? BOXES), now = useClock(boxes.flatMap((one) => [one.away?.from, one.away?.until]));
  if (!boxes.length) return null;
  return <section aria-labelledby="set-away"><h2 id="set-away">Out of office</h2><p className="quiet small-text">An automatic reply while you are away. Your mail provider sends it, so it also works when this server is off.</p>
    <ul className="away-boxes">{boxes.map((box) => { const { away } = box, over = !away || (away.until !== null && away.until <= now), says = over ? (box.kind === 'imap' ? 'Set at your mail provider' : 'Off') : isOn(box, now) ? `On, ${until(away)}` : `Begins ${whenIn(away.from!)}, ${until(away)}`; return <li key={box.id}><span className="grow">{boxes.length > 1 && <strong className="ellipsis">{box.name}</strong>}<span className="quiet">{says}</span></span><button type="button" className="btn secondary small" aria-label={`${over ? 'Set' : 'Change'} the automatic reply of ${box.name}`} onClick={() => set({ overlay: { kind: 'away', box: box.id } })}>{over ? 'Set' : 'Change'}</button></li>; })}</ul></section>;
}

export function AwayWindow({ overlay }: { overlay: Extract<Overlay, { kind: 'away' }> }) {
  const boxes = managed(useMail((m) => m.me?.mailboxes) ?? BOXES), [id, setId] = useState(() => (boxes.find((one) => one.id === (cameLike('away ')[0]?.slice(5) ?? overlay.box ?? get().box)) ?? boxes[0])?.id), [answers, setAnswers] = useState<{ of: string; is: Answers } | null>(null), [wrong, setWrong] = useState(''), box = boxes.find((one) => one.id === id), its = answers?.of === id ? answers!.is : null, /** Something was typed for this mailbox. */ typed = useRef(false);
  const leave = () => asks(typed.current, () => closeWindow(overlay)) || closeWindow(overlay);
  useEffect(() => {
    if (!id) return;
    const stop = new AbortController();
    setWrong('');
    mail.call('away', { at: { id }, signal: stop.signal }).then((is) => { if (!stop.signal.aborted) setAnswers({ of: id, is }); }, (error: unknown) => { if (!stop.signal.aborted) setWrong(why(error)); });
    return () => stop.abort();
  }, [id]);
  return <Dialog title="Out of office" onClose={leave} width={480} first=".btn"><div className="away">
    {boxes.length > 1 && <div className="card-form away-box"><label>Mailbox<select className="input" value={id} onChange={({ target: { value } }) => asks(typed.current, () => setId(value)) || setId(value)}>{boxes.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label></div>}
    {box && its?.at === 'here' ? <Form key={id} box={box} answers={its} kept={overlay.box === id ? overlay.kept ?? null : null} typed={typed} leave={leave} close={() => closeWindow(overlay)} /> : <div className="card-form">
      {its ? <p>The automatic reply of {box!.name} is set at {its.provider || 'your mail provider'}, and not here.</p> : wrong ? <p role="alert">{wrong}</p> : <p className="quiet" role="status">{box ? 'Asking your mail provider' : 'Whoever manages a mailbox sets its automatic reply.'}</p>}
      <div className="card-foot"><button type="button" className="btn ghost" onClick={closeOverlay}>Close</button>{its?.url && <a className="btn primary" href={its.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" />Show me where</a>}</div></div>}</div></Dialog>;
}

/** Words to begin with. Whoever is away until the evening of a Friday is back on Monday. */
const firstWords = (until: number | null) => (until === null ? 'I am away and answer when I am back.' : `I am away until ${dayWhole(working(new Date(until).getHours() < 12 ? until : until + 43_200_000))}, and answer then.`);
const WHO: [Away['who'], string][] = [['everybody', 'Everybody'], ['known', 'Only people I know'], ['team', 'Only my company']];
/** `kept`: what somebody has typed here before their provider allowed it. It lies over what the provider has, which nobody could know until then. */
function Form({ box, answers, kept, typed: says, leave, close }: { box: Mailbox; answers: Answers; kept: Partial<Away> | null; typed: { current: boolean }; leave: () => void; close: () => void }) {
  // Who has set it elsewhere can have words for the others alone. That stays allowed.
  const as = `away ${box.id}`, came = useCame<{ own: Partial<Away> }>(as), was = answers.away, onlyOthers = answers.two && was !== null && !was.text.trim() && Boolean(was.outside?.trim()), over = !was?.on || (was.until !== null && was.until <= Date.now());
  // What was set there last time and is over gives its words, and not its days.
  const [first] = useState<Away>(() => ({ ...(was ?? { text: '', outside: null, who: 'everybody' as const }), on: !over, ...(over ? { from: fromField(toField(Date.now())), until: working(at(7, 9)) } : { from: was!.from, until: was!.until }) })), [own, setOwn] = useState(came?.own ?? kept ?? {}), it: Away = { ...first, ...own }, form = useRef<HTMLFormElement>(null), { busy, setBusy, here } = useSaving(form), [wrong, setWrong] = useState(''), [needs, setNeeds] = useState(answers.needs), words = useRef<HTMLTextAreaElement>(null);
  const change = (more: Partial<Away>) => { setOwn((old) => ({ ...old, ...more })); setWrong(''); }, field = (time: number | null) => (time === null ? '' : toField(time)), typed = (text: string) => (text ? fromField(text) : null);
  const run = async (what: () => Promise<unknown>) => { setBusy(true); setWrong(''); try { const stays = await what() === false; if (!here.current) return; if (stays) setBusy(false); else close(); } catch (error) { setBusy(false); if (error instanceof Trouble && error.code === 'needs-away') setNeeds(true); else setWrong(why(error)); } };
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!it.text.trim() && !(onlyOthers && it.outside?.trim())) { setWrong('Write some words first.'); words.current!.focus(); return; }
    void run(async () => { unsaid(); const { away } = await write(box.id, { ...it, on: true }); say(over ? `${box.name} answers by itself${away!.from !== null && away!.from > Date.now() ? ` from ${whenIn(away!.from)}` : ''} ${until(away!)}.` : 'The automatic reply is changed.', back(() => write(box.id, was && !over ? was : { ...away!, on: false }))); });
  };
  const allow = () => void run(async () => {
    const url = await goThere(box.kind === 'graph' ? 'microsoft' : 'google', answers.provider, box.id, '', AbortSignal.timeout(30_000), { box: box.id, kept: own });
    // They have closed it meanwhile.
    if (!here.current) return true;
    if (framed) window.open(url, '_blank', 'noopener'); else { await goFor(url, changed ? as : null); return false; }
    // They have stayed after all, and so does what they typed.
    return true;
  });
  const name = answers.provider;
  const changed = differs(own, first);
  useTyped(changed, as, () => ({ own }), box.id);
  useEffect(() => { says.current = changed; return () => { says.current = false; }; }, [says, changed]);
  // The words are what one is here for. Whoever is at another field already stays there.
  useLayoutEffect(() => { if (!document.activeElement?.matches('.dialog select, .dialog input')) words.current!.focus(); }, []);
  return <form ref={form} data-form={as} className="card-form" onSubmit={save} noValidate>
    <div {...fields(busy)}><div className="away-days"><label>From<input type="datetime-local" className="input" value={field(it.from)} aria-describedby="away-empty" onChange={(event) => change({ from: typed(event.target.value) })} /></label><label>Until<input type="datetime-local" className="input" value={field(it.until)} aria-describedby="away-empty" onChange={(event) => change({ until: typed(event.target.value) })} /></label></div>
    <p id="away-empty" className="quiet small-text away-empty">{[it.from === null && over && 'It begins at once.', it.until === null && 'It goes on until you switch it off.'].filter(Boolean).join(' ')}</p>
    <label>{answers.two ? 'To people in your company' : 'Your words'}<textarea ref={words} className="input" rows={answers.two ? 4 : 6} value={it.text} maxLength={20_000} placeholder={onlyOthers ? 'Empty: there are no words for them' : firstWords(it.until)} onChange={(event) => change({ text: event.target.value })} /></label>
    {answers.two && <label>To everybody else<textarea className="input" rows={4} value={it.outside ?? ''} maxLength={20_000} placeholder={it.outside === '' ? 'Empty: there are no words for them' : 'Empty: the same words'} onChange={(event) => change({ outside: event.target.value || null })} /></label>}
    <Choice legend="Who gets it" {...(it.who === 'known' ? { note: `Those are the people in your contacts at ${name}.` } : {})} value={it.who} options={WHO.filter(([one]) => one !== 'team' || was?.who === 'team')} onChange={(who) => change({ who })} /></div>
    {needs ? <div className="notice" data-tone="progress" role="alert"><p>{name} has to allow this first. You come back here, and what you wrote stays.</p><button type="button" className="btn primary small" disabled={busy} aria-busy={busy} onClick={allow}>Go to {name}</button></div> : wrong && <p className="wrong" role="alert">{wrong}</p>}
    <div className="card-foot">{!over && !needs && <button type="button" className="btn ghost rule-remove" disabled={busy} onClick={() => void run(() => off(box))}>Switch it off</button>}<button type="button" className="btn ghost" onClick={leave}>Cancel</button>{!needs && <button type="submit" className="btn primary" disabled={busy} aria-busy={busy}>{over ? 'Switch it on' : 'Save'}</button>}</div></form>;
}
