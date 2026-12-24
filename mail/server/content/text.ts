/** Words out of HTML, HTML out of words, and the short line that stands in a list. */
import { cleanLooks, isHidden } from './css.ts';
import { strip } from './ends.ts';
import { linkAddress } from './html.ts';
import { LIMITS } from './limits.ts';
import { BLOCKS, El, escapeHtml } from './tree.ts';

const hiddenStyles = new Map<string, boolean>();
/** Text the sender made invisible. Nobody reads it here: not a person, not the search, not an agent. */
export function hidden(el: El, names?: Set<string>): boolean {
  if (el.attrs.hidden !== undefined) return true;
  if (names?.size && !/display\s*:\s*(?!none)/i.test(el.attrs.style ?? '') && (names.has(`#${el.attr('id')}`) || el.classes().some((name) => names.has(`.${name}`)))) return true;
  const style = el.attrs.style;
  if (!style || !/none|hidden|collapse|opacity|font-size|hide/i.test(style)) return false;
  let is = hiddenStyles.get(style);
  if (is === undefined) {
    is = /mso-hide\s*:\s*all/i.test(style) || isHidden(cleanLooks(style, () => null));
    if (hiddenStyles.size > 2000) hiddenStyles.clear();
    hiddenStyles.set(style, is);
  }
  return is;
}

/** What a person sees of it, as plain text. `links` writes the address behind a link when its text does not show it: for the text part of mail we send. */
export function textOf(root: El, options: { links?: boolean; hidden?: Set<string> } = {}): string {
  const out: string[] = [], numbers = new Map<El, number>();
  // `keep`: the style says that lines, or lines and spaces, stand as they are written. Such spaces are marked until the end.
  let line = '', indent = '', gap = false, keep: 'lines' | 'all' | null = null;
  const flush = (empty = false) => {
    const text = line.replace(/[ \t\n\r\f]+/g, ' ').trim();
    line = '';
    if (text) { if (gap && out.length) out.push(indent.trimEnd()); gap = false; for (const one of text.split('\u2028')) out.push((indent + one.trim()).trimEnd()); }
    if (empty) gap = true;
  };
  const visit = (node: El | string): void => {
    if (typeof node === 'string') {
      if (!keep) { line += node; return; }
      for (const [i, one] of node.split('\n').entries()) {
        if (i > 0) { if (/[^\s\x01\x02]/.test(line)) flush(); else { line = ''; gap = true; } }
        line += keep === 'all' ? one.replace(/ /g, '\x01').replace(/\t/g, '\x02') : one;
      }
      return;
    }
    if (node.tag === 'br') { line = line.trim() ? line : line + '\u00a0'; const blank = line === '\u00a0' || !line.replace(/[ \t\n\r\f]/g, ''); if (blank) { line = ''; gap = true; } else flush(); return; }
    if (node.tag === 'img') { const alt = (node.attrs.alt ?? '').trim(); if (alt && options.links) line += ` [${alt}] `; return; }
    if (hidden(node, options.hidden)) return;
    if (node.tag === 'hr') { flush(); if (options.links) out.push(`${indent}---`); return; }
    if (node.tag === 'pre' && !node.kids.some((kid) => typeof kid !== 'string')) { flush(); if (gap && out.length) out.push(indent.trimEnd()); gap = true; for (const one of node.kids.join('').trimEnd().split('\n')) out.push(indent + one); return; }
    const block = BLOCKS.has(node.tag);
    if (block) flush(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'table'].includes(node.tag) && !(node.tag === 'table' && !options.links));
    const before = indent, kept = keep, white = /white-space\s*:\s*([a-z-]+)/i.exec(node.attrs.style ?? '')?.[1]?.toLowerCase();
    if (white) keep = white === 'pre-line' ? 'lines' : /^(pre|pre-wrap|break-spaces)$/.test(white) ? 'all' : null; else if (node.tag === 'pre') keep = 'all';
    if (node.tag === 'li') {
      const list = node.parent?.tag === 'ol' ? node.parent : null;
      if (list) numbers.set(list, (numbers.get(list) ?? 0) + 1);
      line = list ? `${numbers.get(list)}. ` : '- ';
    }
    if (node.tag === 'blockquote' && options.links) { if (gap && out.length) out.push(indent.trimEnd()); gap = false; indent += '> '; }
    for (const kid of node.kids) visit(kid);
    if (node.tag === 'a' && options.links) {
      const href = linkAddress(node.attrs.href ?? ''), shown = node.kids.map((kid) => typeof kid === 'string' ? kid : '').join('');
      if (href && !href.startsWith('tel:')) {
        const bare = href.replace(/^mailto:/, '').replace(/\/$/, '');
        // In a very long line nobody looks for an address that stands there already.
        if (!shown.includes(bare) && !(line.length < 4000 && line.includes(bare.replace(/^https?:\/\//, '')))) line += ` <${href.replace(/^mailto:/, '')}>`;
      }
    }
    if (node.tag === 'td' || node.tag === 'th') line += ' ';
    if (block) flush(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol'].includes(node.tag));
    indent = before; keep = kept;
  };
  visit(root);
  flush();
  return out.join('\n').replace(/[\u00a0\x01]/g, ' ').replace(/\x02/g, '\t').replace(/\n{3,}/g, '\n\n').trim();
}

/** RFC 3676: lines that end with a space go on. Gives back plain lines, quotes still marked with ">". */
export function unflow(text: string, dropSpace: boolean): string {
  const out: string[] = [];
  let open = false, lastDepth = 0;
  for (const raw of text.split('\n')) {
    const depth = /^>*/.exec(raw)![0].length;
    let line = raw.slice(depth);
    if (line.startsWith(' ')) line = line.slice(1);
    const soft = line.endsWith(' ') && line !== '-- ';
    const body = soft && dropSpace ? line.slice(0, -1) : line;
    if (open && depth === lastDepth && line !== '-- ') out[out.length - 1] += body;
    else out.push(depth ? `${'>'.repeat(depth)} ${body}` : body);
    open = soft; lastDepth = depth;
  }
  return out.join('\n');
}

const LINK = /\bhttps?:\/\/[^\s<>"\u201d\u00bb]{1,4000}|\bwww\.[^\s<>"]{3,2000}|(?<![\w.+-])[\w.+-]{1,64}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}[\p{L}]{2,24}/giu;
const BRACKETS = [['(', ')'], ['[', ']'], ['{', '}']] as const;
function linked(text: string): string {
  let out = '', at = 0;
  for (const found of text.matchAll(LINK)) {
    let shown = strip(found[0], '', '.,;:!?\'*_');
    // A bracket at the end belongs to the words around the address, unless it was opened in the address. All of them are counted once.
    const more = BRACKETS.map(([open, close]) => count(shown, close) - count(shown, open));
    for (let which; (which = BRACKETS.findIndex(([, close]) => shown.endsWith(close))) !== -1 && more[which]!-- > 0;) shown = strip(shown.slice(0, -1), '', '.,;:!?');
    const href = linkAddress(/^https?:/i.test(shown) ? shown : /^www\./i.test(shown) ? `https://${shown}` : `mailto:${shown}`);
    if (!href) continue;
    out += `${escapeHtml(text.slice(at, found.index))}<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(shown)}</a>`;
    at = found.index + shown.length;
  }
  return out + escapeHtml(text.slice(at));
}
const count = (text: string, letter: string): number => text.split(letter).length - 1;

/** A plain text mail for the frame: its lines and spaces stay, addresses become links, ">" becomes a quote. */
export function textToHtml(text: string): string {
  const out: string[] = [];
  let depth = 0, lines: string[] = [];
  const flush = () => {
    let from = 0, to = lines.length;
    while (from < to && lines[from]!.trim() === '') from++;
    while (to > from && lines[to - 1]!.trim() === '') to--;
    if (to > from) out.push(`<div style="white-space:pre-wrap">${linked(lines.slice(from, to).join('\n'))}</div>`);
    lines = [];
  };
  for (const raw of text.split('\n')) {
    const mark = /^(?:> ?)+/.exec(raw)?.[0] ?? '';
    const now = Math.min(count(mark, '>'), 20);
    if (now !== depth && !(raw.trim() === '' && depth > 0)) {
      flush();
      for (; depth < now; depth++) out.push('<blockquote>');
      for (; depth > now; depth--) out.push('</blockquote>');
    }
    lines.push(now ? raw.slice(mark.length) : raw);
  }
  flush();
  for (; depth > 0; depth--) out.push('</blockquote>');
  return out.join('').toWellFormed();
}

/** Lines at the top that only say how to look at the mail. */
const NOISE = /(view|open|read|see|display).{0,40}\b(browser|online|web ?page|web version)\b|(trouble|problems?|can(?:'|’)?t|cannot|unable to|not)\s.{0,12}(viewing|reading|see(ing)?|display(ing|ed)?|view)|im browser|webversion|online[- ]?version|(ver|abrir|visualizar?).{0,30}(navegador|en línea|online)|(voir|afficher|lire).{0,40}(navigateur|en ligne)|(visualizza|apri|vedi).{0,30}(browser|online)|(bekijk|lees).{0,30}(browser|online)|w przeglądarce|i webbläsaren|ब्राउज़र में/i;

/** One line that says something: no greeting to the reader's mail program, no bare addresses, no rows of signs. */
export function snippet(text: string): string {
  const lines = text.slice(0, 20_000).split('\n').map((line) => line
    .replace(/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200e\u200f\u2007\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\u2800]/g, '')
    .replace(/<?\bhttps?:\/\/\S+/gi, ' ').replace(/[-=_*~#+.\u2500-\u257f•·|]{4,}/g, ' ').replace(/\[(?:cid:|image)[^[\]]*\]/gi, ' ').replace(/[\s\u00a0]+/g, ' ').trim())
    // Joiners alone are filler too, but inside words Hindi and emoji need them.
    .map((line) => /[\p{L}\p{N}\p{S}]/u.test(line) ? line.replace(/(^|\s)[\u200c\u200d]+(?=\s|$)/g, '$1').replace(/\s+/g, ' ').trim() : '');
  let from = 0;
  for (let i = 0, seen = 0; i < lines.length && seen < 4; i++) if (lines[i]) { seen++; if (lines[i]!.length < 140 && NOISE.test(lines[i]!)) from = i + 1; }
  let kept = lines.slice(from).filter((line) => line && !line.startsWith('>'));
  if (!kept.length) kept = lines.filter(Boolean).map((line) => line.replace(/^[> ]+/, ''));
  const joined = kept.join(' ');
  if (joined.length <= LIMITS.snippet) return joined.toWellFormed();
  const cut = joined.slice(0, LIMITS.snippet - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > LIMITS.snippet * 0.6 ? cut.slice(0, space) : Array.from(cut).slice(0, -1).join('')).trimEnd()}…`.toWellFormed();
}
