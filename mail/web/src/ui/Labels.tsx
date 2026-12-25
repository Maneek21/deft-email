/** The labels and folders of the mailboxes: a new one, another name, or away with it. Each is changed at the mail provider, and it says no in its own words. */
import { useLayoutEffect, useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import type { Label, Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { putLabel, toggleLabel } from '../lib/actions.ts';
import { useWindow } from '../lib/back.ts';
import { closeOverlay, get, mail, set, toast, useMail } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { IconButton } from './bits.tsx';
import { Dialog } from './Dialog.tsx';
import { BoxMark, LabelMark } from './Shell.tsx';

const NONE: Label[] = [];
/** Runs one change at a time, and says why it did not happen. */
function useChange() {
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState('');
  const run = async <T,>(what: () => Promise<T>): Promise<T | null> => {
    setBusy(true); setWrong('');
    try { return await what(); } catch (error) { if (!(error instanceof Trouble)) throw error; setWrong(`${error.text} ${error.fix ?? ''}`.trim()); return null; } finally { setBusy(false); }
  };
  return { busy, wrong, run, clear: () => setWrong('') };
}

/** `ids`: opened where a label is chosen for these threads. A new one is for them. */
export function Labels({ box: only, ids }: { box?: string; ids?: string[] }) {
  const boxes = useMail((m) => m.me?.mailboxes) ?? [], some = boxes.filter((one) => (!only || one.id === only) && one.may !== 'read');
  return <Dialog title={ids ? `New ${some[0]?.can.labels === false ? 'folder' : 'label'}` : 'Labels and folders'} onClose={closeOverlay} width={440} first="input"><div className="card-form labels">
    {some.map((one) => <Of key={one.id} box={one} alone={some.length === 1} {...(ids ? { ids } : {})} />)}
    {!some.length && <p>There is no mailbox here whose labels you may change.</p>}</div></Dialog>;
}
function Of({ box, alone, ids }: { box: Mailbox; alone: boolean; ids?: string[] }) {
  const labels = useMail((m) => m.me?.labels ?? NONE).filter((one) => one.mailbox === box.id), kind = box.can.labels ? 'label' : 'folder', [name, setName] = useState(''), { busy, wrong, run, clear } = useChange();
  const make = async (event: React.FormEvent) => {
    event.preventDefault();
    const words = name.trim();
    if (!words || busy) return;
    const made = await run(() => mail.call('makeLabel', { at: { id: box.id }, in: { name: words, color: null } }));
    if (!made) return;
    mail.labelIs(null, made); setName('');
    if (!ids) return;
    closeOverlay();
    if (made.kind === 'folder') putLabel(ids, made.id); else { toggleLabel(ids, made.id, true); set({ selected: new Set() }); }
  };
  return <section aria-label={box.name}>{!alone && <h3 className="labels-of"><BoxMark id={box.id} name={box.name} />{box.name}</h3>}
    {!ids && (labels.length ? <ul>{labels.map((one) => <One key={one.id} label={one} may={box.may === 'manage'} />)}</ul> : <p className="quiet small-text">No {kind}s yet.</p>)}
    <form className="labels-line" onSubmit={(event) => void make(event)}><label className="grow">{ids ? 'Name' : `New ${kind}`}<input className="input" value={name} maxLength={200} autoComplete="off" onChange={(event) => { setName(event.target.value); clear(); }} /></label><button type="submit" className="btn secondary" disabled={!name.trim() || busy} aria-busy={busy}>{ids ? (kind === 'label' ? 'Make it and put it on' : 'Make it and move there') : 'Make it'}</button></form>
    {wrong && <p className="wrong" role="alert">{wrong}</p>}</section>;
}
function One({ label, may }: { label: Label; may: boolean }) {
  const [doing, setDoing] = useState<'name' | 'delete' | null>(null), line = useRef<HTMLLIElement>(null), was = useRef(doing), over = () => setDoing(null);
  // The keyboard goes back to the button it came from.
  useLayoutEffect(() => { if (!doing && was.current) line.current?.querySelector<HTMLElement>(`[data-do="${was.current}"]`)?.focus(); was.current = doing; }, [doing]);
  if (doing) return <li>{doing === 'name' ? <Rename label={label} over={over} /> : <Drop label={label} over={over} />}</li>;
  return <li ref={line}><LabelMark label={label} /><span className="grow ellipsis">{label.name}</span>{label.unread > 0 && <span className="quiet small-text">{many(label.unread, 'unread thread')}</span>}
    {may && <><IconButton icon={Pencil} size={14} data-do="name" label={`Rename ${label.name}`} tip="Rename" onClick={() => setDoing('name')} /><IconButton icon={Trash2} size={14} data-do="delete" label={`Delete ${label.name}`} tip="Delete" onClick={() => setDoing('delete')} /></>}</li>;
}
function Rename({ label, over }: { label: Label; over: () => void }) {
  const [name, setName] = useState(label.name), { busy, wrong, run, clear } = useChange();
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
    over();
  };
  return <><form className="labels-line grow" onSubmit={(event) => void save(event)}><input className="input grow" autoFocus aria-label={`New name for ${label.name}`} value={name} maxLength={200} autoComplete="off" onFocus={(event) => event.target.select()} onChange={(event) => { setName(event.target.value); clear(); }} /><button type="button" className="btn ghost small" onClick={over}>Cancel</button><button type="submit" className="btn secondary small" disabled={!name.trim() || busy} aria-busy={busy}>Rename</button></form>
    {wrong && <p className="wrong" role="alert">{wrong}</p>}</>;
}
function Drop({ label, over }: { label: Label; over: () => void }) {
  const { busy, wrong, run } = useChange();
  useWindow(over);
  const drop = async () => {
    if (!await run(() => mail.call('dropLabel', { at: { id: label.id } }))) return;
    mail.labelIs(label.id, null);
    toast(`The ${label.kind} ${label.name} is deleted.`);
  };
  return <div className="notice" data-tone="blocked" role="alert"><p><strong>Delete the {label.kind} {label.name}?</strong> {wrong || (label.kind === 'label' ? 'The mail in it stays where it is, and only loses this label.' : 'Only an empty folder is deleted. If mail lies in it, everything stays as it is, and you are told how much there is.')}</p>
    <span className="labels-line"><button type="button" className="btn ghost small" autoFocus onClick={over}>Keep it</button><button type="button" className="btn danger small" disabled={busy} aria-busy={busy} onClick={() => void drop()}>Delete</button></span></div>;
}
