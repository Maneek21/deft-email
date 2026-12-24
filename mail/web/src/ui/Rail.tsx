import { useEffect, useState } from 'react';
import { BookOpen, CircleCheck, Circle, CircleDotDashed, Lock, Mail, Plus, type LucideIcon } from 'lucide-react';
import type { DeftLink, Note } from '../../../shared/types.ts';
import { addNote, show } from '../lib/actions.ts';
import { mail, set, useApp, useMail } from '../lib/store.ts';
import { dayDiff, dueWord, monthName, when } from '../lib/time.ts';
import { fileKind, many, nameOf } from '../lib/text.ts';
import { Avatar, IconButton, KindIcon } from './bits.tsx';
import { linkTarget } from './Thread.tsx';

const mark = (status: string | null): LucideIcon => (/done|closed|complete/i.test(status ?? '') ? CircleCheck : /progress|review|doing/i.test(status ?? '') ? CircleDotDashed : Circle);
function Section({ title, links, children }: { title: string; links: DeftLink[]; children: (one: DeftLink) => React.ReactNode }) {
  return links.length ? <section aria-label={title}><div className="rail-title"><h3>{title}</h3></div><ul>{links.map((one) => <li key={one.id}><a className="rail-row" href={one.url} {...linkTarget} title={`Seen by: ${one.seenBy}`}>{children(one)}</a></li>)}</ul></section> : null;
}
/** What Deft already knows, beside the mail: who this is, the work, the files, and what colleagues say among themselves. */
export function Rail() {
  const id = useApp((s) => s.current)!, panel = useMail((m) => m.panels.get(id)), made = useMail((m) => m.links.get(id)), unknown = useMail((m) => m.unknown.has(id)), row = useMail((m) => m.book.row(id)), up = useMail((m) => m.line.up);
  // Passing through with J does not ask for each one.
  useEffect(() => { const timer = setTimeout(() => void mail.beside(id), mail.panels.has(id) ? 600 : 160); return () => clearTimeout(timer); }, [id]);
  const both = (kind: DeftLink['kind'], known: DeftLink[] = []) => { const mine = (made ?? []).filter((one) => one.kind === kind), ids = new Set(mine.map((one) => one.id)); return [...mine, ...known.filter((one) => !ids.has(one.id))].slice(0, 6); };
  const tasks = both('task', panel?.tasks);
  // Without Deft's answer the mail itself says who it is from.
  const them = panel?.address ?? (unknown ? row?.people.findLast((one) => !one.me) : undefined);
  return <div className="rail-inside">
    <section aria-label="Contact">{them ? <>
      <div className="rail-person"><Avatar who={them} size={40} /><div className="grow"><h3 className="ellipsis">{nameOf(them)}</h3><p className="quiet ellipsis" title={them.email}>{them.email}</p></div></div>
      {panel && <p className="rail-about">{panel.team ? 'Works with you in Deft. ' : ''}{panel.count === 0 ? 'Has not written to you yet.' : `${many(panel.count, 'message')} from them${panel.firstAt ? `${panel.count === 1 ? ', in' : ', the first in'} ${monthName(panel.firstAt)}` : ''}.`}</p>}
    </> : <div className="rail-wait" aria-hidden={up || undefined}>{up ? <><span className="skeleton" style={{ width: '60%' }} /><span className="skeleton" style={{ width: '80%' }} /></> : <p className="quiet">Details show when you are back online.</p>}</div>}</section>
    <section aria-label="Tasks">
      <div className="rail-title"><h3>Tasks</h3><IconButton icon={Plus} size={14} label="Make a task" keys="T" onClick={() => set({ overlay: { kind: 'task', id } })} /></div>
      {tasks.length ? <ul>{tasks.map((one) => { const Icon = mark(one.status), done = /done|closed|complete/i.test(one.status ?? ''); return <li key={one.id}><a className="rail-row" href={one.url} {...linkTarget} title={`${one.status ?? 'Task'}. Seen by: ${one.seenBy}`}><Icon size={14} aria-hidden="true" /><span className="sr-only">{one.status}. </span><span className="grow ellipsis">{one.title}</span>{one.due !== null && <span className="quiet small-text" data-late={(dayDiff(one.due) <= 0 && !done) || undefined}>{dueWord(one.due)}</span>}{one.who && <Avatar who={mail.deft?.people.find((x) => x.name === one.who) ?? { name: one.who, email: '' }} size={20} label />}</a></li>; })}</ul> : panel || unknown ? <p className="rail-none">{panel ? 'None yet.' : 'Not known right now.'}</p> : up && <div className="rail-wait" aria-hidden="true"><span className="skeleton" style={{ width: '70%' }} /></div>}
    </section>
    <Section title="Knowledge" links={both('page', panel?.pages)}>{(one) => <><BookOpen size={14} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">{one.title}</span></>}</Section>
    <Section title="Files" links={both('file', panel?.files)}>{(one) => <><KindIcon kind={fileKind('', one.title)} size={14} /><span className="grow ellipsis">{one.title}</span><span className="quiet small-text">{when(one.at)}</span></>}</Section>
    {panel && panel.threads.length > 0 && <section aria-label="Other mail"><div className="rail-title"><h3>Other mail</h3></div><ul>{panel.threads.slice(0, 5).map((one) => <li key={one.id}><button type="button" className="rail-row" onClick={() => { set({ overlay: null }); mail.book.tell([one]); show(one.id, true); }}><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">{one.subject}</span><span className="quiet small-text">{when(one.at)}</span></button></li>)}</ul></section>}
    <Notes id={id} />
  </div>;
}
const NONE: Note[] = [];
function Notes({ id }: { id: string }) {
  const notes = useMail((m) => m.notes.get(id) ?? NONE), waiting = useMail((m) => m.waitingFor(id, 'addNote').map((one) => (one.what.is === 'ask' && one.what.ask.name === 'addNote' ? one.what.ask.in.text : '')).join('\u0000')), me = useMail((m) => m.me?.person), [text, setText] = useState('');
  const say = () => { if (text.trim()) { addNote(id, text.trim()); setText(''); } };
  const line = (key: string, who: string, at: string, words: string) => { const one = mail.person(who); return <div key={key} className="note"><Avatar who={one ?? { name: '?', email: '' }} size={24} /><div className="grow"><p className="note-head"><strong>{one?.name ?? 'A colleague'}</strong><span className="note-at">{at}</span></p><p className="note-text">{words}</p></div></div>; };
  return <section aria-label="Private notes">
    <div className="rail-title"><h3>Private notes</h3><span className="quiet small-text lock"><Lock size={11} aria-hidden="true" />Team only</span></div>
    {notes.map((one) => line(one.id, one.who, when(one.at), one.text))}
    {waiting && me && waiting.split('\u0000').map((words, i) => line(`waiting-${i}`, me.id, 'Saving', words))}
    <form className="note-form" onSubmit={(event) => { event.preventDefault(); say(); }}>
      <textarea id="team-note" className="input" rows={2} aria-label="Private note for the team" placeholder={notes.length ? 'Answer, or add a note' : 'A note only your team can see'} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); say(); } if (event.key === 'Escape' && !event.currentTarget.closest('[role="dialog"]')) { event.preventDefault(); event.currentTarget.blur(); } }} />
      {text.trim() && <button type="submit" className="btn secondary small">Add note</button>}
    </form>
  </section>;
}
