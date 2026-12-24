import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Ban, BookPlus, ChevronLeft, ChevronRight, Clock, CornerUpLeft, Download, FileCode, FolderPlus, Forward, Mail, MailOpen, MoveRight, Printer, ReplyAll, Search, ShieldAlert, SquareCheck, Star, Tag, Trash2 } from 'lucide-react';
import type { Attachment, ThreadRow } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { ask, block, download, goTo, keepFile, leaveList, moveTo, openInDeft, original, putLabel, regroup, show, snooze, toggleStar, toggleUnread } from '../lib/actions.ts';
import { boxCommands, caps, COMMANDS, labelCommands, type Command, type CommandGroup } from '../lib/commands.ts';
import { GROUPS, placeOf } from '../lib/lists.ts';
import { printThread } from '../lib/print.ts';
import { get, isPhone, mail, set, toast, useApp, useMail, type Overlay } from '../lib/store.ts';
import { at, fromField, now, toField, whenFull } from '../lib/time.ts';
import { fileKind, gist, many, nameOf, names, size } from '../lib/text.ts';
import { compose } from '../write/index.tsx';
import { Dialog, IconButton, Kbd, KindIcon, Menu, type MenuItem } from './bits.tsx';
import { Rail } from './Rail.tsx';
import { BoxMark, LabelMark, Places } from './Shell.tsx';

const close = () => set({ overlay: null });

// ── A time later on ─────────────────────────────────────────────
function PickTime({ verb, run }: { verb: string; run: (at: number) => void }) {
  const [value, setValue] = useState(() => toField(at(1, 9))), t = fromField(value), past = !(t > now());
  return <form className="pick-time" onSubmit={(event) => { event.preventDefault(); if (!past) run(t); }}><label htmlFor="pick-time">Another time</label><div><input id="pick-time" type="datetime-local" className="input" value={value} min={toField(now())} onChange={(event) => setValue(event.target.value)} /><button type="submit" className="btn secondary small" disabled={past}>{verb}</button></div></form>;
}
/** Snooze and send later ask the same way. */
export function timeItems(run: (at: number) => void, verb: string): MenuItem[] {
  const today = new Date(now()), monday = (8 - today.getDay()) % 7 || 7;
  // On a Sunday, Monday is tomorrow.
  const options: [string, number][] = [...(today.getHours() < 14 ? [['Later today', at(0, 15)] as [string, number]] : []), ['Tomorrow morning', at(1, 8)], ...(monday > 1 ? [['Monday morning', at(monday, 8)] as [string, number]] : [])];
  return [...options.map(([label, t]) => ({ label, note: whenFull(t).replace(/^(Today|Tomorrow), /, ''), icon: Clock, run: () => run(t) })), { custom: <PickTime verb={verb} run={(t) => { close(); run(t); }} /> }];
}

// ── What goes to Deft ───────────────────────────────────────────
const without = (subject: string) => subject.replace(/^((re|fwd?|aw|wg)\s*:\s*)+/i, '');
const lastFrom = (id: string) => { const messages = mail.threads.get(id)?.messages ?? []; return messages.findLast((one) => !one.mine) ?? messages.at(-1); };
const failed = (error: unknown) => (error instanceof Trouble ? `${error.text} ${error.fix ?? ''}` : '');
/** Exactly what is in the fields goes to Deft, and the card says who sees it there. */
function TaskCard({ id }: { id: string }) {
  const row = mail.book.row(id), places = useMail((m) => m.deft), me = useMail((m) => m.me?.person), from = lastFrom(id);
  const [title, setTitle] = useState(() => (row ? `Answer ${names(row).split(',')[0]}: ${without(row.subject)}` : '')), [text, setText] = useState(() => (from ? `${nameOf(from.from)} wrote: ${gist(from.text).slice(0, 400)}` : '')), [who, setWho] = useState(me?.id ?? ''), [due, setDue] = useState(() => (row?.due ? toField(row.due).slice(0, 10) : '')), [project, setProject] = useState('');
  const seenBy = project ? places?.projects.find((one) => one.id === project)?.seenBy : who && who !== me?.id ? 'You and the person who gets it' : 'Only you';
  const save = async () => {
    if (!title.trim()) return;
    close();
    const link = await mail.later({ name: 'makeTask', at: { id }, in: { key: crypto.randomUUID(), title: title.trim(), text: text.trim(), project: project || null, who: who || null, due: due ? fromField(`${due}T17:00`) : null } }, id);
    if (link) toast(`The task is in Deft. ${link.seenBy} can see it.`, { action: { label: 'Open task', run: () => openInDeft(link.url) } });
  };
  return <Dialog title="New task" onClose={close} width={460} first="#task-title">
    <form className="card-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label>Title<input id="task-title" className="input big-input" value={title} maxLength={500} onChange={(event) => setTitle(event.target.value)} onFocus={(event) => event.target.select()} /></label>
      <label>Text<textarea className="input" rows={4} value={text} maxLength={20000} onChange={(event) => setText(event.target.value)} /></label>
      <div className="three"><label>Person<select className="input" value={who} onChange={(event) => setWho(event.target.value)}>{places ? places.people.map((one) => <option key={one.id} value={one.id}>{one.name}{one.id === me?.id ? ' (me)' : ''}</option>) : me && <option value={me.id}>{me.name} (me)</option>}</select></label>
        <label>Due<input type="date" className="input" value={due} onChange={(event) => setDue(event.target.value)} /></label>
        <label>Project<select className="input" value={project} onChange={(event) => setProject(event.target.value)}><option value="">None</option>{places?.projects.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label></div>
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>Who sees it: <strong>{seenBy}</strong>. It links back to <strong>{row?.subject}</strong>. The mail itself stays yours.</span></p>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button type="submit" className="btn primary" disabled={!title.trim()}>Create task<Kbd keys={['Enter']} /></button></div>
    </form>
  </Dialog>;
}
function SaveCard({ id, picked }: { id: string; picked?: string }) {
  const row = mail.book.row(id), pages = useMail((m) => m.deft?.pages) ?? [];
  const [title, setTitle] = useState(() => without(row?.subject ?? '')), [text, setText] = useState(() => picked ?? lastFrom(id)?.text.trim() ?? ''), [audience, setAudience] = useState<'me' | 'team'>(pages[0]?.audience ?? 'me');
  const save = async () => {
    if (!title.trim() || !text.trim()) return;
    close();
    const link = await mail.later({ name: 'makePage', at: { id }, in: { key: crypto.randomUUID(), title: title.trim(), text: text.trim(), audience } }, id);
    if (link) toast(`Saved in Knowledge. ${link.seenBy} can read it.`, { action: { label: 'Open', run: () => openInDeft(link.url) } });
  };
  return <Dialog title="Save to Knowledge" onClose={close} width={500} first="#save-title">
    <form className="card-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label>Title<input id="save-title" className="input big-input" value={title} maxLength={500} onChange={(event) => setTitle(event.target.value)} onFocus={(event) => event.target.select()} /></label>
      <label>What to keep<textarea className="input" rows={7} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void save(); }} /></label>
      <label>Who reads it<select className="input" value={audience} onChange={(event) => setAudience(event.target.value as 'me' | 'team')}>{pages.length ? pages.map((one) => <option key={one.audience} value={one.audience}>{one.seenBy}</option>) : <option value="me">Only you</option>}</select></label>
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>Exactly this text goes to Deft. The mail itself stays yours.</span></p>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button type="submit" className="btn primary" disabled={!title.trim() || !text.trim()}>Save<Kbd keys={['Enter']} /></button></div>
    </form></Dialog>;
}

// ── A file, large ───────────────────────────────────────────────
function FilesView({ files, start, message, thread }: { files: Attachment[]; start: number; message: string; thread: string }) {
  const [i, setI] = useState(start), file = files[i]!, [address, setAddress] = useState<{ show: string | null; save: string } | null>(null), [problem, setProblem] = useState(''), kept = useMail((m) => m.links.get(thread)?.some((one) => one.kind === 'file' && one.title === file.name) ?? false);
  const turn = (by: number) => setI((i + by + files.length) % files.length), kind = fileKind(file.type, file.name);
  useEffect(() => {
    let mine = true;
    setAddress(null); setProblem('');
    mail.call('file', { at: { id: message, file: file.id } }).then((one) => { if (mine) setAddress(one); }).catch((error: unknown) => { if (mine) setProblem(failed(error)); });
    return () => { mine = false; };
  }, [message, file.id]);
  return <Dialog title={file.name} onClose={close} width={860} className="files-dialog">
    <div className="files-view" onKeyDown={(event) => { if (files.length > 1 && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) turn(event.key === 'ArrowRight' ? 1 : -1); }}>
      <div className="files-stage" aria-busy={!address && !problem}>{problem ? <p role="alert" className="no-preview">{problem}</p> : !address ? <span className="ring big" role="img" aria-label="Opening the file" />
        : address.show && kind === 'image' ? <img src={address.show} alt={file.name} /> : address.show ? <iframe src={address.show} title={file.name} /> : <div className="no-preview"><KindIcon kind={kind} size={32} /><p>{kind === 'zip' ? 'A zip has no preview. Download it to look inside.' : 'No preview for this file. Download it to open it.'}</p></div>}</div>
      <div className="files-foot">{files.length > 1 && <><IconButton icon={ChevronLeft} label="Previous file" onClick={() => turn(-1)} /><span className="quiet small-text" role="status">{i + 1} of {files.length}</span><IconButton icon={ChevronRight} label="Next file" onClick={() => turn(1)} /></>}<span className="quiet small-text">{size(file.size)}</span><span className="grow" />
        <button type="button" className="btn secondary" disabled={kept} onClick={() => void keepFile(thread, message, file)}><FolderPlus size={14} aria-hidden="true" />{kept ? 'In Drive' : 'Save to Drive'}</button><button type="button" className="btn secondary" disabled={!address} onClick={() => download(address!.save, file.name)}><Download size={14} aria-hidden="true" />Download</button></div>
    </div></Dialog>;
}

// ── Commands ────────────────────────────────────────────────────
function Palette() {
  const [text, setText] = useState(''), [here, setHere] = useState(0), list = useRef<HTMLDivElement>(null), q = text.trim().toLowerCase();
  // What can be done now is worked out once, for the thread that was open when this opened.
  const ready = useMemo(() => [...COMMANDS, ...boxCommands(), ...labelCommands()].filter((one) => !one.hidden && (!one.ready || one.ready())), []);
  const found = ready.filter((one) => !q || one.name.toLowerCase().includes(q)).sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)));
  const commands = q ? found.slice(0, 7) : ready;
  // Only rows that are here already. The whole mail is searched with "/".
  const rows = useMemo(() => { const words = q.split(/\s+/); return q.length < 2 ? [] : [...mail.book.base.values()].filter((row) => { const all = `${row.subject} ${row.people.map((one) => `${one.name} ${one.email}`).join(' ')}`.toLowerCase(); return words.every((word) => all.includes(word)); }).sort((a, b) => b.at - a.at).slice(0, 5); }, [q]);
  const total = commands.length + rows.length;
  const run = (i: number) => {
    close();
    // The window gives the keyboard back first, then the command may take it.
    if (i < commands.length) setTimeout(() => commands[i]!.run(), 0);
    else { const row = rows[i - commands.length]!, where = row.places.find((one) => one !== 'sent') ?? 'sent'; goTo(where, { box: null }); show(row.id, true); }
  };
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [here]);
  const option = (i: number, key: string, inside: React.ReactNode) => <div key={key} id={`palette-${i}`} role="option" aria-selected={i === here} className="palette-row" onPointerMove={() => { if (here !== i) setHere(i); }} onClick={() => run(i)}>{inside}</div>;
  const line = (one: Command, i: number) => option(i, one.id, <><one.icon size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">{one.name}</span>{one.keys[0] && <Kbd keys={caps(one.keys[0])} />}</>);
  const heads = q ? [] : [...new Set(commands.map((one) => one.group))];
  return <Dialog title="Commands" hideTitle onClose={close} width={560} className="palette" first="input">
    <div className="palette-field"><Search size={16} strokeWidth={1.5} aria-hidden="true" /><input role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={total ? `palette-${here}` : undefined} aria-label="Search commands and mail" placeholder="Do something, or find a thread" autoComplete="off" spellCheck={false} value={text} onChange={(event) => { setText(event.target.value); setHere(0); }}
      onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (total) setHere((here + (event.key === 'ArrowDown' ? 1 : total - 1)) % total); } if (event.key === 'Enter' && total && !event.nativeEvent.isComposing) { event.preventDefault(); run(here); } }} /><kbd aria-hidden="true">Esc</kbd></div>
    <div ref={list} id="palette-list" role="listbox" aria-label="Commands and mail" className="palette-list" tabIndex={-1}>
      {q ? commands.length > 0 && <div role="group" aria-label="Commands">{commands.map(line)}</div> : heads.map((head) => <div key={head} role="group" aria-label={head}><p aria-hidden="true" className="menu-heading">{head}</p>{commands.map((one, i) => (one.group === head ? line(one, i) : null))}</div>)}
      {rows.length > 0 && <div role="group" aria-label="Mail on this device"><p aria-hidden="true" className="menu-heading">Mail on this device</p>{rows.map((one, n) => option(commands.length + n, one.id, <><Mail size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">{one.subject}</span><span className="quiet small-text ellipsis">{names(one)}</span></>))}</div>}
    </div>
    {!total && <p className="palette-none" role="status">Nothing found.</p>}</Dialog>;
}
function Help() {
  const groups: CommandGroup[] = ['Move', 'Choose', 'Sort', 'Write', 'With Deft', 'Go to'], can = useMail((m) => m.deft?.canAskDefty), boxes = useMail((m) => m.me?.mailboxes.length ?? 0);
  const all = COMMANDS.filter((one) => one.keys.length && (one.id !== 'defty' || can));
  return <Dialog title="Keyboard shortcuts" onClose={close} width={860}><div className="help" tabIndex={0} role="region" aria-label="All shortcuts">{groups.map((group) => <section key={group}><h3>{group}</h3><ul>{all.filter((one) => one.group === group).map((one) => <li key={one.id}><span>{one.name}</span><span className="either">{one.keys.map((key, i) => <span key={key}>{i > 0 && <span className="quiet"> or </span>}<Kbd keys={caps(key)} /></span>)}</span></li>)}
    {group === 'Go to' && boxes > 0 && <li><span>A mailbox</span><Kbd keys={['1', '…', String(Math.min(9, boxes + 1))]} /></li>}</ul></section>)}</div><p className="help-note quiet">They are the keys of Gmail where Gmail has one. Shortcuts rest while you type.</p></Dialog>;
}

// ── Asking first ────────────────────────────────────────────────
function LeaveList({ overlay }: { overlay: Extract<Overlay, { kind: 'leave-list' }> }) {
  const { way, to, from } = overlay;
  return <Dialog title={`Leave the list of ${from}?`} onClose={close} width={440} first=".btn.primary"><div className="card-form"><p>{way === 'mail' ? <>A mail goes from you to <strong>{to}</strong>. It says that you want to leave.</> : way === 'page' ? <>This list wants you to leave on its own page: <strong className="address">{to}</strong>. It will know that you opened it.</> : <>The server tells <strong>{to}</strong> that you want to leave. You do not have to open anything.</>}</p>
    <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button>{way === 'page' ? <a className="btn primary" href={/^https?:\/\//i.test(to) ? to : undefined} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(close, 0)}>Open the page</a> : <button type="button" className="btn primary" onClick={() => void leaveList(overlay.message, overlay.thread, to)}>Unsubscribe</button>}</div></div></Dialog>;
}
function SignOut() {
  const drafts = useMail((m) => m.drafts.unsent()), presses = useMail((m) => m.waiting.length), unsent = drafts + presses, [busy, setBusy] = useState(false);
  const what = [drafts && many(drafts, 'draft that is not saved', 'drafts that are not saved'), presses && many(presses, 'change that has not gone out', 'changes that have not gone out')].filter(Boolean).join(' and ');
  return <Dialog title="Sign out of Email?" onClose={close} width={440} first={unsent ? '.btn.ghost' : '.btn.primary'}><div className="card-form">
    {unsent > 0 && <div className="notice unsent" data-tone="blocked" role="alert"><p><strong>There {unsent === 1 ? 'is' : 'are'} {what}.</strong> {mail.line.up ? `Wait a moment, or ${unsent === 1 ? 'it is' : 'they are'} lost.` : `Email cannot be reached. If you sign out now, ${unsent === 1 ? 'it is' : 'they are'} lost.`}</p></div>}
    <p>Everything of your mail is deleted from this device. Your mail itself stays with your provider.</p>
    <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Stay signed in</button><button type="button" className={unsent ? 'btn danger' : 'btn primary'} aria-busy={busy} disabled={busy} onClick={() => { setBusy(true); void mail.signOut().finally(close); }}>{unsent ? `Sign out and lose ${unsent === 1 ? 'it' : 'them'}` : 'Sign out'}</button></div></div></Dialog>;
}

// ── Menus for threads ───────────────────────────────────────────
function MenuFor({ overlay }: { overlay: Extract<Overlay, { ids: string[] }> }) {
  const { ids, kind } = overlay, rev = useMail((m) => (kind === 'label' ? m.rev : 0)), away = () => set((s) => (s.overlay === overlay ? { overlay: null } : {}));
  const anchor = useMemo(() => {
    const names_ = { snooze: ['Snooze'], label: ['Label', 'More'], move: ['Move to', 'More'], more: ['More'] }[kind], bar = document.querySelector(get().selected.size ? '.chosen-bar' : '.thread-bar');
    return names_.map((name) => bar?.querySelector(`[aria-label="${name}"]`)).find(Boolean)?.getBoundingClientRect() ?? null;
  }, [kind]);
  const rows = ids.flatMap((id) => mail.book.row(id) ?? []), [first] = rows, boxes = new Set(rows.map((one) => one.mailbox)), labels = (mail.me?.labels ?? []).filter((one) => boxes.size === 1 && boxes.has(one.mailbox));
  void rev;
  if (!first) return null;
  if (kind === 'snooze') return <Menu label="Snooze until" anchor={anchor} onClose={away} items={timeItems((t) => snooze(ids, t), 'Snooze')} />;
  if (kind === 'label') {
    const mine = labels.filter((one) => one.kind === 'label'), folders = labels.filter((one) => one.kind === 'folder');
    const items: MenuItem[] = [...mine.map((one): MenuItem => { const on = rows.every((row) => row.labels.includes(one.id)); return { label: one.name, mark: <LabelMark label={one} />, on, many: true, run: () => { mail.act(ids, { do: 'label', label: one.id, on: !on }); } }; }), ...(folders.length ? [{ heading: 'Move to a folder' }, ...folders.map((one): MenuItem => ({ label: one.name, mark: <LabelMark label={one} />, on: rows.every((row) => row.labels.includes(one.id)), run: () => putLabel(ids, one.id, true) }))] : [])];
    return <Menu label="Label" anchor={anchor} onClose={() => { away(); set({ selected: new Set() }); }} items={items.length ? items : [{ heading: boxes.size > 1 ? 'Choose threads of one mailbox to label them.' : 'This mailbox has no labels yet.' }, { label: 'Close', run: () => {} }]} />;
  }
  if (kind === 'move') {
    const to = (['inbox', 'archive', 'spam', 'bin'] as const).filter((one) => !rows.every((row) => row.places.includes(one)));
    return <Menu label="Move to" anchor={anchor} onClose={away} items={[
      ...(rows.every((row) => row.places.includes('inbox')) ? [{ heading: 'In the inbox' }, ...GROUPS.map((one): MenuItem => ({ label: one.name, on: first.group === one.id, run: () => regroup(ids, one.id) }))] : []),
      { heading: 'Somewhere else' }, ...to.map((one): MenuItem => ({ label: placeOf(one).name, icon: { inbox: CornerUpLeft, archive: Archive, spam: ShieldAlert, bin: Trash2 }[one], run: () => moveTo(ids, one) })),
      ...labels.filter((one) => one.kind === 'folder').map((one): MenuItem => ({ label: one.name, mark: <LabelMark label={one} />, on: rows.every((row) => row.labels.includes(one.id)), run: () => putLabel(ids, one.id, true) })),
    ]} />;
  }
  return <Menu label="More" anchor={anchor} onClose={away} items={moreItems(ids, first)} />;
}
function moreItems(ids: string[], first: ThreadRow): MenuItem[] {
  const phone = isPhone(), one = ids.length === 1 ? mail.threads.get(ids[0]!) : undefined, them = one && lastFrom(one.id), over = (kind: 'move' | 'label') => () => setTimeout(() => set({ overlay: { kind, ids } }), 0);
  return [
    ...(phone && one ? [{ label: 'Reply all', icon: ReplyAll, run: () => compose('all') }, { label: 'Forward', icon: Forward, run: () => compose('forward') }, { label: 'Save to Knowledge', icon: BookPlus, run: () => setTimeout(() => set({ overlay: { kind: 'save', id: ids[0]! } }), 0) }] as MenuItem[] : []),
    { label: first.unread ? 'Mark read' : 'Mark unread', icon: first.unread ? MailOpen : Mail, keys: caps(first.unread ? 'shift+i' : 'shift+u'), run: () => { toggleUnread(ids); if (phone) set({ opened: false }); } },
    ...(phone ? [] : [{ label: first.starred ? 'Take the star off' : 'Star', icon: Star, keys: ['S'], run: () => toggleStar(ids) }]),
    { label: 'Label', icon: Tag, keys: ['L'], run: over('label') }, { label: 'Move to', icon: MoveRight, keys: ['V'], run: over('move') },
    ...(first.places.includes('inbox') ? [] : [{ label: 'Back to the inbox', icon: CornerUpLeft, run: () => moveTo(ids, 'inbox') }]),
    ...(one ? [{ label: 'Print', icon: Printer, run: () => void printThread(one) }] : []),
    ...(them ? [{ label: 'Save the original', icon: FileCode, run: () => void original(them.id) }] : []),
    { label: first.places.includes('spam') ? 'Not spam' : 'Mark as spam', icon: ShieldAlert, keys: ['!'], run: () => moveTo(ids, first.places.includes('spam') ? 'inbox' : 'spam') },
    ...(them && !them.mine ? [{ label: `Block ${nameOf(them.from)}`, icon: Ban, run: () => block(first, them.from.email, nameOf(them.from)) }] : []),
    { label: 'Delete', icon: Trash2, keys: ['#'], danger: true, run: () => moveTo(ids, 'bin') },
  ];
}
function Boxes() {
  const boxes = useMail((m) => m.me?.mailboxes) ?? [], box = useApp((s) => s.box), where = useApp((s) => s.where);
  return <Menu label="Mailbox" onClose={close} items={[{ label: 'All mailboxes', on: !box, run: () => goTo(where, { box: null }) }, ...boxes.map((one): MenuItem => ({ label: one.name, note: one.shared ? 'Shared' : 'Only you', mark: <BoxMark id={one.id} name={one.name} />, on: box === one.id, run: () => goTo(where, { box: one.id }) }))]} />;
}

export function Overlays() {
  const overlay = useApp((s) => s.overlay);
  if (!overlay) return null;
  switch (overlay.kind) {
    case 'palette': return <Palette />;
    case 'help': return <Help />;
    case 'later': return <Menu label={overlay.title} anchor={overlay.anchor} align="end" onClose={() => set((s) => (s.overlay === overlay ? { overlay: null } : {}))} items={timeItems(overlay.run, overlay.verb)} />;
    case 'task': return <TaskCard id={overlay.id} />;
    case 'save': return <SaveCard id={overlay.id} {...(overlay.text ? { picked: overlay.text } : {})} />;
    case 'files': return <FilesView files={overlay.files} start={overlay.at} message={overlay.message} thread={overlay.thread} />;
    case 'details': return <Dialog title="Details" onClose={close} width={360} className="side-sheet"><Rail /></Dialog>;
    case 'menu': return <Dialog title="Mail" onClose={close} width={320} className="drawer"><Places onGo={close} /></Dialog>;
    case 'boxes': return <Boxes />;
    case 'leave-list': return <LeaveList overlay={overlay} />;
    case 'sign-out': return <SignOut />;
    default: return <MenuFor key={overlay.kind + overlay.ids.join()} overlay={overlay} />;
  }
}
export { ask };
