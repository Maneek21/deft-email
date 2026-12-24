/** What a message of ours is doing on its way out, in words, with the one thing a person can do about it. */
import { AlertCircle, Clock } from 'lucide-react';
import type { Outgoing, SendState } from '../../../shared/types.ts';
import { ask } from '../lib/actions.ts';
import { mail, toast } from '../lib/store.ts';
import { whenIn } from '../lib/time.ts';
import { many } from '../lib/text.ts';
import { openDraft } from '../write/index.tsx';

export const STATE: Record<SendState, { row: string; wrong?: boolean }> = {
  held: { row: 'Goes out in a moment' }, scheduled: { row: 'Goes out later' }, queued: { row: 'Waits to go out' }, sending: { row: 'Sending' }, accepted: { row: 'Sent' },
  partly: { row: 'Not sent to everyone', wrong: true }, refused: { row: 'Not sent', wrong: true }, unsure: { row: 'Nobody can say whether this was sent', wrong: true }, 'on-hold': { row: 'Not sent, it waits for you', wrong: true },
};
type Say = 'it-went' | 'send-again' | 'back-to-draft' | 'release';
async function settle(out: Outgoing, say: Say) {
  const done = await mail.later({ name: 'settle', at: { id: out.id }, in: { key: crypto.randomUUID(), say } }, out.thread);
  if (done && 'draft' in done) { mail.drafts.told(done.draft); openDraft(done.draft.id); }
}
async function takeBack(out: Outgoing) {
  const draft = await ask(mail.call('takeBack', { at: { id: out.id } }));
  if (draft) { mail.drafts.told(draft); mail.outgoing.delete(out.id); mail.changed(); openDraft(draft.id); toast('Not sent. It is in Drafts.'); }
}

export function Sending({ out }: { out: Outgoing }) {
  if (out.state === 'accepted') return out.copy === 'failed' ? <p className="delivery"><AlertCircle size={13} aria-hidden="true" />Sent. The copy for your Sent folder could not be saved.</p> : null;
  const button = (name: string, run: () => void, look = 'secondary') => <button key={name} type="button" className={`btn ${look} small`} onClick={run}>{name}</button>;
  if (['held', 'scheduled', 'queued', 'sending'].includes(out.state)) return <p className="delivery" role="status">{out.state === 'sending' ? <span className="ring" aria-hidden="true" /> : <Clock size={13} aria-hidden="true" />}{out.state === 'scheduled' ? `Goes out ${whenIn(out.goesAt)}` : STATE[out.state].row}{(out.state === 'held' || out.state === 'scheduled') && button('Stop and edit', () => void takeBack(out), 'ghost')}</p>;
  const no = out.people.filter((one) => one.is === 'refused'), late = out.hold === 'late' || out.hold === 'newer-mail';
  const [title, text] = out.state === 'refused' ? ['Not sent.', out.text ?? 'The mail server did not take it.'] : out.state === 'partly' ? [`Not sent to ${no.length === 1 ? no[0]!.email : many(no.length, 'person', 'people')}.`, out.text ?? no.find((one) => one.text)?.text ?? 'Everyone else has it.']
    : out.state === 'unsure' ? ['Nobody can say whether this was sent.', out.text ?? 'The line was cut while it went out. Look in Sent, or ask the person.'] : ['Not sent yet.', out.text ?? (out.hold === 'restored' ? 'Email was brought back from a backup, so this may have gone out already.' : 'It waits for your word.')];
  const doing = out.state === 'refused' ? [button('Edit', () => void takeBack(out), 'primary')] : out.state === 'partly' ? [button('Send to them again', () => void settle(out, 'send-again'), 'primary'), button('Leave it', () => void settle(out, 'it-went'), 'ghost')]
    : late ? [button('Send it now', () => void settle(out, 'release'), 'primary'), button('Edit', () => void settle(out, 'back-to-draft'))] : [button('It was sent', () => void settle(out, 'it-went'), 'primary'), button('Back to a draft', () => void settle(out, 'back-to-draft'))];
  return <div className="notice failed" data-tone="blocked" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>{title}</strong> {text} {out.fix}</p><span className="notice-do">{doing}</span></div>;
}
