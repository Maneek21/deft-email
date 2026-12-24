/** What came out of a thread, and how it stands in Deft. */
import { useEffect } from 'react';
import { BookOpen, CalendarDays, FileText, Lock, SquareCheck } from 'lucide-react';
import type { DeftLink } from '../../../shared/types.ts';
import { framed, mail, useMail } from '../lib/store.ts';
import './deft.css';

/** The server's words for a thing that is not there any more (server/deft/rows.ts). */
export const GONE = 'Gone from Deft';
export const isGone = (one: DeftLink) => one.status === GONE;
export const isDone = (one: DeftLink) => /^(done|cancelled)$/i.test(one.status ?? '');
/** The day of a task has no hour. It is kept as noon in Greenwich, and is the same day here. */
export const localDay = (due: number) => { const d = new Date(due); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12).getTime(); };
export const linkTarget = framed ? { target: '_top' } : { target: '_blank', rel: 'noopener' };
const ICON = { task: SquareCheck, page: BookOpen, file: FileText, event: CalendarDays };

let last = { id: '', at: 0, session: '' };
/** Asks for everything beside a thread, once each time it is opened. The server then looks how things stand in Deft, and says so over the stream. */
export function useBeside(id: string): void {
  // Passing through with J does not ask for each one.
  useEffect(() => {
    const timer = setTimeout(() => { const session = mail.kept()?.session ?? ''; if (last.id === id && last.session === session && Date.now() - last.at < 1500) return; last = { id, at: Date.now(), session }; void mail.beside(id); }, mail.panels.has(id) ? 600 : 160);
    return () => clearTimeout(timer);
  }, [id]);
}
/** The names of what is on its way to Deft, one in each line. */
export const useWaiting = (id: string, name: 'makeTask' | 'makePage' | 'makeEvent' | 'keepFile') => useMail((m) => m.waitingFor(id, name).map((one) => (one.what.is === 'ask' && 'title' in one.what.ask.in ? one.what.ask.in.title : 'File')).join('\n')).split('\n').filter(Boolean);

/** Under the subject: each opens the thing itself. */
export function LinkChips({ id }: { id: string }) {
  const links = useMail((m) => m.links.get(id)), waits = useMail((m) => (['makeTask', 'makePage', 'makeEvent', 'keepFile'] as const).some((name) => m.waitingFor(id, name).length > 0));
  useBeside(id);
  return <>
    {links?.map((one) => { const Icon = ICON[one.kind], inside = <><Icon size={12} aria-hidden="true" /><span className="ellipsis">{one.title}</span></>;
      return isGone(one) ? <span key={one.id} className="chip gone-chip" title={goneTip}>{inside}<span className="gone-word">{GONE}</span></span>
        : <a key={one.id} className="chip" href={one.url} {...linkTarget} title={`${one.status ? `${one.status}. ` : ''}Seen by: ${one.seenBy}`}>{inside}{one.seenBy === 'Only you' && <Lock size={11} role="img" aria-label="Only you see it" />}</a>; })}
    {waits && <span className="chip" role="status">Saving in Deft</span>}
  </>;
}
export const goneTip = 'It was deleted in Deft, or you may not see it there any more.';
