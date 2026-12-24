import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, Bold, ChevronDown, Clock, Italic, Link, List, ListOrdered, Paperclip, Send, TextQuote, Trash2, X, type LucideIcon } from 'lucide-react';
import type { Attachment, Draft, Kind, Thread } from '../lib/types';
import { get, set, useApp } from '../lib/store';
import { check, closeDraft, compose, discardDraft, editDraft, redraft, send, signature } from '../lib/actions';
import { addPerson, byEmail, MAILBOXES, mailbox, person, PEOPLE } from '../data/people';
import { clean, isEmpty, size } from '../lib/html';
import { MOD, writeNote } from '../lib/commands';
import { clock, dayDiff, now, when } from '../lib/time';
import { DeftyMark, IconButton, KindIcon, Menu, MenuButton, usePhone, type MenuItem } from './bits';
import { timeItems } from './Overlays';
import { jumpTo } from './Defty';

const TITLES = { reply: 'Reply', all: 'Reply all', forward: 'Forward', new: 'New message' };

/** Addresses as chips, with people Deft knows offered while typing. */
function To({ label, value, onChange, focus }: { label: string; value: string[]; onChange: (ids: string[]) => void; focus?: boolean }) {
  const [text, setText] = useState(''), [at, setAt] = useState(0), [open, setOpen] = useState(false), id = useId(), field = useRef<HTMLInputElement>(null);
  const clients = useApp((s) => s.clients);
  useEffect(() => { if (focus) field.current?.focus(); }, [focus]);
  const q = text.trim().toLowerCase();
  const offers = q ? [...PEOPLE.values()].filter((one) => !value.includes(one.id) && one.id !== 'ines' && (one.name.toLowerCase().split(' ').some((part) => part.startsWith(q)) || one.email.startsWith(q) || (one.org ?? '').toLowerCase().startsWith(q))).sort((a, b) => Number(clients.some((x) => x.contacts.includes(b.id)) || b.team) - Number(clients.some((x) => x.contacts.includes(a.id)) || a.team)).slice(0, 5) : [];
  const add = (one: string) => { onChange([...value, one]); setText(''); setAt(0); };
  const finish = () => { const typed = text.trim().replace(/[,;]$/, ''); if (typed) add(byEmail(typed)?.id ?? addPerson(typed)); };
  return <div className="to-row"><label htmlFor={`${id}-field`}>{label}</label><div className="to-chips">
    {value.map((one) => { const bad = !/^\S+@\S+\.\S+$/.test(person(one).email); return <span key={one} className="chip to-chip" data-bad={bad || undefined} title={person(one).email}>{person(one).name}<button type="button" aria-label={`Remove ${person(one).name}`} onClick={() => onChange(value.filter((x) => x !== one))}><X size={12} aria-hidden="true" /></button></span>; })}
    <input ref={field} id={`${id}-field`} role="combobox" aria-expanded={open && offers.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && offers[at] ? `${id}-${at}` : undefined} autoComplete="off" spellCheck={false} value={text}
      onChange={(event) => { setText(event.target.value); setAt(0); setOpen(true); }} onBlur={() => { setOpen(false); finish(); }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { if (offers.length) { event.preventDefault(); setAt((at + (event.key === 'ArrowDown' ? 1 : offers.length - 1)) % offers.length); } }
        else if ((event.key === 'Enter' || event.key === 'Tab' || event.key === ',') && text.trim() && !event.metaKey && !event.ctrlKey) { event.preventDefault(); if (offers[at] && event.key !== ',') add(offers[at].id); else finish(); }
        else if (event.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        else if (event.key === 'Escape' && open && offers.length) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
      }} />
    <ul id={`${id}-list`} role="listbox" aria-label="People" className="offers" hidden={!open || !offers.length}>{offers.map((one, i) => <li key={one.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(event) => { event.preventDefault(); add(one.id); }}><strong>{one.name}</strong><span>{one.email}</span></li>)}</ul>
  </div></div>;
}

const kindOf = (file: File): Kind => /^image\//.test(file.type) ? 'image' : /pdf$/.test(file.type) ? 'pdf' : /zip/.test(file.type) ? 'zip' : /sheet|csv|excel/.test(file.type) ? 'sheet' : 'doc';

export function Composer({ draft, thread }: { draft: Draft; thread?: Thread }) {
  const phone = usePhone(), editor = useRef<HTMLDivElement>(null), pick = useRef<HTMLInputElement>(null);
  const online = useApp((s) => s.online), many = useApp((s) => s.box === 'all' || s.view === 'mail');
  const [full, setFull] = useState(!thread || draft.mode === 'forward' || !draft.to.length), [copies, setCopies] = useState(draft.cc.length > 0 || draft.bcc.length > 0), [blind, setBlind] = useState(draft.bcc.length > 0), [saving, setSaving] = useState(false), [stop, setStop] = useState<ReturnType<typeof check>>(null);
  const [marks, setMarks] = useState(''), [link, setLink] = useState<string | null>(null), [later, setLater] = useState<DOMRect | null>(null), [drop, setDrop] = useState(false);
  const written = useRef<string | null>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined), range = useRef<Range | null>(null), id = draft.id;

  // The page keeps what is typed; the draft is saved a moment after the last key, and at once when it matters.
  const save = useCallback(() => { clearTimeout(timer.current); timer.current = undefined; const el = editor.current; if (!el || !get().drafts[id]) return; const html = clean(el.innerHTML); if (html !== get().drafts[id].html) { written.current = html; editDraft(id, { html }); } setSaving(false); }, [id]);
  useLayoutEffect(() => { if (draft.html !== written.current && editor.current) { editor.current.innerHTML = draft.html; written.current = draft.html; } }, [draft.html]);
  useEffect(() => () => { if (timer.current) save(); }, [save]);
  useEffect(() => {
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* older engines */ }
    const el = editor.current!;
    if (draft.mode === 'new' && !draft.to.length) return;
    if (draft.mode === 'forward') return;
    if (!el.innerHTML) el.innerHTML = '<p><br></p>';
    el.focus();
    const end = document.createRange(); end.selectNodeContents(el); end.collapse(false);
    const picked = getSelection(); picked?.removeAllRanges(); picked?.addRange(end);
    el.scrollTop = 0;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const typed = () => { setSaving(true); setStop(null); clearTimeout(timer.current); timer.current = setTimeout(save, 500); };

  const isOn = useCallback(() => { if (document.activeElement !== editor.current) return; setMarks(['bold', 'italic', 'insertUnorderedList', 'insertOrderedList'].filter((one) => { try { return document.queryCommandState(one); } catch { return false; } }).join(' ')); }, []);
  useEffect(() => { document.addEventListener('selectionchange', isOn); return () => document.removeEventListener('selectionchange', isOn); }, [isOn]);
  const does = (name: string, value?: string) => { editor.current!.focus(); document.execCommand(name, false, value); typed(); isOn(); };
  const quote = () => { const inside = (getSelection()?.anchorNode as Node | null)?.parentElement?.closest('blockquote'); does('formatBlock', inside ? 'p' : 'blockquote'); };
  const startLink = () => { const picked = getSelection(); range.current = picked?.rangeCount && editor.current!.contains(picked.anchorNode) ? picked.getRangeAt(0).cloneRange() : null; setLink(''); };
  const addLink = () => {
    const typedUrl = link!.trim(), url = /^(https?:|mailto:)/i.test(typedUrl) ? typedUrl : typedUrl.includes('@') ? `mailto:${typedUrl}` : `https://${typedUrl}`;
    setLink(null); editor.current!.focus();
    if (!typedUrl) return;
    const picked = getSelection()!; if (range.current) { picked.removeAllRanges(); picked.addRange(range.current); }
    if (picked.isCollapsed) document.execCommand('insertHTML', false, `<a href="${url.replace(/"/g, '')}">${typedUrl.replace(/</g, '&lt;')}</a>&nbsp;`); else document.execCommand('createLink', false, url);
    typed();
  };
  const attach = (list: FileList | null) => { if (!list?.length) return; const files: Attachment[] = [...list].map((file, i) => ({ id: `up${Date.now()}${i}`, name: file.name, size: file.size, kind: kindOf(file) })); editDraft(id, { files: [...get().drafts[id].files, ...files] }); setStop(null); };

  const go = (at?: number, anyway = false) => { save(); const now_ = get().drafts[id], wrong = check(now_, thread ? get().threads[thread.id] : undefined); if (wrong && !(anyway && wrong.anyway)) return setStop(wrong); send(id, at); };
  const pending = useRef<number | undefined>(undefined);
  const tryLater = (at: number) => { pending.current = at; go(at); };
  const keys = (event: React.KeyboardEvent) => {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (event.shiftKey) setLater((document.querySelector('[data-later]') as HTMLElement).getBoundingClientRect()); else { pending.current = undefined; go(); } }
    else if (mod && event.key.toLowerCase() === 'k' && document.activeElement === editor.current) { event.preventDefault(); event.stopPropagation(); startLink(); }
    else if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); save(); closeDraft(id); setTimeout(() => (document.querySelector<HTMLElement>('[data-thread-scroll]') ?? document.querySelector<HTMLElement>('[data-row] [data-main][tabindex="0"]'))?.focus(), 0); }
  };
  const savedAt = draft.savedAt, savedText = saving ? 'Saving' : savedAt ? `${online ? 'Saved' : 'Saved on this device'} ${dayDiff(savedAt) === 0 ? clock(savedAt) : when(savedAt)}` : 'Nothing to save yet';
  const close = () => { save(); closeDraft(id); };
  const defty = draft.defty, known = thread?.defty;
  const modes: MenuItem[] = (['reply', 'all', 'forward'] as const).map((mode) => ({ label: TITLES[mode], on: draft.mode === mode, run: () => { save(); compose(mode); if (mode === 'forward') setFull(true); } }));
  useEffect(() => { if (stop && !stop.anyway) setFull(true); }, [stop]);
  const names = (ids: string[]) => ids.map((one) => person(one).name).join(', ');
  const who = <button type="button" className="who-line" data-tip="Change who gets this" aria-label={`To ${names(draft.to)}${draft.cc.length ? `, cc ${names(draft.cc)}` : ''}${draft.bcc.length ? `, bcc ${names(draft.bcc)}` : ''}${mailbox(draft.box).shared ? `, from ${mailbox(draft.box).email.split('@')[0]}@` : ''}. Change`} onClick={() => { setCopies(draft.cc.length > 0 || draft.bcc.length > 0); setFull(true); }}><span className="quiet">to</span> {names(draft.to)}{draft.cc.length > 0 && <><span className="quiet">, cc</span> {names(draft.cc)}</>}{draft.bcc.length > 0 && <><span className="quiet">, bcc</span> {names(draft.bcc)}</>}{mailbox(draft.box).shared && <span className="quiet">, from {mailbox(draft.box).email.split('@')[0]}@</span>}</button>;
  const laterItems = timeItems(tryLater, 'Send');
  const tool = (icon: LucideIcon, label: string, name: string, run: () => void, tipKeys?: string) => <IconButton icon={icon} size={phone ? 20 : 15} label={label} keys={tipKeys} aria-pressed={['bold', 'italic', 'insertUnorderedList', 'insertOrderedList'].includes(name) ? marks.split(' ').includes(name) : undefined} onPointerDown={(event) => event.preventDefault()} onClick={run} />;
  const saved = <span className="saved" role="status">{savedText}</span>;
  const sendButton = <span className="split"><button type="button" className="btn primary" data-tip="Send" data-keys={`${MOD} Enter`} onClick={() => { pending.current = undefined; go(); }}><Send size={14} aria-hidden="true" />Send</button><button type="button" data-later className="btn primary split-more" aria-label="Send later" aria-haspopup="menu" aria-expanded={Boolean(later)} data-tip="Send later" onClick={(event) => setLater(event.currentTarget.getBoundingClientRect())}>{phone ? <Clock size={16} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}</button></span>;

  return (
    <section className={`composer${draft.mode === 'new' ? ' fresh' : ''}`} aria-label={TITLES[draft.mode]} data-drop={drop || undefined} onKeyDown={keys}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDrop(true); } }} onDragLeave={() => setDrop(false)} onDrop={(event) => { if (event.dataTransfer.files.length) { event.preventDefault(); setDrop(false); attach(event.dataTransfer.files); } }}>
      {(phone || draft.mode === 'new') && <div className="composer-top"><IconButton icon={X} size={phone ? 20 : 16} label="Close, keep as draft" onClick={close} /><h2>{TITLES[draft.mode]}</h2>{phone ? sendButton : saved}</div>}
      {defty && <div className="defty-draft"><div className="defty-line"><DeftyMark size={20} /><p className="grow"><strong>{defty.edited ? 'Defty\'s draft, changed by you.' : 'Defty\'s draft.'}</strong> {!defty.edited && 'Read it before you send it.'}</p>
        {!defty.edited && <><button type="button" className="btn ghost small" onClick={() => redraft(id, 'short')}>Shorter</button>{known?.warm && <button type="button" className="btn ghost small" onClick={() => redraft(id, 'warm')}>Warmer</button>}</>}</div>
        <p className="defty-read"><span>It read</span>{defty.read.map((one) => <button key={one.label} type="button" className="text-link" onClick={() => {
          if (one.kind === 'messages') jumpTo(1); else if (one.kind === 'note') writeNote(); else if (one.kind === 'task') set({ overlay: { kind: 'taskview', key: one.ref! } }); else if (one.kind === 'knowledge') set({ overlay: { kind: 'knowledge', id: one.ref! } });
          else if (one.kind === 'file') { const file = thread?.msgs.flatMap((m) => m.files ?? []).find((f) => f.id === one.ref); if (file) set({ overlay: { kind: 'files', files: [file], at: 0, thread: thread!.id } }); } else if (/calendar/i.test(one.label)) { save(); set({ view: 'calendar' }); } else { save(); set({ view: 'contacts', openTask: one.ref! }); }
        }}>{one.label}</button>)}</p></div>}
      <div className="composer-fields">
        {thread && !phone && <div className="mode"><MenuButton label="Kind of reply" items={() => modes} className="mode-button">{TITLES[draft.mode]}<ChevronDown size={12} aria-hidden="true" /></MenuButton>{full ? <span className="grow" /> : who}{saved}<IconButton icon={X} size={14} className="tiny" label="Close, keep as draft" keys="Esc" onClick={close} /></div>}
        {phone && !full && who}
        {full && <>
        {(draft.mode === 'new' || draft.mode === 'forward' || mailbox(draft.box).shared) && many && <div className="to-row"><label htmlFor={`${id}-from`}>From</label><select id={`${id}-from`} className="from" value={draft.box} onChange={(event) => editDraft(id, { box: event.target.value })}>{MAILBOXES.map((one) => <option key={one.id} value={one.id}>{one.email}</option>)}</select></div>}
        <div className="to-line"><To label="To" value={draft.to} onChange={(to) => { editDraft(id, { to }); setStop(null); }} focus={(draft.mode === 'new' && !draft.to.length) || draft.mode === 'forward' || Boolean(thread)} />{!copies && <button type="button" className="btn ghost small" onClick={() => setCopies(true)}>Cc</button>}{copies && !blind && <button type="button" className="btn ghost small" onClick={() => setBlind(true)}>Bcc</button>}</div>
        {copies && <To label="Cc" value={draft.cc} onChange={(cc) => editDraft(id, { cc })} />}
        {blind && <To label="Bcc" value={draft.bcc} onChange={(bcc) => editDraft(id, { bcc })} />}
        </>}
        {(draft.mode === 'new' || draft.mode === 'forward') && <div className="to-row"><label htmlFor={`${id}-subject`}>Subject</label><input id={`${id}-subject`} className="subject" value={draft.subject} onChange={(event) => { editDraft(id, { subject: event.target.value }); setStop(null); }} /></div>}
      </div>
      <div className="writing">
        <div ref={editor} className="prose editor" data-editor contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Message" data-placeholder={draft.mode === 'new' || draft.mode === 'forward' ? 'Write your message' : `Write to ${draft.to[0] ? person(draft.to[0]).name.split(' ')[0] : 'them'}`} data-empty={isEmpty(draft.html) && !saving ? '' : undefined}
          onInput={(event) => { event.currentTarget.toggleAttribute('data-empty', isEmpty(event.currentTarget.innerHTML)); typed(); }} onBlur={save}
          onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); attach(event.clipboardData.files); return; } const html = event.clipboardData.getData('text/html'); if (html) { event.preventDefault(); const made = clean(html), alone = /^<p>((?:(?!<p>)[\s\S])*)<\/p>$/.exec(made); document.execCommand('insertHTML', false, alone ? alone[1] : made); } }} />
        {draft.signature && <div className="signature"><div dangerouslySetInnerHTML={{ __html: signature(draft.box) }} /><IconButton icon={X} size={12} className="tiny" label="Leave the signature out" onClick={() => editDraft(id, { signature: false })} /></div>}
        {draft.files.length > 0 && <ul className="attached" aria-label="Attached files">{draft.files.map((file) => <li key={file.id} className="chip to-chip"><KindIcon kind={file.kind} size={13} /><span className="ellipsis">{file.name}</span><span className="quiet">{size(file.size)}</span><button type="button" aria-label={`Remove ${file.name}`} onClick={() => editDraft(id, { files: draft.files.filter((one) => one !== file) })}><X size={12} aria-hidden="true" /></button></li>)}</ul>}
      </div>
      {link !== null && <form className="link-form" onSubmit={(event) => { event.preventDefault(); addLink(); }}><input autoFocus className="input" aria-label="Link address" placeholder="Paste or type an address" value={link} onChange={(event) => setLink(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setLink(null); editor.current?.focus(); } }} /><button type="submit" className="btn secondary small">Add link</button></form>}
      {stop && <div className="stop" role="alert"><AlertCircle size={15} aria-hidden="true" /><p className="grow">{stop.text}</p>{stop.anyway && <button type="button" className="btn secondary small" onClick={() => go(pending.current, true)}>Send anyway</button>}</div>}
      <div className="composer-foot" role="toolbar" aria-label="Writing tools">
        {tool(Bold, 'Bold', 'bold', () => does('bold'), `${MOD} B`)}{tool(Italic, 'Italic', 'italic', () => does('italic'), `${MOD} I`)}{tool(List, 'List', 'insertUnorderedList', () => does('insertUnorderedList'))}{!phone && tool(ListOrdered, 'Numbered list', 'insertOrderedList', () => does('insertOrderedList'))}{!phone && tool(TextQuote, 'Quote', 'quote', quote)}{tool(Link, 'Link', 'link', startLink, `${MOD} K`)}
        {tool(Paperclip, 'Attach files', 'attach', () => pick.current?.click())}<input ref={pick} type="file" multiple hidden onChange={(event) => { attach(event.target.files); event.target.value = ''; }} />
        {phone ? <span className="grow saved-foot">{saved}</span> : <span className="grow" />}
        <IconButton icon={Trash2} size={phone ? 20 : 15} label="Delete this draft" onClick={() => discardDraft(id)} />{!phone && sendButton}
      </div>
      {later && <Menu label="Send later" items={laterItems} anchor={later} align="end" onClose={() => setLater(null)} />}
      {drop && <p className="drop">Let go to attach</p>}
    </section>
  );
}
export { mailbox, now, set as setApp };
