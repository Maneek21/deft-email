import '../styles/later.css';
import { useEffect, useRef, useState } from 'react';
import { BookOpen, CalendarDays, CircleCheck, Circle, CircleDotDashed, CircleSlash, Lock, Mail, Plus, type LucideIcon } from 'lucide-react';
import type { DeftLink } from '../../../shared/types.ts';
import { GONE, goneTip, isDone, linkTo, localDay, useBeside, useWaiting } from '../deft/links.tsx';
import { NOTES } from '../data/session.ts';
import { hear, notesOf, noting, waitingNotes } from '../deft/notes.ts';
import { show } from '../lib/actions.ts';
import { into, intoThread } from '../lib/commands.ts';
import { addNote } from '../lib/deeds.ts';
import { calledBefore, mail, set, useApp, useMail, whenBack } from '../lib/store.ts';
import { dayDiff, dueWord, when, whenFull } from '../lib/time.ts';
import { monthName } from '../lib/dates.ts';
import { fileKind } from '../lib/files.ts';
import { many, nameOf } from '../lib/text.ts';
import { Avatar, IconButton } from './bits.tsx';
import { KindIcon } from './Dialog.tsx';

const mark = (status: string | null): LucideIcon => (/^done$/i.test(status ?? '') ? CircleCheck : /^cancelled$/i.test(status ?? '') ? CircleSlash : /progress|review/i.test(status ?? '') ? CircleDotDashed : Circle);
const NOTHING: DeftLink[] = [];

/** One thing in Deft. It opens there, unless it is gone. */
function Thing({ one, icon, end }: { one: DeftLink; icon: React.ReactNode; end?: React.ReactNode }) {
  if (one.gone) return <span className="rail-row" data-gone title={goneTip}>{icon}<span className="grow ellipsis">{one.title}</span><span className="quiet small-text">{GONE}</span></span>;
  return <a className="rail-row" {...linkTo(one.url, one.kind, one.ref)} title={`${one.status ? `${one.status}. ` : ''}Seen by: ${one.seenBy}`}>{icon}<span className="grow ellipsis">{one.title}</span>{end}</a>;
}
function Section({ title, links, waits, icon, end }: { title: string; links: DeftLink[]; waits: string[]; icon: (name: string) => React.ReactNode; end?: (one: DeftLink) => React.ReactNode }) {
  return links.length + waits.length ? <section aria-label={title}><div className="rail-title"><h3>{title}</h3></div><ul>{waits.map((name, i) => <Waits key={`waits-${i}`} name={name} icon={icon(name)} />)}{links.map((one) => <li key={one.id}><Thing one={one} icon={icon(one.title)} end={end?.(one)} /></li>)}</ul></section> : null;
}
const Waits = ({ name, icon }: { name: string; icon: React.ReactNode }) => <li><span className="rail-row" data-waits>{icon}<span className="grow ellipsis">{name}</span><span className="quiet small-text">Saving</span></span></li>;

/** What Deft already knows, beside the mail: who this is, the work, the files, and what colleagues say among themselves. */
export function Rail() {
  const back = useMail(whenBack), id = useApp((s) => s.current)!, panel = useMail((m) => m.panels.get(id)), made = useMail((m) => m.links.get(id) ?? NOTHING), unknown = useMail((m) => m.unknown.has(id)), row = useMail((m) => m.book.row(id)), shared = useMail((m) => m.mailbox(m.book.row(id)?.mailbox ?? '')?.shared ?? false), up = useMail((m) => m.line.up);
  useBeside(id);
  // What came out of this thread first, whatever became of it. Then what is open with the same person.
  const both = (kind: DeftLink['kind'], known: DeftLink[] = []) => { const mine = made.filter((one) => one.kind === kind), ids = new Set(mine.map((one) => one.id)); return [...mine, ...known.filter((one) => !ids.has(one.id) && !one.gone && !isDone(one))].slice(0, 6); };
  const tasks = both('task', panel?.tasks), newTasks = useWaiting(id, 'makeTask'), newPages = useWaiting(id, 'makePage'), newFiles = useWaiting(id, 'keepFile'), newEvents = useWaiting(id, 'makeEvent');
  // Until the server has answered the mail itself says who it is from: somebody from outside first, as there.
  const them = panel?.address ?? row?.people.findLast((one) => !one.me && !one.team) ?? row?.people.findLast((one) => !one.me);
  // Until it is known what there is, nothing stands below the person: the notes would jump down when the rest comes. Whoever goes there with a key sees them.
  const waits = !panel && !unknown && up;
  return <div className="rail-inside" data-waits={waits || undefined}>
    <section aria-label="Contact">{them ? <>
      <div className="rail-person"><Avatar who={them} size={40} /><div className="grow"><h3 className="ellipsis" title={nameOf(them)}>{nameOf(them)}</h3>{them.name && <p className="quiet ellipsis" title={them.email}>{them.email}</p>}</div></div>
      {panel && <p className="rail-about">{!panel.teamKnown ? '' : panel.team ? 'In your team. ' : 'Not in your team. '}{panel.count === 0 ? 'Has not written to you yet.' : `${many(panel.count, 'message')} from them${panel.firstAt ? `${panel.count === 1 ? ', in' : ', the first in'} ${monthName(panel.firstAt)}` : ''}.`}</p>}</> : up && <div className="rail-person" aria-hidden="true"><span className="skeleton face-wait" /><div className="grow rail-wait"><span className="skeleton" style={{ width: '55%' }} /><span className="skeleton" style={{ width: '85%' }} /></div></div>}
      {!panel && !unknown && (up ? <div className="rail-about rail-wait" aria-hidden="true"><span className="skeleton" /><span className="skeleton" style={{ width: '50%' }} /></div> : <p className="rail-about quiet">Details show {back}.</p>)}</section>
    <div className="rail-rest"><section aria-label="Tasks">
      <div className="rail-title"><h3>Tasks</h3><IconButton icon={Plus} size={14} label="Make a task" keys="T" onClick={() => set({ overlay: { kind: 'task', id } })} /></div>
      {tasks.length + newTasks.length ? <ul>{newTasks.map((name, i) => <Waits key={`waits-${i}`} name={name} icon={<Circle size={14} aria-hidden="true" />} />)}{tasks.map((one) => {
        const Icon = mark(one.status), day = one.due === null ? null : localDay(one.due);
        return <li key={one.id}><Thing one={one} icon={<><Icon size={14} aria-hidden="true" />{!one.gone && <span className="sr-only">{one.status}. </span>}</>} end={<>{day !== null && <span className="quiet small-text" data-late={(dayDiff(day) <= 0 && !isDone(one)) || undefined}>{dueWord(day)}</span>}{one.who && <Avatar who={mail.deft?.people.find((x) => x.name === one.who) ?? { name: one.who, email: '' }} size={20} label />}</>} /></li>;
      })}</ul> : (panel || unknown) && <p className="rail-none">{panel ? 'None yet.' : 'Not known right now.'}</p>}
    </section>
    <Section title="Knowledge" links={both('page', panel?.pages)} waits={newPages} icon={() => <BookOpen size={14} strokeWidth={1.5} aria-hidden="true" />} end={(one) => one.seenBy === 'Only you' && <Lock size={11} className="quiet" role="img" aria-label="Only you see it" />} />
    <Section title="Files" links={both('file', panel?.files)} waits={newFiles} icon={(name) => <KindIcon kind={fileKind('', name)} size={14} />} end={(one) => <span className="quiet small-text">{when(one.at)}</span>} />
    <Section title="Calendar" links={both('event')} waits={newEvents} icon={() => <CalendarDays size={14} strokeWidth={1.5} aria-hidden="true" />} end={(one) => one.due !== null && <span className="quiet small-text">{whenFull(one.due)}</span>} />
    {panel && panel.threads.length > 0 && <section aria-label="Other mail"><div className="rail-title"><h3>Other mail</h3></div><ul>{panel.threads.slice(0, 5).map((one) => <li key={one.id}><button type="button" className="rail-row" onClick={() => { set({ overlay: null }); mail.book.show([one]); show(one.id, true); }}><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">{one.subject}</span><span className="quiet small-text">{when(one.at)}</span></button></li>)}</ul></section>}
    {/* Under its new name it is the same field, with the keyboard in it. */}
    <Notes key={calledBefore.get(id) ?? id} id={id} shared={shared} /></div>
  </div>;
}

/** Beside the mail and never in it. In a mailbox of one's own nobody else sees them. */
function Notes({ id, shared }: { id: string; shared: boolean }) {
  useMail((m) => m.notes.get(id)); useMail((m) => m.came);
  const notes = notesOf(mail, id), waiting = JSON.parse(useMail((m) => JSON.stringify(waitingNotes(m, id)))) as ReturnType<typeof waitingNotes>, me = useMail((m) => m.me?.person), [text, setText] = useState(() => hear(mail).get(id) ?? ''), back = useMail((m) => m.begun().get(id) ?? '');
  const write = (next: string) => setText(noting(mail, id, next));
  // It is one note in all windows of this browser.
  useEffect(() => { const heard = ({ key }: StorageEvent) => { if (key === NOTES) { hear(mail); mail.changed(); } }; addEventListener('storage', heard); return () => removeEventListener('storage', heard); }, []);
  // Asked for before the field was here. Whoever types somewhere else by now stays there.
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (into.note !== id) return; into.note = null; if (!document.activeElement?.matches('input, textarea, [contenteditable="true"]')) field.current?.focus(); }, [id]);
  // A note that was not taken comes back into the field, and so does what was typed or said in another window. Spaces alone are kept nowhere.
  useEffect(() => { setText((now) => (back || now.trim() ? back : now)); }, [back]);
  const say = () => { const words = text.trim(); if (!words) return; write(''); void addNote(id, words, shared); };
  const line = (key: string, who: string, at: string, words: string, own = false) => { const one = mail.person(who); return <div key={key} className="note"><Avatar who={one ?? { name: '?', email: '' }} size={24} /><div className="grow"><p className="note-head"><strong>{one?.name ?? 'A colleague'}</strong>{own && <Lock size={11} className="quiet" role="img" aria-label="Only you see it" />}<span className="note-at">{at}</span></p><p className="note-text">{words}</p></div></div>; };
  return <section aria-label="Private notes" className="notes">
    <div className="rail-title"><h3>Private notes</h3><span className="quiet small-text lock"><Lock size={11} aria-hidden="true" />{shared ? 'Team only' : 'Only you'}</span></div>
    {notes.map((one) => line(one.id, one.who, when(one.at), one.text, shared && one.own))}
    {me && waiting.map((one, i) => line(`waiting-${i}`, me.id, shared && one.shared ? 'Saving, for the team' : 'Saving, for you alone', one.text, shared && !one.shared))}
    <form className="note-form" onSubmit={(event) => { event.preventDefault(); say(); }}>
      <textarea ref={field} id="team-note" className="input" rows={2} maxLength={10_000} aria-label={shared ? 'Private note for the team' : 'Private note'} placeholder={notes.length ? (shared ? 'Answer, or add a note' : 'Add a note') : shared ? 'A note only your team can see' : 'A note only you can see'} value={text} onChange={(event) => write(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); say(); } if (event.key === 'Escape' && !event.currentTarget.closest('[role="dialog"]')) { event.preventDefault(); intoThread(id); } }} />
      {text.trim() && <button type="submit" className="btn secondary small">Add note</button>}
    </form>
  </section>;
}
