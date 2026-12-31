/** The field a mail is written in, on Squire, and the tools beside it. It keeps its own text; whoever shows it asks for the HTML when something was typed. */
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { Bold, Ellipsis, Italic, Link, List, ListOrdered, RemoveFormatting, TextQuote, type LucideIcon } from 'lucide-react';
import Squire from 'squire-rte';
import { composing, isMac, MOD } from '../lib/commands.ts';
import { toast } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { IconButton, MenuButton, type MenuItem } from '../ui/bits.tsx';
import { cleanPaste, forEditor } from './clean.ts';

export type Tool = 'bold' | 'italic' | 'ul' | 'ol' | 'quote' | 'clear' | 'link';
export type Rich = {
  /** As it goes to the server: a picture is named by its file. Empty when nothing is written. */
  html: () => string; words: () => string; set: (html: string) => void; focus: (where?: 'end') => void; run: (tool: Tool) => void;
  /** The address of the link the cursor is in, or null. */
  link: () => string | null; setLink: (address: string) => void;
  /** Puts pictures where the cursor is. */
  show: (pictures: { id: string; name: string; url: string }[]) => void; takeOut: (picture: string) => void;
  /** Whether words are marked, or the cursor is in a link. */
  marked: () => boolean;
  /** What is marked, or all of it, as it would go to the server. */
  taken: () => string;
  /** Puts words of our own where the cursor is. `slash`: in place of the "/" that called for them. */
  insert: (html: string, slash: boolean) => void;
  /** Puts plain words there, as when somebody pastes them. */
  put: (text: string) => void;
};
/** What the editor asks of whoever shows it. */
type Host = {
  onType: () => void; onMarks: (marks: string) => void;
  /** Pictures out of the clipboard. Without it only words can be pasted. */
  onPictures?: (files: File[]) => void; onFiles?: (files: File[]) => void;
  /** Whether the draft has this file. */
  owns?: (file: string) => boolean;
  /** Where the picture of a file can be seen. */
  picture?: (file: string) => Promise<string | null>;
  /** "/" stands at the beginning of an empty line, with these letters after it, or not any more. */
  onSlash?: (typed: { word: string; at: DOMRect } | null) => void;
  /** Asked for each key before the text has it. True: it was taken. */
  keys?: RefObject<((key: string) => boolean) | null>;
};
const KEY = isMac ? 'Meta-' : 'Ctrl-';
const fragment = (html: string) => { const box = document.createElement('template'); box.innerHTML = html; return document.importNode(box.content, true); };
/** A page of its own that shows and loads nothing. */
const still = document.implementation.createHTMLDocument('');
const inside = (squire: Squire, what: string) => { const node = squire.getSelection().commonAncestorContainer, el = (node instanceof Element ? node : node.parentElement)?.closest(what); return el && squire.getRoot().contains(el) ? el : null; };
/** Marks that a word keeps when only a part of it is taken. */
const MARKS = 'a, b, strong, i, em, u, s, sub, sup, code';
/** Nothing but this stands in the line, seen from here in one direction. */
const alone = (from: Node, line: Element, way: 'previousSibling' | 'nextSibling'): boolean => {
  for (let at = from; at !== line; at = at.parentNode!) for (let by = at[way]; by; by = by[way]) { if (by.nodeName === 'BR') return true; if (by.textContent!.replace(/[\s\u200b]/g, '') || by.nodeName === 'IMG' || (by instanceof Element && by.querySelector('img'))) return false; }
  return true;
};
const toBlob = (data: string) => { const [head = '', body = ''] = data.split(','), bytes = Uint8Array.from(atob(body), (one) => one.charCodeAt(0)), type = head.slice(5, head.indexOf(';')); return new File([bytes], `picture.${type.split('/')[1] === 'jpeg' ? 'jpg' : type.split('/')[1]}`, { type }); };

export function RichText({ start, label, placeholder, api, ...host }: { start: string; label: string; placeholder: string; api: Ref<Rich> } & Host) {
  const box = useRef<HTMLDivElement>(null), squire = useRef<Squire>(null!), asked = useRef(host);
  asked.current = host;
  /** Only while the editor itself puts something in. Nothing in the text can say that of itself: whatever else comes in is foreign. */
  const ours = useRef(false), own = <T,>(run: () => T): T => { ours.current = true; try { return run(); } finally { ours.current = false; } };

  // On the element around it: Squire takes every change of its own for something that was written.
  const show = () => { const root = box.current!; root.parentElement!.toggleAttribute('data-empty', root.childElementCount < 2 && !root.textContent!.replace(/\u200b/g, '') && !root.querySelector('img, li, blockquote')); };
  /** Pictures of the draft get their bytes. Nothing was written by that. */
  const fill = () => {
    for (const img of box.current!.querySelectorAll<HTMLImageElement>('img[data-file]:not([src])')) void asked.current.picture?.(img.dataset.file!).then((url) => { if (url && img.isConnected && squire.current) squire.current.modifyDocument(() => { img.src = url; }); });
  };
  /** What was pasted or dropped, whatever it says of itself: only words, links, lists and tables of it stay, and its pictures go up like any other. */
  const foreign = (html: string): string => {
    const { html: clean, lost: away } = cleanPaste(html, (file) => asked.current.owns?.(file) ?? false), data: File[] = [], words = document.createElement('div');
    let lost = away;
    words.append(fragment(clean));
    // An address can say that it is a picture and hold nothing that can be read.
    for (const img of words.querySelectorAll('img:not([data-file])')) { try { data.push(toBlob(img.getAttribute('src')!)); } catch { lost++; } img.remove(); }
    // After the words are in.
    setTimeout(() => {
      if (data.length) asked.current.onPictures?.(data);
      if (lost) toast(`${many(lost, 'picture')} of that page could not come along.`, { fix: 'Copy a picture by itself, then paste it here.' });
      if (box.current) fill();
    }, 0);
    return words.innerHTML;
  };

  /** The "/" and the letters after it, when nothing else stands in their line and the cursor is behind them. */
  const slash = (): Range | null => {
    // A copy: Squire goes back to its own one when the text gets the keyboard again.
    const range = squire.current.getSelection().cloneRange(), node = range.startContainer, line = node.parentElement?.closest('div, p, li, td, h1, h2, h3, h4, h5, h6');
    if (!range.collapsed || !(node instanceof Text) || !line || !box.current!.contains(line) || line === box.current || node.data.slice(range.startOffset).replace(/\u200b/g, '')) return null;
    if (!/^\u200b*\/(?:[^\s/][^/]{0,39})?$/.test(node.data.slice(0, range.startOffset)) || !alone(node, line, 'previousSibling') || !alone(node, line, 'nextSibling')) return null;
    range.setStart(node, 0);
    return range;
  };

  useLayoutEffect(() => {
    const root = box.current!;
    // A new line is as bold as the end of the last one was, also when bold was only just switched off there. Asked before Squire makes the line, and put right after it.
    let off: string[] = [];
    root.addEventListener('beforeinput', (event) => {
      off = event.inputType === 'insertParagraph' ? ['B', 'I'].filter((tag) => !one.hasFormat(tag)) : [];
    }, true);
    const one = new Squire(root, {
      blockTag: 'DIV',
      // A long mail keeps its last steps only, so that it does not fill the memory.
      undo: { documentSizeThreshold: 100_000, undoLimit: 40 },
      // What the editor puts in itself keeps its looks. Squire asks the same for what is dragged in.
      sanitizeToDOMFragment: (html) => fragment(forEditor(ours.current ? html : foreign(html))),
      didError: (error: unknown) => { throw error; },
    });
    squire.current = one;
    const inner = one as unknown as { _mutation: MutationObserver; _imageResizer: { destroy: () => void } }, watch = inner._mutation, observe = watch.observe.bind(watch);
    // A spelling helper or another extension that marks the field has written nothing: only words and elements count.
    watch.observe = (node, how) => observe(node, { ...how, attributes: false });
    watch.disconnect(); watch.observe(root, { childList: true, characterData: true, subtree: true });
    // Its handles around a picture can only be dragged, and take the keys away from the text.
    inner._imageResizer.destroy();
    own(() => one.setHTML(start));
    const does = (tool: Tool) => (_: Squire, event: KeyboardEvent) => { event.preventDefault(); run(tool); };
    // The keys of Gmail. Page up and down are the browser's own, and code and small letters have none here.
    for (const [key, tool] of [['Shift-7', 'ol'], ['Shift-8', 'ul'], ['Shift-9', 'quote'], ['\\', 'clear']] as const) one.setKeyHandler(KEY + key, does(tool));
    for (const key of ['PageUp', 'PageDown', `${KEY}d`, `${KEY}Shift-5`, `${KEY}Shift-6`]) one.setKeyHandler(key, null);
    // Tab goes on to the next control, and only in a list of the text it moves the line. Squire would also take a list of the page in which the editor stands.
    const { _keyHandlers: known } = one as unknown as { _keyHandlers: Record<string, (one: Squire, event: KeyboardEvent, range: Range) => void> };
    for (const key of ['Tab', 'Shift-Tab']) { const real = known[key]!; one.setKeyHandler(key, (self, event, range) => { if (inside(self, 'ul, ol')) real(self, event, range); }); }
    let marks = '';
    const look = () => {
      const now = [['bold', one.hasFormat('B')], ['italic', one.hasFormat('I')], ['ul', inside(one, 'ul, ol')?.tagName === 'UL'], ['ol', inside(one, 'ul, ol')?.tagName === 'OL'], ['quote', Boolean(inside(one, 'blockquote'))], ['link', Boolean(inside(one, 'a'))]].filter(([, on]) => on).map(([name]) => name).join(' ');
      if (now !== marks) { marks = now; asked.current.onMarks(now); }
    };
    let called = false;
    const ask = () => { if (!asked.current.onSlash) return; const range = slash(); if (range || called) asked.current.onSlash(range && { word: range.toString().replace(/\u200b/g, '').slice(1), at: range.getBoundingClientRect() }); called = range !== null; };
    one.addEventListener('beforeinput', () => { for (const tag of off) if (one.getSelection().collapsed && one.hasFormat(tag)) one.changeFormat(null, { tag }); off = []; });
    one.addEventListener('pathChange', look); one.addEventListener('select', look); one.addEventListener('pathChange', ask); one.addEventListener('select', ask); one.addEventListener('cursor', ask); one.addEventListener('focus', ask);
    // Whoever writes somewhere else now calls for nothing here.
    one.addEventListener('blur', () => { if (called) asked.current.onSlash?.(null); called = false; });
    one.addEventListener('input', () => { show(); asked.current.onType(); ask(); });
    show(); fill();
    return () => one.destroy();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (tool: Tool) => {
    const one = squire.current, list = inside(one, 'ul, ol')?.tagName;
    if (tool === 'bold') { if (one.hasFormat('B')) one.removeBold(); else one.bold(); }
    else if (tool === 'italic') { if (one.hasFormat('I')) one.removeItalic(); else one.italic(); }
    else if (tool === 'ul') { if (list === 'UL') one.removeList(); else one.makeUnorderedList(); }
    else if (tool === 'ol') { if (list === 'OL') one.removeList(); else one.makeOrderedList(); }
    else if (tool === 'quote') { if (inside(one, 'blockquote')) one.removeQuote(); else one.increaseQuoteLevel(); }
    else if (tool === 'clear') {
      const range = one.getSelection();
      // Nothing is marked: the line where the cursor stands.
      if (range.collapsed) { const node = range.startContainer, line = (node instanceof Element ? node : node.parentElement)?.closest('li, div, p, h1, h2, h3, h4, h5, h6, td'); if (line && line !== box.current) { range.selectNodeContents(line); one.setSelection(range); } }
      one.removeAllFormatting();
    }
    one.focus();
  };

  /** As it goes to the server, out of a copy of what stands here. */
  const written = (copy: HTMLElement): string => {
    for (const img of copy.querySelectorAll('img')) { if (img.dataset.file) { img.setAttribute('src', `mail-file:${img.dataset.file}`); img.removeAttribute('data-file'); } else if (img.dataset.away) { img.setAttribute('src', img.dataset.away); img.removeAttribute('data-away'); } }
    const html = copy.innerHTML.replace(/\u200b/g, '');
    return copy.textContent!.replace(/[\s\u200b]/g, '') || copy.querySelector('img') ? html : '';
  };
  useImperativeHandle(api, (): Rich => ({
    html: () => written(still.importNode(box.current!, true)),
    words: () => box.current!.innerHTML.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'),
    set(html) { own(() => squire.current.setHTML(html)); show(); fill(); },
    focus(where) { if (where) squire.current.moveCursorToEnd(); squire.current.focus(); },
    run,
    link: () => inside(squire.current, 'a')?.getAttribute('href') ?? null,
    setLink(address) {
      const one = squire.current, link = inside(one, 'a');
      if (link) { const range = one.getSelection(); range.selectNodeContents(link); one.setSelection(range); }
      const alone = one.getSelection().collapsed;
      if (address) one.makeLink(address); else one.removeLink();
      // What is written next stands after the link, not in its place.
      const range = one.getSelection();
      range.collapse(false);
      const node = range.endContainer, before = node.childNodes[range.endOffset - 1], last = (node instanceof Element ? node : node.parentElement)?.closest('a') ?? (before instanceof HTMLAnchorElement ? before : null);
      if (last) {
        const space = document.createTextNode('\u00a0');
        if (address && alone) { last.after(space); range.setStartAfter(space); } else range.setStartAfter(last);
        range.collapse(true);
      }
      one.setSelection(range);
      one.focus();
    },
    show(pictures) {
      const one = squire.current;
      for (const { id, name, url } of pictures) one.insertImage(url, { 'data-file': id, alt: /^(image|picture)\.\w+$/i.test(name) ? '' : name, style: 'max-width:100%' });
      one.focus();
    },
    marked: () => !squire.current.getSelection().collapsed || Boolean(inside(squire.current, 'a')),
    taken() {
      const range = squire.current.getSelection(), root = box.current!;
      if (range.collapsed) return written(still.importNode(root, true));
      let words: Node = still.importNode(range.cloneContents(), true), node = range.commonAncestorContainer, at = node instanceof Element ? node : node.parentElement!;
      const wrap = (el: Element) => { const around = still.importNode(el, false); around.append(words); words = around; };
      // Some items of a list are a list, and some words of one item are words.
      for (let el: Element = at; el !== root; el = el.parentElement!) if (el.matches(MARKS) || (el.matches('ul, ol, blockquote, table, tbody, tr') && (el === at || (at.matches('tbody, tr') && el.matches('tbody, table'))))) wrap(el);
      const copy = still.createElement('div');
      copy.append(words);
      return written(copy);
    },
    insert(html, slashed) {
      const one = squire.current, word = slashed ? slash() : null;
      if (word) one.setSelection(word);
      own(() => one.insertHTML(html, true));
      show(); fill();
    },
    // Squire does not tell of it when the editor was filled in this same moment. It is written all the same, and must be saved.
    put(text) { own(() => squire.current.insertPlainText(text, true)); show(); asked.current.onType(); squire.current.focus(); },
    takeOut(picture) { box.current!.querySelectorAll(`img[data-file="${picture}"]`).forEach((img) => img.remove()); },
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  const onPaste = (event: React.ClipboardEvent) => {
    const data = event.clipboardData, files = [...data.files], html = data.getData('text/html'), text = data.getData('text/plain');
    // Squire would paste by itself.
    event.preventDefault(); event.stopPropagation();
    // A picture copied in a browser comes with a little HTML that only names it. Word and Excel put a picture of their words beside the words.
    if (files.length && (!html || (!text.trim() && /<img/i.test(html)))) { const pictures = files.filter((one) => /^image\/(png|jpe?g|gif|webp)$/.test(one.type)), rest = files.filter((one) => !pictures.includes(one)); if (pictures.length) asked.current.onPictures?.(pictures); if (rest.length) asked.current.onFiles?.(rest); }
    else if (html && text !== '') { const words = foreign(html); if (words) own(() => squire.current.insertHTML(words, true)); }
    else if (text) own(() => squire.current.insertPlainText(text, true));
  };
  const onKey = (event: React.KeyboardEvent) => { if (!composing(event.nativeEvent) && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && asked.current.keys?.current?.(event.key)) { event.preventDefault(); event.stopPropagation(); } };
  return <div className="rich" data-placeholder={placeholder} onKeyDownCapture={onKey}><div ref={box} className="editor" data-editor role="textbox" aria-multiline="true" aria-label={label} spellCheck onPasteCapture={onPaste} /></div>;
}

const TOOLS: { id: Tool; icon: LucideIcon; label: string; keys: string; /** Not where there is little room: then it stands in the menu. */ wide?: boolean }[] = [
  { id: 'bold', icon: Bold, label: 'Bold', keys: `${MOD} B` }, { id: 'italic', icon: Italic, label: 'Italic', keys: `${MOD} I` }, { id: 'ul', icon: List, label: 'List', keys: `${MOD} Shift 8` },
  { id: 'ol', icon: ListOrdered, label: 'Numbered list', keys: `${MOD} Shift 7`, wide: true }, { id: 'quote', icon: TextQuote, label: 'Quote', keys: `${MOD} Shift 9`, wide: true }, { id: 'clear', icon: RemoveFormatting, label: 'Clear formatting', keys: `${MOD} \\`, wide: true }, { id: 'link', icon: Link, label: 'Link', keys: `${MOD} K` },
];
export type OtherTool = { id: string; icon: LucideIcon; label: string; run: () => void; wide?: boolean };
/** One stop for the Tab key; the arrows go from tool to tool. */
export function Tools({ marks, run, others = [], phone, children }: { marks: string; run: (tool: Tool) => void; others?: OtherTool[]; phone: boolean; children?: ReactNode }) {
  const [at, setAt] = useState('bold'), on = marks.split(' '), all = [...TOOLS.map((one) => ({ ...one, run: () => run(one.id) })), ...others.map((one) => ({ ...one, keys: undefined }))];
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button')].filter((one) => one.getClientRects().length), here = buttons.indexOf(document.activeElement as HTMLElement);
    if (here < 0) return;
    event.preventDefault();
    buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (here + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]!.focus();
  };
  // The words stay marked while a tool is pressed.
  const stay = { onMouseDown: (event: React.MouseEvent) => event.preventDefault() };
  return <div className="tools" role="toolbar" aria-label="Writing tools" onKeyDown={move} onFocus={(event) => setAt((event.target as HTMLElement).dataset.tool ?? 'bold')}>
    {all.map((one) => <IconButton key={one.id} icon={one.icon} size={phone ? 20 : 15} label={one.label} keys={one.keys} data-tool={one.id} tabIndex={at === one.id ? 0 : -1} className={one.wide ? 'wide-tool' : ''} aria-pressed={['bold', 'italic', 'ul', 'ol', 'quote'].includes(one.id) ? on.includes(one.id) : undefined} {...stay} onClick={one.run} />)}
    <MenuButton label="More tools" className="icon-button more-tools" aria-label="More tools" data-tip="More tools" data-tool="more" tabIndex={at === 'more' ? 0 : -1} {...stay} items={() => all.filter((one) => one.wide).map((one): MenuItem => ({ label: one.label, icon: one.icon, on: on.includes(one.id), run: one.run }))}><Ellipsis size={phone ? 20 : 15} strokeWidth={1.5} aria-hidden="true" /></MenuButton>
    {children}
  </div>;
}

/** What a person types for an address: `deft.example`, `ana@studio.example`, or the whole of it. */
const addressOf = (typed: string): string => { const text = typed.trim(); return !text ? '' : /^(https?:\/\/|mailto:|tel:)/i.test(text) ? text : /^[^\s/]+@[^\s/]+$/.test(text) ? `mailto:${text}` : `https://${text.replace(/^\w+:\/*/, '')}`; };
/** `onDone` gets the address, nothing for a link that goes, or null when nothing changes. */
export function LinkForm({ start, onDone }: { start: string; onDone: (address: string | null) => void }) {
  const [text, setText] = useState(start), field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { field.current!.focus(); field.current!.select(); }, []);
  // No form of its own: it can stand in one, and a browser does not hear a form inside of a form.
  return <div className="link-form"><input ref={field} className="input" type="text" inputMode="url" autoCapitalize="off" spellCheck={false} aria-label="Address of the link" placeholder="Paste or type an address" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDone(null); } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !composing(event.nativeEvent)) { event.preventDefault(); if (text.trim() || start) onDone(addressOf(text)); } }} />
    <button type="button" className="btn secondary small" disabled={!text.trim() && !start} onClick={() => onDone(addressOf(text))}>{start ? 'Change' : 'Add link'}</button>{start && <button type="button" className="btn ghost small" onClick={() => onDone('')}>Remove</button>}</div>;
}
