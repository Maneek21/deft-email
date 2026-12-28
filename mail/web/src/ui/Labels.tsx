/** The labels and folders of the mailboxes: a new one, another name, or away with it. Each is changed at the mail provider, and it says no in its own words. */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import type { Label, Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { putLabel, toggleLabel } from '../lib/deeds.ts';
import { useWindow } from '../lib/back.ts';
import { closeOverlay, get, mail, set, toast, useMail, type Overlay } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { came, useCame, useKept } from '../setup/forms.ts';
import { closeWindow, useSaving } from '../setup/unsaved.ts';
import { IconButton } from './bits.tsx';
import { Dialog } from './Dialog.tsx';
import { BoxMark } from './Places.tsx';
import { LabelMark } from './Shell.tsx';

const NONE: Label[] = [];
/** Runs one change at a time, and says why it did not happen. */
function useChange(form: RefObject<HTMLElement | null>) {
  const { busy, setBusy, here } = useSaving(form), [wrong, setWrong] = useState('');
  const run = async <T,>(what: () => Promise<T>): Promise<T | null> => {
    setBusy(true); setWrong('');
    try { return await what(); } catch (error) { if (!(error instanceof Trouble)) throw error; setWrong(`${error.text} ${error.fix ?? ''}`.trim()); return null; } finally { setBusy(false); }
  };
  return { busy, wrong, run, here, clear: () => setWrong('') };
}

/** `chosen`: opened where a label is chosen for these threads. A new one is for them. */
export function Labels({ overlay }: { overlay: Extract<Overlay, { kind: 'labels' }> }) {
  const { box: only, chosen: ids } = overlay;
  const boxes = useMail((m) => m.me?.mailboxes) ?? [], some = boxes.filter((one) => (!only || one.id === only) && one.may !== 'read');
  return <Dialog title={ids ? `New ${some[0]?.can.labels === false ? 'folder' : 'label'}` : 'Labels and folders'} onClose={closeOverlay} width={440} first="input"><div className="card-form labels">
    {some.map((one) => <Of key={one.id} box={one} alone={some.length === 1} close={() => closeWindow(overlay)} {...(ids ? { ids } : {})} />)}
    {!some.length && <p>You may not change the labels of any mailbox here.</p>}</div></Dialog>;
}
function Of({ box, alone, ids, close }: { box: Mailbox; alone: boolean; ids?: string[]; close: () => void }) {
  const labels = useMail((m) => m.me?.labels ?? NONE).filter((one) => one.mailbox === box.id), kind = box.can.labels ? 'label' : 'folder', as = `labels new ${box.id}`, [name, setName] = useState(useCame<string>(as) ?? ''), form = useRef<HTMLFormElement>(null), { busy, wrong, run, clear } = useChange(form);
  useKept(name !== '', as, () => name, box.id);
  const make = async (event: React.FormEvent) => {
    event.preventDefault();
    const words = name.trim();
    if (!words || busy) return;
    const made = await run(() => mail.call('makeLabel', { at: { id: box.id }, in: { name: words, color: null } }));
    if (!made) return;
    mail.labelIs(null, made); setName('');
    if (!ids) return;
    close();
    // Closed already, and something else was opened since: that stays, and so does the thread.
    const { overlay, setup, writing, asking } = get();
    if (made.kind === 'folder') putLabel(ids, made.id, Boolean(overlay || setup || writing || asking)); else { toggleLabel(ids, made.id, true); set({ selected: new Set() }); }
    if (overlay) set((s) => (s.overlay ? {} : { overlay }));
  };
  return <section aria-label={box.name}>{!alone && <h3 className="labels-of"><BoxMark id={box.id} name={box.name} />{box.name}</h3>}
    {!ids && (labels.length ? <ul>{labels.map((one) => <One key={one.id} label={one} may={box.may === 'manage'} />)}</ul> : <p className="quiet small-text">No {kind}s yet.</p>)}
    <form ref={form} data-form={as} className="labels-line" onSubmit={(event) => void make(event)}><label className="grow" inert={busy}>{ids ? 'Name' : `New ${kind}`}<input className="input" value={name} maxLength={200} autoComplete="off" onChange={(event) => { setName(event.target.value); clear(); }} /></label><button type="submit" className="btn secondary" disabled={!name.trim() || busy} aria-busy={busy}>{!ids ? 'Create' : kind === 'label' ? 'Create and add' : 'Create and move'}</button></form>
    {wrong && <p className="wrong" role="alert">{wrong}</p>}</section>;
}
function One({ label, may }: { label: Label; may: boolean }) {
  const [doing, setDoing] = useState<'name' | 'delete' | null>(() => (came(`labels name ${label.id}`) === undefined ? null : 'name')), line = useRef<HTMLLIElement>(null), was = useRef(doing), over = () => setDoing(null);
  // The keyboard goes back to the button it came from.
  useLayoutEffect(() => { if (!doing && was.current) line.current?.querySelector<HTMLElement>(`[data-do="${was.current}"]`)?.focus(); was.current = doing; }, [doing]);
  if (doing) return <li>{doing === 'name' ? <Rename label={label} over={over} /> : <Drop label={label} over={over} />}</li>;
  return <li ref={line}><LabelMark label={label} /><span className="grow ellipsis">{label.name}</span>{label.unread > 0 && <span className="quiet small-text">{many(label.unread, 'unread thread')}</span>}
    {may && <><IconButton icon={Pencil} size={14} data-do="name" label={`Rename ${label.name}`} tip="Rename" onClick={() => setDoing('name')} /><IconButton icon={Trash2} size={14} data-do="delete" label={`Delete ${label.name}`} tip="Delete" onClick={() => setDoing('delete')} /></>}</li>;
}
function Rename({ label, over }: { label: Label; over: () => void }) {
  const as = `labels name ${label.id}`, [name, setName] = useState(useCame<string>(as) ?? label.name), form = useRef<HTMLFormElement>(null), { busy, wrong, run, here, clear } = useChange(form);
  useKept(name !== label.name, as, () => name, label.mailbox);
  useWindow(over);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const words = name.trim();
    if (!words || words === label.name) return over();
    const shown = get().label === label.id, now = await run(() => mail.call('changeLabel', { at: { id: label.id }, in: { name: words } }));
    if (!now) return;
    mail.labelIs(label.id, now);
    // Where the name is the address of a folder, it is another one now. The list goes along.
    if (shown) set({ where: 'all', label: now.id });
    if (here.current) over();
  };
  return <><form ref={form} data-form={as} className="labels-line grow" onSubmit={(event) => void save(event)}><input className="input grow" autoFocus inert={busy} aria-label={`New name for ${label.name}`} value={name} maxLength={200} autoComplete="off" onFocus={(event) => event.target.select()} onChange={(event) => { setName(event.target.value); clear(); }} /><button type="button" className="btn ghost small" onClick={over}>Cancel</button><button type="submit" className="btn secondary small" disabled={!name.trim() || busy} aria-busy={busy}>Rename</button></form>
    {wrong && <p className="wrong" role="alert">{wrong}</p>}</>;
}
function Drop({ label, over }: { label: Label; over: () => void }) {
  const box = useRef<HTMLDivElement>(null), { busy, wrong, run } = useChange(box);
  useWindow(over);
  const drop = async () => {
    if (!await run(() => mail.call('dropLabel', { at: { id: label.id } }))) return;
    mail.labelIs(label.id, null);
    toast(`The ${label.kind} ${label.name} is deleted.`);
  };
  return <div ref={box} className="notice" data-tone="blocked" role="alert"><p><strong>Delete the {label.kind} {label.name}?</strong> {wrong || (label.kind === 'label' ? 'The mail in it stays, without this label.' : 'Only an empty folder can be deleted. If there is mail in it, nothing changes.')}</p>
    <span className="labels-line"><button type="button" className="btn ghost small" autoFocus onClick={over}>Keep it</button><button type="button" className="btn danger small" disabled={busy} aria-busy={busy} onClick={() => void drop()}>Delete</button></span></div>;
}
