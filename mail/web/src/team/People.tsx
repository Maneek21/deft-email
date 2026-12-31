/** Who may do what in a mailbox: one list of people with one plain choice for each. Opened from the mailbox in the settings. What is chosen counts at once. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { DeftPerson, Mailbox, May } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Out } from '../data/routes.ts';
import { useLook } from '../deft/look.ts';
import { composing } from '../lib/commands.ts';
import { ask } from '../lib/deeds.ts';
import { mail, toast, useMail } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { Avatar, IconButton } from '../ui/bits.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import './team.css';

type Access = Out<'access'>;
type Member = Access['people'][number];
/** From the least to the most. Each has what stands before it. */
const RIGHTS: [May, string][] = [['read', 'Read'], ['sort', 'Read and sort'], ['reply', 'Read, sort and send'], ['manage', 'Manage']];
const wordFor = (may: May) => RIGHTS.find(([one]) => one === may)![1];
const Right = ({ value, label, busy, onChange }: { value: May; label: string; busy?: boolean; onChange: (may: May) => void }) => <select className="input" aria-label={label} value={value} disabled={busy} onChange={(event) => onChange(event.target.value as May)}>{RIGHTS.map(([one, name]) => <option key={one} value={one}>{name}</option>)}</select>;

/** One line in the settings of a mailbox, and the way to the list. */
export function Shared({ box }: { box: Mailbox }) {
  const [open, setOpen] = useState(false), [people, setPeople] = useState<number | null>(null), manages = useMail((m) => m.me?.role !== 'guest') && box.may === 'manage';
  // The number is asked for again when the mailbox was told anew.
  useEffect(() => { let mine = true; mail.call('access', { at: { id: box.id } }).then((one) => { if (mine) setPeople(one.people.length); }, () => {}); return () => { mine = false; }; }, [box, open]);
  return <div role="group" aria-label="People"><p className="set-label">People</p>
    <p className="team-line"><span className="grow">{!box.shared ? 'Only you see this mailbox.' : people === null || people < 2 ? 'It is shared.' : `${many(people - 1, 'other person', 'other people')} can see this mailbox.`}</span><button type="button" className="btn secondary small" onClick={() => setOpen(true)}>{manages ? (box.shared ? 'Change' : 'Share it') : 'Who sees it'}</button></p>
    {!manages && <p className="quiet small-text">{box.may === 'read' ? 'You may read the mail in it.' : box.may === 'sort' ? 'You may read and sort the mail in it.' : 'You may read, sort and send in it.'} Whoever manages it can change that.</p>}
    {open && <People box={box} count={people} onClose={() => setOpen(false)} />}</div>;
}

/** With the right they had, into the list as it is by then. */
async function putBack(box: Mailbox, one: Member) {
  const now = await mail.call('access', { at: { id: box.id } });
  return mail.call('setAccess', { at: { id: box.id }, in: { people: [...now.people.filter((x) => x.id !== one.id), one].map(({ id, may }) => ({ id, may })), from: now.list } });
}
function People({ box, count, onClose }: { box: Mailbox; /** How many there are, when that is known already. */ count: number | null; onClose: () => void }) {
  const me = useMail((m) => m.me?.person.id), guest = useMail((m) => m.me?.role === 'guest'), [now, setNow] = useState<Access | null>(null), [problem, setProblem] = useState<{ text: string; fix: string | null } | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState('');
  const manages = box.may === 'manage' && !guest, here = useRef(true), top = useRef<HTMLParagraphElement>(null), latest = useRef<Access | null>(null), [chosen, setChosen] = useState<ReadonlyMap<string, May>>(new Map()), wishes = useRef(new Map<string, May>()), choosing = useRef(false);
  const read = async () => { try { const one = await mail.call('access', { at: { id: box.id } }); latest.current = one; if (here.current) setNow(one); return one; } catch (error) { if (!(error instanceof Trouble)) throw error; if (here.current) setProblem(error); return null; } };
  // Somebody else can change the list while it is open: then the mailbox is told anew.
  useEffect(() => { here.current = true; void read(); return () => { here.current = false; }; }, [box]);
  /** The whole list as it shall be, made from the one that is shown. */
  const save = async (people: Pick<Member, 'id' | 'may'>[], from: Access, done: string): Promise<boolean> => {
    setBusy(true); setProblem(null); setSaid('');
    try {
      await mail.call('setAccess', { at: { id: box.id }, in: { people: people.map(({ id, may }) => ({ id, may })), from: from.list } });
      await read();
      if (here.current) setSaid(done);
      return true;
    } catch (error) {
      if (!(error instanceof Trouble)) throw error;
      // It has changed meanwhile, or nobody knows what became of this: what is true now is shown again.
      await read();
      if (here.current) setProblem(error);
      return false;
    } finally { if (here.current) setBusy(false); }
  };
  /** The arrow keys go over the choices one by one: each is shown at once, and the last one counts. */
  const choose = async (one: Member, may: May) => {
    const show = () => { if (here.current) setChosen(new Map(wishes.current)); };
    wishes.current.set(one.id, may); show();
    if (choosing.current) return;
    choosing.current = true;
    try {
      while (wishes.current.size) {
        const round = [...wishes.current], from = latest.current!, wish = new Map(round);
        const done = await save(from.people.map((x) => ({ id: x.id, may: wish.get(x.id) ?? x.may })), from, round.map(([id, right]) => `${from.people.find((x) => x.id === id)?.name ?? ''}: ${wordFor(right)}.`).join(' '));
        for (const [id, right] of round) if (!done || wishes.current.get(id) === right) wishes.current.delete(id);
        show();
      }
    } finally { choosing.current = false; }
  };
  const drop = async (one: Member) => {
    if (!await save(now!.people.filter((x) => x.id !== one.id), now!, `${one.name} does not see it any more.`)) return;
    top.current?.focus();
    toast(`${one.name} is out of ${box.name}.`, { undo: () => void ask(putBack(box, one)) });
  };
  const others = now ? now.people.length - 1 : 0;
  return <Dialog title={`Who uses ${box.name}`} onClose={onClose} width={560} className="team">
    <div className="card-form team-body">
      <p className="team-first" ref={top} tabIndex={-1}><span className="address">{box.email}</span></p>
      {problem && <div className="notice" data-tone="blocked" role="alert"><p><strong>{problem.text}</strong> {problem.fix}</p></div>}
      {!now ? !problem && <div role="status"><span className="sr-only">Asking who sees it</span><ul className="team-list" aria-hidden="true">{Array.from({ length: count ?? 2 }, (_, i) => <li key={i}><span className="skeleton face-wait" /><span className="team-name"><span className="skeleton" style={{ width: '38%' }} /><span className="skeleton" style={{ width: '56%' }} /></span></li>)}</ul></div> : <>
        <ul className="team-list" aria-label="People">{now.people.map((one, i) => <li key={one.id}>
          <Avatar who={one} size={32} /><span className="team-name"><strong className="ellipsis">{one.name}{one.id === me ? ' (you)' : ''}</strong><span className="quiet ellipsis">{one.email}</span></span>
          {/* The first is the one who connected it, but for a guest, who is told of nobody else. */}
          {i === 0 && !guest ? <span className="team-right quiet">Connected it, and manages it</span> : manages ? <><Right value={chosen.get(one.id) ?? one.may} label={`What ${one.name} may do`} onChange={(may) => void choose(one, may)} />
            <IconButton icon={X} size={14} label={one.id === me ? 'Leave this mailbox' : `Take ${one.name} out`} disabled={busy} onClick={() => void drop(one)} /></> : <span className="team-right quiet">{wordFor(one.may)}</span>}
        </li>)}</ul>
        {manages && <Add here={now.people} busy={busy} first={others === 0} notes={now.notes} onAdd={(one, may) => save([...now.people, { id: one.id, may }], now, `${one.name} sees this mailbox now.`)} />}
        {guest && <p className="quiet small-text">Guests are not told who else sees a mailbox.</p>}</>}
      <p className="small-text team-said" role="status">{said}</p>
    </div></Dialog>;
}

/** Somebody of the workspace, found by their name, and what they may do. */
function Add({ here, busy, first, notes, onAdd }: { here: Member[]; busy: boolean; first: boolean; /** How many notes from an earlier time are for others too. */ notes: number; onAdd: (one: DeftPerson, may: May) => Promise<boolean> }) {
  const known = useMail((m) => m.deft?.people), [words, setWords] = useState(''), [found, setFound] = useState<DeftPerson[]>([]), [chosen, setChosen] = useState<DeftPerson | null>(null), [may, setMay] = useState<May>('read'), field = useRef<HTMLInputElement>(null), part = useRef<HTMLDivElement>(null), id = useId(), query = words.trim().toLowerCase();
  // Those who are here are shown at once. In a large workspace Deft knows more.
  const { busy: looks, away, again } = useLook(query, (person) => ({ person }), ({ people }) => setFound(people));
  const all = [...known ?? [], ...found.filter((one) => !known?.some((x) => x.id === one.id))], fits = query ? all.filter((one) => one.name.toLowerCase().includes(query) && !here.some((x) => x.id === one.id)).slice(0, 6) : [];
  // A long list stands above it: who is found is seen without scrolling.
  useEffect(() => { if (query) part.current?.scrollIntoView({ block: 'nearest' }); }, [query, found, fits.length]);
  const choose = (one: DeftPerson) => { setChosen(one); setWords(''); setMay('read'); }, returns = useRef(false), back = () => { returns.current = true; setChosen(null); };
  // Together with the field: whoever is quick types the next name already.
  useLayoutEffect(() => { if (!chosen && returns.current) { returns.current = false; field.current?.focus(); } }, [chosen]);
  const sentence = first && <p className="team-sentence"><strong>Whoever you add sees all mail in this mailbox, old and new.</strong> {!notes ? 'They never see the notes you wrote before.' : `This mailbox was shared before. They also see the ${notes === 1 ? 'note' : `${notes} notes`} that others could read then, but never those that only you see.`}</p>;
  if (chosen) return <form className="team-add" onSubmit={(event) => { event.preventDefault(); void onAdd(chosen, may).then((done) => { if (done) back(); }); }}>
    {sentence}<div className="team-new"><Avatar who={chosen} size={32} /><span className="team-name"><strong className="ellipsis">{chosen.name}</strong><span className="quiet ellipsis">{chosen.email}</span></span><Right value={may} label={`What ${chosen.name} may do`} busy={busy} onChange={setMay} /></div>
    <div className="card-foot"><button type="button" className="btn ghost" onClick={back}>Cancel</button><button type="submit" className="btn primary" autoFocus disabled={busy} aria-busy={busy}>{first ? `Share it with ${chosen.name}` : `Add ${chosen.name}`}</button></div></form>;
  return <div className="team-add" ref={part}>{sentence}
    <label htmlFor={id} className="team-find">Add somebody of your workspace</label><div className="team-field"><Search size={15} strokeWidth={1.5} aria-hidden="true" /><input id={id} ref={field} className="input" type="search" autoComplete="off" spellCheck={false} placeholder="Name" value={words} maxLength={200} onChange={(event) => setWords(event.target.value)} onKeyDown={(event) => { if (composing(event.nativeEvent)) return; if (event.key === 'Enter') { event.preventDefault(); if (fits[0]) choose(fits[0]); } if (event.key === 'ArrowDown' && fits.length) { event.preventDefault(); event.currentTarget.closest('.team-add')!.querySelector<HTMLElement>('.team-found button')?.focus(); } }} /></div>
    {fits.length > 0 && <ul className="team-found" aria-label="People with this name">{fits.map((one) => <li key={one.id}><button type="button" onClick={() => choose(one)}><Avatar who={one} size={24} /><span className="ellipsis">{one.name}</span><span className="quiet small-text ellipsis">{one.email}</span></button></li>)}</ul>}
    <p className="sr-only" role="status">{!query ? '' : fits.length ? `${many(fits.length, 'person', 'people')} found.` : looks ? 'Looking' : away ? `${away}.` : 'Nobody found.'}</p>
    {query && !fits.length && !looks && <p className="quiet small-text">{away ? `${away}, so nobody knows whether there is somebody with this name.${again ? ' The search goes on by itself.' : ''}` : `Nobody with this name can be added. ${all.some((one) => one.name.toLowerCase().includes(query)) ? 'They see it already.' : 'Only people of your workspace in Deft can.'}`}</p>}</div>;
}
