/** What a message of ours is doing on its way out, in words, with the one thing a person can do about it. */
import { useRef } from 'react';
import { AlertCircle, Check, CircleHelp, Clock, X } from 'lucide-react';
import type { Outgoing, SendState } from '../../../shared/types.ts';
import { mail, set } from '../lib/store.ts';
import { whenIn } from '../lib/time.ts';
import { many } from '../lib/text.ts';
import { changeTime, openDraft, sayOut, takeBack } from '../write/index.tsx';

export const STATE: Record<SendState, { row: string; wrong?: boolean }> = {
  held: { row: 'Goes out in a moment' }, scheduled: { row: 'Goes out later' }, queued: { row: 'Waits to go out' }, sending: { row: 'Sending' }, accepted: { row: 'Sent' },
  partly: { row: 'Not sent to everyone', wrong: true }, refused: { row: 'Not sent', wrong: true }, unsure: { row: 'Nobody can say whether this was sent', wrong: true }, 'on-hold': { row: 'Not sent, it waits for you', wrong: true },
};
type Say = 'it-went' | 'send-again' | 'back-to-draft' | 'release';
async function settle(out: Outgoing, say: Say) {
  const done = await mail.later({ name: 'settle', at: { id: out.id }, in: { key: crypto.randomUUID(), say } }, out.thread);
  if (!done) return;
  if ('draft' in done) { const { draft } = done; mail.outgoing.delete(out.id); if (draft) mail.drafts.told(draft); mail.changed(); if (draft) openDraft(mail.drafts.list().find((one) => one.draft?.id === draft.id)!.id); return; }
  // What the person settled asks nothing any more. A new try has an id of its own.
  if (done.outgoing.id !== out.id) mail.outgoing.set(out.id, { ...out, closed: true });
  mail.outgoing.set(done.outgoing.id, done.outgoing);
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
  const later = useRef<HTMLButtonElement>(null), mine = out.kind === 'mail', missed = out.people.filter((one) => one.is === 'refused').length;
  // The person has said the last word on it. Who did not get it can still be seen, and nothing is asked.
  if (out.closed) return out.state === 'partly' && missed > 0 ? <p className="delivery"><AlertCircle size={13} aria-hidden="true" />{many(missed, 'person', 'people')} did not get it: {out.people.filter((one) => one.is === 'refused').map((one) => one.email).join(', ')}.</p> : null;
  if (out.state === 'accepted') return out.copy === 'failed' ? <p className="delivery"><AlertCircle size={13} aria-hidden="true" />Sent. The copy for your Sent folder could not be saved.</p> : null;
  const button = (name: string, run: () => void, look = 'secondary') => <button key={name} type="button" className={`btn ${look} small`} onClick={run}>{name}</button>;
  if (['held', 'scheduled', 'queued', 'sending'].includes(out.state)) return <p className="delivery" role="status">{out.state === 'sending' ? <span className="ring" aria-hidden="true" /> : <Clock size={13} aria-hidden="true" />}{out.state === 'scheduled' ? `Goes out ${whenIn(out.goesAt)}` : STATE[out.state].row}
    {out.state !== 'sending' && button(mine ? 'Stop and edit' : 'Stop', () => void takeBack(out), 'ghost')}
    {out.state === 'scheduled' && mine && <button ref={later} type="button" className="btn ghost small" aria-haspopup="dialog" onClick={() => set({ overlay: { kind: 'later', title: 'Change the time', verb: 'Change', anchor: later.current!.getBoundingClientRect(), run: (at) => void changeTime(out, at) } })}>Change the time</button>}</p>;
  const no = out.people.filter((one) => one.is === 'refused'), late = out.hold === 'late' || out.hold === 'newer-mail', unknown = out.people.some((one) => one.is === 'unsure');
  const [title, text] = out.state === 'refused' ? ['Not sent.', out.text ?? 'The mail server did not take it.'] : out.state === 'partly' ? [no.length === 1 ? `${no[0]!.email} did not get it.` : no.length ? `${many(no.length, 'person', 'people')} did not get it.` : 'Not everyone got it.', out.text ?? (unknown ? 'For the others nobody can say.' : 'Everyone else has it.')]
    : out.state === 'unsure' ? ['Nobody can say whether this was sent.', out.text ?? 'The line was cut while it went out. Look in Sent, or ask the person.'] : ['Not sent yet.', out.text ?? (out.hold === 'restored' ? 'Email was brought back from a backup, so this may have gone out already.' : 'It waits for your word.')];
  const back = mine ? 'Back to a draft' : 'It was not sent';
  const doing = out.state === 'refused' ? [button(mine ? 'Edit' : 'Leave it', () => void takeBack(out), 'primary')] : out.state === 'partly' ? [...(no.length ? [button(no.length === 1 ? 'Send to them again' : `Send to these ${no.length} again`, () => void settle(out, 'send-again'), 'primary')] : []), button('Leave it', () => void settle(out, 'it-went'), 'ghost')]
    : late ? [button('Send it now', () => void settle(out, 'release'), 'primary'), button(mine ? 'Edit' : 'Do not send it', () => void settle(out, 'back-to-draft'))] : [button('It was sent', () => void settle(out, 'it-went'), 'primary'), button(back, () => void settle(out, 'back-to-draft'))];
  return <div className="notice failed" data-tone="blocked" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{title}</strong> {text} {out.fix}</p>{(out.state === 'partly' || (out.people.length > 1 && out.people.some((one) => one.text))) && <People out={out} />}<span className="notice-do">{doing}</span></div>;
}
