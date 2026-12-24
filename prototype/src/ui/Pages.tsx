import type { ReactNode } from 'react';
import { ArrowUpRight, Mail } from 'lucide-react';
import { set, useApp } from '../lib/store';
import { show } from '../lib/actions';
import { client, person } from '../data/people';
import { clock, dayDiff, dayName, dueWord, when } from '../lib/time';
import { lastAt } from '../lib/lists';
import { size } from '../lib/html';
import { Avatar, KindIcon, StatusMark } from './bits';
import { BackLink } from './Overlays';

// Small stand-ins for the parts of Deft that mail links to, so that every link in the prototype arrives somewhere.
function Page({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <div className="page"><header className="page-head"><div><h1 className="page-title">{title}</h1><p className="quiet">{note}</p></div></header><div className="page-body">{children}</div></div>;
}
const FromMail = ({ id }: { id?: string }) => { const thread = useApp((s) => (id ? s.threads[id] : undefined)); return thread ? <button type="button" className="chip from-mail" onClick={() => { set({ where: 'inbox', box: 'all', search: null }); show(thread.id, true); }}><Mail size={12} aria-hidden="true" /><span className="ellipsis">{thread.subject}</span></button> : null; };

function Tasks() {
  const tasks = useApp((s) => s.tasks), made = tasks.filter((one) => one.thread).length;
  return <Page title="Tasks" note={made ? `${made} made from mail` : 'Press T on a thread to make one here'}><ul className="table">{[...tasks].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (a.due ?? 9e15) - (b.due ?? 9e15)).map((one) => { const late = one.due && dayDiff(one.due) < 0 && one.status !== 'done'; return <li key={one.key}><button type="button" className="table-main" onClick={() => set({ overlay: { kind: 'taskview', key: one.key } })}><StatusMark status={one.status} /><span className="key">{one.key}</span><span className="grow ellipsis">{one.title}</span></button><FromMail id={one.thread} /><span className="due" data-soon={(one.due && dayDiff(one.due) <= 1) || undefined} data-late={late || undefined}>{one.due ? dueWord(one.due) : 'No date'}</span><Avatar id={one.who} size={24} label /></li>; })}</ul></Page>;
}
function Knowledge() {
  const all = useApp((s) => s.knowledge), pick = useApp((s) => s.openTask);
  return <Page title="Knowledge" note={`${all.length} notes the whole team can read`}><ul className="cards">{all.map((one) => <li key={one.id} className="card" data-on={pick === one.id || undefined}><h2>{one.title}</h2><p className="kept-text">{one.text}</p><p className="quiet small-text">{person(one.who).name}, {client(one.client)?.name ?? 'Studio'}, {when(one.at)}</p><FromMail id={one.thread} /></li>)}</ul></Page>;
}
function Calendar() {
  const events = useApp((s) => s.events), days = [...new Set(events.map((one) => new Date(one.start).setHours(0, 0, 0, 0)))].sort((a, b) => a - b);
  return <Page title="Calendar" note="What is coming up">{days.map((day) => <section key={day} className="day"><h2>{dayName(day)}</h2><ul className="table">{events.filter((one) => new Date(one.start).setHours(0, 0, 0, 0) === day).sort((a, b) => a.start - b.start).map((one) => <li key={one.id}><span className="event-time num">{clock(one.start)}</span><span className="grow">{one.title}</span><FromMail id={one.thread} /></li>)}</ul></section>)}</Page>;
}
function Drive() {
  const files = useApp((s) => s.files);
  return <Page title="Drive" note={`${files.length} files`}><ul className="table">{[...files].sort((a, b) => b.at - a.at).map((one) => <li key={one.id}><button type="button" className="table-main" onClick={() => set({ overlay: { kind: 'files', files: [one], at: 0, thread: one.thread } })}><KindIcon kind={one.kind} /><span className="grow ellipsis">{one.name}</span></button><FromMail id={one.thread} /><span className="quiet small-text wide-only">{client(one.client)?.name ?? 'Studio'}</span><span className="quiet small-text num">{size(one.size)}</span><Avatar id={one.who} size={24} label /></li>)}</ul></Page>;
}
function Contacts() {
  const clients = useApp((s) => s.clients), picked = useApp((s) => s.openTask), threads = useApp((s) => s.threads), tasks = useApp((s) => s.tasks);
  const firm = clients.find((one) => one.id === picked) ?? clients[0], mail = Object.values(threads).filter((one) => one.client === firm.id && one.place !== 'bin').sort((a, b) => lastAt(b) - lastAt(a)).slice(0, 8);
  return <Page title="Contacts" note={`${clients.length} clients`}><div className="records"><ul className="record-list">{clients.map((one) => <li key={one.id}><button type="button" className="nav-row" aria-current={one === firm ? 'true' : undefined} onClick={() => set({ openTask: one.id })}><span className="grow ellipsis">{one.name}</span></button></li>)}</ul>
    <article className="card record"><h2 className="place-title">{firm.name}</h2><p>{firm.about}</p><dl className="facts wide">{firm.since && <><dt>Client since</dt><dd>{firm.since}</dd></>}{firm.project && <><dt>Project</dt><dd>{firm.project}</dd></>}{firm.money && <><dt>Price</dt><dd>{firm.money}</dd></>}{firm.bills && <><dt>Invoices</dt><dd>{firm.bills}</dd></>}{firm.lead && <><dt>Lead</dt><dd>{person(firm.lead).name}</dd></>}<dt>People</dt><dd>{firm.contacts.map((id) => person(id).name).join(', ')}</dd></dl>
      <h3>Mail</h3><ul className="table">{mail.length ? mail.map((one) => <li key={one.id}><button type="button" className="table-main" onClick={() => { set({ where: one.place === 'archive' ? 'archive' : 'inbox', box: 'all', search: null }); show(one.id, true); }}><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">{one.subject}</span><span className="quiet small-text">{when(lastAt(one))}</span><ArrowUpRight size={13} aria-hidden="true" /></button></li>) : <li className="quiet">No mail yet.</li>}</ul>
      <h3>Tasks</h3><ul className="table">{tasks.filter((one) => one.client === firm.id).map((one) => <li key={one.key}><button type="button" className="table-main" onClick={() => set({ overlay: { kind: 'taskview', key: one.key } })}><StatusMark status={one.status} /><span className="grow ellipsis">{one.title}</span><Avatar id={one.who} size={20} label /></button></li>)}</ul></article></div></Page>;
}
export const PAGES = { tasks: Tasks, knowledge: Knowledge, calendar: Calendar, drive: Drive, contacts: Contacts };
export { BackLink };
