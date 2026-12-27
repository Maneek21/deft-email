/** The bar at the foot of a phone while a thread is open. */
import { Archive, Clock, CornerUpLeft, EllipsisVertical, Inbox, SquareCheck } from 'lucide-react';
import { archive, archiveWord } from '../lib/actions.ts';
import { runCommand } from '../lib/commands.ts';
import { maySend, maySort, set, useApp, useMail } from '../lib/store.ts';
import { compose, openDraft } from '../write/index.tsx';
import { BarItem } from './App.tsx';

export function ThreadBar() {
  const current = useApp((s) => s.current), here = useMail((m) => Boolean(current && (m.book.row(current) || m.threads.has(current)))), may = useMail((m) => maySort(current, m)), draft = useMail((m) => (current ? m.drafts.ofThread(current)?.id : undefined)), word = useMail(() => (current && archiveWord([current]) !== 'Archive' ? 'To inbox' : 'Archive'));
  // A reply that waits to go out has its own two buttons above, as on a desk.
  const sends = useMail((m) => maySend(current, m) && !(draft && m.sending(draft)));
  // Nobody has it here, so there is nothing to do with it but to go back.
  if (!here) return null;
  const task = <BarItem icon={SquareCheck} label="Task" run={() => runCommand('task')} />, more = <BarItem icon={EllipsisVertical} label="More" run={() => set({ overlay: { kind: 'more', ids: [current!] } })} />;
  if (!may) return <nav className="bottom" aria-label="This thread">{task}{more}</nav>;
  return <nav className="bottom" aria-label="This thread"><BarItem icon={word === 'Archive' ? Archive : Inbox} label={word} run={() => archive()} /><BarItem icon={Clock} label="Snooze" run={() => runCommand('snooze')} />{sends && <button type="button" className="bottom-main" onClick={() => (draft ? openDraft(draft) : compose('reply'))}><CornerUpLeft size={20} strokeWidth={1.7} aria-hidden="true" /><span>{draft ? 'Go on' : 'Reply'}</span></button>}{task}{more}</nav>;
}
