import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Send, Trash2, X } from 'lucide-react';
import type { Address, Thread } from '../../../shared/types.ts';
import type { Writing as Draft } from '../data/drafts.ts';
import { MOD } from '../lib/commands.ts';
import { get, mail, set, toast, useMail } from '../lib/store.ts';
import { firstName, nameOf } from '../lib/text.ts';
import { clock, dayDiff, when } from '../lib/time.ts';
import { IconButton, usePhone } from '../ui/bits.tsx';
import { sendDraft } from './index.tsx';
import { toHtml, toText } from './text.ts';
import './write.css';

const TITLES = { reply: 'Reply', all: 'Reply all', forward: 'Forward', new: 'New message' };
const blank = (one: Draft) => !toText(one.body.html ?? '');

/** The editor. In a thread it stands at its foot, for a new message in place of the thread. It is shown while `writing` in the store is set. */
export function Writing({ draft: id }: { draft: string; thread: Thread | null }) {
  const one = useMail((m) => m.drafts.all.get(id));
  return one ? <Editor key={id} id={id} one={one} /> : null;
}

function Editor({ id, one }: { id: string; one: Draft }) {
  const phone = usePhone(), up = useMail((m) => m.line.up), field = useRef<HTMLTextAreaElement>(null), [text, setText] = useState(() => toText(one.body.html ?? '')), [stop, setStop] = useState<string | null>(null);
  const { to = [], cc = [], mode } = one.body;
  // The same draft was changed in another place, and nothing here waits to be saved.
  const html = one.body.html ?? '', mine = useRef(html);
  useEffect(() => { if (html !== mine.current) { mine.current = html; setText(toText(html)); } }, [html]);
  useEffect(() => {
    const el = field.current!;
    el.focus(); el.setSelectionRange(el.value.length, el.value.length);
    // An answer that was begun and left without a word is not a draft.
    return () => { const last = mail.drafts.all.get(id); if (last && blank(last) && get().writing !== id) mail.drafts.drop(id); };
  }, [id]);

  const write = (next: string) => { setText(next); setStop(null); mine.current = toHtml(next); mail.drafts.write(id, { html: mine.current }); };
  const close = () => { set({ writing: null }); setTimeout(() => document.querySelector<HTMLElement>('[data-thread-scroll]')?.focus(), 0); };
  const drop = () => { set({ writing: null }); mail.drafts.drop(id); if (!blank(one)) toast('Draft deleted.', { ms: 3000 }); };
  const go = () => { if (!text.trim()) { setStop('Write something first.'); field.current!.focus(); return; } void sendDraft(id, { sure: one.mayHaveGone !== null }); };
  const keys = (event: React.KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); go(); }
    else if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); close(); }
  };

  const names = (all: Address[]) => all.map(nameOf).join(', ');
  const who = <p className="who-line"><span className="quiet">to</span> {names(to)}{cc.length > 0 && <><span className="quiet">, cc</span> {names(cc)}</>}</p>;
  const at = one.draft?.savedAt, saved = <span className="saved" role="status">{one.unsaved ? (up ? 'Saving' : 'Saved on this device') : at ? `Saved ${dayDiff(at) === 0 ? clock(at) : when(at)}` : ''}</span>;
  const send = <button type="button" className="btn primary" data-tip="Send" data-keys={`${MOD} Enter`} onClick={go}><Send size={14} aria-hidden="true" />{one.mayHaveGone ? 'Send anyway' : 'Send'}</button>;
  return (
    <section className="composer" aria-label={TITLES[mode]} onKeyDown={keys}>
      {phone && <div className="composer-top"><IconButton icon={X} size={20} label="Close, keep as draft" onClick={close} /><h2>{TITLES[mode]}</h2>{send}</div>}
      <div className="composer-fields">{phone ? who : <div className="mode"><strong>{TITLES[mode]}</strong>{who}{saved}<IconButton icon={X} size={14} className="tiny" label="Close, keep as draft" keys="Esc" onClick={close} /></div>}</div>
      <div className="writing" onClick={(event) => { if (event.target === event.currentTarget) field.current!.focus(); }}><textarea ref={field} className="editor" data-editor aria-label="Message" rows={3} placeholder={`Write to ${to[0] ? firstName(to[0]) : 'them'}`} value={text} onChange={(event) => write(event.target.value)} /></div>
      {(stop ?? one.mayHaveGone) && <div className="stop" role="alert"><AlertCircle size={15} aria-hidden="true" /><p className="grow">{stop ?? one.mayHaveGone}</p></div>}
      <div className="composer-foot">{phone && saved}<span className="grow" /><IconButton icon={Trash2} size={phone ? 20 : 15} label="Delete this draft" onClick={drop} />{!phone && send}</div>
    </section>
  );
}
