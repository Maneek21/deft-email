/** What a message of ours is doing on its way out, in words, with the one thing a person can do about it. */
import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, CircleHelp, Clock, X } from 'lucide-react';
import type { Outgoing } from '../../../shared/types.ts';
import { mail, set, toast, useMail } from '../lib/store.ts';
import { whenIn } from '../lib/time.ts';
import { STATE } from '../lib/sending.ts';
import { many } from '../lib/text.ts';
import { backWith, changeTime, sayOut, sendNow, takeBack } from '../write/going.ts';
import { openDraft } from '../write/index.tsx';

type Say = 'it-went' | 'send-again' | 'back-to-draft' | 'release';
async function settle(out: Outgoing, say: Say) {
  const done = await mail.later({ name: 'settle', at: { id: out.id }, in: { key: crypto.randomUUID(), say } }, out.thread);
  if (!done) return;
  if ('draft' in done) { const { draft, writer } = done; mail.outgoing.delete(out.id); if (draft) mail.drafts.told(draft); mail.changed(); if (writer) toast(backWith(writer), { ms: 6000 }); if (draft) openDraft(mail.drafts.list().find((one) => one.draft?.id === draft.id)!.id); return; }
  // What the person settled asks nothing any more. A new try has an id of its own.
  if (done.outgoing.id !== out.id) mail.outgoing.set(out.id, { ...out, closed: true });
  if (say !== 'it-went') sayOut(done.outgoing);
  mail.changed();
}

const HOW = { waiting: 'No answer yet', accepted: 'Has it', refused: 'Did not get it', unsure: 'Not known' };
/** One line for each person, when their answers are not the same. */
function People({ out }: { out: Outgoing }) {
  const name = (email: string) => out.to.find((one) => one.email.toLowerCase() === email.toLowerCase())?.name;
  return <ul className="answers" aria-label="Who got it">{[...out.people].sort((a, b) => Number(a.is === 'accepted') - Number(b.is === 'accepted')).map((one) => <li key={one.email} data-is={one.is}>{one.is === 'accepted' ? <Check size={13} aria-hidden="true" /> : one.is === 'refused' ? <X size={13} aria-hidden="true" /> : <CircleHelp size={13} aria-hidden="true" />}<span className="grow"><strong>{name(one.email) || one.email}</strong>{name(one.email) && <span className="quiet"> {one.email}</span>}{one.text && one.is !== 'accepted' && <span className="answer-why">{one.text}</span>}</span><span className="answer-is">{HOW[one.is]}</span></li>)}</ul>;
}

/**
 * Each state with the words and the buttons the contract allows. What may have gone is never offered to be sent again here: the person says that it went, or takes it back as a draft that warns.
 */
export function Sending({ out }: { out: Outgoing }) {
  // One press at a time: until there is an answer the buttons show that they were pressed. It ends with what the press has changed, or when nothing came of it.
  const [held, setPressed] = useState<string | null>(null), here = useRef(true), busy = useRef<object | null>(null), waits = useMail((m) => m.waiting.some(({ what }) => what.is === 'ask' && what.ask.name === 'settle' && what.ask.at.id === out.id)), pressed = held ?? (waits ? '' : null);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => { busy.current = null; setPressed(null); }, [out.id, out.state]);
  // Two presses can come before the buttons are drawn anew.
  const press = (name: string, run: () => Promise<unknown>) => () => { if (pressed !== null || busy.current) return; const mine = busy.current = {}; setPressed(name); void run().finally(() => { if (busy.current !== mine) return; busy.current = null; if (here.current) setPressed(null); }); };
  const later = useRef<HTMLButtonElement>(null), mine = out.kind === 'mail';
  // Whoever was tried once more is in a mail of their own by now, which says how it stands with them.
  const missed = useMail((m) => { const more = (out.thread ? m.threads.get(out.thread)?.messages ?? [] : []).flatMap(({ outgoing: one }) => (one && one.id !== out.id && one.subject === out.subject && one.goesAt > out.goesAt ? one.people.map((who) => who.email) : [])); return out.people.flatMap((one) => (one.is === 'refused' && !more.includes(one.email) ? [one.email] : [])).join(', '); });
  // The person has said the last word on it. Who did not get it can still be seen, and nothing is asked.
  if (out.closed) return out.state === 'partly' && missed ? <p className="delivery"><AlertCircle size={13} aria-hidden="true" />{many(missed.split(', ').length, 'person', 'people')} did not get it: {missed}.</p> : null;
  if (out.state === 'accepted') return out.copy === 'failed' ? <p className="delivery"><AlertCircle size={13} aria-hidden="true" />Sent. It could not be copied to your Sent folder.</p> : null;
  const button = (name: string, run: () => Promise<unknown>, look = 'secondary') => <button key={name} type="button" className={`btn ${look} small`} disabled={pressed !== null} aria-busy={pressed === name || undefined} onClick={press(name, run)}>{name}</button>;
  if (['held', 'scheduled', 'queued', 'sending'].includes(out.state)) return <p className="delivery" role="status">{out.state === 'sending' ? <span className="ring" aria-hidden="true" /> : <Clock size={13} aria-hidden="true" />}<span>{out.state === 'scheduled' ? `Goes out ${whenIn(out.goesAt)}${out.archive ? ', and this thread is archived' : ''}` : STATE[out.state].row}</span>
    {out.state !== 'sending' && button(mine ? 'Stop and edit' : 'Stop', () => takeBack(out), 'ghost')}
    {out.state === 'scheduled' && mine && <button ref={later} type="button" className="btn ghost small" disabled={pressed !== null} aria-haspopup="dialog" onClick={() => set({ overlay: { kind: 'later', title: 'Change the time', verb: 'Change', anchor: later.current!.getBoundingClientRect(), run: (at) => press('time', () => changeTime(out, at))() } })}>Change the time</button>}{out.state === 'scheduled' && mine && button('Send now', () => sendNow(out), 'ghost')}</p>;
  const no = out.people.filter((one) => one.is === 'refused'), late = out.hold === 'late' || out.hold === 'newer-mail', unknown = out.people.some((one) => one.is === 'unsure');
  const [title, text] = out.state === 'refused' ? ['Not sent.', out.text ?? 'The mail server did not take it.'] : out.state === 'partly' ? [no.length === 1 ? `${no[0]!.email} did not get it.` : no.length ? `${many(no.length, 'person', 'people')} did not get it.` : 'Not everyone got it.', out.text ?? (unknown ? 'For the others nobody can say.' : 'Everyone else has it.')]
    : out.state === 'unsure' ? ['Nobody can say whether this was sent.', out.text ?? 'The connection broke while it went out. Look in Sent, or ask the person.'] : ['Not sent yet.', out.text ?? (out.hold === 'restored' ? 'Email was brought back from a backup, so this may have gone out already.' : 'It waits for you.')];
  const back = mine ? 'Back to a draft' : 'It was not sent';
  const doing = out.state === 'refused' ? [button(mine ? 'Edit' : 'Leave it', () => takeBack(out))] : out.state === 'partly' ? [...(out.hold === 'restored' ? [button(back, () => settle(out, 'back-to-draft'))] : no.length ? [button(no.length === 1 ? 'Send to them again' : `Send to these ${no.length} again`, () => settle(out, 'send-again'))] : []), button('Leave it', () => settle(out, 'it-went'), 'ghost')]
    : late ? [button('Send it now', () => settle(out, 'release')), button(mine ? 'Edit' : 'Do not send it', () => settle(out, 'back-to-draft'))] : [button('It was sent', () => settle(out, 'it-went')), button(back, () => settle(out, 'back-to-draft'))];
  return <div className="notice failed" data-tone="blocked" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{title}</strong> {text} {out.fix}</p>{(out.state === 'partly' || (out.people.length > 1 && out.people.some((one) => one.text))) && <People out={out} />}<span className="notice-do">{doing}</span></div>;
}
