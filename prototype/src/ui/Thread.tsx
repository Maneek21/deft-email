import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Archive, ArrowLeft, BookOpen, Building2, CalendarDays, Clock, CornerUpLeft, EllipsisVertical, Forward, ImageOff, Lock, MapPin, PanelRight, PenLine, ReplyAll, SquareCheck, Trash2 } from 'lucide-react';
import type { Attachment, Message, Thread as ThreadType } from '../lib/types';
import { get, set, toast, useApp } from '../lib/store';
import { archive, answerInvite, cancelScheduled, compose, editFailed, many, moveTo, openDraft, resend, targets, toggleUnread } from '../lib/actions';
import { command, runCommand, showDetails, startDefty } from '../lib/commands';
import { firstName, mailbox, person } from '../data/people';
import { ago, clock, dayName, when, whenFull } from '../lib/time';
import { gist, size } from '../lib/html';
import { REMOTE } from '../data/newsletters';
import { Avatar, DeftyMark, IconButton, Kbd, KindIcon, StatusMark, usePhone } from './bits';
import { Composer } from './Composer';
import { DeftyDock } from './Defty';
import { Preview } from '../data/previews';

const short = (id: string) => { const box = ['hello@saltmarsh.example', 'accounts@saltmarsh.example'].includes(id); return id === 'ines' ? 'me' : box ? `${id.split('@')[0]}@` : firstName(id); };

/** HTML mail in a frame of its own: no scripts, its styles stay inside, and pictures wait until the person asks. */
function HtmlMail({ page, title }: { page: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null), [height, setHeight] = useState(320), [pictures, setPictures] = useState(false);
  const remote = page.includes('data-remote');
  const doc = useMemo(() => page.replace(/data-remote="(\w+)"/g, (whole, name: string) => (pictures ? `src="${REMOTE[name]}"` : whole)), [page, pictures]);
  const ready = () => {
    const inside = frame.current?.contentDocument;
    if (!inside) return;
    const fit = () => setHeight(Math.ceil(inside.documentElement.getBoundingClientRect().height) || 320);
    fit();
    new ResizeObserver(fit).observe(inside.body);
    inside.addEventListener('click', (event) => { const link = (event.target as Element).closest('a'); if (link) { event.preventDefault(); toast(`This link goes to ${new URL(link.href).host}. It is made up, so nothing opens.`); } });
    inside.addEventListener('keydown', (event) => frame.current?.dispatchEvent(new KeyboardEvent('keydown', { key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, bubbles: true, cancelable: true })));
  };
  return <div className="html-mail">
    {remote && !pictures && <div className="line-note"><ImageOff size={14} strokeWidth={1.5} aria-hidden="true" /><span className="grow">Pictures are off, so the sender does not learn that you opened this.</span><button type="button" className="btn ghost small" onClick={() => setPictures(true)}>Show pictures</button></div>}
    <iframe ref={frame} title={title} sandbox="allow-same-origin" srcDoc={doc} style={{ height }} onLoad={ready} scrolling="no" />
  </div>;
}

export function Files({ files, thread }: { files: Attachment[]; thread?: string }) {
  return <ul className="files" aria-label={many(files.length, 'file')}>{files.map((file, i) => (
    <li key={file.id}><button type="button" className="file" onClick={() => set({ overlay: { kind: 'files', files, at: i, thread } })}>
      <span className="file-tile" data-kind={file.kind}>{file.kind === 'image' && file.preview ? <Preview name={file.preview} small /> : <KindIcon kind={file.kind} size={18} />}</span>
      <span className="file-text"><span className="file-name">{file.name}</span><span className="file-size">{size(file.size)}</span></span>
    </button></li>))}</ul>;
}

function InviteCard({ message, thread }: { message: Message; thread: string }) {
  const invite = message.invite!, events = useApp((s) => s.events);
  const clash = events.find((one) => one.thread !== thread && one.start < invite.end && one.end > invite.start);
  const ANSWERS = [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']] as const;
  return <div className="invite">
    <span className="invite-day" aria-hidden="true"><span>{new Date(invite.start).toLocaleDateString('en-US', { month: 'short' })}</span><strong>{new Date(invite.start).getDate()}</strong></span>
    <div className="grow"><p className="invite-title">{invite.title}</p>
      <p><CalendarDays size={13} strokeWidth={1.5} aria-hidden="true" />{dayName(invite.start)}, {clock(invite.start)} to {clock(invite.end)}</p>
      <p><MapPin size={13} strokeWidth={1.5} aria-hidden="true" />{invite.place}</p>
      <p className="invite-free" data-clash={Boolean(clash) || undefined}>{clash ? `You have ${clash.title} at that time.` : 'You are free then.'}</p></div>
    <div className="segments" role="group" aria-label="Your answer">{ANSWERS.map(([id, name]) => <button key={id} type="button" aria-pressed={invite.answer === id} onClick={() => answerInvite(thread, message.id, id)}>{name}</button>)}</div>
  </div>;
}

function State({ thread, message }: { thread: string; message: Message }) {
  const d = message.delivery;
  if (!d) return null;
  if (d.state === 'sending') return <p className="delivery" role="status"><span className="ring" aria-hidden="true" />Sending</p>;
  if (d.state === 'queued') return <p className="delivery"><Clock size={13} aria-hidden="true" />Goes out when you are back online</p>;
  if (d.state === 'scheduled') return <p className="delivery"><Clock size={13} aria-hidden="true" />Goes out {whenFull(d.at)}<button type="button" className="btn ghost small" onClick={() => cancelScheduled(thread, message.id)}>Stop and edit</button></p>;
  return <div className="notice failed" data-tone="blocked" role="alert"><AlertCircle size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>Not sent.</strong> {d.why}</p><span className="notice-do"><button type="button" className="btn primary small" onClick={() => resend(thread, message.id, true)}>{d.fix}</button><button type="button" className="btn secondary small" onClick={() => resend(thread, message.id, false)}>Try again</button><button type="button" className="btn ghost small" onClick={() => editFailed(thread, message.id)}>Edit</button></span></div>;
}

const MessageView = memo(function MessageView({ message, thread, index, open, only, onToggle, flash }: { message: Message; thread: string; index: number; open: boolean; only: boolean; onToggle: (id: string) => void; flash: boolean }) {
  const [quoted, setQuoted] = useState(false), [who, setWho] = useState(false);
  const from = person(message.from);
  if (!open) return <li className="message folded" data-message={index}><button type="button" onClick={() => onToggle(message.id)} aria-expanded={false}><Avatar id={message.from} size={24} /><span className="folded-name">{message.from === 'ines' ? 'Me' : firstName(message.from)}</span><span className="folded-text">{gist(message.html)}</span><time>{when(message.at)}</time></button></li>;
  const to = message.to.map(short), cc = message.cc?.map(short);
  return <li className="message" data-message={index} data-flash={flash || undefined}>
    <div className="message-head">
      {only ? <Avatar id={message.from} size={32} /> : <button type="button" className="face" aria-label="Fold this message" data-tip="Fold this message" aria-expanded onClick={() => onToggle(message.id)}><Avatar id={message.from} size={32} /></button>}
      <div className="grow"><p className="message-from"><strong>{from.name}</strong>{from.org && !from.team && from.org !== from.name && <span className="message-org">{from.org}</span>}</p>
        <p className="message-to"><button type="button" className="plain" aria-expanded={who} onClick={() => setWho(!who)}>to {to.join(', ')}{cc ? `, cc ${cc.join(', ')}` : ''}</button></p></div>
      <time>{whenFull(message.at)}</time>
    </div>
    {who && <dl className="who"><dt>From</dt><dd>{from.name} &lt;{from.email}&gt;</dd><dt>To</dt><dd>{message.to.map((id) => person(id).email).join(', ')}</dd>{message.cc && <><dt>Cc</dt><dd>{message.cc.map((id) => person(id).email).join(', ')}</dd></>}</dl>}
    <div className="message-body">
      {message.page ? <HtmlMail page={message.page} title={`Message from ${from.name}`} /> : <div className="prose" dangerouslySetInnerHTML={{ __html: message.html }} />}
      {message.invite && <InviteCard message={message} thread={thread} />}
      {message.quoted && <><button type="button" className="quoted-button" aria-expanded={quoted} aria-label={quoted ? 'Hide quoted text' : 'Show quoted text'} data-tip={quoted ? 'Hide quoted text' : 'Show quoted text'} onClick={() => setQuoted(!quoted)}>···</button>{quoted && <blockquote className="quoted">{message.quoted}</blockquote>}</>}
      {message.files && <Files files={message.files} thread={thread} />}
      <State thread={thread} message={message} />
    </div>
  </li>;
});

/** The words a colleague is writing right now, a few letters at a time. */
function Colleague({ thread }: { thread: ThreadType }) {
  const { who, since, text } = thread.replying!, [open, setOpen] = useState(false), [length, setLength] = useState(Math.round(text.length * 0.55));
  useEffect(() => { const timer = setInterval(() => setLength((n) => (n >= text.length ? n : n + 1 + Math.round(Math.random() * 2))), 260); return () => clearInterval(timer); }, [text.length]);
  return <div className="colleague" data-tone="progress"><Avatar id={who} size={24} /><p className="grow"><strong>{firstName(who)} is writing a reply</strong><span className="quiet"> since {clock(since)}</span></p>
    <button type="button" className="btn ghost small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Read along'}</button>
    {open && <p className="colleague-text">{text.slice(0, length)}<span className="caret" aria-hidden="true" /></p>}</div>;
}

export function Thread() {
  const wanted = useApp((s) => s.current), id = useDeferredValue(wanted);
  const thread = useApp((s) => (id ? s.threads[id] : undefined));
  const chosen = useApp((s) => s.selected.size), draftOpen = useApp((s) => s.draftOpen), draft = useApp((s) => (s.draftOpen ? s.drafts[s.draftOpen] : undefined));
  if (draft && draftOpen && !draft.thread) return <Composer key={draftOpen} draft={draft} />;
  if (chosen > 1) return <Chosen n={chosen} />;
  if (!thread) return <Nothing />;
  return <OneThread key={thread.id} thread={thread} />;
}

function OneThread({ thread }: { thread: ThreadType }) {
  const phone = usePhone(), Title = phone ? 'h1' : 'h2', scroll = useRef<HTMLDivElement>(null), msgs = thread.msgs;
  const draft = useApp((s) => (s.draftOpen && s.drafts[s.draftOpen]?.thread === thread.id ? s.drafts[s.draftOpen] : undefined));
  const waiting = useApp((s) => Object.values(s.drafts).find((one) => one.thread === thread.id)), defty = useApp((s) => (s.defty?.thread === thread.id ? s.defty : null)), rail = useApp((s) => s.rail);
  const [open, setOpen] = useState<Set<string>>(() => new Set([msgs[msgs.length - 1].id, ...msgs.filter((one) => one.delivery).map((one) => one.id)]));
  const [unfolded, setUnfolded] = useState(msgs.length <= 5), [flash, setFlash] = useState(0);
  const count = useRef(msgs.length);
  const toggle = useMemo(() => (one: string) => setOpen((old) => { const next = new Set(old); if (next.has(one)) next.delete(one); else next.add(one); return next; }), []);
  useEffect(() => { if (msgs.length > count.current) setOpen((old) => new Set(old).add(msgs[msgs.length - 1].id)); count.current = msgs.length; }, [msgs]);
  // The newest message starts at the top of what is seen, not its last line.
  const settled = useRef(false);
  useLayoutEffect(() => { if (settled.current) return; settled.current = true; const el = scroll.current!, last = el.querySelector<HTMLElement>('.message:last-child'); if (last && last.offsetTop + last.offsetHeight > el.clientHeight && last.offsetTop > el.clientHeight * 0.4) el.scrollTop = Math.max(0, last.offsetTop - 60); }, []);
  useEffect(() => { if (msgs[msgs.length - 1].from === 'ines' && msgs[msgs.length - 1].delivery) scroll.current?.scrollTo({ top: 1e6 }); }, [msgs]);
  // While the person writes or asks, the message they answer stays in sight above the editor.
  const busy = draft?.id ?? (defty ? defty.phase === 'answer' ? 'answer' : 'ask' : '');
  useLayoutEffect(() => { if (!busy) return; const el = scroll.current!, theirs = [...el.querySelectorAll<HTMLElement>('.message:not(.folded)')].pop(); if (theirs && theirs.offsetTop + theirs.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = theirs.offsetTop + 1; }, [busy]);
  const goTo = (n: number) => { setUnfolded(true); setOpen((old) => new Set(old).add(msgs[n - 1].id)); setFlash(n); requestAnimationFrame(() => requestAnimationFrame(() => scroll.current?.querySelector(`[data-message="${n}"]`)?.scrollIntoView({ block: 'center' }))); setTimeout(() => setFlash(0), 1800); };
  useEffect(() => { const on = (event: Event) => goTo((event as CustomEvent<number>).detail); addEventListener('go-to-message', on); return () => removeEventListener('go-to-message', on); }); // eslint-disable-line react-hooks/exhaustive-deps

  const hidden = unfolded ? 0 : msgs.length - 3, everyone = new Set([...msgs[msgs.length - 1].to, ...(msgs[msgs.length - 1].cc ?? []), msgs[msgs.length - 1].from]).size > 2;
  const view = (message: Message) => <MessageView key={message.id} message={message} thread={thread.id} index={msgs.indexOf(message) + 1} open={open.has(message.id)} only={msgs.length === 1} onToggle={toggle} flash={flash === msgs.indexOf(message) + 1} />;
  const writing = draft && !phone;
  return (
    <article className="thread" aria-label={thread.subject}>
      <div className="thread-bar">
        {phone ? <IconButton icon={ArrowLeft} size={20} label="Back to the list" onClick={() => set({ opened: false, draftOpen: null, defty: null })} /> : <>
          <IconButton icon={Archive} label={thread.place === 'archive' ? 'Back to the inbox' : 'Archive'} keys="E" onClick={() => archive([thread.id])} />
          <IconButton icon={Clock} label="Snooze" keys="B" onClick={() => set({ overlay: { kind: 'snooze', ids: [thread.id] } })} />
          <IconButton icon={Trash2} label="Delete" keys="#" onClick={() => moveTo([thread.id], 'bin')} />
          <IconButton icon={EllipsisVertical} label="More" aria-haspopup="menu" onClick={() => set({ overlay: { kind: 'more', ids: [thread.id] } })} /></>}
        <span className="grow" />
        {!phone && <button type="button" className="pill" data-tip="Make a task" data-keys="T" onClick={() => runCommand('task')}><SquareCheck size={14} strokeWidth={1.7} aria-hidden="true" />Task</button>}
        {!phone && <button type="button" className="pill" data-tip="Save to Knowledge" data-keys="S" onClick={() => runCommand('save')}><BookOpen size={14} strokeWidth={1.7} aria-hidden="true" />Save</button>}
        <button type="button" className="pill" data-tip="Ask Defty" data-keys="D" aria-pressed={Boolean(defty)} onClick={startDefty}><DeftyMark size={16} />Ask Defty</button>
        <IconButton icon={PanelRight} size={phone ? 20 : 16} label={rail && !phone ? 'Hide details' : 'Show details'} keys="I" onClick={showDetails} />
      </div>
      <div ref={scroll} className="thread-scroll" data-thread-scroll tabIndex={0} role="region" aria-label="Messages" onScroll={(event) => event.currentTarget.parentElement!.toggleAttribute('data-scrolled', event.currentTarget.scrollTop > 2)}>
        <header className="thread-head"><Title className="place-title">{thread.subject}</Title><Links thread={thread} /></header>
        <ol className="messages">
          {view(msgs[0])}
          {!unfolded && hidden > 0 && <li className="fold"><button type="button" onClick={() => setUnfolded(true)}>{many(hidden, 'earlier message')}</button></li>}
          {msgs.slice(1).filter((_, i) => unfolded || i >= hidden).map(view)}
        </ol>
      </div>
      <div className="thread-foot">
        {thread.replying && <Colleague thread={thread} />}
        {writing ? <Composer key={draft.id} draft={draft} thread={thread} /> : defty ? <DeftyDock state={defty} thread={thread} />
          : !phone && <div className="reply-row">{waiting ? <button type="button" className="btn primary" onClick={() => openDraft(waiting.id)}><PenLine size={14} aria-hidden="true" />Go on with your reply</button> : <>
            <button type="button" className="btn secondary" data-tip="Reply" data-keys="R" onClick={() => compose('reply')}><CornerUpLeft size={14} aria-hidden="true" />Reply</button>
            {everyone && <button type="button" className="btn secondary" data-tip="Reply all" data-keys="A" onClick={() => compose('all')}><ReplyAll size={14} aria-hidden="true" />Reply all</button>}
            <button type="button" className="btn secondary" data-tip="Forward" data-keys="F" onClick={() => compose('forward')}><Forward size={14} aria-hidden="true" />Forward</button></>}</div>}
      </div>
      {draft && phone && <Composer key={draft.id} draft={draft} thread={thread} />}
    </article>
  );
}

/** What this thread belongs to in Deft. Each opens the thing itself. */
function Links({ thread }: { thread: ThreadType }) {
  const clients = useApp((s) => s.clients), tasks = useApp((s) => s.tasks), knowledge = useApp((s) => s.knowledge), notes = useApp((s) => s.notes);
  const firm = clients.find((one) => one.id === thread.client), made = tasks.filter((one) => one.thread === thread.id), kept = knowledge.filter((one) => one.thread === thread.id), said = notes.filter((one) => one.thread === thread.id);
  return <div className="links">
    {mailbox(thread.box).shared && <span className="chip">{mailbox(thread.box).email}</span>}
    {firm && <button type="button" className="chip" onClick={() => set({ view: 'contacts', openTask: firm.id })}><Building2 size={12} aria-hidden="true" />{firm.name}</button>}
    {made.map((one) => <button key={one.key} type="button" className="chip" onClick={() => set({ overlay: { kind: 'taskview', key: one.key } })}><StatusMark status={one.status} size={12} /><span className="ellipsis">{one.title}</span></button>)}
    {kept.map((one) => <button key={one.id} type="button" className="chip" onClick={() => set({ overlay: { kind: 'knowledge', id: one.id } })}><BookOpen size={12} aria-hidden="true" /><span className="ellipsis">{one.title}</span></button>)}
    {said.length > 0 && <button type="button" className="chip note-chip" onClick={() => runCommand('note')}><Lock size={12} aria-hidden="true" />{many(said.length, 'private note')}</button>}
  </div>;
}

const Hint = ({ id, name }: { id: string; name?: string }) => { const one = command(id); return <li><button type="button" onClick={() => runCommand(id)}><one.icon size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">{name ?? one.name}</span><Kbd keys={one.keys!} /></button></li>; };
function Nothing() {
  const needs = useApp((s) => Object.values(s.threads).filter((one) => one.place === 'inbox' && one.group === 'needs' && (s.box === 'all' || one.box === s.box)).length), some = useApp((s) => Object.values(s.threads).some((one) => one.place === 'inbox')), inbox = useApp((s) => s.where === 'inbox' && s.search === null);
  const [title, text] = !inbox ? ['Nothing open', 'Choose something from the list.'] : needs ? [`${many(needs, 'thread needs', 'threads need')} you`, 'Open one from the list, or start with the first.'] : some ? ['Nothing needs you', 'Everything else can wait.'] : ['All done', 'Enjoy the quiet.'];
  return <div className="nothing"><div><h2 className="place-title">{title}</h2><p>{text}</p><ul className="hints">{inbox && needs > 0 && <Hint id="next" name="Open the first" />}<Hint id="new" /><Hint id="search" /><Hint id="help" /></ul></div></div>;
}
function Chosen({ n }: { n: number }) {
  return <div className="nothing"><div><h2 className="place-title">{many(n, 'thread')} chosen</h2><p>What should happen to them?</p><ul className="hints">{['archive', 'snooze', 'unread', 'task', 'move', 'delete'].map((id) => <Hint key={id} id={id} />)}</ul></div></div>;
}
export { ago, get, targets, toggleUnread };
