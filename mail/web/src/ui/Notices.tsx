/** The lines over the list. They come when there is something to say. */
import { AlertCircle, WifiOff } from 'lucide-react';
import { AwayLine } from '../rules/AwayLine.tsx';
import { asks, get, noLine, set, useApp, useMail, whenBack } from '../lib/store.ts';
import { when } from '../lib/time.ts';
import { inView } from './List.tsx';

/** It takes the place of the settings, beside which these lines can stand. */
const signIn = (id: string) => asks(get().typed, () => set({ setup: { reconnect: id } })) || set({ setup: { reconnect: id } });
/** What is wrong, in one sentence, and the one thing to do about it. */
export function Notices() {
  const line = useMail((m) => m.line), box = useApp((s) => s.box), boxes = useMail((m) => m.me?.mailboxes), news = useApp((s) => s.news), old = useMail((m) => m.tooOld), waiting = useMail((m) => m.waiting.length);
  const mine = inView(boxes, box);
  return <>
    {news && <div className="notice" data-tone="review" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{news.title}</strong> {news.text}</p><button type="button" className="btn ghost small" onClick={() => set({ news: null })}>Got it</button></div>}
    {!line.up && <div className="notice" data-tone="neutral"><WifiOff size={16} strokeWidth={1.5} aria-hidden="true" />{old ? <p><strong>You were not here for 30 days.</strong> Your mail shows again when Email can be reached.</p> : <p><strong>{noLine()}.</strong> You can read, write and sort. {waiting ? `${waiting} ${waiting === 1 ? 'change goes' : 'changes go'} out` : 'Everything goes out'} {line.why === 'server' ? 'when it answers again' : whenBack()}.</p>}</div>}
    {mine.some((one) => one.away) && <AwayLine boxes={mine} />}
    {line.up && mine.map(({ id, name, cannotSend, may, health }) => cannotSend && health.state !== 'signed-out' ? <div key={`${id} sending`} className="notice" data-tone="review" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>Sending from {name} does not work.</strong> {cannotSend.text} New mail still comes in.</p>{may === 'manage' ? <button type="button" className="btn secondary small" onClick={() => signIn(id)}>Sign in again</button> : null}</div> : null)}
    {line.up && mine.map(({ id, name, may, health }) => health.state === 'signed-out' ? <div key={id} className="notice" data-tone="review" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{name} is signed out.</strong> No new mail there since {when(health.since)}. {health.text}{may === 'manage' ? '' : ' The person who looks after it must sign in again.'}</p>{may === 'manage' && <button type="button" className="btn secondary small" onClick={() => signIn(id)}>Sign in again</button>}</div>
      : health.state === 'trouble' ? <div key={id} className="notice" data-tone="review"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{name}: {health.text}</strong> {health.fix}</p></div>
        : health.state === 'filling' ? <div key={id} className="notice column" data-tone="neutral"><p><strong>{health.done.toLocaleString('en-US')}{health.total ? ` of about ${health.total.toLocaleString('en-US')}` : ''}</strong> messages. Newest first, so you can start now.</p>{health.total !== null && <div className="progress" role="progressbar" aria-label={`Mail brought in for ${name}`} aria-valuemin={0} aria-valuemax={health.total} aria-valuenow={health.done}><span style={{ transform: `scaleX(${health.done / health.total})` }} /></div>}</div> : null)}
  </>;
}
