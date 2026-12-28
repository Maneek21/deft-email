/** What came out of a thread, how it stands in Deft, and what nobody can say is there. */
import { useEffect } from 'react';
import { AlertCircle, BookOpen, CalendarDays, CircleHelp, FileText, Lock, SquareCheck } from 'lucide-react';
import type { DeftLink } from '../../../shared/types.ts';
import type { Became, Mail } from '../data/mail.ts';
import { makes, type Making, type Waiting } from '../data/waiting.ts';
import { around, type What } from '../data/frame.ts';
import { framed, mail, noLine, set, toast, useMail, whenBack, type Overlay } from '../lib/store.ts';
import { openFromFoot } from '../setup/unsaved.ts';
import { tryAgainFor, type Card } from './drafts.ts';
import './deft.css';

export const GONE = 'Gone from Deft';
export const isDone = (one: DeftLink) => /^(done|cancelled)$/i.test(one.status ?? '');
/** The day of a task has no hour. It is kept as noon in Greenwich, and is the same day here. */
export const localDay = (due: number) => { const d = new Date(due); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12).getTime(); };
/** In a frame Deft opens it around this page, by its kind and its id. Everywhere else it opens beside this page. */
export const openInDeft = (url: string, what: What, id?: string): void => { if (framed) around.frame?.say({ say: 'open', what, ...(id === undefined ? {} : { id }) }); else window.open(url, '_blank', 'noopener'); };
/** For a link to it. Pressed with a key that means a new tab, it opens in one everywhere. */
export const linkTo = (url: string, what: What, id?: string) => ({ href: url, target: '_blank', rel: 'noopener', ...(framed ? { onClick: (event: React.MouseEvent) => { if (event.ctrlKey || event.metaKey || event.shiftKey) return; event.preventDefault(); openInDeft(url, what, id); } } : {}) });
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
/** Under the subject: each opens the thing itself. */
export function LinkChips({ id }: { id: string }) {
  const links = useMail((m) => m.links.get(id)), waits = useMail((m) => NAMES.some((name) => waiting(m, id, name).length > 0)), unsure = useMail((m) => m.unsureFor(id).map((one) => `${one.n}${one.open?.no ? ' no' : ''} ${makes(one)?.in.key}`).join(' '));
  useBeside(id);
  return <>
    {links?.map((one) => { const Icon = ICON[one.kind], inside = <><Icon size={12} aria-hidden="true" /><span className="ellipsis">{one.title}</span></>;
      return one.gone ? <span key={one.id} className="chip gone-chip" title={goneTip}>{inside}<span className="gone-word">{GONE}</span></span>
        : <a key={one.id} className="chip" {...linkTo(one.url, one.kind, one.ref)} title={`${one.status ? `${one.status}. ` : ''}Seen by: ${one.seenBy}`}>{inside}{one.seenBy === 'Only you' && <Lock size={11} role="img" aria-label="Only you see it" />}</a>; })}
    {waits && <span className="chip" role="status"><span className="ring" aria-hidden="true" />Saving in Deft</span>}
    {unsure && mail.unsureFor(id).map((one) => <Unsure key={one.n} id={id} one={one} />)}
  </>;
}
export const goneTip = 'It was deleted in Deft, or you may not see it there any more.';

const THERE = { makeTask: ['/tasks', 'task'], makePage: ['/knowledge', 'page'], keepFile: ['/drive', 'drive'], makeEvent: ['/calendar', 'event'] } as const;
const KIND = { makeTask: 'task', makePage: 'save', makeEvent: 'event' } as const;
/** What the line above the mail is about. Where the one that was made anew was refused, that is the first one: nobody knows of it still. */
const about = (id: string, one: Waiting) => (one.open?.again && one.what.is === 'ask' && one.what.card?.kept.first) || titleOf(mail, id, makes(one)!);
/** What Deft has refused opens again with everything that was typed. Or Deft's answer was lost. The person looks there, or wants the same again: the server looks for it before it asks Deft. Where the server can not find it any more, the person looks, and makes it anew when it is missing. */
export function Unsure({ id, one }: { id: string; one: Waiting }) {
  const ask = makes(one)!, title = about(id, one), [path, what] = THERE[ask.name], there = new URL(path, mail.me?.workspace.url ?? location.origin).href, card = one.what.is === 'ask' ? one.what.card : undefined;
  const again = () => void became(tryAgainFor(mail, one), id, title, 'Saved in Deft.', 'Open', card && (() => reopen(card, id)));
  /** Another press, so another key. The old one is seen to when this one is saved. */
  const anew = () => { if (ask.name !== 'keepFile') set({ overlay: card ? { ...card, id, kept: { ...card.kept, from: one.n, key: crypto.randomUUID(), ...(one.open?.again ? {} : { instead: ask.in.key, first: title }) } } as Overlay : { kind: KIND[ask.name], id } }); };
  if (one.open?.no && card) return <div className="notice unsure" data-tone="review" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>“{title}” was not saved in Deft.</strong> {one.open.text} {one.open.fix}</p>
    <span className="unsure-do"><button type="button" className="btn ghost small" onClick={() => mail.settled(one)}>Leave it</button><button type="button" className="btn secondary small" onClick={() => set({ overlay: fromLine(one, id) })}>Open it again</button></span></div>;
  const [words, name, run] = ask.name === 'keepFile' ? ['Look in your drive. If it is missing, save it once more.', 'Save it once more', again] : one.open?.anew ? [`${one.open.again ? `The new one was not saved: ${one.open.again} ` : ''}${one.open.text} ${one.open.fix ?? ''}`, 'It is missing, make it anew', anew] : ['Look there, or try the same again. What is there already is not made twice.', 'Try again', again];
  return <div className="notice unsure" data-tone="review" role="alert"><CircleHelp size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>Nobody knows whether “{title}” was saved in Deft.</strong> {words}</p>
    <span className="unsure-do"><button type="button" className="btn ghost small" onClick={() => mail.settled(one)}>Leave it</button><button type="button" className="btn ghost small" onClick={() => openInDeft(there, what)}>Look in Deft</button><button type="button" className="btn secondary small" onClick={run}>{name}</button></span></div>;
}

/** The card of a line above the mail, which is seen to when it is saved. */
const fromLine = ({ n, what }: Waiting, id: string) => { const { card } = what as Extract<Waiting['what'], { is: 'ask' }>; return { ...card, id, kept: { ...card!.kept, from: n } } as Overlay; };
/** Opens a card again from a message at the foot. That one can be older than what has happened since: what went to Deft once more is not typed in again, for nobody would look at the words. */
export function reopen(card: Card, id: string): unknown {
  const is = (one: { key?: string | null } | undefined) => one?.key === card.kept.key;
  // It still stands above the mail: then it opens from there, with the words and the key that it has now.
  const line = mail.unsure.filter((one) => one.open?.no && one.what.is === 'ask' && one.what.card && [one.what.card.kept.key, one.what.card.kept.was].includes(card.kept.key)).at(-1);
  if (line) return openFromFoot(fromLine(line, id));
  if (mail.beside_(id).some(is) || mail.came.some(({ link }) => is(link))) return toast('That went to Deft already.');
  if (mail.unsure.some((one) => !one.open?.no && is(makes(one)?.in))) return toast('Nobody knows whether that is in Deft already.', { fix: 'It stands above the mail, with what you can do.' });
  return mail.waiting.some((one) => is(makes(one)?.in)) ? toast('That is on its way to Deft already.') : openFromFoot({ ...card, id });
}
/** Says what became of something for Deft. `again` opens the card with everything that was typed, when it is certain that nothing was saved. */
export async function became(work: Promise<Became>, thread: string, title: string, done: string, open: string, again?: () => void): Promise<Became> {
  if (!mail.line.up) toast(`${noLine()}. This goes to Deft ${whenBack()}.`);
  const it = await work;
  if (mail.phase !== 'in') return it;
  // Another window was quicker (`slower` in data/out.ts).
  if (it.is === 'made' && it.link.earlier && again) toast(`“${it.link.title}” was saved already, without what you typed here.`, { fix: 'That stands above the mail, so you can save it as well.', action: { label: open, run: () => openInDeft(it.link.url, it.link.kind, it.link.ref) } });
  else if (it.is === 'made') toast(it.link.earlier ? `“${it.link.title}” was saved already, as you first wanted it.` : done, { ...(it.link.earlier ? { fix: `Who sees it: ${it.link.seenBy}.` } : {}), action: { label: open, run: () => openInDeft(it.link.url, it.link.kind, it.link.ref) } });
  const refused = it.is === 'not' && again, stands = 'It stands above the mail, with what you can do.';
  // Why not was said already.
  if (refused) toast('It was not saved in Deft.', { ...(mail.current === thread ? {} : { fix: stands }), action: { label: 'Open it again', run: again } });
  // Above the open mail it is said already, and it comes into view there.
  if ((it.is === 'open' || refused) && mail.current === thread) setTimeout(() => [...document.querySelectorAll('.unsure')].at(-1)?.scrollIntoView({ block: 'center' }), 50);
  else if (it.is === 'open') { const row = mail.unsureFor(thread).at(-1); toast(`Nobody knows whether “${row ? about(thread, row) : title}” was saved in Deft.`, { fix: stands }); }
  return it;
}
