/** In a thread: what a rule did with it, and the way back. */
import type { Thread } from '../../../shared/types.ts';
import { before } from '../data/rows.ts';
import { mail, maySort, set, toast, useMail } from '../lib/store.ts';
import { takerName } from '../team/give.ts';
import { ListFilter } from 'lucide-react';
import { didWhat } from './words.ts';

export function RuledLine({ thread }: { thread: Thread }) {
  const { id, mailbox, ruled } = thread, label = useMail((m) => m.book.labels.get(ruled?.did.label ?? '')), going = useMail((m) => m.waitingFor(id, 'putBack').length > 0), may = useMail((m) => maySort(id, m)), taker = useMail((m) => takerName(ruled?.did.give, m)), manages = useMail((m) => m.mailbox(mailbox)?.may === 'manage');
  if (!ruled || going) return null;
  const putBack = (event: React.MouseEvent) => {
    const action = crypto.randomUUID(), row = mail.book.row(id);
    // The line goes, and the keyboard stays with the mail.
    (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-thread-scroll]')?.focus({ preventScroll: true });
    if (row) mail.befores.set(action, { [id]: before(row) });
    void mail.later({ name: 'putBack', at: { id }, in: { id: action } }, id).then((done) => { if (done) toast(ruled.did.place === 'out' ? 'Back in the inbox. No rule takes it away again.' : 'Put back. No rule touches it again.', { acts: [action], undo: () => mail.takeBack(action) }); });
  };
  return <p className="ruled"><ListFilter size={13} strokeWidth={1.5} aria-hidden="true" /><span>{didWhat(ruled, label ?? null, thread.places.includes('inbox'), taker)}</span><span className="ruled-do">{may && <button type="button" className="text-link" onClick={putBack}>Put it back</button>}
    {manages && ruled.rules.length > 0 && <button type="button" className="text-link" onClick={() => set(ruled.rules.length === 1 ? { overlay: { kind: 'rule', box: mailbox, rule: ruled.rules[0]! } } : { setup: 'rules' })}>{ruled.rules.length === 1 ? 'Change the rule' : 'Change the rules'}</button>}</span></p>;
}
