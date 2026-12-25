/** What a person pastes, cut down to what a mail needs: words, bold and the like, links, lists, quotes, small tables and pictures. Everything is built anew, so nothing else can come along. */
import DOMPurify from 'dompurify';
import { CLEAN_AGAIN } from '../../../shared/message-page.ts';

type Mark = 'b' | 'i' | 'u' | 's' | 'sub' | 'sup' | 'code';
type Marks = { on: ReadonlySet<Mark>; link: string | null };
const ORDER: Mark[] = ['b', 'i', 'u', 's', 'sub', 'sup', 'code'];
const TAGS: Record<string, Mark> = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', INS: 'u', S: 's', STRIKE: 's', DEL: 's', SUB: 'sub', SUP: 'sup', CODE: 'code', KBD: 'code', SAMP: 'code', TT: 'code' };
const GONE = new Set(['SCRIPT', 'STYLE', 'TITLE', 'META', 'LINK', 'BASE', 'HEAD', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'VIDEO', 'AUDIO', 'CANVAS', 'DIALOG', 'XML', 'COLGROUP', 'COL']);
const BLOCK = /^(P|DIV|SECTION|ARTICLE|ASIDE|HEADER|FOOTER|MAIN|NAV|ADDRESS|FIGURE|FIGCAPTION|CENTER|DL|DT|DD|FORM|FIELDSET|LEGEND|DETAILS|SUMMARY|H[1-6]|HR|CAPTION)$/;
const CELL = 'border:1px solid #ccc;padding:4px 9px;text-align:left;vertical-align:top', TABLE = 'border-collapse:collapse';

const make = (tag: string) => document.createElement(tag);
/** Only addresses that open a page, a mail or a call. */
function linkOf(el: Element): string | null {
  const href = (el.getAttribute('href') ?? '').trim();
  if (!/^(https?:|mailto:|tel:)/i.test(href)) return null;
  try { return new URL(href).href; } catch { return null; }
}

class Builder {
  readonly root = make('div');
  /** Pictures that cannot come along: their address leads somewhere this page may not look. */
  lost = 0;
  private into: Element = this.root;
  private readonly owns: (file: string) => boolean;
  constructor(owns: (file: string) => boolean) { this.owns = owns; }
  /** The line that is being filled. */
  private line: Element | null = null;
  private loose = false;

  private open(tag = 'div', loose = false) { this.close(); this.line = this.into.appendChild(make(tag)); this.loose = loose; }
  private close() {
    const { line } = this;
    this.line = null;
    if (!line) return;
    // The space at the end of a line is nothing, and one break at its end only ends the line.
    let last = lastOf(line);
    if (last instanceof Text) { last.data = last.data.replace(/ +$/, ''); while (last && last !== line && !last.textContent && !(last as Element).querySelector?.('img')) { const up: Node = last.parentNode!; (last as ChildNode).remove(); last = up; } }
    if (line.lastChild?.nodeName === 'BR' && line.childNodes.length > 1) line.lastChild.remove();
    if (!line.childNodes.length) line.remove();
    else if (this.loose) line.setAttribute('data-loose', '');
  }
  /** Where the next words go, inside the elements for their marks. */
  private place({ on, link }: Marks): Element {
    if (!this.line) this.open('div', true);
    let at = this.line!;
    const path: [string, string | null][] = [...(link ? [['a', link] as [string, string]] : []), ...ORDER.filter((one) => on.has(one)).map((one): [string, null] => [one, null])];
    for (const [tag, href] of path) {
      const last = at.lastChild;
      // The same marks as the words before: they go on in the same element.
      if (last instanceof HTMLElement && last.localName === tag && (href === null || last.getAttribute('href') === href)) { at = last; continue; }
      at = at.appendChild(make(tag));
      if (href) at.setAttribute('href', href);
    }
    return at;
  }
  private words(text: string, marks: Marks) {
    let clean = text.replace(/[\s\u00a0]+/g, ' ');
    const last = this.line && lastOf(this.line), start = !last || last === this.line || last.nodeName === 'BR' || (last instanceof Text && / $/.test(last.data));
    if (start) clean = clean.replace(/^ /, '');
    if (!clean) return;
    const at = this.place(marks);
    if (at.lastChild instanceof Text) at.lastChild.data += clean; else at.append(clean);
  }
  private picture(el: Element, marks: Marks) {
    const src = (el.getAttribute('src') ?? '').replace(/\s+/g, ''), width = parseInt(el.getAttribute('width') ?? '', 10), high = parseInt(el.getAttribute('height') ?? '', 10);
    // Cut out here and put in again. That it says so proves nothing: the draft must have this file.
    const file = el.getAttribute('data-file') ?? '';
    if (/^[\w.-]+$/.test(file) && this.owns(file)) {
      const img = make('img');
      img.setAttribute('data-file', file); img.setAttribute('alt', el.getAttribute('alt') ?? '');
      if (width > 2) img.setAttribute('width', String(width));
      this.place(marks).append(img);
      return;
    }
    if (!/^data:image\/(png|jpe?g|gif|webp);base64,[\w+/]+=*$/i.test(src)) { if (!(width <= 2 || high <= 2)) this.lost++; return; }
    const img = make('img');
    img.setAttribute('src', src); img.setAttribute('alt', el.getAttribute('alt') ?? '');
    if (width > 2) img.setAttribute('width', String(width));
    this.place(marks).append(img);
  }
  /** Something with lines of its own: a quote, a cell, an item. */
  private within(el: Element, fill: () => void) { this.close(); const { into } = this; this.into = el; fill(); this.close(); this.into = into; }

  walk(node: Node, marks: Marks) { for (const kid of [...node.childNodes]) this.one(kid, marks); }
  private one(node: Node, marks: Marks) {
    if (node instanceof Text) return this.words(node.data, marks);
    if (!(node instanceof Element) || GONE.has(node.tagName.toUpperCase())) return;
    const tag = node.tagName.toUpperCase(), css = (node.getAttribute('style') ?? '').toLowerCase();
    if (!(node instanceof HTMLElement) || node.hidden || /display\s*:\s*none|mso-hide\s*:\s*all|mso-list\s*:\s*ignore/.test(css)) return;
    if (tag === 'BR') { if (node.className === 'Apple-interchange-newline') return; if (!this.line) this.open(); this.line!.append(make('br')); if (this.line!.childNodes.length === 1 && this.into === this.root) { const only = this.line!; this.line = null; only.replaceChildren(make('br')); } return; }
    if (tag === 'IMG') return this.picture(node, marks);
    if (tag === 'PRE') { this.close(); const pre = make('pre'); pre.textContent = node.textContent; if (pre.textContent!.trim()) this.into.append(pre); return; }
    const next = this.marks(node, tag, css, marks);
    if (tag === 'UL' || tag === 'OL') return this.list(node, tag, next);
    if (tag === 'TABLE') return this.table(node as HTMLTableElement, next);
    if (tag === 'BLOCKQUOTE') { const quote = make('blockquote'); this.within(quote, () => this.walk(node, next)); if (quote.childNodes.length) this.into.append(quote); return; }
    if (tag === 'LI') { this.item(node, 1, false, next); return; }
    if (!BLOCK.test(tag)) return this.walk(node, next);
    const level = /mso-list\s*:\s*[^;]*?level(\d)/.exec(css);
    if (level) { const mark = [...node.querySelectorAll('[style]')].find((el) => /mso-list\s*:\s*ignore/i.test(el.getAttribute('style')!))?.textContent ?? ''; this.item(node, Number(level[1]), /^\s*\(?[\da-z]{1,4}[.)]/i.test(mark), next); return; }
    // An empty line that somebody put there on purpose.
    if ((tag === 'P' || tag === 'DIV') && !node.querySelector('img') && !(node.textContent ?? '').replace(/[\s\u00a0]/g, '')) { this.close(); if (/\u00a0/.test(node.textContent ?? '') || node.querySelector('br')) this.into.append(this.blank()); return; }
    // Lines of Word stand close together, paragraphs of a page do not.
    const close = tag !== 'P' || /mso(normal|nospacing)/i.test(node.className) || /margin(-bottom)?\s*:\s*0/.test(css);
    this.open(close ? 'div' : 'p', false);
    this.walk(node, next);
    this.close();
  }
  private blank() { const one = make('div'); one.append(make('br')); return one; }
  private marks(node: Element, tag: string, css: string, old: Marks): Marks {
    const on = new Set(old.on), turn = (mark: Mark, is: boolean) => { if (is) on.add(mark); else on.delete(mark); };
    if (TAGS[tag]) on.add(TAGS[tag]);
    const weight = /font-weight\s*:\s*(\w+)/.exec(css)?.[1], slope = /font-style\s*:\s*(\w+)/.exec(css)?.[1], under = /text-decoration(?:-line)?\s*:\s*([^;]+)/.exec(css)?.[1], lift = /vertical-align\s*:\s*(\w+)/.exec(css)?.[1], link = tag === 'A' ? linkOf(node) : old.link;
    if (weight) turn('b', /^(bold|bolder|[6-9]00)$/.test(weight));
    if (slope) turn('i', slope !== 'normal');
    if (/^H[1-6]$/.test(tag) || tag === 'TH') on.add('b');
    // Inside a heading the words say how thin they are. It is a heading all the same.
    if (node.closest('h1, h2, h3, h4, h5, h6, th')) on.add('b');
    if (under) { if (/line-through/.test(under)) on.add('s'); if (/underline/.test(under)) on.add('u'); }
    if (lift === 'super') on.add('sup'); if (lift === 'sub') on.add('sub');
    if (link) on.delete('u');
    return { on, link };
  }

  // ── Lists ──
  private list(node: Element, tag: string, marks: Marks) {
    this.close();
    const list = make(tag.toLowerCase());
    for (const kid of node.children) {
      const name = kid.tagName.toUpperCase();
      if (name === 'UL' || name === 'OL') this.within(list, () => this.list(kid, name, marks));
      else if (name === 'LI') this.itemInto(list, kid, marks);
    }
    if (list.childNodes.length) this.into.append(list);
  }
  /** One item is one line. What has lines of its own in it is joined with breaks, and a list inside comes after it. */
  private itemInto(list: Element, node: Element, marks: Marks) {
    const li = make('li'), holder = make('div'), inner: Element[] = [];
    this.within(holder, () => this.walk(node, this.marks(node, 'LI', (node.getAttribute('style') ?? '').toLowerCase(), marks)));
    for (const block of [...holder.children]) {
      if (/^[OU]L$/.test(block.tagName)) { inner.push(block); continue; }
      if (li.childNodes.length) li.append(make('br'));
      li.append(...block.childNodes);
    }
    if (li.childNodes.length) list.append(li);
    list.append(...inner);
  }
  /** An item without a list around it, as Word writes them: it goes into the list that stands before it. */
  private item(node: Element, level: number, numbered: boolean, marks: Marks) {
    this.close();
    const kind = numbered ? 'ol' : 'ul';
    let list = this.into.lastElementChild;
    if (!list || !/^[OU]L$/.test(list.tagName) || !list.hasAttribute('data-open') || (level === 1 && list.localName !== kind)) { list = this.into.appendChild(make(kind)); list.setAttribute('data-open', ''); }
    for (let depth = 1; depth < level; depth++) {
      const last: Element | null = list.lastElementChild;
      list = last && /^[OU]L$/.test(last.tagName) ? last : list.appendChild(make(depth === level - 1 ? kind : 'ul'));
    }
    this.itemInto(list, node, marks);
  }

  // ── Tables ──
  private table(node: HTMLTableElement, marks: Marks) {
    this.close();
    const rows = [...node.rows], real = !node.querySelector('table') && rows.length > 1 && rows.some((row) => row.cells.length > 1) && (node.textContent ?? '').length < 20_000;
    if (!real) { for (const row of rows) for (const cell of row.cells) { this.close(); this.walk(cell, this.marks(cell, 'TD', '', marks)); this.close(); } return; }
    const table = make('table'), body = table.appendChild(make('tbody'));
    table.setAttribute('style', TABLE);
    for (const row of rows) {
      const tr = body.appendChild(make('tr'));
      for (const cell of row.cells) {
        const td = tr.appendChild(make('td')), holder = make('div');
        td.setAttribute('style', CELL);
        for (const span of ['colspan', 'rowspan']) if (/^\d{1,2}$/.test(cell.getAttribute(span) ?? '')) td.setAttribute(span, cell.getAttribute(span)!);
        this.within(holder, () => this.walk(cell, this.marks(cell, cell.tagName.toUpperCase(), (cell.getAttribute('style') ?? '').toLowerCase(), marks)));
        for (const block of [...holder.children]) { if (td.childNodes.length) td.append(make('br')); if (/^(DIV|P)$/.test(block.tagName)) td.append(...block.childNodes); else td.append(block); }
        if (!td.childNodes.length) td.append(make('br'));
      }
    }
    this.into.append(table);
  }
  done(): string {
    this.close();
    const { root } = this, only = root.children.length === 1 ? root.firstElementChild! : null;
    // Words without a line of their own go into the line where the cursor stands.
    if (only?.hasAttribute('data-loose')) return only.innerHTML;
    root.querySelectorAll('[data-loose], [data-open]').forEach((el) => { el.removeAttribute('data-loose'); el.removeAttribute('data-open'); });
    while (root.lastElementChild?.outerHTML === '<div><br></div>') root.lastElementChild.remove();
    return root.innerHTML;
  }
}
const lastOf = (node: Node): Node => { let at = node; while (at.lastChild) at = at.lastChild; return at; };

/** `lost`: how many pictures of a page could not come along. `owns`: whether the draft has this file already. */
export function cleanPaste(html: string, owns: (file: string) => boolean = () => false): { html: string; lost: number } {
  const page = new DOMParser().parseFromString(html, 'text/html'), builder = new Builder(owns);
  // The page that is read stays apart from ours: in there nothing loads and nothing runs.
  builder.walk(page.body, { on: new Set(), link: null });
  return { html: builder.done(), lost: builder.lost };
}

/** Looks that change letters and lines, and nothing that could lie over the page around the text. */
const LOOKS = /^(color|background-color|font(-(family|size|style|weight|variant))?|line-height|letter-spacing|text-(align|decoration|decoration-line|indent|transform)|vertical-align|white-space|list-style(-type)?|(margin|padding|border)(-(left|right|top|bottom))?(-(width|style|color))?|border-(collapse|spacing|radius)|(max-)?width|height)$/;
const FOR_HERE = { ...CLEAN_AGAIN, FORBID_TAGS: [...CLEAN_AGAIN.FORBID_TAGS, 'style'], FORBID_ATTR: [...CLEAN_AGAIN.FORBID_ATTR, 'id', 'name', 'data-picture'], ADD_ATTR: [...CLEAN_AGAIN.ADD_ATTR, 'data-away'], RETURN_DOM_FRAGMENT: true } as const;
/**
 * What was written somewhere else, for the page itself: a draft as it was saved, a signature, the words of a mail on its way. It keeps its looks, and nothing in it can reach the page around it:
 * no styles, no class or id that the page knows, no link but to a page, a mail or a call. A picture of the draft becomes a place that waits for its bytes. One from anywhere else is not asked for:
 * its address waits in `data-away`, and goes back with the words when they are saved.
 */
export function forEditor(html: string): string {
  const marked = html.replace(/\ssrc="mail-file:([\w.-]+)"/g, ' data-file="$1"'), body = DOMPurify.sanitize(marked, FOR_HERE as unknown as typeof CLEAN_AGAIN & { RETURN_DOM_FRAGMENT: true }) ?? document.createDocumentFragment(), box = document.createElement('div');
  for (const el of body.querySelectorAll<HTMLElement>('*')) {
    if (el.hasAttribute('style')) {
      const looks = el.getAttribute('style')!.split(';').map((one) => one.split(':')).filter(([name = '', ...value]) => LOOKS.test(name.trim().toLowerCase()) && value.length && !/url|expression|var\(|-\d/i.test(value.join(':'))).map((one) => one.join(':').trim());
      if (looks.length) el.setAttribute('style', looks.join(';')); else el.removeAttribute('style');
    }
    const names = [...el.classList].filter((one) => /^gmail_(quote|signature)$/.test(one));
    if (names.length) el.className = names.join(' '); else el.removeAttribute('class');
    if (el.hasAttribute('href') && !(el.tagName === 'A' && linkOf(el))) el.removeAttribute('href');
    if (!el.hasAttribute('src') && !el.hasAttribute('data-away')) continue;
    const src = el.getAttribute('src') ?? el.getAttribute('data-away')!;
    el.removeAttribute('src');
    if (el.tagName === 'IMG' && !el.dataset.file && /^(https?:|data:image\/)/i.test(src)) el.setAttribute('data-away', src); else el.removeAttribute('data-away');
  }
  box.append(body);
  return box.innerHTML;
}
