import '../styles/later.css';
import { createElement, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Archive, Ban, Bell, BellOff, BookmarkPlus, BookPlus, CalendarPlus, ChevronLeft, ChevronRight, Clock, CornerUpLeft, Download, FileCode, FolderPlus, Forward, ListFilter, Mail, MailOpen, Mails, MessageSquareText, MoveRight, Pencil, Plus, Printer, ReplyAll, Search, ShieldAlert, SquareCheck, Star, Tag, Trash2 } from 'lucide-react';
import type { Attachment, Remind, ThreadRow } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { archive, archiveWord, goTo, lacksStar, markRead, moveTo, show, toggleStar, toInbox, visible, waitsFor } from '../lib/actions.ts';
import { ask, block, download, hasUnread, original, putLabel, regroup, remind, snooze, toggleLabel } from '../lib/deeds.ts';
import { fits, seldom } from '../lib/also.ts';
import { editor } from '../lib/back.ts';
import { boxCommands, COMMANDS, composing, searchFor, type Command, type CommandGroup } from '../lib/commands.ts';
import { GROUPS, placeOf } from '../lib/lists.ts';
import { printThread } from '../lib/print.ts';
import { asks, closeOverlay, get, isPhone, mail, maySend, maySort, set, useApp, useMail, type Overlay } from '../lib/store.ts';
import { clockFor, now, toField, twice, whenFull } from '../lib/time.ts';
import { at, fromField } from '../lib/dates.ts';
import { fileKind, size } from '../lib/files.ts';
import { many, nameOf, names } from '../lib/text.ts';
import { SaveReply } from '../replies/Kept.tsx';
import { forBox } from '../replies/words.ts';
import { AwayWindow } from '../rules/Away.tsx';
import { mayRule } from '../rules/do.ts';
import '../rules/early.ts';
import { RuleWindow } from '../rules/Window.tsx';
import { closeWindow, nameOfWindow } from '../setup/unsaved.ts';
import { FAR } from '../setup/words.ts';
import { compose, leaveList } from '../write/index.tsx';
import { IconButton, Kbd, type MenuItem } from './bits.tsx';
import { Menu } from './Floating.tsx';
import { Dialog, KindIcon } from './Dialog.tsx';
import { EventCard, SaveCard, TaskCard, useKeepFile } from '../deft/cards.tsx';
import { lastFrom } from '../deft/guess.ts';
import { hear, isQuestion } from '../deft/notes.ts';
import { caps, iconOf } from './icons.ts';
import { Labels } from './Labels.tsx';
import { Rail } from './Rail.tsx';
import { BoxMark, Places } from './Places.tsx';
import { LabelMark } from './Shell.tsx';

const close = closeOverlay;
const failed = (error: unknown) => (error instanceof Trouble ? `${error.text} ${error.fix ?? ''}` : '');

// ── A time later on ─────────────────────────────────────────────
function PickTime({ verb, run }: { verb: string; run: (at: number) => void }) {
  const [value, setValue] = useState(() => toField(at(1, 9))), t = fromField(value), past = !(t > now()), what = verb === 'Snooze' ? 'It comes back' : verb === 'Send' ? 'It goes out' : 'You are reminded';
  // The clocks change: the hour that was chosen is not there that night, or it is there twice.
  const real = past ? '' : toField(t) !== value.slice(0, 16) ? `The clocks go forward then, and this hour is left out. ${what} at ${clockFor(t)}.` : twice(t) ? `The clocks go back then, and this hour comes twice. ${what} the first time, at ${clockFor(t)}.` : '';
  return <form className="pick-time" onSubmit={(event) => { event.preventDefault(); if (!past) run(t); }}><label htmlFor="pick-time">Another time</label><div><input id="pick-time" type="datetime-local" className="input" value={value} min={toField(now())} onChange={(event) => setValue(event.target.value)} /><button type="submit" className="btn secondary small" disabled={past}>{verb}</button></div><p className="small-text" role="status">{real}</p></form>;
}
/** Snooze and send later ask the same way. */
export function timeItems(run: (at: number) => void, verb: string): MenuItem[] {
  const today = new Date(now()), monday = (8 - today.getDay()) % 7 || 7;
  // On a Sunday, Monday is tomorrow.
  const options: [string, number][] = [...(today.getHours() < 14 ? [['Later today', at(0, 15)] as [string, number]] : []), ['Tomorrow morning', at(1, 8)], ...(monday > 1 ? [['Monday morning', at(monday, 8)] as [string, number]] : [])];
  return [...options.map(([label, t]) => ({ label, note: whenFull(t).replace(/^(Today|Tomorrow|Mon), /, ''), icon: Clock, run: () => run(t) })), { custom: <PickTime verb={verb} run={(t) => { close(); run(t); }} /> }];
}

/** When to say that nobody has answered. What was chosen before is marked, and can be taken away. `run` gets days, counted from when the mail goes, or a time of one's own. */
function remindItems(run: (when: Remind | null) => void, on: Remind | null): MenuItem[] {
  const days: [string, number][] = [['Tomorrow morning', 1], ['In three days', 3], ['Next week', 7]];
  return [...days.map(([label, n]): MenuItem => ({ label, note: whenFull(at(n, 8)).replace(/^Tomorrow, /, ''), icon: Clock, on: on !== null && 'days' in on && on.days === n, run: () => run({ days: n }) })),
    ...(on ? [{ label: 'Do not remind me', icon: BellOff, run: () => run(null) }] : []), { custom: <PickTime verb="Remind me" run={(t) => { close(); run({ at: t }); }} /> }];
}

// ── A file, large ───────────────────────────────────────────────
function FilesView({ files, start, message, thread, told }: { files: Attachment[]; start: number; message: string; thread: string; told?: string }) {
  const [i, setI] = useState(start), file = files[i]!, [address, setAddress] = useState<{ show: string | null; save: string } | null>(null), [problem, setProblem] = useState(''), drive = useKeepFile(thread, message, file, told);
  const turn = (by: number) => { drive.stop(); setI((i + by + files.length) % files.length); }, kind = fileKind(file.type, file.name);
  useEffect(() => {
    let mine = true;
    setAddress(null); setProblem('');
    mail.call('file', { at: { id: message, file: file.id } }).then((one) => { if (mine) setAddress(one); }).catch((error: unknown) => { if (mine) setProblem(failed(error)); });
    return () => { mine = false; };
  }, [message, file.id]);
  return <Dialog title={file.name} onClose={close} width={860} className="files-dialog">
    <div className="files-view" onKeyDown={(event) => { if (files.length > 1 && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) turn(event.key === 'ArrowRight' ? 1 : -1); }}>
      <div className="files-stage" aria-busy={!address && !problem}>{problem ? <p role="alert" className="no-preview">{problem}</p> : !address ? <span className="ring big" role="img" aria-label="Opening the file" />
        : address.show && kind === 'image' ? <img src={address.show} alt={file.name} /> : address.show ? <iframe src={address.show} title={file.name} /> : <div className="no-preview"><KindIcon kind={kind} size={32} /><p>{kind === 'zip' ? 'A zip file has no preview. Download it to look inside.' : 'This file has no preview. Download it to open it.'}</p></div>}</div>
      <div className="files-foot">{files.length > 1 && <><IconButton icon={ChevronLeft} label="Previous file" onClick={() => turn(-1)} /><span className="quiet small-text keep" role="status">{i + 1} of {files.length}</span><IconButton icon={ChevronRight} label="Next file" onClick={() => turn(1)} /></>}<span className="quiet small-text keep">{size(file.size)}</span><span className="file-to grow" id="file-to" role="status">{drive.goes}</span>
        <button type="button" className="btn secondary" id="keep-file" aria-describedby="file-to" disabled={drive.kept || drive.waits} onClick={drive.keep}><FolderPlus size={14} aria-hidden="true" />{drive.words}</button><button type="button" className="btn secondary" disabled={!address} onClick={() => download(address!.save, file.name)}><Download size={14} aria-hidden="true" />Download</button></div>
      {drive.asking && <div className="notice files-ask" data-tone="progress" role="alert"><p>{drive.says}</p><button type="button" className="btn ghost small" onClick={drive.stop}>Not now</button><button type="button" className="btn primary small" onClick={drive.go}>Allow in Deft</button></div>}
    </div></Dialog>;
}

// ── Commands ────────────────────────────────────────────────────
const nameOfCommand = (one: Command) => one.says?.() ?? one.name;
/** What is done most stands first: with a thread open that is sorting it, and without one it is writing. */
const FIRST: CommandGroup[] = ['Sort', 'Write', 'With Deft', 'Go to', 'Choose', 'Move'], ALONE: CommandGroup[] = ['Write', 'Go to', 'Sort', 'With Deft', 'Choose', 'Move'];
/** What the open editor offers. */
const writingCommands = (): Command[] => (get().writing ? editor.commands?.() ?? [] : []);
const labelCommands = (): Command[] => (mail.me?.labels ?? []).map((one) => ({ id: `label-${one.id}`, name: `${one.kind === 'folder' ? 'Folder' : 'Label'}: ${one.name}`, keys: [], group: 'Go to', run: () => goTo('all', { box: one.mailbox, label: one.id }) }));
function Palette() {
  const [text, setText] = useState(''), [here, setHere] = useState(0), list = useRef<HTMLDivElement>(null), q = text.trim().toLowerCase();
  // What can be done now is worked out once, for the thread that was open when this opened.
  const ready = useMemo(() => { const mine = writingCommands(), all = [...mine, ...COMMANDS, ...boxCommands(), ...labelCommands()].filter((one) => !one.hidden && (!one.ready || one.ready())), order = !mine.length && all.some((one) => one.id === 'archive') ? FIRST : ALONE; return all.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)); }, []);
  const more = useMemo(seldom, []);
  const commands = useMemo(() => (q ? [...ready, ...more].flatMap((one) => { const n = fits(q, nameOfCommand(one), `${one.name} ${one.note ?? ''}`, one.id); return n === null ? [] : [{ one, n }]; }).sort((x, y) => x.n - y.n).slice(0, 7).map((x) => x.one) : ready), [q, ready, more]);
  // Only rows that are here already. The whole mail is searched with "/".
  const rows = useMemo(() => { const words = q.split(/\s+/); return q.length < 2 ? [] : [...mail.book.base.values()].filter((row) => { const all = `${row.subject} ${row.people.map((one) => `${one.name} ${one.email}`).join(' ')}`.toLowerCase(); return words.every((word) => all.includes(word)); }).sort((a, b) => b.at - a.at).slice(0, 5); }, [q]);
  // Whatever was typed can be a word in a mail too. Over another window or the settings it is not offered: what was typed there would be lost by a word that is no command.
  const alone = useMemo(() => !get().overlay?.under && !get().setup, []), total = commands.length + rows.length + Number(q !== '' && alone);
  // Over a window with something typed in it, that goes too. Most commands that lead away from the settings ask by themselves.
  const leads = (i: number) => get().overlay?.under || i >= commands.length || (get().setup && /^(search|connect)$/.test(commands[i]!.id));
  const run = (i: number): unknown => asks(get().typed && leads(i), () => run(i)) || start(i), start = (i: number) => {
    // Whatever was open under it goes too: the command is for the mail.
    set({ overlay: null });
    // The window gives the keyboard back first, then the command may take it.
    if (i < commands.length) setTimeout(() => commands[i]!.run(), 0);
    else if (i === commands.length + rows.length) setTimeout(() => { set({ box: null }); searchFor(text.trim()); }, 0);
    else { const row = rows[i - commands.length]!, where = row.places.find((one) => one !== 'sent') ?? 'sent'; if (!visible().includes(row.id)) goTo(where, { box: null }); show(row.id, true); }
  };
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [here]);
  const option = (i: number, key: string, inside: React.ReactNode) => <div key={key} id={`palette-${i}`} role="option" aria-selected={i === here} className="palette-row" onPointerMove={() => { if (here !== i) setHere(i); }} onClick={() => run(i)}>{inside}</div>;
  const line = (one: Command, i: number) => option(i, one.id, <>{createElement(iconOf(one.id), { size: 16, strokeWidth: 1.5, 'aria-hidden': true })}<span className={one.note ? 'grow ellipsis' : 'grow'}>{nameOfCommand(one)}</span>{one.note && <span className="quiet small-text">{one.note}</span>}{one.keys[0] && <Kbd keys={caps(one.keys[0])} />}</>);
  const heads = q ? [] : [...new Set(commands.map((one) => one.group))];
  return <Dialog title="Commands" hideTitle onClose={close} width={560} className="palette" first="input">
    <div className="palette-field"><Search size={16} strokeWidth={1.5} aria-hidden="true" /><input role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={total ? `palette-${here}` : undefined} aria-label="Search commands and mail" placeholder="Do something, or find a thread" autoComplete="off" spellCheck={false} value={text} onChange={(event) => { setText(event.target.value); setHere(0); }}
      onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (total) setHere((here + (event.key === 'ArrowDown' ? 1 : total - 1)) % total); } if (event.key === 'Enter' && total && !composing(event.nativeEvent)) { event.preventDefault(); run(here); } }} /><kbd aria-hidden="true">Esc</kbd></div>
    <div ref={list} id="palette-list" role="listbox" aria-label="Commands and mail" className="palette-list" tabIndex={-1}>
      {q ? commands.length > 0 && <div role="group" aria-label="Commands">{commands.map(line)}</div> : heads.map((head) => <div key={head} role="group" aria-label={head}><p aria-hidden="true" className="menu-heading">{head}</p>{commands.map((one, i) => (one.group === head ? line(one, i) : null))}</div>)}
      {rows.length > 0 && <div role="group" aria-label="Mail on this device"><p aria-hidden="true" className="menu-heading">Mail on this device</p>{rows.map((one, n) => option(commands.length + n, one.id, <><Mail size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">{one.subject}</span><span className="quiet small-text ellipsis">{names(one)}</span></>))}</div>}
      {q && alone && option(commands.length + rows.length, 'search-for', <><Search size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow ellipsis">Search all mail for “{text.trim()}”</span></>)}
    </div></Dialog>;
}
function Help() {
  const groups: CommandGroup[] = ['Move', 'Choose', 'Sort', 'Write', 'With Deft', 'Go to'], can = useMail((m) => Boolean(m.deft?.defty)), boxes = useMail((m) => m.me?.mailboxes.length ?? 0);
  const all = COMMANDS.filter((one) => one.keys.length && (one.id !== 'defty' || can));
  return <Dialog title="Keyboard shortcuts" onClose={close} width={860}><div className="help" tabIndex={0} role="region" aria-label="All shortcuts">{groups.map((group) => <section key={group}><h3>{group}</h3><ul>{all.filter((one) => one.group === group).map((one) => <li key={one.id}><span>{one.name}</span><span className="either">{one.keys.map((key, i) => <span key={key}>{i > 0 && <span className="quiet"> or </span>}<Kbd keys={caps(key)} /></span>)}</span></li>)}
    {group === 'Write' && <li><span>Add Cc, or Bcc</span><span className="either"><Kbd keys={caps('mod+shift+c')} /><span className="quiet"> or </span><Kbd keys={caps('mod+shift+b')} /></span></li>}{group === 'Go to' && boxes > 0 && <li><span>A mailbox</span><Kbd keys={['1', '…', String(Math.min(9, boxes + 1))]} /></li>}</ul></section>)}</div><p className="help-note quiet">Most are the keys of Gmail. They rest while you type.</p></Dialog>;
}

// ── Asking first ────────────────────────────────────────────────
function LeaveList({ overlay }: { overlay: Extract<Overlay, { kind: 'leave-list' }> }) {
  const { way, to, from } = overlay;
  return <Dialog title={`Leave the list of ${from}?`} onClose={close} width={440} first=".btn.primary"><div className="card-form"><p>{way === 'mail' ? <>A mail goes from you to <strong>{to}</strong>. It says that you want to leave.</> : way === 'page' ? <>You can only leave this list on its own page: <strong className="address">{to}</strong></> : <>Email tells <strong>{to}</strong> that you want to leave.</>}</p>
    <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button>{way === 'page' ? <a className="btn primary" href={/^https?:\/\//i.test(to) ? to : undefined} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(close, 0)}>Open the page</a> : <button type="button" className="btn primary" onClick={() => void leaveList(overlay.message, overlay.thread, to)}>Unsubscribe</button>}</div></div></Dialog>;
}
function SignOut() {
  // Counted in every tab and in what they keep together, again and again while this is open.
  const rev = useMail((m) => m.rev), [all, setAll] = useState<Awaited<ReturnType<typeof mail.unsentAll>> | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { let on = true; const look = () => void mail.unsentAll().then((now) => { if (on) setAll(now); }, () => { if (on) setAll({ drafts: mail.drafts.unsent(), presses: mail.waiting.length, open: mail.unsure.length, forms: 0 }); }); look(); const clock = setInterval(look, 1000); return () => { on = false; clearInterval(clock); }; }, [rev]);
  const forms = useApp((s) => s.typed ?? 0) + (all?.forms ?? 0), open = all?.open ?? 0, begun = [...hear(mail).keys()], asks_ = begun.filter(isQuestion).length;
  const drafts = all?.drafts ?? 0, presses = all?.presses ?? 0, notes = begun.length - asks_, stay = notes + asks_ + open + forms, unsent = drafts + presses + stay;
  const all_ = [drafts && many(drafts, 'draft that is not saved', 'drafts that are not saved'), presses && many(presses, 'change that has not gone out', 'changes that have not gone out'), notes && many(notes, 'private note that you have begun', 'private notes that you have begun'), asks_ && many(asks_, 'question to Defty that you have begun', 'questions to Defty that you have begun'), open && many(open, 'thing for Deft that is not settled', 'things for Deft that are not settled'), forms && many(forms, 'form that is not saved', 'forms that are not saved')].filter(Boolean), what = [all_.slice(0, -1).join(', '), all_.at(-1)].filter(Boolean).join(' and ');
  if (!all) return null;
  return <Dialog title="Sign out of Email?" onClose={close} width={440} first={unsent ? '.btn.ghost' : '.btn.primary'}><div className="card-form">
    {unsent > 0 && <div className="notice unsent" data-tone="blocked" role="alert"><p><strong>There {what.startsWith('1 ') ? 'is' : 'are'} {what}.</strong> {mail.line.up && !stay ? `Wait a moment, or ${unsent === 1 ? 'it is' : 'they are'} lost.` : `${mail.line.up ? '' : 'Email cannot be reached. '}If you sign out now, ${unsent === 1 ? 'it is' : 'they are'} lost.`}</p></div>}
    <p>Your mail is deleted from this device. It stays with your mail provider.</p><p className="quiet small-text">{FAR}</p>
    <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Stay signed in</button><button type="button" className={unsent ? 'btn danger' : 'btn primary'} aria-busy={busy} disabled={busy} onClick={() => { setBusy(true); void mail.signOut().finally(close); }}>{unsent ? `Sign out and lose ${unsent === 1 ? 'it' : 'them'}` : 'Sign out'}</button></div></div></Dialog>;
}

/** Something was typed under it. Escape means that it stays. */
function ThrowAway({ overlay }: { overlay: Extract<Overlay, { kind: 'throw' }> }) {
  // It was on its way, and is saved by now: there is nothing left to ask about, whatever is typed in another form.
  const { go } = overlay, [forms] = useState(() => get().typed ?? 0), some = useApp((s) => Boolean(s.typed && s.typed >= forms));
  useEffect(() => { if (!some) closeWindow(overlay); }, [some, overlay]);
  return <Dialog title="Throw it away?" onClose={close} width={360} first=".btn.ghost"><div className="card-form"><p>What you typed is not saved.</p>
    <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Keep it</button><button type="button" className="btn danger" onClick={() => { close(); set({ sure: true }); try { go(); } finally { set({ sure: false }); } }}>Throw it away</button></div></div></Dialog>;
}

// ── Menus for threads ───────────────────────────────────────────
function MenuFor({ overlay }: { overlay: Extract<Overlay, { ids: string[] }> }) {
  const { ids, kind, at: here } = overlay, rev = useMail((m) => (kind === 'label' ? m.rev : 0)), away = () => set((s) => (s.overlay === overlay ? { overlay: null } : {}));
  const anchor = useMemo(() => {
    if (here) return here;
    const chip = kind === 'remind' && !get().selected.size ? document.querySelector('.thread .wait-chip') : null;
    if (chip) return chip.getBoundingClientRect();
    const names_ = { snooze: ['Snooze'], label: ['Label', 'More'], move: ['Move to', 'More'], more: ['More'], remind: ['Remind me if nobody answers', 'More'] }[kind], bar = document.querySelector(get().selected.size ? '.chosen-bar' : '.thread-bar');
    return names_.map((name) => bar?.querySelector(`[aria-label="${name}"]`)).find(Boolean)?.getBoundingClientRect() ?? null;
  }, [kind, here]);
  const rows = ids.flatMap((id) => mail.book.row(id) ?? []), [first] = rows, boxes = new Set(rows.map((one) => one.mailbox)), labels = (mail.me?.labels ?? []).filter((one) => boxes.size === 1 && boxes.has(one.mailbox));
  void rev;
  if (!first) return null;
  if (kind === 'snooze') return <Menu label="Snooze until" anchor={anchor} onClose={away} items={timeItems((t) => snooze(ids, t), 'Snooze')} />;
  if (kind === 'remind') return <Menu label="Remind me if nobody answers" anchor={anchor} onClose={away} items={remindItems((when) => remind(ids, when && ('at' in when ? when.at : at(when.days, 8))), rows.some((one) => one.waits) ? { at: 0 } : null)} />;
  if (kind === 'label') {
    const mine = labels.filter((one) => one.kind === 'label'), folders = labels.filter((one) => one.kind === 'folder');
    const items: MenuItem[] = [...mine.map((one): MenuItem => { const on = rows.every((row) => row.labels.includes(one.id)); return { label: one.name, mark: <LabelMark label={one} />, on, many: true, run: () => toggleLabel(ids, one.id, !on) }; }), ...(folders.length ? [{ heading: 'Move to a folder' }, ...folders.map((one): MenuItem => ({ label: one.name, mark: <LabelMark label={one} />, on: rows.every((row) => row.labels.includes(one.id)), run: () => putLabel(ids, one.id) }))] : [])];
    if (boxes.size > 1) return <Menu label="Label" anchor={anchor} onClose={away} items={[{ heading: 'These are from more than one mailbox. Choose from one at a time.' }, { label: 'Close', run: () => {} }]} />;
    const what = mail.mailbox(first.mailbox)?.can.labels === false ? 'folder' : 'label', chosen = get().selected;
    // The threads stay chosen while a new one is made for them.
    const go = (more: { chosen?: string[] }) => () => setTimeout(() => set({ overlay: { kind: 'labels', box: first.mailbox, ...more }, ...(more.chosen ? { selected: chosen } : {}) }), 0);
    return <Menu label="Label" anchor={anchor} onClose={() => { away(); set({ selected: new Set() }); }} items={[...(items.length ? items : [{ heading: `This mailbox has no ${what}s yet.` }]), { label: `New ${what}`, icon: Plus, run: go({ chosen: ids }) }, ...(items.length ? [{ label: `Change ${what}s`, icon: Pencil, run: go({}) }] : []), ...always(ids)]} />;
  }
  if (kind === 'move') {
    const to = (['inbox', 'archive', 'spam', 'bin'] as const).filter((one) => !rows.every((row) => row.places.includes(one)));
    return <Menu label="Move to" anchor={anchor} onClose={away} items={[
      ...(rows.every((row) => row.places.includes('inbox')) ? [{ heading: 'In the inbox' }, ...GROUPS.map((one): MenuItem => ({ label: one.name, on: first.group === one.id, run: () => regroup(ids, one.id) }))] : []),
      { heading: 'Somewhere else' }, ...to.map((one): MenuItem => ({ label: placeOf(one).name, icon: { inbox: CornerUpLeft, archive: Archive, spam: ShieldAlert, bin: Trash2 }[one], run: () => moveTo(ids, one) })),
      ...labels.filter((one) => one.kind === 'folder').map((one): MenuItem => ({ label: one.name, mark: <LabelMark label={one} />, on: rows.every((row) => row.labels.includes(one.id)), run: () => putLabel(ids, one.id) })),
    ]} />;
  }
  const items = moreItems(ids, first, here);
  return <Menu label="More" anchor={anchor} onClose={away} items={items.length ? items : [{ heading: 'You can only read this mail.' }, { label: 'Close', run: () => {} }]} />;
}
/** A rule for mail like this, where all of it is from one sender. */
const always = (ids: string[]): MenuItem[] => (mayRule(ids) ? [{ label: 'Always do this with such mail', icon: ListFilter, run: () => setTimeout(() => set({ overlay: { kind: 'rule', of: ids } }), 0) }] : []);
/** Settings that somebody is in the middle of go for this too. One question is enough for both steps, and an answer begins when they have gone. */
const answer = (id: string, mode: 'reply' | 'forward'): void => { if (asks(get().setup && get().typed, () => answer(id, mode))) return; flushSync(() => show(id, true)); compose(mode); };
/** `at`: it was opened in the list, where the buttons over a thread are not beside it. */
function moreItems(ids: string[], first: ThreadRow, at?: DOMRect): MenuItem[] {
  const may = ids.some((id) => maySort(id)), box = mail.mailbox(first.mailbox), unread = hasUnread(ids), starred = !lacksStar(ids), back = toInbox(ids);
  const phone = isPhone(), one = ids.length === 1 ? mail.threads.get(ids[0]!) : undefined, them = one && lastFrom(one.messages), over = (kind: 'move' | 'label' | 'snooze') => () => setTimeout(() => set({ overlay: { kind, ids, ...(at ? { at } : {}) } }), 0);
  return [
    ...(at && ids.length === 1 && maySend(first.id) ? [{ label: 'Reply', icon: CornerUpLeft, run: () => answer(first.id, 'reply') }, { label: 'Forward', icon: Forward, run: () => answer(first.id, 'forward') }] as MenuItem[] : []),
    ...(at && may ? [{ label: archiveWord(ids), icon: back ? CornerUpLeft : Archive, keys: ['E'], run: () => archive(ids) }, { label: 'Snooze', icon: Clock, keys: ['B'], run: over('snooze') }] as MenuItem[] : []),
    ...(at && ids.length === 1 ? [{ label: 'Make a task', icon: SquareCheck, keys: ['T'], run: () => setTimeout(() => set({ overlay: { kind: 'task', id: first.id } }), 0) }] : []),
    ...(phone && one && maySend(first.id) ? [{ label: 'Reply all', icon: ReplyAll, run: () => compose('all') }, { label: 'Forward', icon: Forward, run: () => compose('forward') }] as MenuItem[] : []),
    ...(phone && one ? [{ label: 'Save to Knowledge', icon: BookPlus, run: () => setTimeout(() => set({ overlay: { kind: 'save', id: ids[0]! } }), 0) }] as MenuItem[] : []),
    ...(may ? [{ label: unread ? 'Mark read' : 'Mark unread', icon: unread ? MailOpen : Mail, keys: caps(unread ? 'shift+i' : 'shift+u'), run: () => { markRead(ids, Boolean(unread)); if (phone) set({ opened: false }); } },
    ...(phone ? [] : [{ label: starred ? 'Remove the star' : 'Star', icon: Star, keys: ['S'], run: () => toggleStar(ids) }]),
    { label: 'Label', icon: Tag, keys: ['L'], run: over('label') }, { label: 'Move to', icon: MoveRight, keys: ['V'], run: over('move') },
    ...(first.places.includes('inbox') || (at && back) ? [] : [{ label: 'Back to the inbox', icon: CornerUpLeft, run: () => moveTo(ids, 'inbox') }])] as MenuItem[] : []),
    ...always(ids),
    ...(ids.some(waitsFor) ? [{ label: 'Remind me if nobody answers', icon: Bell, keys: ['W'], run: () => setTimeout(() => set({ overlay: { kind: 'remind', ids: ids.filter(waitsFor), ...(at ? { at } : {}) } }), 0) }] : []),
    ...(one ? [{ label: 'Make an event', icon: CalendarPlus, run: () => setTimeout(() => set({ overlay: { kind: 'event', id: one.id } }), 0) }] : []),
    ...(one ? [{ label: 'Print', icon: Printer, run: () => void printThread(one) }] : []),
    ...(them ? [{ label: 'Save the original', icon: FileCode, run: () => void original(them.id) }] : []),
    ...(may ? [{ label: first.places.includes('spam') ? 'Not spam' : 'Mark as spam', icon: ShieldAlert, keys: ['!'], run: () => moveTo(ids, first.places.includes('spam') ? 'inbox' : 'spam') }] : []),
    ...(them && !them.mine && box?.may === 'manage' ? [{ label: `Block ${nameOf(them.from)}`, icon: Ban, run: () => block(first, them.from.email) }] : []),
    ...(may ? [{ label: 'Delete', icon: Trash2, keys: ['#'], danger: true, run: () => moveTo(ids, 'bin') }] : []),
  ];
}
function Boxes() {
  const boxes = useMail((m) => m.me?.mailboxes) ?? [], box = useApp((s) => s.box), where = useApp((s) => s.where);
  return <Menu label="Mailbox" onClose={close} items={[{ label: 'All mailboxes', icon: Mails, on: !box, run: () => goTo(where, { box: null }) }, ...boxes.map((one): MenuItem => ({ label: one.name, note: one.shared ? 'Shared' : 'Only you', mark: <BoxMark id={one.id} name={one.name} />, on: box === one.id, run: () => goTo(where, { box: one.id }) }))]} />;
}

/** Those of the person first, then the ones for everybody who sends from this mailbox. */
function RepliesMenu({ overlay }: { overlay: Extract<Overlay, { kind: 'replies' }> }) {
  const all = forBox(useMail((m) => m.replies), overlay.box), box = useMail((m) => m.mailbox(overlay.box)), line = (one: (typeof all)[number]): MenuItem => ({ label: one.name, icon: MessageSquareText, run: () => overlay.run(one) });
  const mine = all.filter((one) => one.mailbox === null), theirs = all.filter((one) => one.mailbox !== null);
  return <Menu label="Saved replies" anchor={overlay.anchor} onClose={() => set((s) => (s.overlay === overlay ? { overlay: null } : {}))} items={[
    ...(all.length ? mine.map(line) : [{ heading: 'You have no saved replies yet.' }]), ...(theirs.length ? [{ heading: `Everybody who sends from ${box?.name ?? 'here'}` }, ...theirs.map(line), { heading: 'More' }] : []),
    { label: 'Save as reply', icon: BookmarkPlus, run: overlay.keep }, { label: 'Change saved replies', icon: Pencil, run: () => set({ setup: 'replies' }) }]} />;
}

/** What was opened last lies on top. What it was opened over stays as it is. */
export function Overlays() {
  const all: Overlay[] = [];
  for (let one = useApp((s) => s.overlay); one; one = one.under ?? null) all.unshift(one);
  return <>{all.map((one) => <Over key={nameOfWindow(one)} overlay={one} />)}</>;
}
function Over({ overlay }: { overlay: Overlay }) {
  switch (overlay.kind) {
    case 'palette': return <Palette />;
    case 'help': return <Help />;
    case 'later': return <Menu label={overlay.title} anchor={overlay.anchor} align="end" onClose={() => set((s) => (s.overlay === overlay ? { overlay: null } : {}))} items={timeItems(overlay.run, overlay.verb)} />;
    case 'if-nobody': return <Menu label="Remind me if nobody answers" anchor={overlay.anchor} align="end" onClose={() => set((s) => (s.overlay === overlay ? { overlay: null } : {}))} items={remindItems(overlay.run, overlay.on)} />;
    case 'replies': return <RepliesMenu overlay={overlay} />;
    case 'save-reply': return <SaveReply overlay={overlay} />;
    case 'task': return <TaskCard id={overlay.id} {...(overlay.picked ? { picked: overlay.picked } : {})} {...(overlay.kept ? { kept: overlay.kept } : {})} />;
    case 'save': return <SaveCard id={overlay.id} {...(overlay.picked ? { picked: overlay.picked } : {})} {...(overlay.kept ? { kept: overlay.kept } : {})} />;
    case 'event': return <EventCard id={overlay.id} {...(overlay.invite ? { invite: overlay.invite } : {})} {...(overlay.kept ? { kept: overlay.kept } : {})} {...(overlay.told ? { told: overlay.told } : {})} />;
    case 'files': return <FilesView files={overlay.files} start={overlay.at} message={overlay.message} thread={overlay.thread} {...(overlay.told ? { told: overlay.told } : {})} />;
    case 'details': return <Dialog title="Details" onClose={close} width={360} className="side-sheet"><Rail /></Dialog>;
    case 'menu': return <Dialog title="Places" onClose={close} width={320} className="drawer"><Places onGo={close} /></Dialog>;
    case 'boxes': return <Boxes />;
    case 'labels': return <Labels overlay={overlay} />;
    case 'leave-list': return <LeaveList overlay={overlay} />;
    case 'sign-out': return <SignOut />;
    case 'throw': return <ThrowAway overlay={overlay} />;
    case 'rule': return <RuleWindow overlay={overlay} />;
    case 'away': return <AwayWindow overlay={overlay} />;
    default: return <MenuFor key={overlay.kind + overlay.ids.join()} overlay={overlay} />;
  }
}
export { ask };
