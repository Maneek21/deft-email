/** What an agent asks about a draft: at the foot of the thread before the draft is open, and in the draft itself. Only the person sends. */
import { PenLine } from 'lucide-react';
import type { Draft } from '../../../shared/types.ts';
import { ask } from '../lib/deeds.ts';
import { get, mail, toast, useMail } from '../lib/store.ts';
import { closeWriting } from '../write/away.ts';
import { openDraft } from '../write/index.tsx';
import './agents.css';

/** "Not now": the question goes, and the draft stays. */
export async function notNow(draft: Draft): Promise<void> {
  const now = await ask(mail.call('notNow', { at: { id: draft.id } }));
  if (!now) return;
  mail.drafts.told(now);
  // Another draft can have been opened by the time the answer comes. That one stays.
  const { writing } = get();
  if (writing !== null && mail.drafts.all.get(writing)?.draft?.id === draft.id) closeWriting();
  toast('It is not sent. The draft stays.', { ms: 4000 });
}
export const NotNow = ({ draft }: { draft: Draft }) => <button type="button" className="btn ghost small" onClick={() => void notNow(draft)}>Not now</button>;

/** Under the mails of a thread. Null when no agent asks about the draft in it. */
export function Asks({ id }: { id: string }) {
  const draft = useMail((m) => m.drafts.ofThread(id)?.draft), asks = draft?.askedToSend;
  if (!draft || !asks) return null;
  return <div className="colleague asks" role="group" aria-label={`${asks.by} asks you`}><p className="grow"><strong>{asks.by} asks you to send an answer.</strong> {asks.note}</p><NotNow draft={draft} /><button type="button" className="btn primary" onClick={() => openDraft(draft.id)}><PenLine size={14} aria-hidden="true" />Read the draft</button></div>;
}
