/** What came out of a thread, how it stands in Deft, and what nobody can say is there. */
import { useEffect } from 'react';
import { BookOpen, CalendarDays, CircleHelp, FileText, Lock, SquareCheck } from 'lucide-react';
import type { DeftLink } from '../../../shared/types.ts';
import type { Became, Mail } from '../data/mail.ts';
import { makes, type Making, type Waiting } from '../data/waiting.ts';
import { openInDeft } from '../lib/actions.ts';
import { framed, mail, toast, useMail } from '../lib/store.ts';
import './deft.css';

export const GONE = 'Gone from Deft';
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
type Name = Making['name'];
const NAMES: Name[] = ['makeTask', 'makePage', 'keepFile', 'makeEvent'];
const nameOfFile = (m: Mail, id: string, { message, file }: { message: string; file: string }) => m.threads.get(id)?.messages.find((one) => one.id === message)?.files.find((one) => one.id === file)?.name ?? 'File';
const titleOf = (m: Mail, id: string, { name, in: wish }: Making) => (name === 'keepFile' ? nameOfFile(m, id, wish) : wish.title);
/** The names of what is on its way to Deft. The stream can bring a thing before the answer to the press is here: it has the same key, and then it waits no more. */
function waiting(m: Mail, id: string, name: Name): string[] {
  const there = new Set((m.links.get(id) ?? []).map((one) => one.key));
  return m.waitingFor(id, name).flatMap((one) => { const ask = makes(one)!; return there.has(ask.in.key) ? [] : [titleOf(m, id, ask)]; });
}
export const useWaiting = (id: string, name: Name) => useMail((m) => waiting(m, id, name).join('\u0000')).split('\u0000').filter(Boolean);
/** The same for the notes of this person. */
export const waitingNotes = (m: Mail, id: string) => m.waitingFor(id, 'addNote').flatMap(({ what }) => (what.is === 'ask' && what.ask.name === 'addNote' && !(m.notes.get(id) ?? []).some((note) => note.key === (what.ask.in as { key: string }).key) ? [what.ask.in.text] : []));

/** Under the subject: each opens the thing itself. */
export function LinkChips({ id }: { id: string }) {
  const links = useMail((m) => m.links.get(id)), waits = useMail((m) => NAMES.some((name) => waiting(m, id, name).length > 0)), unsure = useMail((m) => m.unsureFor(id).map((one) => one.n).join(' '));
  useBeside(id);
  return <>
    {links?.map((one) => { const Icon = ICON[one.kind], inside = <><Icon size={12} aria-hidden="true" /><span className="ellipsis">{one.title}</span></>;
      return one.gone ? <span key={one.id} className="chip gone-chip" title={goneTip}>{inside}<span className="gone-word">{GONE}</span></span>
        : <a key={one.id} className="chip" href={one.url} {...linkTarget} title={`${one.status ? `${one.status}. ` : ''}Seen by: ${one.seenBy}`}>{inside}{one.seenBy === 'Only you' && <Lock size={11} role="img" aria-label="Only you see it" />}</a>; })}
    {waits && <span className="chip" role="status">Saving in Deft</span>}
    {unsure && mail.unsureFor(id).map((one) => <Unsure key={one.n} id={id} one={one} />)}
  </>;
}
export const goneTip = 'It was deleted in Deft, or you may not see it there any more.';

const THERE = { makeTask: '/tasks', makePage: '/knowledge', keepFile: '/drive', makeEvent: '/calendar' };
const AGAIN = { makeTask: 'Try again', makePage: 'Try again', keepFile: 'Save it once more', makeEvent: 'Try again' };
/** Deft's answer was lost. The person looks there, or wants the same again: the server looks for it before it asks Deft. */
export function Unsure({ id, one }: { id: string; one: Waiting }) {
  const ask = makes(one)!, title = titleOf(mail, id, ask), there = new URL(THERE[ask.name], mail.me?.workspace.url ?? location.origin).href;
  return <div className="notice unsure" data-tone="review" role="alert"><CircleHelp size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>Nobody knows whether “{title}” was saved in Deft.</strong> {ask.name === 'keepFile' ? 'Look in your drive. If it is missing, save it once more.' : 'Look there, or try the same again. What is there already is not made twice.'}</p>
    <span className="unsure-do"><button type="button" className="btn ghost small" onClick={() => mail.settled(one)}>Leave it</button><button type="button" className="btn ghost small" onClick={() => openInDeft(there)}>Look in Deft</button><button type="button" className="btn secondary small" onClick={() => void became(mail.tryAgainFor(one), id, title, 'Saved in Deft.', 'Open')}>{AGAIN[ask.name]}</button></span></div>;
}

/** Says what became of something for Deft. `again` opens the card with everything that was typed, when it is certain that nothing was saved. */
export async function became(work: Promise<Became>, thread: string, title: string, done: string, open: string, again?: () => void): Promise<Became> {
  if (!mail.line.up) toast('You are offline. This goes to Deft when you are back.');
  const it = await work;
  if (mail.phase !== 'in') return it;
  if (it.is === 'made') toast(it.link.earlier ? `“${it.link.title}” was saved already, as you first wanted it.` : done, { ...(it.link.earlier ? { fix: `Who sees it: ${it.link.seenBy}.` } : {}), action: { label: open, run: () => openInDeft(it.link.url) } });
  // Why not was said already.
  if (it.is === 'not' && again) toast('It was not saved in Deft.', { action: { label: 'Open it again', run: again } });
  // Above the open mail it is said already, and it comes into view there.
  if (it.is === 'open' && mail.current === thread) setTimeout(() => [...document.querySelectorAll('.unsure')].at(-1)?.scrollIntoView({ block: 'center' }), 50);
  else if (it.is === 'open') toast(`Nobody knows whether “${title}” was saved in Deft.`, { fix: 'It stands above the mail, with what you can do.' });
  return it;
}
