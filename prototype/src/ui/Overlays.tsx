import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, BookPlus, ChevronLeft, ChevronRight, Clock, CornerUpLeft, Download, FolderPlus, Forward, Mail, MoveRight, ReplyAll, Search, ShieldAlert, SquareCheck, Trash2 } from 'lucide-react';
import type { Attachment, Thread } from '../lib/types';
import { get, set, toast, useApp, type Overlay } from '../lib/store';
import { addKnowledge, addTask, archive, compose, keepFile, many, moveTo, regroup, setTask, show, snooze, toggleUnread } from '../lib/actions';
import { COMMANDS, MOD, type Command } from '../lib/commands';
import { client, person, TEAM } from '../data/people';
import { at, dateField, dateIn, dayDiff, fromField, now, toField, whenFull } from '../lib/time';
import { oneLine, size, toText } from '../lib/html';
import { GROUPS, lastAt } from '../lib/lists';
import { matches, parse } from '../lib/search';
import { hasPreview, Preview } from '../data/previews';
import { Avatar, Dialog, IconButton, Kbd, KindIcon, Menu, STATUS, StatusMark, type MenuItem } from './bits';
import { Rail } from './Rail';
import { boxItems } from './List';
import { Places } from './Shell';

// ── A time later on: snooze and send later ask the same way ─────
function PickTime({ verb, run }: { verb: string; run: (at: number) => void }) {
  const [value, setValue] = useState(() => toField(at(1, '09:00'))), t = fromField(value), past = !(t > now());
  return <form className="pick-time" onSubmit={(event) => { event.preventDefault(); if (!past) run(t); }}><label htmlFor="pick-time">Another time</label><div><input id="pick-time" type="datetime-local" className="input" value={value} min={toField(now())} onChange={(event) => setValue(event.target.value)} /><button type="submit" className="btn secondary small" disabled={past}>{verb}</button></div></form>;
}
export function timeItems(run: (at: number) => void, verb: string): MenuItem[] {
  const today = new Date(now()), monday = (8 - today.getDay()) % 7 || 7;
  const options: [string, number][] = [...(today.getHours() < 14 ? [['Later today', at(0, '15:00')] as [string, number]] : []), ['Tomorrow morning', at(1, '08:00')], ['Monday morning', at(monday, '08:00')]];
  return [...options.map(([label, t]) => ({ label, note: whenFull(t).replace(/^(Today|Tomorrow), /, ''), icon: Clock, run: () => run(t) })), { custom: <PickTime verb={verb} run={(t) => { set({ overlay: null }); run(t); }} /> }];
}

// ── Thread to task ──────────────────────────────────────────────
const ASKING = /\b(could|can|would|please|need|send|check|confirm|tell)\b/i;
/** Title, person and date as the thread suggests them: what was written for it, or else its own words. */
export function suggestTask(threads: Thread[]) {
  const [thread] = threads, last = [...thread.msgs].reverse().find((one) => !person(one.from).team) ?? thread.msgs[thread.msgs.length - 1];
  const text = toText(last.html).replace(/\s+/g, ' '), named = dateIn(text, last.at);
  const asked = text.split(/(?<=[.!?])\s+/).find((one) => ASKING.test(one) && one.length < 90);
  const title = threads.length > 1 ? `Go through ${many(threads.length, 'thread')}` : thread.ask?.title ?? (asked ? asked.replace(/^(hi|hello|dear)[^,]*,\s*/i, '').replace(/[?.!]$/, '') : `Answer ${person(last.from).name.split(' ')[0]}: ${thread.subject.replace(/^Re: /, '')}`);
  const due = named && named.at > now() ? named : thread.due ? { at: thread.due, words: '' } : null;
  return { title: title[0].toUpperCase() + title.slice(1), who: thread.ask?.who ?? (thread.replying?.who || 'ines'), due, from: last };
}
function TaskCard({ ids }: { ids: string[] }) {
  const threads = ids.map((id) => get().threads[id]).filter(Boolean), [idea] = useState(() => suggestTask(threads)), clients = useApp((s) => s.clients);
  const [title, setTitle] = useState(idea.title), [who, setWho] = useState(idea.who), [due, setDue] = useState(idea.due ? dateField(idea.due.at) : ''), [project, setProject] = useState(threads[0].client ?? '');
  const close = () => set({ overlay: null }), one = threads.length === 1;
  return <Dialog title="New task" onClose={close} width={460} first="#task-title">
    <form className="card-form" onSubmit={(event) => { event.preventDefault(); if (title.trim()) addTask({ title: title.trim(), who, due: due ? fromField(`${due}T17:00`) : undefined, client: project || undefined, thread: one ? threads[0].id : undefined }); }}>
      <label className="sr-only" htmlFor="task-title">Title</label><input id="task-title" className="input big-input" value={title} onChange={(event) => setTitle(event.target.value)} onFocus={(event) => event.target.select()} />
      <div className="three"><label>Person<select className="input" value={who} onChange={(event) => setWho(event.target.value)}>{TEAM.map((p) => <option key={p.id} value={p.id}>{p.id === 'ines' ? `${p.name} (me)` : p.name}</option>)}</select></label>
        <label>Due<input type="date" className="input" value={due} onChange={(event) => setDue(event.target.value)} /></label>
        <label>Project<select className="input" value={project} onChange={(event) => setProject(event.target.value)}><option value="">Studio</option>{clients.filter((c) => c.project).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>{one ? <>Links back to <strong>{threads[0].subject}</strong>{idea.due?.words ? <>. Date from “{idea.due.words}”.</> : '.'}</> : `Made from ${many(threads.length, 'thread')}.`}</span></p>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button type="submit" className="btn primary" disabled={!title.trim()}>Create task<Kbd keys={['Enter']} /></button></div>
    </form>
  </Dialog>;
}
function TaskView({ id }: { id: string }) {
  const task = useApp((s) => s.tasks.find((one) => one.key === id)), thread = useApp((s) => (task?.thread ? s.threads[task.thread] : undefined)), close = () => set({ overlay: null });
  if (!task) return null;
  return <Dialog title={task.key} onClose={close} width={460}>
    <div className="card-form"><h3 className="card-title">{task.title}</h3>
      <div className="three"><label>Status<select className="input" value={task.status} onChange={(event) => setTask(id, { status: event.target.value as typeof task.status })}>{Object.entries(STATUS).map(([key, one]) => <option key={key} value={key}>{one.name}</option>)}</select></label>
        <label>Person<select className="input" value={task.who} onChange={(event) => setTask(id, { who: event.target.value })}>{TEAM.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Due<input type="date" className="input" value={task.due ? dateField(task.due) : ''} onChange={(event) => setTask(id, { due: event.target.value ? fromField(`${event.target.value}T17:00`) : undefined })} /></label></div>
      <BackLink thread={thread} fallback={`${client(task.client)?.name ?? 'Studio'}, not made from a mail.`} /></div>
  </Dialog>;
}
export function BackLink({ thread, fallback }: { thread?: Thread; fallback?: string }) {
  if (!thread) return fallback ? <p className="source"><span>{fallback}</span></p> : null;
  return <button type="button" className="source link" onClick={() => { set({ overlay: null, search: null, where: thread.place === 'sent' ? 'sent' : (thread.place as 'inbox'), box: 'all' }); show(thread.id, true); }}><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span className="ellipsis">From mail: <strong>{thread.subject}</strong></span><ChevronRight size={14} aria-hidden="true" /></button>;
}

// ── Knowledge ───────────────────────────────────────────────────
function SaveCard({ id, picked }: { id: string; picked?: string }) {
  const thread = get().threads[id], last = [...thread.msgs].reverse().find((one) => !person(one.from).team) ?? thread.msgs[0];
  const [title, setTitle] = useState(picked ? thread.subject.replace(/^Re: /, '') : thread.keep?.title ?? thread.subject.replace(/^Re: /, '')), [text, setText] = useState(picked ?? thread.keep?.text ?? toText(last.html).replace(/ \n/g, '\n').trim()), [where, setWhere] = useState(thread.client ?? ''), clients = useApp((s) => s.clients);
  const close = () => set({ overlay: null }), save = () => { if (title.trim() && text.trim()) addKnowledge({ title: title.trim(), text: text.trim(), client: where || undefined, thread: id }); };
  return <Dialog title="Save to Knowledge" onClose={close} width={500} first="#save-title">
    <form className="card-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <label className="sr-only" htmlFor="save-title">Title</label><input id="save-title" className="input big-input" value={title} onChange={(event) => setTitle(event.target.value)} onFocus={(event) => event.target.select()} />
      <label>What to keep<textarea className="input" rows={6} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) save(); }} /></label>
      <label>Where<select className="input" value={where} onChange={(event) => setWhere(event.target.value)}><option value="">Studio</option>{clients.filter((c) => c.project).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>Links back to <strong>{thread.subject}</strong>. The team can read it, the mail itself stays yours.</span></p>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button type="submit" className="btn primary" disabled={!title.trim() || !text.trim()}>Save<Kbd keys={['Enter']} /></button></div>
    </form></Dialog>;
}
function KnowledgeView({ id }: { id: string }) {
  const one = useApp((s) => s.knowledge.find((x) => x.id === id)), thread = useApp((s) => (one?.thread ? s.threads[one.thread] : undefined));
  if (!one) return null;
  return <Dialog title="Knowledge" onClose={() => set({ overlay: null })} width={500}><div className="card-form"><h3 className="card-title">{one.title}</h3><p className="kept-text">{one.text}</p><p className="quiet small-text">{person(one.who).name}, {client(one.client)?.name ?? 'Studio'}</p><BackLink thread={thread} /></div></Dialog>;
}

// ── A file, large ───────────────────────────────────────────────
function FilesView({ files, start, thread }: { files: Attachment[]; start: number; thread?: string }) {
  const [i, setI] = useState(start), file = files[i], kept = useApp((s) => s.files.some((one) => one.id === file.id));
  const turn = (by: number) => setI((i + by + files.length) % files.length);
  const download = () => { const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([`${file.name}\n\nThis is a stand-in. The prototype has no real files.`], { type: 'text/plain' })); link.download = `${file.name}.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); toast('Downloaded a stand-in. The prototype has no real files.'); };
  return <Dialog title={file.name} onClose={() => set({ overlay: null })} width={860} className="files-dialog">
    <div className="files-view" onKeyDown={(event) => { if (files.length > 1 && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) turn(event.key === 'ArrowRight' ? 1 : -1); }}>
      <div className="files-stage">{hasPreview(file.preview) ? <Preview name={file.preview!} /> : <div className="no-preview"><KindIcon kind={file.kind} size={32} /><p>{file.kind === 'zip' ? 'A zip has no preview. Download it to look inside.' : 'No preview for this file.'}</p></div>}</div>
      <div className="files-foot">{files.length > 1 && <><IconButton icon={ChevronLeft} label="Previous file" onClick={() => turn(-1)} /><span className="quiet small-text">{i + 1} of {files.length}</span><IconButton icon={ChevronRight} label="Next file" onClick={() => turn(1)} /></>}<span className="quiet small-text">{size(file.size)}</span><span className="grow" />
        <button type="button" className="btn secondary" disabled={kept} onClick={() => keepFile(file, thread)}><FolderPlus size={14} aria-hidden="true" />{kept ? 'In Drive' : 'Save to Drive'}</button><button type="button" className="btn secondary" onClick={download}><Download size={14} aria-hidden="true" />Download</button></div>
    </div></Dialog>;
}

// ── Commands ────────────────────────────────────────────────────
function Palette() {
  const [text, setText] = useState(''), [at_, setAt] = useState(0), list = useRef<HTMLDivElement>(null);
  const close = () => set({ overlay: null }), q = text.trim().toLowerCase();
  // What can be done now is worked out once, for the thread that was open when this opened.
  const ready = useMemo(() => COMMANDS.filter((one) => !one.hidden && (!one.ready || one.ready())), []);
  const found = ready.filter((one) => !q || one.name.toLowerCase().split(/\s+/).some((word) => word.startsWith(q)) || one.name.toLowerCase().includes(q)).sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)));
  const commands = q ? found.slice(0, 7) : ready;
  const mail = useMemo(() => { if (q.length < 2) return []; const query = parse(q); return Object.values(get().threads).filter((one) => matches(one, query)).sort((a, b) => lastAt(b) - lastAt(a)).slice(0, 5); }, [q]);
  const total = commands.length + mail.length;
  const run = (i: number) => { close(); if (i < commands.length) setTimeout(() => commands[i].run(), 0); else { const thread = mail[i - commands.length]; set({ where: thread.place as 'inbox', box: 'all', search: null }); show(thread.id, true); } };
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at_]);
  let group = '';
  return <Dialog title="Commands" hideTitle onClose={close} width={560} className="palette">
    <div className="palette-field"><Search size={16} strokeWidth={1.5} aria-hidden="true" /><input role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={total ? `palette-${at_}` : undefined} aria-label="Search commands and mail" placeholder="Do something, or find a thread" value={text} onChange={(event) => { setText(event.target.value); setAt(0); }}
      onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (total) setAt((at_ + (event.key === 'ArrowDown' ? 1 : total - 1)) % total); } if (event.key === 'Enter' && total) { event.preventDefault(); run(at_); } }} /><kbd>Esc</kbd></div>
    <div ref={list} id="palette-list" role="listbox" aria-label="Commands and mail" className="palette-list">
      {commands.map((one: Command, i) => { const head = !q && one.group !== group ? (group = one.group) : ''; return [head && <p key={head} role="presentation" className="menu-heading">{head}</p>, <div key={one.id} id={`palette-${i}`} role="option" aria-selected={i === at_} className="palette-row" onPointerMove={() => { if (at_ !== i) setAt(i); }} onClick={() => run(i)}><one.icon size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">{one.name}</span>{one.keys && <Kbd keys={one.keys} />}</div>]; })}
      {mail.length > 0 && <p role="presentation" className="menu-heading">Mail</p>}
      {mail.map((one, n) => { const i = commands.length + n; return <div key={one.id} id={`palette-${i}`} role="option" aria-selected={i === at_} className="palette-row" onPointerMove={() => { if (at_ !== i) setAt(i); }} onClick={() => run(i)}><Mail size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">{one.subject}</span><span className="quiet small-text ellipsis">{person(one.msgs[one.msgs.length - 1].from).name}</span></div>; })}
      {!total && <p className="palette-none">Nothing found.</p>}
    </div></Dialog>;
}
function Help() {
  const groups = ['Move', 'Sort', 'Write', 'With Deft', 'Go to'] as const;
  return <Dialog title="Keyboard shortcuts" onClose={() => set({ overlay: null })} width={760}><div className="help">{groups.map((group) => <section key={group}><h3>{group}</h3><ul>{COMMANDS.filter((one) => one.group === group && one.keys).map((one) => <li key={one.id}><span>{one.name}</span><Kbd keys={one.keys!} /></li>)}</ul></section>)}</div><p className="help-note quiet">{MOD} means the {MOD === '⌘' ? 'Command' : 'Ctrl'} key. Shortcuts rest while you type.</p></Dialog>;
}

function MenuFor({ overlay }: { overlay: Extract<Overlay, { ids: string[] }> }) {
  const ids = overlay.ids, s = get(), [first] = ids.map((id) => s.threads[id]), close = () => set((x) => (x.overlay === overlay ? { overlay: null } : {}));
  const anchor = useMemo(() => (document.querySelector(overlay.kind === 'more' ? '.thread-bar [aria-label="More"]' : overlay.kind === 'snooze' ? '.thread-bar [aria-label="Snooze"], .chosen-bar [aria-label="Snooze"]' : '.thread-bar [aria-label="More"], .chosen-bar [aria-label="Move to another group"]') as HTMLElement | null)?.getBoundingClientRect() ?? null, [overlay.kind]);
  if (!first) return null;
  if (overlay.kind === 'snooze') return <Menu label="Snooze until" anchor={anchor} onClose={close} items={timeItems((t) => snooze(ids, t), 'Snooze')} />;
  if (overlay.kind === 'move') return <Menu label="Move to" anchor={anchor} onClose={close} items={[{ heading: 'Move to' }, ...GROUPS.map((one): MenuItem => ({ label: one.name, on: first.group === one.id && first.place === 'inbox', run: () => regroup(ids, one.id) }))]} />;
  const phone = matchMedia('(max-width: 720px)').matches;
  return <Menu label="More" anchor={anchor} onClose={close} items={[
    ...(phone ? [{ label: 'Reply all', icon: ReplyAll, run: () => compose('all') }, { label: 'Forward', icon: Forward, run: () => compose('forward') }, { label: 'Save to Knowledge', icon: BookPlus, run: () => set({ overlay: { kind: 'save', id: ids[0] } }) }] as MenuItem[] : []),
    { label: first.unread ? 'Mark read' : 'Mark unread', icon: Mail, keys: ['U'], run: () => { toggleUnread(ids); if (phone) set({ opened: false }); } },
    { label: 'Move to another group', icon: MoveRight, keys: ['V'], run: () => setTimeout(() => set({ overlay: { kind: 'move', ids } }), 0) },
    ...(first.place === 'inbox' ? [] : [{ label: 'Back to the inbox', icon: CornerUpLeft, run: () => moveTo(ids, 'inbox') }]),
    { label: first.place === 'spam' ? 'Not spam' : 'Mark as spam', icon: ShieldAlert, keys: ['!'], run: () => moveTo(ids, first.place === 'spam' ? 'inbox' : 'spam') },
    { label: 'Delete', icon: Trash2, keys: ['#'], danger: true, run: () => moveTo(ids, 'bin') },
  ]} />;
}

export function Overlays() {
  const overlay = useApp((s) => s.overlay), close = () => set({ overlay: null });
  // Menus put themselves away before they run, so what they run may open the next one.
  if (!overlay) return null;
  switch (overlay.kind) {
    case 'palette': return <Palette />;
    case 'help': return <Help />;
    case 'task': return overlay.ids.some((id) => get().threads[id]) ? <TaskCard ids={overlay.ids} /> : null;
    case 'save': return <SaveCard id={overlay.id} picked={overlay.text} />;
    case 'files': return <FilesView files={overlay.files} start={overlay.at} thread={overlay.thread} />;
    case 'taskview': return <TaskView id={overlay.key} />;
    case 'knowledge': return <KnowledgeView id={overlay.id} />;
    case 'details': return <Dialog title="Details" onClose={close} width={360} className="side-sheet"><Rail /></Dialog>;
    case 'menu': return <Dialog title="Mail" onClose={close} width={320} className="drawer"><Places onGo={close} /></Dialog>;
    case 'boxes': return <Menu label="Mailbox" onClose={close} items={boxItems(get())} />;
    default: return <MenuFor key={overlay.kind + overlay.ids.join()} overlay={overlay} />;
  }
}
export { Archive, SquareCheck, archive, Avatar, StatusMark, dayDiff, oneLine };
