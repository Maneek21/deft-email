/** The cards for a task, a page and an event, and what stands under a file. Each shows exactly what goes to Deft and who sees it there, before anything goes. */
import { useEffect, useRef, useState } from 'react';
import { Mail } from 'lucide-react';
import { backTo } from '../../../shared/back.ts';
import type { Invite } from '../../../shared/types.ts';
import { makes, type Making } from '../data/waiting.ts';
import { composing } from '../lib/commands.ts';
import { closeOverlay, mail, noLine, set, useMail } from '../lib/store.ts';
import { nameOf } from '../lib/text.ts';
import { bare, guessEvent, guessTask, lastFrom, quoteOf } from './guess.ts';
import { now, toField } from '../lib/time.ts';
import { dateHere, fromField } from '../lib/dates.ts';
import { Kbd } from '../ui/bits.tsx';
import { useCame } from '../setup/forms.ts';
import { differs, fields, useLeave, useSaving } from '../setup/unsaved.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { allow, askPlaces, WHY } from './allow.ts';
import { tryAgainFor, type Card, type EventDraft, type PageDraft, type Project, type TaskDraft } from './drafts.ts';
import { became, linkTo, reopen } from './links.tsx';
import { useLook, usePlaces } from './look.ts';

const close = closeOverlay;
const uuid = () => crypto.randomUUID();
/** The whole date: "yesterday" would be wrong in Deft tomorrow. */
const DATE = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** The last line of everything that goes to Deft. It opens the thread for whoever may read the mail, and for nobody else, and it carries the mark of this press. */
const lastLine = (thread: string, key: string) => `Mail: ${backTo(location.origin, thread, key)}`;
/** Why nothing can be chosen: there is no line, Deft is away, or it has no project for this person. */
function NoDeft() {
  const up = useMail((m) => m.line.up), why = useMail(noLine), away = useMail((m) => m.deft?.away ?? true), guest = useMail((m) => m.me?.role === 'guest'), deft = useMail((m) => m.me?.workspace.url), none = up && !away;
  return <div className="notice" data-tone="review" role="alert"><p>{!up ? `${why}, so the projects are not here yet.` : away ? 'Deft cannot be reached right now.' : guest ? 'A task needs a project, and none is open to you yet. Ask somebody of the team to let you into one.' : 'A task needs a project, and there is none in Deft yet. Make one there, then come back.'}</p>
    {none && !guest && deft && <a className="btn secondary small" {...linkTo(new URL('/tasks', deft).href, 'task')}>Open Deft</a>}
    <button type="button" className="btn secondary small" onClick={() => void askPlaces()}>Ask again</button></div>;
}
/** Ctrl or Cmd with Enter in the text of a card. An Enter that only ends a word that is still being put together, as in Japanese or Chinese, sends nothing. */
const sendsIt = (event: React.KeyboardEvent) => event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !composing(event.nativeEvent);
/** Gives it to Deft and says what became of it. When nothing was saved it stays above the mail, and the card opens again with all that was typed. */
const give = (ask: Making, id: string, title: string, done: string, open: string, { kind, kept: { from, ...kept } }: Card) => {
  const card = { kind, kept } as Card;
  close();
  // This press takes the place of the line that it was opened from, whatever has become of that one meanwhile. When it is made anew and is refused, one line speaks of both (`refused` in data/out.ts).
  const line = mail.unsureFor(id).find((one) => one.n === from), work = mail.make(ask, id, card);
  // The new row first: whatever happens between the two, one of them lies in the store.
  if (line) mail.settled(line);
  void became(work, id, title, done, open, () => reopen(card, id));
};

/** Deft lists a hundred projects at once. The others are found by typing. */
function useProjects(kept: Project[]) {
  const places = useMail((m) => m.deft), [words, setWords] = useState(''), [found, setFound] = useState<Project[]>(kept), query = words.trim().toLowerCase();
  const { busy, away, again } = useLook(query, (project) => ({ project }), ({ projects }) => setFound((old) => [...projects, ...old.filter((one) => !projects.some((x) => x.id === one.id))]));
  const all = [...places?.projects ?? [], ...found.filter((one) => !places?.projects.some((x) => x.id === one.id))];
  return { all, found, more: places?.moreProjects ?? false, words, setWords, busy, away, again, fits: query ? all.filter((one) => one.name.toLowerCase().includes(query)) : places?.projects ?? [] };
}

export function TaskCard({ id, picked, kept }: { id: string; picked?: { text: string; message: string | null }; kept?: TaskDraft }) {
  const was = useCame<TaskDraft>('task'), row = mail.book.row(id), places = useMail((m) => m.deft), me = useMail((m) => m.me?.person), messages = mail.threads.get(id)?.messages ?? [];
  const [guess] = useState(() => (row && me ? guessTask({ row, messages, me: me.id, people: places?.people ?? [], projects: places?.projects ?? [], labels: row.labels.flatMap((one) => mail.book.labels.get(one)?.name ?? []), now: now() }) : null));
  const pickedFrom = picked ? messages.find((one) => one.id === picked.message) ?? lastFrom(messages) : null;
  const pickedText = picked ? (pickedFrom ? `${nameOf(pickedFrom.from)} wrote on ${DATE.format(pickedFrom.at)}:\n\n${picked.text}` : picked.text) : '';
  const [it, setIt] = useState<TaskDraft>(() => was ?? kept ?? { key: uuid(), title: guess?.title ?? '', who: guess?.who ?? me?.id ?? '', due: guess?.due ? toField(guess.due.day).slice(0, 10) : '', project: guess?.project ?? '', text: pickedText, quote: Boolean(picked), found: [] }), [first] = useState(it);
  const change = (more: Partial<TaskDraft>) => setIt((old) => ({ ...old, ...more })), choice = useProjects(it.found), project = choice.all.find((one) => one.id === it.project) ?? places?.projects[0], mine = lastFrom(messages), link = lastLine(id, it.key);
  usePlaces();
  const people = places?.people.some((one) => one.id === me?.id) || !me ? places?.people ?? [] : [me, ...places?.people ?? []];
  // What is shown is what is sent. Somebody who is not in the list can not be chosen, and is not sent without a word either.
  const who = people.find((one) => one.id === it.who) ?? people.find((one) => one.id === me?.id);
  /** The words of the mail as the tick has put them there. They are nobody's typing. */
  const quoted = useRef(pickedText), own = (one: TaskDraft) => ({ ...one, text: one.text === quoted.current ? '' : one.text }), leave = useLeave(was !== undefined || differs(own(it), own(first)), close, 'task', () => card);
  // What was edited waits for the tick to come back. Without any words the mail's own stand there.
  const quote = (on: boolean) => { if (on && mine && !it.text.trim()) change({ quote: on, text: quoted.current = quoteOf(mine, DATE.format(mine.at)) }); else change({ quote: on }); };
  const ready = it.title.trim() !== '' && project !== undefined, card: TaskDraft = { ...it, project: project?.id ?? it.project, found: choice.found };
  const save = () => {
    if (!ready) return;
    const [y, m, d] = it.due.split('-').map(Number), title = it.title.trim();
    give({ name: 'makeTask', at: { id }, in: { key: it.key, title, text: `${it.quote ? it.text.trim() : ''}\n\n${link}`.trim(), project: project.id, who: who?.id ?? null, due: it.due ? Date.UTC(y!, m! - 1, d!, 12) : null } }, id, title, 'The task is in Deft.', 'Open task', { kind: 'task', kept: card });
  };
  // The one that is chosen stays in the list, also when it does not fit what is typed.
  const options = project && !choice.fits.some((one) => one.id === project.id) ? [project, ...choice.fits] : choice.fits;
  return <Dialog title="New task" onClose={leave} width={460} first="#task-title">
    <form data-form="task" className="card-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <label className="sr-only" htmlFor="task-title">Title</label><input id="task-title" className="input big-input" value={it.title} maxLength={500} onChange={(event) => change({ title: event.target.value })} onFocus={(event) => event.target.select()} />
      <div className="three"><label>Person<select className="input" value={who?.id ?? ''} onChange={(event) => change({ who: event.target.value })}>{people.map((one) => <option key={one.id} value={one.id}>{one.name}{one.id === me?.id ? ' (me)' : ''}</option>)}</select></label>
        <label>Due<input type="date" className="input" value={it.due} onChange={(event) => change({ due: event.target.value })} /></label>
        <label>Project<select className="input" value={project?.id ?? ''} disabled={!options.length} onChange={(event) => change({ project: event.target.value })}>{options.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label></div>
      {choice.more && <label className="find-project">Find another project<input type="search" className="input" value={choice.words} maxLength={200} autoComplete="off" onChange={(event) => choice.setWords(event.target.value)} onKeyDown={(event) => { if (event.key !== 'Enter' || composing(event.nativeEvent) || !choice.words.trim()) return; event.preventDefault(); const [first] = choice.fits; if (first) { change({ project: first.id }); choice.setWords(''); } }} />
        <span className="quiet small-text" role="status">{!choice.words.trim() ? 'Not in the list above? Find it by its name.' : choice.busy ? 'Asking Deft' : choice.fits.length ? `${choice.fits.length === 1 ? 'One project fits' : `${choice.fits.length} projects fit`}. Enter takes ${choice.fits[0]!.name}.${choice.away ? ` ${choice.away}, so there may be more.` : ''}` : choice.away ? `${choice.away}, so nobody knows whether there is a project with this name.${choice.again ? ' The search goes on by itself.' : ''}` : 'No project with this name.'}</span></label>}
      {!places?.projects.length && <NoDeft />}
      <div className="goes">
        <div className="goes-head"><span id="task-text">Text of the task</span>{mine && <label className="check"><input type="checkbox" checked={it.quote} onChange={(event) => quote(event.target.checked)} />Quote the mail</label>}</div>
        {it.quote && <textarea className="input" rows={7} aria-labelledby="task-text" value={it.text} maxLength={19_000} onChange={(event) => change({ text: event.target.value })} onKeyDown={(event) => { if (sendsIt(event)) { event.preventDefault(); save(); } }} />}
        <p className="goes-text">{it.quote && <span className="sr-only">At its end stands: </span>}{link}</p>
      </div>
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>{project && <>Who sees it: <strong>{project.seenBy}</strong>. </>}{who && who.id !== me?.id && <><strong>{who.name}</strong> gets it, and sees it too. </>}{it.quote ? 'They read the text above, but not the mail itself.' : 'The mail itself stays yours.'}{guess?.due && it.due === toField(guess.due.day).slice(0, 10) && <> Date from “{guess.due.words}”.</>}</span></p>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={leave}>Cancel</button><button type="submit" className="btn primary" disabled={!ready}>Create task<Kbd keys={['Enter']} /></button></div>
    </form>
  </Dialog>;
}

export function SaveCard({ id, picked, kept }: { id: string; picked?: { text: string; message: string | null }; kept?: PageDraft }) {
  const row = mail.book.row(id), pages = useMail((m) => m.deft?.pages), workspace = useMail((m) => m.me?.workspace.name);
  const was = useCame<PageDraft>('save'), [it, setIt] = useState<PageDraft>(() => {
    const old = was ?? kept;
    if (old) return old;
    // Who wrote it and when stands first: on a page of its own nobody could tell any more.
    const messages = mail.threads.get(id)?.messages ?? [], from = messages.find((one) => one.id === picked?.message) ?? lastFrom(messages), text = picked?.text ?? from?.text.trim() ?? '';
    return { key: uuid(), title: bare(row?.subject ?? ''), text: from ? `${nameOf(from.from)} wrote on ${DATE.format(from.at)}:\n\n${text}` : text, audience: 'me' };
  }), [first] = useState(it), leave = useLeave(was !== undefined || differs(it, first), close, 'save', () => it);
  const change = (more: Partial<PageDraft>) => setIt((old) => ({ ...old, ...more })), ready = it.title.trim() !== '' && it.text.trim() !== '', link = lastLine(id, it.key);
  const save = () => { const title = it.title.trim(); if (ready) give({ name: 'makePage', at: { id }, in: { key: it.key, title, text: `${it.text.trim()}\n\n${link}`, audience } }, id, title, 'Saved in Knowledge.', 'Open page', { kind: 'save', kept: { ...it, audience } }); };
  // What is shown is what is sent. Before Deft has said what there is, a page that was meant for the team still says so. Where Deft has no such choice for this person, it is for them alone.
  const choices = pages ?? [{ audience: 'me' as const, seenBy: 'Only you' }, ...(it.audience === 'team' ? [{ audience: 'team' as const, seenBy: `Everyone in ${workspace ?? 'your workspace'}, but no guests` }] : [])];
  const { audience, seenBy } = choices.find((one) => one.audience === it.audience) ?? choices[0]!;
  usePlaces();
  return <Dialog title="Save to Knowledge" onClose={leave} width={500} first="#save-title">
    <form data-form="save" className="card-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <label className="sr-only" htmlFor="save-title">Title</label><input id="save-title" className="input big-input" value={it.title} maxLength={500} onChange={(event) => change({ title: event.target.value })} onFocus={(event) => event.target.select()} />
      <div className="goes"><label>What to keep<textarea className="input" rows={7} value={it.text} maxLength={190_000} onChange={(event) => change({ text: event.target.value })} onKeyDown={(event) => { if (sendsIt(event)) { event.preventDefault(); save(); } }} /></label>
        <p className="goes-text"><span className="sr-only">At its end stands: </span>{link}</p></div>
      <label>Who reads it<select className="input" value={audience} onChange={(event) => change({ audience: event.target.value as 'me' | 'team' })}>{choices.map((one) => <option key={one.audience} value={one.audience}>{one.seenBy}</option>)}</select></label>
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>Who sees it: <strong>{seenBy}</strong>. The mail itself stays yours.</span></p>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={leave}>Cancel</button><button type="submit" className="btn primary" disabled={!ready}>Save<Kbd keys={['Enter']} /></button></div>
    </form></Dialog>;
}

export function EventCard({ id, invite, kept, told }: { id: string; invite?: Invite; kept?: EventDraft; told?: string }) {
  const row = mail.book.row(id), asks = useMail((m) => m.deft?.eventsAsk ?? told !== undefined);
  const was = useCame<EventDraft>('event'), [it, setIt] = useState<EventDraft>(() => {
    const old = was ?? kept;
    if (old) return old;
    const from = invite ? (invite.allDay ? { ...invite, start: dateHere(invite.start), end: dateHere(invite.end) } : invite) : (row ? guessEvent(row, mail.threads.get(id)?.messages ?? [], now()) : { title: '', start: now(), end: now() + 3_600_000, place: '' });
    return { key: uuid(), title: from.title, start: toField(from.start), end: toField(from.end), place: from.place };
  }), [first] = useState(it), typed = was !== undefined || it.typed || differs(it, first), leave = useLeave(typed, close, 'event', () => it), form = useRef<HTMLFormElement>(null), { busy, setBusy, here } = useSaving(form);
  const start = fromField(it.start), end = fromField(it.end), wrong = !(end > start), ready = it.title.trim() !== '' && !wrong;
  // The end goes along when the beginning is moved.
  const change = (more: Partial<EventDraft>) => setIt((old) => ({ ...old, ...more, ...(more.start && fromField(more.start) && fromField(old.end) > fromField(old.start) ? { end: toField(fromField(more.start) + fromField(old.end) - fromField(old.start)) } : {}) }));
  usePlaces();
  const save = () => {
    if (!ready || busy) return;
    // What goes along is what stands here now, so nothing more is typed until the page goes. Whoever closes this stays here.
    if (asks) { setBusy(true); void allow('events', { is: 'event', kept: typed ? { ...it, typed } : it }, id, () => here.current).finally(() => setBusy(false)); return; }
    const title = it.title.trim(), { typed: _, ...kept } = it;
    give({ name: 'makeEvent', at: { id }, in: { key: it.key, title, start, end, place: it.place.trim() } }, id, title, 'The event is in your calendar.', 'Open calendar', { kind: 'event', kept });
  };
  return <Dialog title="New event" onClose={leave} width={460} first="#event-title">
    <form ref={form} data-form="event" className="card-form" onSubmit={(event) => { event.preventDefault(); save(); }}><div {...fields(busy)}>
      <label className="sr-only" htmlFor="event-title">Title</label><input id="event-title" className="input big-input" value={it.title} maxLength={500} onChange={(event) => change({ title: event.target.value })} onFocus={(event) => event.target.select()} />
      <div className="two"><label>Begins<input type="datetime-local" className="input" value={it.start} onChange={(event) => change({ start: event.target.value })} /></label><label>Ends<input type="datetime-local" className="input" value={it.end} aria-invalid={wrong || undefined} onChange={(event) => change({ end: event.target.value })} /></label></div>
      <label>Place<input className="input" value={it.place} maxLength={500} onChange={(event) => change({ place: event.target.value })} /></label>
      <div className="goes"><div className="goes-head"><span>Text of the event</span></div><p className="goes-text">{lastLine(id, it.key)}</p></div>
      {wrong && <div className="notice" data-tone="review" role="alert"><p>It ends before it begins.</p></div>}
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>Who sees it: <strong>Only you</strong>. Nobody is invited.{invite?.repeats && ' Only the first time is saved, without the later ones.'}</span></p>
      {asks && <div className="notice" data-tone="progress" role={told ? 'alert' : 'note'}><p>{told ?? WHY.events}</p></div>}</div>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={leave}>Cancel</button><button type="submit" className="btn primary" disabled={!ready || busy} aria-busy={busy}>{asks ? 'Allow in Deft' : <>Save<Kbd keys={['Enter']} /></>}</button></div>
    </form></Dialog>;
}

/** Under a file: into the person's own drive. It says before who sees it there, the first time also what is made there, and what Deft must allow. */
export function useKeepFile(thread: string, message: string, file: { id: string; name: string }, said?: string) {
  const same = (wish: { message: string; file: string } | null) => wish !== null && wish.message === message && wish.file === file.id, wishOf = (one: Parameters<typeof makes>[0]) => { const ask = makes(one); return ask?.name === 'keepFile' ? ask.in : null; };
  const asks = useMail((m) => m.deft?.filesAsk ?? said !== undefined), first = useMail((m) => m.deft?.firstFile ?? false), kept = useMail((m) => m.links.get(thread)?.some((one) => same(one.from) && !one.gone) ?? false);
  const waits = useMail((m) => m.waitingFor(thread, 'keepFile').some((one) => same(wishOf(one)))), open = useMail((m) => m.unsureFor(thread).find((one) => same(wishOf(one)))?.n);
  const [told, setTold] = useState(said), [asking, setAsking] = useState(said !== undefined), shown = useRef(file.id);
  usePlaces();
  // Another file is looked at now: what was said was about the one before.
  useEffect(() => { if (shown.current !== file.id) { shown.current = file.id; setAsking(false); } }, [file.id]);
  const keep = () => {
    if (asks) { setTold(undefined); setAsking(true); return; }
    const before = mail.unsureFor(thread).find((one) => one.n === open);
    void became(before ? tryAgainFor(mail, before) : mail.make({ name: 'keepFile', at: { id: thread }, in: { key: uuid(), message, file: file.id } }, thread), thread, file.name, `${file.name} is in your drive.`, 'Open');
  };
  return {
    keep, waits, kept, words: kept ? 'In Drive' : waits ? 'Saving' : open !== undefined ? 'Save it once more' : 'Save to Drive',
    goes: open !== undefined && !kept ? `Nobody knows whether ${file.name} is in your drive already. Look there before you save it once more.` : `It goes to your drive in Deft. People who share that drive see it too.${first ? ' A page “Files from mail” is made for it.' : ''}`,
    says: told ?? WHY.files, asking: asking && asks, stop: () => setAsking(false), go: () => void allow('files', { is: 'file', message, file: file.id }, thread),
  };
}
