/** The cards for a task, a page and an event. Each shows exactly what goes to Deft and who sees it there, before anything goes. */
import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import type { DeftLink, Invite } from '../../../shared/types.ts';
import { openInDeft } from '../lib/actions.ts';
import { get, mail, set, toast, useMail, type Overlay } from '../lib/store.ts';
import { bare, guessEvent, guessTask, lastFrom, quoteOf } from './guess.ts';
import { dateHere, fromField, now, toField } from '../lib/time.ts';
import { Dialog, Kbd } from '../ui/bits.tsx';
import { allow, askPlaces, WHY } from './allow.ts';
import type { EventDraft, PageDraft, TaskDraft } from './drafts.ts';

const close = () => set({ overlay: null });
const uuid = () => crypto.randomUUID();
/** The whole date: "yesterday" would be wrong in Deft tomorrow. */
const DATE = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** The way back to the thread. It opens for whoever may read the mail, and for nobody else. */
export const linkBack = (thread: string) => `Mail: ${location.origin}/t/${encodeURIComponent(thread)}`;
/** Why nothing can be chosen, when Deft has not said what there is. */
function NoDeft({ none }: { none?: boolean }) {
  const up = useMail((m) => m.line.up);
  return <div className="notice" data-tone="review" role="alert"><p>{!up ? 'You are offline, and what Deft offers is not known here yet.' : none ? 'Deft shows no project, and a task needs one.' : 'Deft can not be reached right now.'}</p><button type="button" className="btn secondary small" onClick={() => void askPlaces()}>Ask again</button></div>;
}
/** Says that it is done, or gives everything back that was typed. Why it did not work was said already. */
async function saved(work: Promise<DeftLink | null>, done: string, open: string, again: Overlay): Promise<void> {
  if (!mail.line.up) toast('You are offline. This goes to Deft when you are back.');
  const link = await work;
  if (link) toast(done, { action: { label: open, run: () => openInDeft(link.url) } });
  else if (mail.phase === 'in') toast('It was not saved in Deft.', { action: { label: 'Open it again', run: () => set({ overlay: again }) } });
}

export function TaskCard({ id, kept }: { id: string; kept?: TaskDraft }) {
  const row = mail.book.row(id), places = useMail((m) => m.deft), me = useMail((m) => m.me?.person), messages = mail.threads.get(id)?.messages ?? [], link = linkBack(id);
  const [guess] = useState(() => (row && me ? guessTask({ row, messages, me: me.id, people: places?.people ?? [], projects: places?.projects ?? [], labels: row.labels.flatMap((one) => mail.book.labels.get(one)?.name ?? []), now: now() }) : null));
  const [it, setIt] = useState<TaskDraft>(() => kept ?? { key: uuid(), title: guess?.title ?? '', who: guess?.who ?? me?.id ?? '', due: guess?.due ? toField(guess.due.day).slice(0, 10) : '', project: guess?.project ?? '', text: link, quote: false });
  const change = (more: Partial<TaskDraft>) => setIt((old) => ({ ...old, ...more })), projects = places?.projects ?? [], project = projects.find((one) => one.id === it.project) ?? projects[0], mine = lastFrom(messages);
  useEffect(() => { void askPlaces(); }, []);
  const quote = (on: boolean) => change({ quote: on, text: on && mine ? `${quoteOf(mine, DATE.format(mine.at))}\n\n${link}` : link });
  const ready = it.title.trim() !== '' && project !== undefined;
  const save = () => {
    if (!ready) return;
    close();
    const [y, m, d] = it.due.split('-').map(Number), draft = { ...it, project: project.id };
    void saved(mail.later({ name: 'makeTask', at: { id }, in: { key: it.key, title: it.title.trim(), text: it.text.trim(), project: project.id, who: it.who || null, due: it.due ? Date.UTC(y!, m! - 1, d!, 12) : null } }, id), 'The task is in Deft.', 'Open task', { kind: 'task', id, kept: draft });
  };
  const people = places?.people.some((one) => one.id === me?.id) || !me ? places?.people ?? [] : [me, ...places?.people ?? []];
  return <Dialog title="New task" onClose={close} width={460} first="#task-title">
    <form className="card-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <label className="sr-only" htmlFor="task-title">Title</label><input id="task-title" className="input big-input" value={it.title} maxLength={500} onChange={(event) => change({ title: event.target.value })} onFocus={(event) => event.target.select()} />
      <div className="three"><label>Person<select className="input" value={it.who} onChange={(event) => change({ who: event.target.value })}>{people.map((one) => <option key={one.id} value={one.id}>{one.name}{one.id === me?.id ? ' (me)' : ''}</option>)}</select></label>
        <label>Due<input type="date" className="input" value={it.due} onChange={(event) => change({ due: event.target.value })} /></label>
        <label>Project<select className="input" value={project?.id ?? ''} disabled={!projects.length} onChange={(event) => change({ project: event.target.value })}>{projects.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label></div>
      {!projects.length && <NoDeft none={places !== null} />}
      <div className="goes">
        <div className="goes-head"><span id="task-text">Text of the task</span>{mine && <label className="check"><input type="checkbox" checked={it.quote} onChange={(event) => quote(event.target.checked)} />Quote the mail</label>}</div>
        {it.quote ? <textarea className="input" rows={7} aria-labelledby="task-text" value={it.text} maxLength={20000} onChange={(event) => change({ text: event.target.value })} /> : <p className="goes-text">{it.text}</p>}
      </div>
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>{project && <>Who sees it: <strong>{project.seenBy}</strong>. </>}{it.quote ? 'They read the text above, but not the mail itself.' : 'The mail itself stays yours.'}{guess?.due && it.due === toField(guess.due.day).slice(0, 10) && <> Date from “{guess.due.words}”.</>}</span></p>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button type="submit" className="btn primary" disabled={!ready}>Create task<Kbd keys={['Enter']} /></button></div>
    </form>
  </Dialog>;
}

export function SaveCard({ id, picked, kept }: { id: string; picked?: string; kept?: PageDraft }) {
  const row = mail.book.row(id), pages = useMail((m) => m.deft?.pages), link = linkBack(id);
  const [it, setIt] = useState<PageDraft>(() => kept ?? { key: uuid(), title: bare(row?.subject ?? ''), text: picked ?? lastFrom(mail.threads.get(id)?.messages ?? [])?.text.trim() ?? '', audience: 'me' });
  const change = (more: Partial<PageDraft>) => setIt((old) => ({ ...old, ...more })), ready = it.title.trim() !== '' && it.text.trim() !== '';
  const save = () => {
    if (!ready) return;
    close();
    void saved(mail.later({ name: 'makePage', at: { id }, in: { key: it.key, title: it.title.trim(), text: `${it.text.trim()}\n\n${link}`, audience: it.audience } }, id), 'Saved in Knowledge.', 'Open page', { kind: 'save', id, kept: it });
  };
  const choices = pages ?? [{ audience: 'me' as const, seenBy: 'Only you' }], seenBy = choices.find((one) => one.audience === it.audience)?.seenBy ?? 'Only you';
  useEffect(() => { void askPlaces(); }, []);
  return <Dialog title="Save to Knowledge" onClose={close} width={500} first="#save-title">
    <form className="card-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <label className="sr-only" htmlFor="save-title">Title</label><input id="save-title" className="input big-input" value={it.title} maxLength={500} onChange={(event) => change({ title: event.target.value })} onFocus={(event) => event.target.select()} />
      <div className="goes"><label>What to keep<textarea className="input" rows={7} value={it.text} maxLength={190_000} onChange={(event) => change({ text: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); save(); } }} /></label>
        <p className="goes-text"><span className="sr-only">At its end stands: </span>{link}</p></div>
      <label>Who reads it<select className="input" value={it.audience} onChange={(event) => change({ audience: event.target.value as 'me' | 'team' })}>{choices.map((one) => <option key={one.audience} value={one.audience}>{one.seenBy}</option>)}</select></label>
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>Exactly this text goes to a new page in Deft. Who sees it: <strong>{seenBy}</strong>. The mail itself stays yours.</span></p>
      <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button type="submit" className="btn primary" disabled={!ready}>Save<Kbd keys={['Enter']} /></button></div>
    </form></Dialog>;
}

export function EventCard({ id, invite, kept, told }: { id: string; invite?: Invite; kept?: EventDraft; told?: string }) {
  const row = mail.book.row(id), asks = useMail((m) => m.deft?.eventsAsk ?? false);
  const [it, setIt] = useState<EventDraft>(() => {
    if (kept) return kept;
    const from = invite ? (invite.allDay ? { ...invite, start: dateHere(invite.start), end: dateHere(invite.end) } : invite) : (row ? guessEvent(row, mail.threads.get(id)?.messages ?? [], now()) : { title: '', start: now(), end: now() + 3_600_000, place: '' });
    return { key: uuid(), title: from.title, start: toField(from.start), end: toField(from.end), place: from.place };
  });
  const start = fromField(it.start), end = fromField(it.end), wrong = !(end > start), ready = it.title.trim() !== '' && !wrong;
  // The end goes along when the beginning is moved.
  const change = (more: Partial<EventDraft>) => setIt((old) => ({ ...old, ...more, ...(more.start && fromField(more.start) && fromField(old.end) > fromField(old.start) ? { end: toField(fromField(more.start) + fromField(old.end) - fromField(old.start)) } : {}) }));
  useEffect(() => { void askPlaces(); }, []);
  const save = () => {
    if (!ready) return;
    if (asks) { void allow('events', { is: 'event', kept: it }); return; }
    close();
    void saved(mail.later({ name: 'makeEvent', at: { id }, in: { key: it.key, title: it.title.trim(), start, end, place: it.place.trim() } }, id), 'The event is in your calendar.', 'Open calendar', { kind: 'event', id, kept: it });
  };
  return <Dialog title="New event" onClose={close} width={460} first="#event-title">
    <form className="card-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <label className="sr-only" htmlFor="event-title">Title</label><input id="event-title" className="input big-input" value={it.title} maxLength={500} onChange={(event) => change({ title: event.target.value })} onFocus={(event) => event.target.select()} />
      <div className="two"><label>Begins<input type="datetime-local" className="input" value={it.start} onChange={(event) => change({ start: event.target.value })} /></label><label>Ends<input type="datetime-local" className="input" value={it.end} aria-invalid={wrong || undefined} onChange={(event) => change({ end: event.target.value })} /></label></div>
      <label>Place<input className="input" value={it.place} maxLength={500} onChange={(event) => change({ place: event.target.value })} /></label>
      <div className="goes"><div className="goes-head"><span>Text of the event</span></div><p className="goes-text">{linkBack(id)}</p></div>
      {wrong && <div className="notice" data-tone="review" role="alert"><p>It ends before it begins.</p></div>}
      <p className="source"><Mail size={14} strokeWidth={1.5} aria-hidden="true" /><span>Who sees it: <strong>Only you</strong>. Nobody is invited.{invite?.repeats && ' Only the first time is saved, without the later ones.'}</span></p>
      {asks && <div className="notice" data-tone="progress" role={told ? 'alert' : 'note'}><p>{told ?? WHY.events}</p></div>}
      <div className="card-foot"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button type="submit" className="btn primary" disabled={!ready}>{asks ? 'Allow in Deft' : <>Save<Kbd keys={['Enter']} /></>}</button></div>
    </form></Dialog>;
}

/** One key for one file, until it is saved: when Deft did not answer and the person presses again, it is still the same wish. */
const keys = new Map<string, string>();
/** Under a file: into the person's own drive. The first time it says what Deft must allow. */
export function useKeepFile(thread: string, message: string, file: { id: string; name: string }, said?: string) {
  const asks = useMail((m) => m.deft?.filesAsk ?? false), waits = useMail((m) => m.waitingFor(thread, 'keepFile').some((one) => one.what.is === 'ask' && one.what.ask.name === 'keepFile' && one.what.ask.in.file === file.id && one.what.ask.in.message === message));
  const [told, setTold] = useState(said), [asking, setAsking] = useState(said !== undefined);
  useEffect(() => { void askPlaces(); }, []);
  const keep = async () => {
    if (asks) { setTold(undefined); setAsking(true); return; }
    const what = `${message} ${file.id}`, key = keys.get(what) ?? uuid();
    keys.set(what, key);
    const link = await mail.later({ name: 'keepFile', at: { id: thread }, in: { key, message, file: file.id } }, thread);
    if (link) keys.delete(what);
    if (link) toast(`${file.name} is in your drive.`, { action: { label: 'Open', run: () => openInDeft(link.url) } });
  };
  return { keep, waits, says: told ?? WHY.files, asking: asking && asks, stop: () => setAsking(false), go: () => void allow('files', { is: 'file', message, file: file.id }) };
}
/** Deft took the permission back, or never gave it: the person is sent there, and comes back to where they are now. */
export function allowNow(need: 'files' | 'events'): void {
  const { overlay } = get();
  void allow(need, overlay?.kind === 'files' ? { is: 'file', message: overlay.message, file: overlay.files[overlay.at]!.id } : null);
}
