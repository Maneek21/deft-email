/** The HTML of a mail as a small tree, read with limits. What is built from it again is written by our own hand, so nothing of the original spelling survives. */
import { Parser } from 'htmlparser2';
import { markSeen } from './css.ts';
import { LIMITS } from './limits.ts';

export class El {
  tag: string; attrs: Record<string, string>; kids: (El | string)[] = []; parent: El | null = null;
  // What a person sees of it, as `markSeen` in css.ts has found it.
  /** Neither it nor anything in it is seen. */
  gone = false;
  /** The words that stand right in it are not seen: they have no size, or it is `blind`. */
  quiet = false;
  /** Pictures that stand right in it are not seen either. */
  blind = false;
  /** Its `display`, when a style or the sheet says one. */
  display: string | undefined;
  /** The looks out of the sheet without which it would not be seen. */
  shows = '';
  constructor(tag: string, attrs: Record<string, string> = {}, kids: (El | string)[] = []) { this.tag = tag; this.attrs = attrs; for (const kid of kids) this.add(kid); }
  add(kid: El | string): void { if (typeof kid !== 'string') kid.parent = this; this.kids.push(kid); }
  /** The same element once more, with other things in it. */
  like(kids: (El | string)[]): El { const { gone, quiet, blind, display, shows } = this; return Object.assign(new El(this.tag, { ...this.attrs }, kids), { gone, quiet, blind, display, shows }); }
  attr(name: string): string { return this.attrs[name] ?? ''; }
  classes(): string[] { return this.attr('class').split(/\s+/); }
}
export type Page = { root: El; styles: string[]; cut: boolean };

/** Elements whose letters are never text for a person. */
const SILENT = new Set(['script', 'template', 'title', 'noframes', 'noembed', 'xml', 'object', 'applet', 'audio', 'video', 'svg', 'math', 'textarea', 'select', 'datalist', 'canvas', 'iframe', 'frame', 'frameset', 'embed']);

/** Reads HTML into one element, `body`, and marks what a person sees of it. Comments, the head and everything that could run are not in it. */
export function readHtml(html: string, until = Infinity): Page {
  const root = new El('body');
  const styles: string[] = [];
  let here = root, depth = 0, over = 0, silent = 0, count = 0, styling = false, cut = false, styleBytes = 0;
  const full = () => { count++; if (count > LIMITS.nodes || ((count & 1023) === 0 && Date.now() > until)) { cut = true; parser.pause(); } return cut; };
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (cut) return;
      if (silent || SILENT.has(tag)) { silent++; return; }
      if (tag === 'style') { styling = !full(); return; }
      if (tag === 'body' || tag === 'html') { for (const [name, value] of Object.entries(attrs)) if (tag === 'body' || name === 'dir' || name === 'lang') root.attrs[name] ??= value; return; }
      if (tag === 'head' || full()) return;
      // Deeper ones are left out, their words stay. A mail that goes on and on into the deep is stopped.
      if (depth >= LIMITS.nesting) { if (++over > LIMITS.overNesting) cut = true; return; }
      const el = new El(tag, attrs);
      here.add(el); here = el; depth++;
    },
    ontext(text) {
      if (cut || silent) return;
      if (styling) { if ((styleBytes += text.length) <= LIMITS.styleBytes) styles.push(text); return; }
      const last = here.kids.length - 1;
      if (typeof here.kids[last] === 'string') { here.kids[last] += text; return; }
      if (!full()) here.add(text);
    },
    onclosetag(tag) {
      if (cut) return;
      if (silent) { silent--; return; }
      if (tag === 'style') { styling = false; styles.push('\n'); return; }
      if (tag === 'body' || tag === 'html' || tag === 'head') return;
      if (over) { over--; return; }
      if (here.parent) { here = here.parent; depth--; }
    },
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true, recognizeSelfClosing: false });
  // In pieces, so that the time limit works on one giant text too.
  for (let at = 0; at < html.length && !cut; at += 65536) { parser.write(html.slice(at, at + 65536)); if (Date.now() > until) cut = true; }
  if (!cut) parser.end();
  if (markSeen(root, styles.join(''), until)) cut = true;
  return { root, styles, cut };
}

const LETTERS: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (text: string): string => /[&<>"]/.test(text) ? text.replace(/[&<>"]/g, (letter) => LETTERS[letter]!) : text;

export const BLOCKS = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'tfoot', 'thead', 'tr', 'ul', 'caption']);
