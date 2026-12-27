import '../styles/later.css';
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Archive, ArrowLeft, Bell, BellOff, BookOpen, CalendarDays, ChevronDown, ChevronRight, ChevronUp, CircleDashed, Clock, CornerUpLeft, EllipsisVertical, Forward, Lock, MapPin, PanelRight, PenLine, Repeat, ReplyAll, ShieldAlert, SquareCheck, Star, Trash2 } from 'lucide-react';
import type { Address, Attachment, Invite, Message, Thread as ThreadType, ThreadRow } from '../../../shared/types.ts';
import { archive, archiveWord, goTo, moveTo, show, sortable, step, targets, toggleStar } from '../lib/actions.ts';
import { hasStep, stepTo } from '../lib/deeds.ts';
import '../team/early.ts';
import { givable } from '../team/give.ts';
import { leaveThread } from '../lib/back.ts';
import { askDefty, command, into, intoThread, runCommand, showDetails } from '../lib/commands.ts';
import { clean } from '../lib/html.ts';
import { mute } from '../lib/mute.ts';
import { calledBefore, get, mail, maySend, maySort, set, toast, useApp, useMail, useToday, whenBack, whoHas } from '../lib/store.ts';
import { clock, dayDiff, when, whenFull, whenIn } from '../lib/time.ts';
import { dateHere, dayName, monthShort } from '../lib/dates.ts';
import { onScreen } from '../lib/lists.ts';
import { fileKind, size } from '../lib/files.ts';
import { firstName, gist, many, nameOf, names, unanswered } from '../lib/text.ts';
import { answerInvite, stopPress } from '../write/going.ts';
import { compose, openDraft } from '../write/index.tsx';
import { Asks } from '../agents/asks.tsx';
import { LinkChips } from '../deft/links.tsx';
import { RuledLine } from '../rules/Line.tsx';
import { Writing } from '../write/Writing.tsx';
import { WaitsLine } from '../write/Underway.tsx';
import { Avatar, IconButton, Kbd, usePhone } from './bits.tsx';
import { DeftyMark, KindIcon } from './Dialog.tsx';
import { fetched } from '../data/client.ts';
import { caps, iconOf } from './icons.ts';
import { fills } from './List.tsx';
import { MessageFrame, showsFrom } from './MessageFrame.tsx';
import { Broken, Fence, part } from './Part.tsx';
import { Sending } from './Sending.tsx';
import { LabelMark } from './Shell.tsx';

const Defty = part(() => import('./Defty.tsx'), (it) => it.Defty);

/** "me", the first name, or the mailbox: enough to know who it went to. */
function useShort() {
  const me = useMail((m) => m.me);
  return (who: Address) => (who.email === me?.person.email ? 'me' : me?.mailboxes.some((one) => one.email === who.email) ? `${who.email.split('@')[0]}@` : firstName(who));
}

/** Where a name is cut, its end still says what kind of file it is. */
const FileName = ({ name }: { name: string }) => { const [, stem = name, end = ''] = /^(.+)(\.\w{1,5})$/.exec(name) ?? []; return <><span className="sr-only">{name}, </span><span className="file-name" aria-hidden="true"><span className="ellipsis">{stem}</span>{end}</span></>; };
export function Files({ files, message }: { files: Attachment[]; message: Message }) {
  return <ul className="files" aria-label={many(files.length, 'file')}>{files.map((file, i) => { const kind = fileKind(file.type, file.name); return (
    <li key={file.id}><button type="button" className="file" title={file.name} onClick={() => set({ overlay: { kind: 'files', files, at: i, message: message.id, thread: message.thread } })}>
      <span className="file-tile"><KindIcon kind={kind} size={18} /></span>
      <span className="file-text"><FileName name={file.name} /><span className="file-size">{size(file.size)}</span></span>
    </button></li>); })}</ul>;
}

function InviteCard({ invite, message }: { invite: Invite; message: Message }) {
  // The answer shows at once, and goes back when it was refused.
  const waiting = useMail((m) => m.waitingFor(message.thread, 'answerInvite').at(-1)), what = waiting?.what, pressed = what?.is === 'ask' && what.ask.name === 'answerInvite' && what.ask.at.id === message.id ? what.ask.in.answer : null, answer = pressed ?? invite.answer, up = useMail((m) => m.line.up), may = useMail((m) => maySend(message.thread, m)), back = useMail(whenBack);
  // It ends when the next day begins, so the last day is the one before.
  const start = invite.allDay ? dateHere(invite.start) : invite.start, end = invite.allDay ? dateHere(Math.max(invite.start, invite.end - 86_400_000)) : invite.end, one = dayDiff(start, end) === 0;
  const to = invite.organiser.email, name = nameOf(invite.organiser), asks = invite.method === 'request' && !message.mine && may;
  return <section className="invite" aria-label="Invitation">
    <span className="invite-day" aria-hidden="true"><span>{monthShort(start)}</span><strong>{new Date(start).getDate()}</strong></span>
    <div className="grow">{invite.method === 'cancel' && <p className="invite-off">This was cancelled.</p>}<p className="invite-title" data-off={invite.method === 'cancel' || undefined}>{invite.title}</p>
      <p><CalendarDays size={13} strokeWidth={1.5} aria-hidden="true" />{invite.allDay ? `${dayName(start)}${one ? '' : ` to ${dayName(end)}`}, all day` : `${dayName(start)}, ${clock(start)} to ${one ? '' : `${dayName(end)}, `}${clock(end)}`}</p>
      {invite.repeats && <p><Repeat size={13} strokeWidth={1.5} aria-hidden="true" />{invite.repeats}</p>}
      {invite.place && <p><MapPin size={13} strokeWidth={1.5} aria-hidden="true" />{invite.place}</p>}
      <p className="quiet">{[name && `From ${name}`, asks && !to && 'There is no address for an answer'].filter(Boolean).join('. ')}</p></div>
    {asks && to && <div className="segments" role="group" aria-label="Your answer" aria-describedby={`goes-${message.id}`}>{([['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']] as const).map(([id, name]) => <button key={id} type="button" aria-pressed={answer === id} onClick={() => { if (answer !== id) answerInvite(message.thread, message, id); }}>{name}</button>)}</div>}
    {asks && to && <p className="invite-goes" id={`goes-${message.id}`}>{pressed && !up ? <><Clock size={13} strokeWidth={1.5} aria-hidden="true" /><span className="grow">Your answer goes to {to} {back}.</span><button type="button" className="btn ghost small" onClick={() => stopPress(waiting!)}>Stop</button></>
      : <span>Your answer goes by mail to <strong>{to}</strong>{to.toLowerCase() === message.from.email.toLowerCase() ? '' : ', who is not the sender of this mail'}.</span>}</p>}
    {invite.method !== 'cancel' && <p className="invite-keep"><button type="button" className="btn ghost small" onClick={() => set({ overlay: { kind: 'event', id: message.thread, invite } })}><CalendarDays size={14} strokeWidth={1.5} aria-hidden="true" />Put it in my calendar</button></p>}
  </section>;
}

const MessageView = memo(function MessageView({ message, index, open, only, phone, onToggle }: { message: Message; index: number; open: boolean; only: boolean; phone: boolean; onToggle: (id: string) => void }) {
  const [quoted, setQuoted] = useState(false), [who, setWho] = useState(false), short = useShort(), leaving = useMail((m) => m.waitingFor(message.thread, 'unsubscribe').length > 0), may = useMail((m) => maySend(message.thread, m));
  useToday();
  // Newer than what this message was fetched with.
  const out = useMail((m) => (message.outgoing ? m.outgoing.get(message.outgoing.id) ?? message.outgoing : null));
  const shows = useMail((m) => showsFrom(m, message));
  // In a mailbox of several people the address does not say who it was.
  const sentBy = useMail((m) => (message.sentBy && m.mailbox(m.book.row(message.thread)?.mailbox ?? '')?.shared ? message.sentBy : null)), colleague = useMail((m) => (sentBy && sentBy.id !== m.me?.person.id ? sentBy : null));
  const { from } = message, name = nameOf(from), Name = phone ? 'h2' : 'h3';
  // Cleaned once for as long as it is open, however often it is drawn.
  const files = useMemo(() => { if (!open || !message.files.length) return []; const shown = clean(message.html).files; return message.files.filter((one) => !shown.includes(one.id)); }, [open, message.html, message.files]);
  if (!open) return <li className="message folded" data-message={index}><button type="button" onClick={() => onToggle(message.id)} aria-expanded={false}><Avatar who={from} size={24} /><span className="folded-name">{message.unread && <span className="sr-only">Unread. </span>}{message.mine ? colleague ? firstName({ name: colleague.name, email: '' }) : 'Me' : firstName(from)}</span><span className="folded-text" dir="auto">{message.missing ?? gist(message.text)}</span><time dateTime={new Date(message.at).toISOString()}>{when(message.at)}</time></button></li>;
  const list = (all: Address[]) => (all.length > 5 ? `${all.slice(0, 3).map(short).join(', ')} and ${all.length - 3} more` : all.map(short).join(', '));
  // One line for each, so that a name is found. Many of them scroll in their own place.
  const full = (all: Address[], of: string) => <dd><div {...(all.length > 8 ? { className: 'who-many', tabIndex: 0, role: 'group', 'aria-label': of } : {})}>{all.map((one, i) => <span key={i}>{one.name && <>{one.name} </>}<span className={one.name ? 'quiet' : undefined}>{one.email}</span></span>)}</div></dd>;
  return <li className="message" data-message={index}>
    <div className="message-head">
      {only ? <Avatar who={from} size={32} /> : <button type="button" className="face" aria-label={`Fold the message from ${name}`} data-tip="Fold this message" aria-expanded onClick={() => onToggle(message.id)}><Avatar who={from} size={32} /></button>}
      <div className="grow message-who"><Name className="message-from">{name}</Name>{from.name && <span className="message-org">{from.email}</span>}
        <p className="message-to"><button type="button" className="plain" aria-expanded={who} onClick={() => setWho(!who)}>to {list([...message.to, ...message.bcc].filter((one, i, all) => all.findIndex((x) => x.email === one.email) === i)) || 'nobody'}{message.cc.length ? `, cc ${list(message.cc)}` : ''}<span className="sr-only">. All addresses</span></button>{message.draftedBy && <span> · Written by {message.draftedBy}</span>}{sentBy && <span> · Sent by {colleague ? firstName({ name: sentBy.name, email: '' }) : 'you'}</span>}</p></div>
      {message.unsubscribe && may && <button type="button" className="btn ghost small leave-list" disabled={leaving} onClick={() => set({ overlay: { kind: 'leave-list', message: message.id, thread: message.thread, ...message.unsubscribe!, from: name } })}>{leaving ? 'Leaving the list' : 'Unsubscribe'}</button>}
      <time dateTime={new Date(message.at).toISOString()}>{whenFull(message.at)}</time>
    </div>
    {who && <dl className="who"><dt>From</dt>{full([from], 'From')}{([['To', message.to], ['Cc', message.cc], ['Bcc', message.bcc], ['Answers go to', message.replyTo]] as const).map(([of, all]) => all.length > 0 && <Fragment key={of}><dt>{of}</dt>{full(all, of)}</Fragment>)}{shows && <><dt>Pictures</dt><dd>Always shown from this sender. <button type="button" className="text-link" onClick={() => mail.showFrom(from.email, false)}>Ask me again</button></dd></>}{message.copies > 1 && <><dt>Copies</dt><dd>This mail is here {message.copies === 2 ? 'twice' : `${message.copies} times`}. What you do is done to all of them.</dd></>}</dl>}
    <div className="message-body">
      {message.warning && <div className="notice warning" data-tone="review" role="note"><ShieldAlert size={16} strokeWidth={1.5} aria-hidden="true" /><p><strong>Be careful.</strong> {message.warning}</p></div>}
      {message.missing ? <div className="notice column missing" data-tone="review" role="note"><p>{message.missing}</p><div><button type="button" className="btn secondary small" onClick={() => mail.tryAgain(message.thread)}>Try again</button></div></div>
        : message.html.trim() ? <MessageFrame message={message} html={message.html} title={`Message from ${name}`} /> : !message.files.length && !message.invite && !message.quoted && <p className="quiet">This mail has no text.</p>}
      {message.invite && <Fence on={message.invite}><InviteCard invite={message.invite} message={message} /></Fence>}
      {message.quoted && <><button type="button" className="quoted-button" aria-expanded={quoted} aria-label={quoted ? 'Hide quoted text' : 'Show quoted text'} data-tip={quoted ? 'Hide quoted text' : 'Show quoted text'} onClick={() => setQuoted(!quoted)}>···</button>{quoted && <div className="quoted"><MessageFrame message={message} html={message.quoted} title="Quoted text" /></div>}</>}
      {files.length > 0 && <Files files={files} message={message} />}
      {out && <Sending out={out} />}
    </div>
  </li>;
});

export function Thread() {
  const wanted = useApp((s) => s.current), chosen = useApp((s) => s.selected.size), writing = useApp((s) => s.writing), alone = useApp((s) => s.alone);
  // What stood there stays until the next one is drawn, unless it is gone by then, or somebody writes in the next one: the editor has to have its own thread from the beginning.
  const writes = useMail((m) => Boolean(writing && wanted && m.drafts.all.get(writing)?.body.thread === wanted)), later = useDeferredValue(wanted), before = writes ? wanted : later;
  const id = useMail((m) => (before && (m.book.row(before) || m.threads.has(before)) ? before : wanted)), row = useMail((m) => (id ? m.book.row(id) : undefined)), thread = useMail((m) => (id ? m.threads.get(id) : undefined));
  // What is written under a thread that can not be had, or that has gone, goes on by itself. It stays like that until it is closed, so that nobody is interrupted when the thread comes after all.
  const lost = useMail((m) => { const its = writing ? m.drafts.all.get(writing)?.body.thread : null; return Boolean(its && !m.book.row(its) && !m.threads.has(its) && (m.missing.has(its) || !m.line.up)); });
  useLayoutEffect(() => { if (lost) set({ alone: true }); }, [lost]);
  if (writing && (alone || lost)) return <Writing draft={writing} thread={null} />;
  if (chosen > 1) return <Chosen n={chosen} />;
  if (!id || (!row && !thread)) return <Nothing id={id} />;
  return <OneThread key={calledBefore.get(id) ?? id} row={row ?? thread!} thread={thread} />;
}

function OneThread({ row, thread }: { row: ThreadRow; thread: ThreadType | undefined }) {
  const may = useMail((m) => maySort(row.id, m)), answers = useMail((m) => maySend(row.id, m));
  const phone = usePhone(), Title = phone ? 'h1' : 'h2', scroll = useRef<HTMLDivElement>(null), bar = useRef<HTMLElement>(null), { id } = row;
  // Under the settings only the panel of Defty goes on. The editor puts itself away there, as it does without the panel.
  const writing = useApp((s) => (s.setup ? null : s.writing)), waiting = useMail((m) => m.drafts.ofThread(id)?.id), sent = useMail((m) => Boolean(waiting && m.sending(waiting))), asking = useApp((s) => s.asking === id), asks = useMail((m) => Boolean(row.asks && m.drafts.ofThread(id)?.draft?.askedToSend)), rail = useApp((s) => s.rail), canAsk = useMail((m) => Boolean(m.deft?.defty));
  // On a phone the list is not beside it, so the way to the next one stands here.
  const before = useMail(() => phone && hasStep(-1)), after = useMail(() => phone && hasStep(1));
  const last = thread?.messages.at(-1), everyone = last ? new Set([...last.to, ...last.cc, last.from].map((one) => one.email)).size > 2 : false;
  // As long as there is no button it is looked whether there can be one by now. Once it is there, its panel looks for whatever else has changed.
  useEffect(() => { if (!canAsk) void fetched(() => import('../deft/allow.ts')).then(({ lookForDefty }) => lookForDefty(false), () => {}); }, [canAsk]);
  useLayoutEffect(() => { if (into.thread === id) { into.thread = null; scroll.current!.focus({ preventScroll: true }); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <article className="thread" ref={bar} aria-label={row.subject}>
      <div className="thread-bar">
        {phone ? <IconButton icon={ArrowLeft} size={20} label="Back to the list" onClick={leaveThread} /> : <>{may && <>
          <IconButton icon={Archive} label={archiveWord([id])} keys="E" onClick={() => archive([id])} />
          <IconButton icon={Clock} label="Snooze" keys="B" onClick={() => set({ overlay: { kind: 'snooze', ids: [id] } })} />
          <IconButton icon={Trash2} label="Delete" keys="#" onClick={() => moveTo([id], 'bin')} /></>}
          <IconButton icon={EllipsisVertical} label="More" keys="." aria-haspopup="menu" onClick={() => set({ overlay: { kind: 'more', ids: [id] } })} /></>}
        <span className="grow" />
        {phone && <><IconButton icon={ChevronUp} size={20} label="Previous thread" disabled={!before} onClick={() => step(-1)} /><IconButton icon={ChevronDown} size={20} label="Next thread" disabled={!after} onClick={() => step(1)} /></>}
        {may && <IconButton icon={Star} size={phone ? 20 : 16} label={row.starred ? 'Remove the star' : 'Star'} keys="S" aria-pressed={row.starred} className={row.starred ? 'starred' : ''} onClick={() => toggleStar([id])} />}
        {!phone && <button type="button" className="pill" data-tip="Make a task" data-keys="T" aria-label="Make a task" onClick={() => runCommand('task')}><SquareCheck size={14} strokeWidth={1.7} aria-hidden="true" />Task</button>}
        {!phone && <button type="button" className="pill" data-tip="Save to Knowledge" data-keys="Shift S" aria-label="Save to Knowledge" onClick={() => runCommand('save')}><BookOpen size={14} strokeWidth={1.7} aria-hidden="true" />Save</button>}
        {canAsk && <button type="button" className="pill" data-tip="Ask Defty" data-keys="D" aria-pressed={asking} onClick={askDefty}><DeftyMark size={16} />Ask Defty</button>}
        <IconButton icon={PanelRight} size={phone ? 20 : 16} label={rail && !phone ? 'Hide details' : 'Show details'} keys="I" onClick={showDetails} />
      </div>
      <div ref={scroll} className="thread-scroll" data-thread-scroll={id} tabIndex={0} role="region" aria-label="Messages of this thread" onScroll={(event) => bar.current!.toggleAttribute('data-scrolled', event.currentTarget.scrollTop > 2)}>
        <header className="thread-head"><Title className="place-title"><bdi>{row.subject || '(no subject)'}</bdi></Title><Links row={row} />{thread && <RuledLine thread={thread} />}</header>
        {thread?.messages.length ? <><Messages thread={thread} />{phone && <NextRow id={id} />}</> : <Waiting id={id} coming={thread !== undefined} />}
      </div>
      <div className="thread-foot">
        <Colleagues id={id} />
        {asking && <Defty id={id} />}
        {writing ? <Writing draft={writing} thread={thread ?? null} /> : sent && waiting ? <WaitsLine id={waiting} /> : asks ? <Asks id={id} />
          : !answers ? <p className="delivery only-read">{may ? 'You can read and sort the mail of this mailbox. To answer it, ask the person who looks after it.' : 'You can read this mailbox. To answer or sort its mail, ask the person who looks after it.'}</p>
          : !phone && <div className="reply-row">{waiting ? <button type="button" className="btn primary" onClick={() => openDraft(waiting)}><PenLine size={14} aria-hidden="true" />Go on with your reply</button> : <>
            <button type="button" className="btn secondary" data-tip="Reply" data-keys="R" onClick={() => compose('reply')}><CornerUpLeft size={14} aria-hidden="true" />Reply</button>
            {everyone && <button type="button" className="btn secondary" data-tip="Reply all" data-keys="A" onClick={() => compose('all')}><ReplyAll size={14} aria-hidden="true" />Reply all</button>}
            <button type="button" className="btn secondary" data-tip="Forward" data-keys="F" onClick={() => compose('forward')}><Forward size={14} aria-hidden="true" />Forward</button></>}</div>}
      </div>
    </article>
  );
}

function Messages({ thread }: { thread: ThreadType }) {
  const phone = usePhone(), list = useRef<HTMLOListElement>(null), pane = () => list.current!.closest<HTMLElement>('.thread-scroll')!;
  const { messages } = thread, wants = (one: Message) => one.unread || Boolean(one.outgoing && one.outgoing.state !== 'accepted');
  // Opened from a search: the message where the words stand.
  const [sought] = useState(() => { const id = get().search ? get().found?.hits.get(thread.id) : undefined; return messages.some((one) => one.id === id) ? id : undefined; });
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([messages.at(-1)!.id, ...(sought ? [sought] : []), ...messages.filter(wants).map((one) => one.id)])), [unfolded, setUnfolded] = useState(messages.length <= 5 || sought !== undefined);
  const known = useRef(new Set(messages.map((one) => one.id)));
  const toggle = useCallback((id: string) => setOpen((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; }), []);
  // What comes in while the thread is open shows unfolded, below. What the person reads stays where it is.
  useEffect(() => { const fresh = messages.filter((one) => !known.current.has(one.id)); fresh.forEach((one) => known.current.add(one.id)); if (fresh.length) setOpen((old) => new Set([...old, ...fresh.map((one) => one.id)])); if (fresh.at(-1)?.mine && fresh.at(-1)!.outgoing) sent.current = fresh.at(-1)!.id; }, [messages]);
  /** What the person has just sent is what they look for next. It comes into view as soon as it is drawn. */
  const sent = useRef<string | null>(null);
  useLayoutEffect(() => { if (!sent.current || !open.has(sent.current)) return; sent.current = null; list.current!.lastElementChild?.scrollIntoView({ block: 'nearest' }); }, [open]);
  // The newest message starts at the top of what is seen, not its last line.
  useLayoutEffect(() => { const el = pane(), last = el.querySelector<HTMLElement>(sought ? `[data-message="${messages.findIndex((one) => one.id === sought) + 1}"]` : '.message:last-child'); if (last && last.offsetTop + last.offsetHeight > el.clientHeight && last.offsetTop > el.clientHeight * 0.4) el.scrollTop = Math.max(0, last.offsetTop - 60); }, []);

  // Together with the messages: a key that comes right after they are drawn finds them.
  useLayoutEffect(() => {
    const on = (event: Event) => {
      const what = (event as CustomEvent<string>).detail, el = pane();
      if (what === 'unfold' || what === 'fold') {
        const at = document.activeElement?.closest<HTMLElement>('.message')?.dataset.message;
        flushSync(() => { setUnfolded(true); setOpen(new Set(what === 'unfold' ? messages.map((one) => one.id) : [])); });
        // A message that is drawn anew keeps the keyboard.
        if (at) el.querySelector<HTMLElement>(`[data-message="${at}"] button`)?.focus({ preventScroll: true });
        return;
      }
      const all = [...el.querySelectorAll<HTMLElement>('.message')], here = all.findIndex((one) => one.contains(document.activeElement)), seen = all.findIndex((one) => one.offsetTop + one.offsetHeight > el.scrollTop + 40);
      if (what === 'mark') { const frame = (all[here === -1 ? seen : here] ?? el).querySelector<HTMLIFrameElement>('.mail-frame') ?? el.querySelector<HTMLIFrameElement>('.mail-frame'), page = frame?.contentDocument; if (page) { frame.focus(); page.getSelection()?.selectAllChildren(page.body); } return; }
      const next = all[Math.max(0, Math.min(all.length - 1, here === -1 ? (what === 'next' ? seen : seen - 1) : here + (what === 'next' ? 1 : -1)))];
      if (!next) return;
      next.scrollIntoView({ block: next.offsetHeight > el.clientHeight ? 'start' : 'nearest' });
      next.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    };
    addEventListener('thread-key', on);
    return () => removeEventListener('thread-key', on);
  }, [messages]);

  const quiet = messages.slice(1, -2), hidden = unfolded || quiet.some(wants) ? 0 : quiet.length;
  const view = (message: Message) => <Fence key={message.id} on={message} say={(it) => <li className="message"><Broken {...it} /></li>}><MessageView message={message} index={messages.indexOf(message) + 1} open={open.has(message.id)} only={messages.length === 1} phone={phone} onToggle={toggle} /></Fence>;
  return <ol className="messages" ref={list}>
    {view(messages[0]!)}
    {hidden > 0 && <li className="fold"><button type="button" onClick={() => setUnfolded(true)}>{many(hidden, 'earlier message')}</button></li>}
    {messages.slice(1 + hidden).map(view)}
  </ol>;
}
/** Below the last mail on a phone: the thread that follows in the list, where the thumb is when one has read to the end. After the last one it leads back. */
function NextRow({ id }: { id: string }) {
  const next = useMail(() => stepTo(1)), listed = useMail(() => next !== undefined || stepTo(-1) !== undefined), row = useMail((m) => (next ? m.book.row(next) : undefined));
  // Shortly before the end of what is here, more of the list is asked for.
  useEffect(() => { const s = get(), items = onScreen(mail, s), at = items.findIndex((one) => one.id === id), more = items.findIndex((one) => one.kind === 'more'), one = items[more]; if (s.search === null && at >= 0 && more > at && more - at < 5 && one?.kind === 'more') void mail.load(one.q, true); }, [id, next]);
  return <button type="button" className="next-row" onClick={() => { if (next) { show(next, true); intoThread(next); } else leaveThread(); }}>{row ? <><span className="next-word">Next</span><span className="grow"><strong className="ellipsis">{names(row)}</strong><span className="ellipsis" dir="auto">{row.subject || '(no subject)'}</span></span><ChevronRight size={20} strokeWidth={1.5} aria-hidden="true" /></> : <><ArrowLeft size={20} strokeWidth={1.5} aria-hidden="true" /><span className="grow">{listed && <strong className="ellipsis">That was the last one</strong>}<span className="ellipsis">To the list</span></span></>}</button>;
}
/** The text is not here yet, or cannot be had. `coming`: the mailbox still fills, and has only told that there is such a thread. It says so when the mail is there. */
function Waiting({ id, coming, alone }: { id: string; coming?: boolean; /** Its title is not here either. */ alone?: boolean }) {
  const problem = useMail((m) => m.missing.get(id)), up = useMail((m) => m.line.up), back = useMail(whenBack);
  // The address of the page named something that nobody has. The list is more use than that.
  useEffect(() => { if (into.named === id && problem && !problem.silent) { into.named = null; if (problem.status === 404) { goTo('inbox'); toast('The mail in that address is not here.', { fix: 'It may have been moved or deleted.' }); } } }, [id, problem]);
  if (!problem) return <>{alone && <div className="thread-title-wait" aria-hidden="true"><span className="skeleton" style={{ width: '46%' }} /></div>}<div className="thread-wait" role="status">{coming ? <p className="quiet">This mail is still being fetched.</p> : <span className="sr-only">Opening the thread</span>}<div aria-hidden="true"><span className="skeleton" style={{ width: '34%' }} /><span className="skeleton" style={{ width: '82%' }} /><span className="skeleton" style={{ width: '76%' }} /><span className="skeleton" style={{ width: '58%' }} /></div></div></>;
  return <div className="notice column missing" data-tone={up ? 'review' : 'neutral'} role="alert"><p>{up ? `${problem.text} ${problem.fix ?? ''}` : `The text of this thread is not on this device. It opens ${back}.`}</p><div><button type="button" className="btn secondary small" onClick={() => mail.tryAgain(id)}>Try again</button></div></div>;
}

/** Colleagues who write an answer to this right now, in a shared mailbox. */
function Colleagues({ id }: { id: string }) {
  const who = useMail((m) => [...m.writers.get(id) ?? []].filter((one) => one !== m.me?.person.id).join(' ')), people = who ? who.split(' ').flatMap((one) => mail.person(one) ?? []) : [];
  if (!people.length) return null;
  return <div className="colleague" data-tone="progress" role="status">{people.slice(0, 3).map((one) => <Avatar key={one.id} who={one} size={24} />)}<p className="grow"><strong>{people.map(firstName).join(' and ')} {people.length === 1 ? 'is' : 'are'} writing a reply</strong></p></div>;
}

/** What this thread belongs to, and what came out of it. Each opens the thing itself. */
function Links({ row }: { row: ThreadRow }) {
  const mailbox = useMail((m) => m.mailbox(row.mailbox)), labels = useMail((m) => m.book.labels), notes = useMail((m) => m.notes.get(row.id)?.length ?? row.notes), who = useMail((m) => (row.owner ? m.person(row.owner) : undefined)), has = useMail((m) => (row.owner ? whoHas(row.owner, m) : 'Nobody has it'));
  const mine = row.labels.flatMap((id) => labels.get(id) ?? []);
  return <div className="links">
    {mailbox?.shared && <><span className="chip">{mailbox.email}</span><button type="button" className="chip has-chip" disabled={mailbox.may === 'read'} data-has={row.owner !== null || undefined} aria-label={`${has}, change`} data-tip="Give to" data-keys="H" onClick={() => set({ overlay: { kind: 'give', ids: [row.id] } })}>{row.owner ? <Avatar who={who ?? { name: '', email: '' }} size={16} /> : <CircleDashed size={12} aria-hidden="true" />}{has}</button></>}
    {row.waits && <button type="button" className="chip wait-chip" data-tip="Change or end it" onClick={() => set({ overlay: { kind: 'remind', ids: [row.id] } })}><Bell size={12} aria-hidden="true" /><span className="ellipsis">{row.waits.back ? unanswered(row.waits) : `Reminds you ${whenIn(row.waits.until)}, if nobody answers`}</span></button>}
    {row.muted && <button type="button" className="chip" disabled={mailbox?.may === 'read'} data-tip="New mail in this thread skips the inbox" onClick={() => mute([row.id])}><BellOff size={12} aria-hidden="true" />Muted<span className="chip-do">Unmute</span></button>}
    {mine.map((one) => <button key={one.id} type="button" className="chip" disabled={mailbox?.may === 'read'} aria-label={`${one.kind === 'folder' ? 'Folder' : 'Label'} ${one.name}, change`} onClick={() => set({ overlay: { kind: 'label', ids: [row.id] } })}><LabelMark label={one} size={12} />{one.name}</button>)}
    <LinkChips id={row.id} />
    {notes > 0 && <button type="button" className="chip note-chip" onClick={() => runCommand('note')}><Lock size={12} aria-hidden="true" />{many(notes, 'private note')}</button>}
  </div>;
}

const Hint = ({ id, name }: { id: string; name?: string }) => { const one = command(id), Icon = iconOf(id); return <li><button type="button" onClick={() => runCommand(id)}><Icon size={16} strokeWidth={1.5} aria-hidden="true" /><span className="grow">{name ?? one.says?.() ?? one.name}</span><Kbd keys={caps(one.keys[0]!)} /></button></li>; };
function Nothing({ id }: { id: string | null }) {
  const box = useApp((s) => s.box), inbox = useApp((s) => s.where === 'inbox' && s.search === null), view = { where: 'inbox', ...(box ? { mailbox: box } : {}) } as const;
  const needs = useMail((m) => m.book.total({ ...view, group: 'needs' }).count), some = useMail((m) => (['waiting', 'rest'] as const).some((group) => m.book.total({ ...view, group }).count > 0)), known = useMail((m) => m.book.list({ ...view, group: 'needs' }).read), hits = useApp((s) => (s.search === null ? null : Boolean(s.search.trim() && s.found?.hits.size))), rows = useMail((m) => onScreen(m, get()).length > 0 || (inbox && known)), listed = hits ?? rows, filling = useMail((m) => fills(m, box));
  if (id) return <Missing id={id} />;
  // Where the list says that there is nothing, or is still on its way, there is nothing to choose.
  if (!listed) return <div className="nothing" />;
  const [title, text] = !inbox || !known ? ['Nothing open', 'Choose one from the list.'] : needs ? [`${many(needs, 'thread needs', 'threads need')} you`, 'Choose one from the list, or start with the first.'] : filling ? ['Your mail is coming in', 'The newest is here first.'] : some ? ['Nothing needs you', 'Everything else can wait.'] : ['All done', ''];
  return <div className="nothing"><div><h2 className="place-title">{title}</h2>{text && <p>{text}</p>}<ul className="hints">{inbox && needs > 0 && <Hint id="next" name="Open the first" />}<Hint id="new" /><Hint id="search" /><Hint id="help" /></ul></div></div>;
}
/** A thread named in the address that is not in any list here. */
function Missing({ id }: { id: string }) {
  const phone = usePhone(), Title = phone ? 'h1' : 'h2';
  return <div className="thread"><div className="thread-bar">{phone && <IconButton icon={ArrowLeft} size={20} label="Back to the list" onClick={leaveThread} />}</div><div className="thread-scroll"><Title className="sr-only">A thread</Title><Waiting id={id} alone /></div></div>;
}
function Chosen({ n }: { n: number }) {
  useApp((s) => s.selected);
  const may = useMail(() => sortable().length > 0);
  return <div className="nothing"><div><h2 className="place-title">{many(n, 'thread')} chosen</h2>{may && <ul className="hints">{['archive', 'snooze', 'read', 'unread', 'star', 'label', 'move', ...(givable(targets()).length ? ['give'] : []), 'delete'].map((id) => <Hint key={id} id={id} {...(id === 'star' ? { name: 'Star' } : {})} />)}</ul>}</div></div>;
}
