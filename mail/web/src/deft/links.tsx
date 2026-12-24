/** What came out of a thread, and how it stands in Deft. */
import { useEffect } from 'react';
import { BookOpen, CalendarDays, FileText, Lock, SquareCheck } from 'lucide-react';
import type { DeftLink } from '../../../shared/types.ts';
import type { Mail } from '../data/mail.ts';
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
const KIND = { makeTask: 'task', makePage: 'page', makeEvent: 'event', keepFile: 'file' } as const;
type Name = keyof typeof KIND;
/** Clocks differ a little between this device and the server. */
const CLOCKS = 60_000;
/** The names of what is on its way to Deft. The stream can bring a thing before the answer to the press is here: then it waits no more. */
function waiting(m: Mail, id: string, name: Name): string[] {
  const there = (m.links.get(id) ?? []).filter((one) => one.kind === KIND[name]);
  return m.waitingFor(id, name).flatMap(({ at, what }) => {
    if (what.is !== 'ask') return [];
    const title = 'title' in what.ask.in ? what.ask.in.title : nameOfFile(m, id, what.ask.in);
    return there.some((one) => one.title === title && one.at >= at - CLOCKS) ? [] : [title];
  });
}
const nameOfFile = (m: Mail, id: string, asked: object) => { const { message, file } = asked as { message?: string; file?: string }; return m.threads.get(id)?.messages.find((one) => one.id === message)?.files.find((one) => one.id === file)?.name ?? 'File'; };
export const useWaiting = (id: string, name: Name) => useMail((m) => waiting(m, id, name).join('\u0000')).split('\u0000').filter(Boolean);
/** The same for the notes of this person. */
export const waitingNotes = (m: Mail, id: string) => m.waitingFor(id, 'addNote').flatMap(({ at, what }) => (what.is === 'ask' && what.ask.name === 'addNote' ? [{ at, text: what.ask.in.text }] : [])).filter((one) => !(m.notes.get(id) ?? []).some((note) => note.who === m.me?.person.id && note.text === one.text && note.at >= one.at - CLOCKS)).map((one) => one.text);

/** Under the subject: each opens the thing itself. */
export function LinkChips({ id }: { id: string }) {
  const links = useMail((m) => m.links.get(id)), waits = useMail((m) => (Object.keys(KIND) as Name[]).some((name) => waiting(m, id, name).length > 0));
  useBeside(id);
  return <>
    {links?.map((one) => { const Icon = ICON[one.kind], inside = <><Icon size={12} aria-hidden="true" /><span className="ellipsis">{one.title}</span></>;
      return isGone(one) ? <span key={one.id} className="chip gone-chip" title={goneTip}>{inside}<span className="gone-word">{GONE}</span></span>
        : <a key={one.id} className="chip" href={one.url} {...linkTarget} title={`${one.status ? `${one.status}. ` : ''}Seen by: ${one.seenBy}`}>{inside}{one.seenBy === 'Only you' && <Lock size={11} role="img" aria-label="Only you see it" />}</a>; })}
    {waits && <span className="chip" role="status">Saving in Deft</span>}
  </>;
}
export const goneTip = 'It was deleted in Deft, or you may not see it there any more.';
