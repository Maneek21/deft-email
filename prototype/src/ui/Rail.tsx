import { useState } from 'react';
import { ArrowUpRight, BookOpen, Lock, Plus } from 'lucide-react';
import { set, useApp } from '../lib/store';
import { addContact, addNote } from '../lib/actions';
import { person } from '../data/people';
import { threadWith } from '../lib/defty';
import { dayDiff, dueWord, when } from '../lib/time';
import { Avatar, IconButton, KindIcon, StatusMark } from './bits';

/** What Deft already knows, beside the mail: the client, the work, the files and what colleagues say among themselves. */
export function Rail() {
  const id = useApp((s) => s.current), thread = useApp((s) => (id ? s.threads[id] : undefined));
  const clients = useApp((s) => s.clients), tasks = useApp((s) => s.tasks), files = useApp((s) => s.files), notes = useApp((s) => s.notes), knowledge = useApp((s) => s.knowledge);
  const [text, setText] = useState('');
  if (!thread) return null;
  const them = person(threadWith(thread)), firm = clients.find((one) => one.id === thread.client) ?? clients.find((one) => one.contacts.includes(them.id));
  const work = tasks.filter((one) => one.thread === thread.id || (firm && one.client === firm.id && one.status !== 'done')).sort((a, b) => Number(b.thread === thread.id) - Number(a.thread === thread.id) || (a.due ?? 9e15) - (b.due ?? 9e15)).slice(0, 5);
  const kept = files.filter((one) => one.thread === thread.id || (firm && one.client === firm.id)).slice(0, 4), said = notes.filter((one) => one.thread === thread.id), saved = knowledge.filter((one) => one.thread === thread.id);
  const say = () => { if (text.trim()) { addNote(thread.id, text.trim()); setText(''); } };
  return <div className="rail-inside">
    <section aria-label="Contact">
      <div className="rail-person"><Avatar id={them.id} size={40} /><div className="grow"><h3>{them.name}</h3><p className="quiet">{[them.role, them.org !== them.name ? them.org : ''].filter(Boolean).join(', ') || them.email}</p></div></div>
      {firm ? <>
        {firm.name !== them.org && <p className="rail-about"><strong>{firm.name}</strong></p>}<p className="rail-about">{firm.about}</p>
        <dl className="facts">{firm.project && <><dt>Project</dt><dd>{firm.project}</dd></>}{firm.money && <><dt>Price</dt><dd>{firm.money}</dd></>}{firm.bills && <><dt>Invoices</dt><dd>{firm.bills}</dd></>}{firm.lead && <><dt>Lead</dt><dd>{person(firm.lead).name}</dd></>}</dl>
        <button type="button" className="rail-link" onClick={() => set({ view: 'contacts', openTask: firm.id, overlay: null })}>Open in Contacts<ArrowUpRight size={13} aria-hidden="true" /></button>
      </> : <p className="rail-about">Not in Contacts. <button type="button" className="text-link" onClick={() => addContact(them.id)}>Add {them.name}</button></p>}
    </section>
    <section aria-label="Tasks">
      <div className="rail-title"><h3>Tasks</h3><IconButton icon={Plus} size={14} label="Make a task" keys="T" onClick={() => set({ overlay: { kind: 'task', ids: [thread.id] } })} /></div>
      {work.length ? <ul>{work.map((one) => { const late = one.due && dayDiff(one.due) <= 0 && one.status !== 'done'; return <li key={one.key}><button type="button" className="rail-row" onClick={() => set({ overlay: { kind: 'taskview', key: one.key } })}><StatusMark status={one.status} /><span className="grow ellipsis">{one.title}</span>{one.due && <span className="quiet small-text" data-late={late || undefined}>{dueWord(one.due)}</span>}<Avatar id={one.who} size={20} label /></button></li>; })}</ul> : <p className="rail-none">None yet.</p>}
    </section>
    {saved.length > 0 && <section aria-label="Knowledge"><div className="rail-title"><h3>Knowledge</h3></div><ul>{saved.map((one) => <li key={one.id}><button type="button" className="rail-row" onClick={() => set({ overlay: { kind: 'knowledge', id: one.id } })}><BookOpen size={14} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">{one.title}</span></button></li>)}</ul></section>}
    {kept.length > 0 && <section aria-label="Files"><div className="rail-title"><h3>Files</h3></div><ul>{kept.map((one, i) => <li key={one.id}><button type="button" className="rail-row" onClick={() => set({ overlay: { kind: 'files', files: kept, at: i, thread: thread.id } })}><KindIcon kind={one.kind} size={14} /><span className="grow ellipsis">{one.name}</span><span className="quiet small-text">{when(one.at)}</span></button></li>)}</ul></section>}
    <section aria-label="Private notes">
      <div className="rail-title"><h3>Private notes</h3><span className="quiet small-text lock"><Lock size={11} aria-hidden="true" />Team only</span></div>
      {said.map((one) => <div key={one.id} className="note"><Avatar id={one.who} size={24} /><div><p className="note-head"><strong>{person(one.who).name}</strong><time>{when(one.at)}</time></p><p>{one.text}</p></div></div>)}
      <form className="note-form" onSubmit={(event) => { event.preventDefault(); say(); }}>
        <textarea id="team-note" className="input" rows={2} aria-label="Private note for the team" placeholder={said.length ? 'Answer, or add a note' : 'A note only your team can see'} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); say(); } if (event.key === 'Escape') { event.preventDefault(); event.currentTarget.blur(); } }} />
        {text.trim() && <button type="submit" className="btn secondary small">Add note</button>}
      </form>
    </section>
  </div>;
}
