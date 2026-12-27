/** The files of a mail: what is there, what still goes up, and what did not. */
import { useMemo } from 'react';
import { AlertCircle, RotateCw, X } from 'lucide-react';
import { picturesIn } from '../../../shared/pictures.ts';
import type { Attachment } from '../../../shared/types.ts';
import { fileAgain } from '../data/upload.ts';
import type { Upload } from '../data/uploads.ts';
import { ask, download } from '../lib/deeds.ts';
import { mail, useMail } from '../lib/store.ts';
import { fileKind, size } from '../lib/files.ts';
import { KindIcon } from '../ui/Dialog.tsx';

export function Attached({ id, files, html, whole, onRemove, onCancel }: { id: string; files: Attachment[]; html: string; /** An assistant wrote the draft and chose the names of its files: each stands there whole and can be looked at before it goes. */ whole: boolean; onRemove: (file: Attachment) => void; onCancel: (one: Upload) => void }) {
  // The uploads change on every step of their way, the draft does not.
  const rev = useMail((m) => m.uploads.of(id).map((one) => `${one.id}${one.state}${one.sent}`).join()), going = mail.uploads.of(id), shown = useMemo(() => picturesIn(html), [html]), there = files.filter((one) => !shown.has(one.id));
  void rev;
  if (!going.length && !there.length) return null;
  return <ul className="attached" aria-label="Files of this mail">
    {there.map((file) => <li key={file.id} className="chip to-chip" data-whole={whole || undefined}><KindIcon kind={fileKind(file.type, file.name)} size={13} />{whole ? <button type="button" className="text-link" aria-label={`Open ${file.name}`} onClick={() => void look(id, file)}><bdi>{file.name}</bdi></button> : <span className="ellipsis">{file.name}</span>}<span className="quiet">{size(file.size)}</span><button type="button" aria-label={`Remove ${file.name}`} onClick={() => onRemove(file)}><X size={12} aria-hidden="true" /></button></li>)}
    {going.map((one) => one.state === 'failed'
      ? <li key={one.id} className="chip to-chip up-failed" data-bad><AlertCircle size={13} aria-hidden="true" /><span className="grow" role="alert">{one.problem ?? `${one.name} was not uploaded.`}</span>{!/One file can have/.test(one.problem ?? '') && <button type="button" className="again" onClick={() => fileAgain(mail.uploads, one.id)}><RotateCw size={12} aria-hidden="true" />Try again</button>}<button type="button" aria-label={`Remove ${one.name}`} onClick={() => onCancel(one)}><X size={12} aria-hidden="true" /></button></li>
      : <Going key={one.id} one={one} onCancel={() => onCancel(one)} />)}
  </ul>;
}
/** Saves a file of the draft on this device, to look into it. */
async function look(id: string, file: Attachment): Promise<void> { const draft = mail.drafts.all.get(id)?.draft?.id, one = draft && await ask(mail.call('draftFile', { at: { id: draft, file: file.id } })); if (one) download(one.save, file.name); }
function Going({ one, onCancel }: { one: Upload; onCancel: () => void }) {
  const up = useMail((m) => m.line.up), part = one.size ? Math.min(1, one.sent / one.size) : 1, done = Math.round(part * 100);
  return <li className="chip to-chip up-going"><KindIcon kind={fileKind(one.type, one.name)} size={13} /><span className="ellipsis">{one.name}</span>
    <span className="quiet num">{!up ? 'Waits for the connection' : one.state === 'waiting' ? 'Waits' : `${done}%`}</span>
    <button type="button" aria-label={`Stop ${one.name}`} onClick={onCancel}><X size={12} aria-hidden="true" /></button>
    <span className="up-bar" role="progressbar" aria-label={`Uploading ${one.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={done}><span style={{ transform: `scaleX(${part})` }} /></span></li>;
}
