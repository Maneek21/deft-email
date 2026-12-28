/** The saved replies as a person keeps them: a new one out of what they wrote, and the place in the settings where each is changed, sorted and deleted. */
import '../styles/later.css';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Mailbox, Reply } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { dismiss, mail, sends, toast, useMail, type Overlay } from '../lib/store.ts';
import { came, cameLike, useCame } from '../setup/forms.ts';
import { closeWindow, fields, useLeave, useSaving } from '../setup/unsaved.ts';
import { IconButton, usePhone } from '../ui/bits.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { LinkForm, RichText, Tools, type Rich } from '../write/RichText.tsx';
import '../write/write.css';
import { glance, pageOf, tooMuch } from './words.ts';
import './replies.css';

const why = (error: unknown): string => { if (!(error instanceof Trouble)) throw error; return `${error.text} ${error.fix ?? ''}`.trim(); };
const NONE: Mailbox[] = [];
/** The mailboxes in which this person can keep some for everybody. */
const useManaged = () => { const boxes = useMail((m) => m.me?.mailboxes) ?? NONE; return boxes.filter((one) => one.shared && one.may === 'manage'); };
/** What was done stands there at once. The stream says the same a moment later. */
const show = (change: (all: Reply[]) => Reply[]) => mail.setReplies(change(mail.replies ?? []));
/** Behind the last one of its list, or in front of `before`. */
const placed = (all: Reply[], one: Reply, before: string | null) => { const rest = all.filter((x) => x.id !== one.id), at = before === null ? -1 : rest.findIndex((x) => x.id === before), last = rest.findLastIndex((x) => x.mailbox === one.mailbox); return rest.toSpliced(at >= 0 ? at : last >= 0 ? last + 1 : one.mailbox === null ? 0 : rest.length, 0, one); };
const make = async (one: { /** The same press once more makes nothing twice, also when a sign-in ran out between the two. */ key?: string; name: string; html: string; mailbox: string | null }, before: string | null = null) => { const made = await mail.call('newReply', { in: { key: crypto.randomUUID(), ...one, ...(before === null ? {} : { before }) } }); show((all) => placed(all, made, before)); return made; };
/** The one the person was looking at. Not when somebody has changed it since. */
const drop = async ({ id, version }: Reply) => { await mail.call('dropReply', { at: { id }, in: { seen: version } }); show((all) => all.filter((one) => one.id !== id)); };
/** With those that are open here and that somebody has deleted meanwhile: what was typed in them stays. Each stands where it stood. */
const withOpen = (all: Reply[], before: Reply[], open: string[]) => { const list = [...all]; before.forEach((one, i) => { if (open.includes(one.id) && !list.some((x) => x.id === one.id)) list.splice(list.findIndex((x) => x.id === before[i - 1]?.id) + 1, 0, one); }); return list; };
/** A step back that did not work says so. */
const back = (what: () => Promise<unknown>) => () => void what().catch((error: unknown) => { toast(why(error)); });

/** For whom: the person alone, or everybody who sends from a mailbox they manage. */
function ForWhom({ value, boxes, onChange }: { value: string | null; boxes: Mailbox[]; onChange: (box: string | null) => void }) {
  return boxes.length ? <label>Who can use it<select className="input" value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}><option value="">Only you</option>{boxes.map((one) => <option key={one.id} value={one.id}>Everybody who sends from {one.name}</option>)}</select></label> : null;
}

/** Whoever manages that mailbox no more keeps it for themselves. */
const stillFor = (boxes: Mailbox[], was: { who: string | null } | undefined): string | null => boxes.find((one) => one.id === was?.who)?.id ?? null;

/** "Save as reply": it only asks for a name. `box`: the mailbox one writes from. */
export function SaveReply({ overlay }: { overlay: Extract<Overlay, { kind: 'save-reply' }> }) {
  const was = useCame<{ name: string; who: string | null; key: string }>('save-reply'), key = useRef(was?.key ?? crypto.randomUUID()), other = () => { key.current = crypto.randomUUID(); };
  const { html, lost, box } = overlay, [name, setName] = useState(was?.name ?? ''), boxes = useManaged().filter((one) => one.id === box), [who, setWho] = useState(() => stillFor(boxes, was)), form = useRef<HTMLFormElement>(null), { busy, setBusy } = useSaving(form), [wrong, setWrong] = useState(() => tooMuch(html)), leave = useLeave(name !== '' || who !== null, () => closeWindow(overlay), 'save-reply', () => ({ name, who, key: key.current }));
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy || tooMuch(html)) return;
    setBusy(true); setWrong('');
    try { const made = await make({ key: key.current, name: name.trim(), html, mailbox: who }); closeWindow(overlay); toast(`Saved as “${made.name}”.`, { undo: back(() => drop(made)) }); } catch (error) { setWrong(why(error)); } finally { setBusy(false); }
  };
  return <Dialog title="Save as reply" onClose={leave} width={440} first="input"><form ref={form} data-form="save-reply" className="card-form" onSubmit={(event) => void save(event)}>
    <div {...fields(busy)}><label>Name<input className="input" value={name} maxLength={100} autoComplete="off" onChange={(event) => { setName(event.target.value); setWrong(tooMuch(html)); other(); }} /></label>
    <ForWhom value={who} boxes={boxes} onChange={(box) => { setWho(box); other(); }} /></div>
    <p className="quiet small-text reply-glance">{glance({ html } as Reply)}</p>
    {lost > 0 && <p className="quiet small-text">{lost === 1 ? 'A picture stays out: it is' : `${lost} pictures stay out: they are`} not in this mail itself.</p>}
    {wrong && <p className="wrong" role="alert">{wrong}</p>}
    <div className="card-foot"><button type="button" className="btn ghost" onClick={leave}>Cancel</button><button type="submit" className="btn primary" disabled={!name.trim() || busy || Boolean(tooMuch(html))} aria-busy={busy}>Save</button></div></form></Dialog>;
}

/** In the settings. Those who can not send from any mailbox have nothing to call them for. */
export function SavedReplies() {
  const all = useMail((m) => m.replies), boxes = useMail((m) => m.me?.mailboxes) ?? NONE, writes = boxes.some(sends), [open, setOpen] = useState(() => cameLike('reply ').map((name) => name.slice(6))), more = useRef<HTMLButtonElement>(null), was = useRef(open), section = useRef<HTMLElement>(null), /** One that came back into its form can be deleted by now. */ stood = useRef(open.flatMap((id) => came<Typed>(`reply ${id}`)?.reply ?? [])), shown = stood.current = withOpen(all ?? [], stood.current, open), unknown = all === null, asked = useRef(false), there = (one: Reply) => unknown || all!.some((x) => x.id === one.id);
  // Each has a form of its own, so opening another one takes no words away.
  const begin = (id: string) => setOpen((all) => [...all, id]), end = (id: string) => setOpen((all) => all.filter((one) => one !== id));
  // After a restore nobody knows them any more, and nothing counts as deleted until they are here again.
  useEffect(() => { if (unknown || !asked.current) { asked.current = true; void mail.askReplies(); } }, [unknown]);
  // The keyboard goes back to where the form was opened.
  useLayoutEffect(() => { const closed = was.current.find((id) => !open.includes(id)); if (closed) (closed === 'new' ? more.current : section.current?.querySelector<HTMLElement>(`[data-reply="${CSS.escape(closed)}"] [data-do="change"]`) ?? section.current?.querySelector<HTMLElement>('#set-replies'))?.focus(); was.current = open; }, [open]);
  if (!writes && !all?.length && !open.length) return null;
  const lists = [{ id: null, name: 'Only you' }, ...boxes.filter(sends).map((one) => ({ id: one.id, name: `Everybody who sends from ${one.name}` }))].map((one) => ({ ...one, replies: shown.filter((reply) => reply.mailbox === one.id) })).filter((one) => one.replies.length);
  return <section ref={section} aria-labelledby="set-replies"><h2 id="set-replies" tabIndex={-1}>Saved replies</h2><p className="quiet small-text">Texts you often write. Call one while you write: type / at the beginning of an empty line.</p>
    {lists.map((list) => <div key={list.id ?? ''} role="group" aria-label={list.name}>{(lists.length > 1 || list.id) && <p className="set-label">{list.name}</p>}
      <ul className="kept-replies">{list.replies.map((one) => <li key={one.id} data-reply={one.id}>{open.includes(one.id) ? <Form reply={one} gone={!there(one)} onDone={() => end(one.id)} /> : <One reply={one} list={list.replies.filter(there)} onOpen={() => begin(one.id)} next={() => section.current?.querySelector<HTMLElement>('#set-replies')?.focus()} />}</li>)}</ul></div>)}
    {open.includes('new') ? <div className="kept-new"><Form reply={null} gone={false} onDone={() => end('new')} /></div> : <button ref={more} type="button" className="btn secondary" onClick={() => begin('new')}><Plus size={14} aria-hidden="true" />New saved reply</button>}</section>;
}
let moved = 0;
function One({ reply, list, onOpen, next }: { reply: Reply; list: Reply[]; onOpen: () => void; /** Its line is gone: the keyboard goes on from there. */ next: () => void }) {
  const line = useRef<HTMLDivElement>(null), at = list.indexOf(reply), after = (all: Reply[]) => all[all.findIndex((one) => one.id === reply.id) + 1]?.id ?? null;
  const put = async (before: string | null) => { const now = await mail.call('changeReply', { at: { id: reply.id }, in: { before } }); show((all) => placed(all, now, before)); };
  const move = async (by: -1 | 1) => {
    const was = after(list), before = by === -1 ? list[at - 1]!.id : list[at + 2]?.id ?? null;
    try { await put(before); } catch (error) { toast(why(error)); return; }
    dismiss(moved);
    moved = toast(`“${reply.name}” moved ${by === -1 ? 'up' : 'down'}.`, { ms: 4000, undo: back(async () => { if (after((mail.replies ?? []).filter((one) => one.mailbox === reply.mailbox)) !== before) throw new Trouble('moved-since', 'Somebody has changed the order since.', null); await put(was); }) });
    // At the end of the list the button that was pressed rests.
    requestAnimationFrame(() => { const [up, down] = line.current?.querySelectorAll<HTMLButtonElement>('[data-do="up"], [data-do="down"]') ?? []; if (document.activeElement === document.body || (document.activeElement as HTMLButtonElement).disabled) (up?.disabled ? down : up)?.focus(); });
  };
  const away = async () => {
    const before = after(list);
    try { await drop(reply); } catch (error) { toast(why(error)); return; }
    next();
    toast(`“${reply.name}” is deleted.`, { ms: 8000, undo: back(() => make({ name: reply.name, html: reply.html, mailbox: reply.mailbox }, before)) });
  };
  return <div ref={line} className="kept-reply"><span className="grow"><strong className="ellipsis">{reply.name}</strong><span className="quiet ellipsis">{glance(reply)}</span></span>
    {reply.mayChange && <><IconButton icon={ArrowUp} size={14} data-do="up" label={`Move ${reply.name} up`} tip="Up" disabled={at === 0} onClick={() => void move(-1)} /><IconButton icon={ArrowDown} size={14} data-do="down" label={`Move ${reply.name} down`} tip="Down" disabled={at === list.length - 1} onClick={() => void move(1)} />
      <IconButton icon={Pencil} size={14} data-do="change" label={`Change ${reply.name}`} tip="Change" onClick={onOpen} /><IconButton icon={Trash2} size={14} data-do="delete" label={`Delete ${reply.name}`} tip="Delete" onClick={() => void away()} /></>}</div>;
}

type Typed = { /** As it was when somebody began to change it. */ reply: Reply | null; name: string; html: string; who: string | null; seen: number | undefined; key: string };
/** Written with the same tools as a mail. A picture stands in the reply itself, and has a name only while it is changed here. `gone`: somebody has deleted it meanwhile, so what stands here is kept as a new one. */
function Form({ reply, gone, onDone }: { reply: Reply | null; gone: boolean; onDone: () => void }) {
  const as = `reply ${reply?.id ?? 'new'}`, was = useCame<Typed>(as), key = useRef(was?.key ?? crypto.randomUUID()), pictures = useRef(new Map<string, string>()), named = (data: string) => { const id = `picture-${pictures.current.size + 1}`; pictures.current.set(id, data); return id; };
  const [start] = useState(() => { const page = pageOf(was?.html ?? reply?.html ?? ''); for (const img of page.querySelectorAll('img')) img.setAttribute('src', `mail-file:${named(img.getAttribute('src') ?? '')}`); return page.innerHTML; });
  const form = useRef<HTMLFormElement>(null), rich = useRef<Rich>(null), pick = useRef<HTMLInputElement>(null), phone = usePhone(), id = useId(), boxes = useManaged(), [name, setName] = useState(was?.name ?? reply?.name ?? ''), [first] = useState(name), [who, setWho] = useState(() => stillFor(boxes, was)), [marks, setMarks] = useState(''), [link, setLink] = useState<string | null>(null), [busy, setBusy] = useState(false), [wrong, setWrong] = useState(''), [typed, setTyped] = useState(was !== undefined), [seen, setSeen] = useState(was ? was.seen : reply?.version);
  /** As it goes to the server: each picture stands in it. */
  const whole = () => { const page = pageOf(rich.current!.html()); for (const img of page.querySelectorAll('img')) img.setAttribute('src', pictures.current.get((img.getAttribute('src') ?? '').replace('mail-file:', '')) ?? ''); return page.innerHTML; };
  const leave = useLeave(typed || name !== first || who !== null, onDone, as, (): Typed => ({ reply, name, html: whole(), who, seen, key: key.current }), reply?.mailbox), change = () => { setWrong(''); key.current = crypto.randomUUID(); };
  // Escape would close the settings, and with them what a refusal gives back. So it waits for the answer, wherever the cursor is.
  useEffect(() => { if (!busy) return; const hold = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); } }; addEventListener('keydown', hold, true); return () => removeEventListener('keydown', hold, true); }, [busy]);
  const add = async (files: readonly File[]) => {
    const all = await Promise.all(files.map((file) => new Promise<string>((done) => { const read = new FileReader(); read.onload = () => done(read.result as string); read.readAsDataURL(file); })));
    rich.current?.show(all.map((url, i) => ({ id: named(url), name: files[i]!.name, url })));
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const html = whole(), words = name.trim(), bad = !html ? 'Write something first.' : tooMuch(html);
    if (bad) return setWrong(bad);
    if (!words || busy) return;
    const at = document.activeElement as HTMLElement | null;
    // The keyboard waits here.
    form.current!.focus();
    setBusy(true); setWrong('');
    try {
      if (!reply || gone) { const made = await make({ key: key.current, name: words, html, mailbox: reply ? reply.mailbox : who }); onDone(); toast(`Saved as “${made.name}”.`, { undo: back(() => drop(made)) }); return; }
      const put = async (to: { name: string; html: string; seen?: number }) => { const now = await mail.call('changeReply', { at: { id: reply.id }, in: to }); show((all) => all.map((one) => (one.id === now.id ? now : one))); return now; };
      const now = await put({ name: words, html, seen });
      onDone(); toast('Saved.', { undo: back(() => put({ name: reply.name, html: reply.html, seen: now.version })) });
    } catch (error) {
      if (!reply || gone || !(error instanceof Trouble) || !['changed-since', 'not-found'].includes(error.code)) return setWrong(why(error));
      // Theirs stands in the list, and the next press is for that one. When there is none any more, the form says so by itself.
      await mail.askReplies();
      const theirs = mail.replies?.find((one) => one.id === reply.id);
      setSeen(theirs?.version);
      if (theirs) setWrong(theirs.mayChange ? `${error.text} Save again to put yours in its place, or cancel to see theirs.` : why(error));
    } finally { setBusy(false); /* Where the person was, when it did not work. */ requestAnimationFrame(() => { if ([document.body, form.current].includes(document.activeElement as HTMLElement)) at?.focus(); }); }
  };
  return <form ref={form} tabIndex={-1} data-form={as} className="card-form kept-form" aria-label={reply ? `Change ${reply.name}` : 'New saved reply'} onSubmit={(event) => void save(event)}
    onKeyDown={(event) => { if (busy) { event.stopPropagation(); return; } if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); leave(); } }}>
    {/* While it is being saved nothing more is typed: that would be gone with the form. */}
    <label inert={busy}>Name<input className="input" autoFocus value={name} maxLength={100} autoComplete="off" onChange={(event) => { setName(event.target.value); change(); }} /></label>
    {!reply && <ForWhom value={who} boxes={boxes} onChange={(box) => { setWho(box); change(); }} />}
    <div role="group" aria-labelledby={id} inert={busy}><p id={id} className="set-label">Text</p><div className="signature-field"><RichText start={start} label="Text" placeholder="Hi {first name}," api={rich} onType={() => { setTyped(true); change(); }} onMarks={setMarks} onPictures={(files) => void add(files)} owns={(file) => pictures.current.has(file)} picture={(file) => Promise.resolve(pictures.current.get(file) ?? null)} />
      {link !== null && <LinkForm start={link} onDone={(address) => { setLink(null); if (address === null) rich.current!.focus(); else rich.current!.setLink(address); }} />}
      <div className="composer-foot"><Tools marks={marks} run={(tool) => { if (tool === 'link') setLink(link === null ? rich.current!.link() ?? '' : null); else rich.current!.run(tool); }} phone={phone} others={[{ id: 'picture', icon: ImagePlus, label: 'Picture in the text', run: () => pick.current!.click(), wide: true }]} />
        <input ref={pick} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden aria-label="Pictures for the text" onChange={(event) => { void add([...event.target.files ?? []]); event.target.value = ''; }} /></div></div></div>
    <p className="quiet small-text">{'{first name}'} becomes the first name of the one you write to. When it is not known, it is left out.</p>
    {gone && <p className="wrong" role="alert">Somebody has deleted this reply meanwhile. Save keeps yours as a new one.</p>}
    {wrong && <p className="wrong" role="alert">{wrong}</p>}
    <div className="card-foot"><button type="button" className="btn ghost small" aria-disabled={busy} onClick={() => { if (!busy) leave(); }}>Cancel</button><button type="submit" className="btn secondary small" disabled={!name.trim() || busy} aria-busy={busy}>Save</button></div></form>;
}
