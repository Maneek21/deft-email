/**
 * Cleaning the HTML of a mail. A short list of elements and attributes stays, everything else is left out.
 * The page puts the result in a frame that cannot run scripts and cannot load from outside (`shared/message-page.ts`), so there are more walls than this one.
 */
import { mailtoOf } from '../../shared/message-page.ts';
import { domainOf, hasRealEnding, hostName, sameEmail, siteOf, withoutWww } from './addresses.ts';
import { byStyle, cleanLooks, cleanSheet, hidesItself, looksText, type Around, type Look } from './css.ts';
import { Front, NO_ROOM, strip, TURNED } from './ends.ts';
import { LIMITS } from './limits.ts';
import { BLOCKS, El, escapeHtml } from './tree.ts';

const KEPT = new Set(`a abbr acronym address article aside b bdi big blockquote br caption center cite code col colgroup dd del details dfn dir div dl dt em figcaption figure font footer
h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark menu nav ol p pre q rp rt ruby s samp section small span strike strong sub summary sup table tbody td tfoot th thead time tr tt u ul var wbr`.split(/\s+/));
const RENAMED = new Map([['xmp', 'pre'], ['listing', 'pre'], ['plaintext', 'pre'], ['image', 'img'], ['body', 'div']]);
/** Is it HTML, or words with a < in them? `Pat <pat@a.example>` holds no element that we know. */
export const isHtml = (text: string): boolean => [...text.matchAll(/<\/?([a-z][a-z0-9]*)(?:\s[^<>]*|\/)?>/gi)].some(([, name]) => KEPT.has(name!.toLowerCase()) || RENAMED.has(name!.toLowerCase()) || /^(html|head|style)$/i.test(name!));
/** Left out with everything in them. What is in no list here is taken off, and its content stays. */
const DROPPED = new Set(['input', 'link', 'meta', 'base', 'basefont', 'bgsound', 'source', 'track', 'param', 'keygen', 'isindex', 'portal', 'area', 'map']);
const VOID = new Set(['br', 'hr', 'img', 'col', 'wbr']);
// All of these look at a value without the spaces around it.
const SIZE = /^\d{1,4}(?:\.\d{1,4})?\s*(?:%|px)?$/;
const COLOUR = /^(?:#?[0-9a-f]{3,8}|[a-z]{3,25}|rgba?\([\d\s.,%]{5,40}\))$/i;
const PLAIN = new Map(Object.entries({
  align: /^(left|right|center|justify|middle|top|bottom)$/i, valign: /^(top|middle|bottom|baseline)$/i, width: SIZE, height: SIZE, border: SIZE, cellpadding: SIZE, cellspacing: SIZE, hspace: SIZE, vspace: SIZE,
  colspan: /^\d{1,3}$/, rowspan: /^\d{1,4}$/, span: /^\d{1,3}$/, start: /^-?\d{1,6}$/, value: /^-?\d{1,6}$/, bgcolor: COLOUR, color: COLOUR, bordercolor: COLOUR, nowrap: /^/, dir: /^(ltr|rtl|auto)$/i, lang: /^[a-z0-9-]{1,35}$/i,
  size: /^[+-]?\d{1,2}$/, face: /^[\w\s,'"-]{1,200}$/u, title: /^[^<]{0,1000}$/, type: /^(1|a|i|disc|circle|square)$/i, role: /^(presentation|none)$/i, reversed: /^/, noshade: /^/, open: /^/, class: /^[^<>&"]{1,2000}$/, id: /^[\w.:-]{1,200}$/, scope: /^(row|col|rowgroup|colgroup)$/i,
}));

const NOTE_LOOK = 'all:initial!important;font:12px system-ui,sans-serif!important;color:#5c3b00!important;background:#fff3cd!important';
/** The same words once more at the end of the mail, under everything that is in it. */
const END_LOOK = `${NOTE_LOOK};display:block!important;position:relative!important;clear:both!important;margin:12px 0 0!important;padding:4px 8px!important`;
/** Looks that can cut off or cover what stands in an element. */
const TIGHT = /^(height|width|max-height|max-width|overflow|overflow-x|overflow-y|aspect-ratio)$/;

export type CleanOptions = {
  /** The id of the file a `cid:` or a Content-Location names, or null. */
  file: (address: string) => string | null;
  until?: number;
  /** For mail we send: pictures from outside keep their address, no notes are written behind links. */
  sending?: boolean;
  /** For mail we send: what `mail-picture:1`, `:2` and so on stood for in the mail that is answered. */
  outside?: string[];
};
/** How a quoted mail and a signature are marked in mail we send. Other mail programs know these names and fold the quote away. */
export const QUOTE_CLASS = 'gmail_quote', SIGNATURE_CLASS = 'gmail_signature';

/** One mail, one cleaner: the numbers of the pictures from outside run through the text and the quoted part. */
export class Cleaner {
  /** The addresses of the pictures from outside. `mail-picture:1` is the first. They stay on the server. */
  readonly outside: string[] = [];
  /** The files the text shows by itself. */
  readonly shown = new Set<string>();
  cut = false;
  private readonly numbers = new Map<string, number>();
  private readonly looks = new Map<string, Look[]>();
  private readonly options: CleanOptions;
  private out: string[] = [];
  private steps = 0;
  private sheet = '';
  private readonly notes = new Set<string>();
  /** What stands in each link, by each reading of it, for links in links. */
  private readonly links = { seen: new Map<El, string>(), styles: new Map<El, string>(), lines: new Map<El, string>(), all: new Map<El, string>() };

  constructor(options: CleanOptions, styles: string[] = []) {
    this.options = options;
    if (styles.length) this.sheet = cleanSheet(styles.join(''), this.picture);
  }

  /** The marker for a picture, whoever names it. */
  picture = (address: string): string | null => {
    const url = address.trim();
    if (/^cid:/i.test(url)) return this.inside(url);
    const number = /^mail-picture:(\d{1,6})$/.exec(url)?.[1];
    if (number && this.options.sending) return webAddress(this.options.outside?.[Number(number) - 1] ?? '');
    if (!/^(https?:)?\/\//i.test(url)) return this.inside(url);
    const known = this.inside(url);
    if (known) return known;
    const full = webAddress(url.startsWith('//') ? `https:${url}` : url);
    if (!full) return null;
    if (this.options.sending) return full;
    let place = this.numbers.get(full);
    if (place === undefined) {
      if (this.outside.length >= LIMITS.pictures) return null;
      this.outside.push(full); place = this.outside.length; this.numbers.set(full, place);
    }
    return `mail-picture:${place}`;
  };
  private inside(url: string): string | null {
    const id = this.options.file(url);
    if (!id) return null;
    this.shown.add(id);
    return `mail-file:${id}`;
  }

  clean(root: El): string {
    this.out = []; this.notes.clear();
    this.write(root, false, this.sheet !== '');
    let html = this.out.join('');
    if (this.sheet && html.includes('<')) html = html.replace(/^<div[^>]*>/, (open) => `${open}<style>${this.sheet}</style>`);
    if (this.notes.size) html += `<small style="${END_LOOK}">Links in this mail that show another address than they open: ${[...this.notes].slice(0, 20).map((note) => `(${escapeHtml(note)})`).join(' ')}${this.notes.size > 20 ? ` and ${this.notes.size - 20} more` : ''}</small>`;
    return html.toWellFormed();
  }

  private styleOf(el: El): Look[] {
    const css = el.attrs.style;
    if (!css) return [];
    let looks = this.looks.get(css);
    if (!looks) { looks = cleanLooks(css, this.picture); if (this.looks.size < 5000) this.looks.set(css, looks); }
    return looks;
  }

  /** `tight`: something around it, or the sheet, could hide what we write here. */
  private write(node: El | string, onColour: boolean, tight: boolean): void {
    if (this.cut) return;
    if (typeof node === 'string') { this.out.push(escapeHtml(plainWay(node))); return; }
    if ((++this.steps & 511) === 0 && this.options.until && Date.now() > this.options.until) { this.cut = true; return; }
    let tag = RENAMED.get(node.tag) ?? node.tag;
    if (DROPPED.has(tag)) return;
    if (!KEPT.has(tag)) {
      // It is taken off with its style. Where that style hides it, a `div` stands there with the same style, which another screen may show.
      if (!(node.gone && byStyle(node).gone)) { for (const kid of node.kids) this.write(kid, onColour, tight); return; }
      tag = 'div';
    }
    if (tag === 'img') { this.image(node); return; }

    let looks = this.styleOf(node);
    if (node.attrs.background && !looks.some(([name]) => name === 'background-image')) {
      const marker = this.picture(node.attrs.background);
      if (marker && !/[()'"\s\\]/.test(marker)) looks = [...looks, ['background-image', `url(${marker})`]];
    }
    if (node.tag === 'body') {
      // All of these only work on a body, and this is a div now.
      if (node.shows) looks = [...looks, ...cleanLooks(node.shows, this.picture)];
      if (node.attrs.text && COLOUR.test(node.attrs.text.trim())) looks = [['color', node.attrs.text.trim()], ...looks];
      if (node.attrs.bgcolor && COLOUR.test(node.attrs.bgcolor.trim())) looks = [['background-color', node.attrs.bgcolor.trim()], ...looks];
    }
    if (node.attrs.hidden !== undefined) looks = [...looks, ['display', 'none']];
    const own = onColour || Boolean(node.attrs.bgcolor) || looks.some(([name, value]) => name.startsWith('background') && !/^(none|transparent|inherit|initial|unset|0(px)?|repeat|no-repeat)$/i.test(value));
    // Black on nothing is what a mail program writes when nobody chose a colour. Without it the text is readable on dark too.
    if (!own && looks.some(isPlainBlack)) looks = looks.filter((look) => !isPlainBlack(look));

    let open = `<${tag}`;
    for (const [name, raw] of Object.entries(node.attrs)) {
      const rule = PLAIN.get(name), value = plainWay(raw).trim();
      if (!rule || !rule.test(value) || (name === 'type' && tag !== 'ol' && tag !== 'ul' && tag !== 'li') || (name === 'value' && tag !== 'li')) continue;
      if (name === 'color' && !own && isPlainBlack([name, value])) continue;
      if ((name === 'class' || name === 'id') && !this.sheet && !(this.options.sending && (value === QUOTE_CLASS || value === SIGNATURE_CLASS))) continue;
      open += ` ${name}="${escapeHtml(value)}"`;
    }
    if (looks.length) open += ` style="${escapeHtml(looksText(looks))}"`;
    let note = '';
    if (tag === 'a') {
      const href = linkAddress(node.attrs.href ?? '');
      if (href) {
        open += ` href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow"`;
        if (!this.options.sending) note = this.noteFor(node, href);
        if (note && tight) this.notes.add(note);
      }
    }
    this.out.push(`${open}>`);
    if (VOID.has(tag)) return;
    const close = tight || node.attrs.width !== undefined || node.attrs.height !== undefined || looks.some(([name]) => TIGHT.test(name));
    for (const kid of node.kids) this.write(kid, own, close);
    this.out.push(`</${tag}>`);
    // The mail's own styles must not be able to hide this.
    if (note) this.out.push(`<small style="${NOTE_LOOK}"> (${escapeHtml(note)})</small>`);
  }

  /** An address that is seen by one of the first two readings is enough for a note. The others are asked where these two find none: so two lines that belong to an honest link are never put together. `all` only where they find no word either. */
  private noteFor(link: El, href: string): string {
    const seen = this.wordsIn(link, 'seen'), styles = this.wordsIn(link, 'styles'), note = elsewhere(seen, href) || elsewhere(styles, href);
    if (note || addressesIn(`${seen}\n${styles}`).length) return note;
    return elsewhere(this.wordsIn(link, 'lines'), href) || (link.quiet && !(seen + styles).trim() ? elsewhere(this.wordsIn(link, 'all'), href) : '');
  }
  /**
   * What stands in a link, in its lines, and no more of it than somebody reads:
   * - `seen`: what a person sees of the page as it came;
   * - `styles`: all that is not hidden by a style of its own. The sheet hides less in the page we show, because that one is built a little differently, and on another screen it may show more;
   * - `lines`: the same, and it is not the sheet either that says where a line ends;
   * - `all`: also what has no size or sight.
   */
  private wordsIn(link: El, by: 'seen' | 'styles' | 'lines' | 'all'): string {
    const known = this.links[by].get(link), out = new Front(20_000);
    if (known !== undefined) return known;
    const visit = (el: El, around: Around | null): void => {
      for (const kid of el.kids) {
        if (out.full) return;
        if (typeof kid === 'string') { if (by === 'all' || !(around ? around.tiny || around.blind : el.quiet)) out.add(kid); continue; }
        // What is taken off in `write` has no style any more and begins no line.
        const is = around && byStyle(kid, around), off = is !== null && !KEPT.has(RENAMED.get(kid.tag) ?? kid.tag);
        if (is ? is.gone && (!off || kid.gone) : kid.gone) continue;
        // What only the sheet hides is no part of the word beside it.
        const own = by === 'lines', line = kid.tag === 'br' || (kid.gone && !own) || (!off && standsAlone(kid, own ? is!.display : kid.display));
        if (line) out.line();
        // The words of a link in a link are not read twice.
        if (kid.tag === 'a') for (const [i, one] of this.wordsIn(kid, by).split('\n').entries()) { if (i) out.line(); out.add(one); } else visit(kid, off ? around : is);
        if (line) out.line();
      }
    };
    visit(link, by === 'styles' || by === 'lines' ? { tiny: false, blind: false } : null);
    const words = out.text.slice(0, out.limit);
    this.links[by].set(link, words);
    return words;
  }

  private image(node: El): void {
    let src = (node.attrs.src ?? '').trim();
    if (!src && node.attrs.srcset) src = node.attrs.srcset.trim().split(/[\s,]/, 1)[0]!;
    const looks = this.styleOf(node);
    // A picture nobody can see is there to tell the sender that the mail was opened. It is not fetched, also not when the person asks for pictures.
    const small = (value: string | undefined) => value !== undefined && /^[012]?(px)?$/.test(value.trim());
    const size = (name: string) => looks.find(([one]) => one === name)?.[1] ?? node.attrs[name];
    const from = /^(https?:)?\/\//i.test(src);
    if (from && (hidesItself(node) || (small(size('width')) && small(size('height'))))) return;
    let marker: string | null = null;
    if (/^data:/i.test(src)) { const [, kind, bytes] = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,([a-z0-9+/=\s]+)$/i.exec(src) ?? []; marker = kind && bytes ? `data:image/${kind.toLowerCase()};base64,${bytes.replace(/\s+/g, '')}` : null; }
    else if (src) marker = this.picture(src);
    let open = '<img';
    if (marker) open += ` src="${escapeHtml(marker)}"`;
    if (node.attrs.alt !== undefined) open += ` alt="${escapeHtml(plainWay(node.attrs.alt.slice(0, 1000)))}"`; else open += ' alt=""';
    for (const name of ['width', 'height', 'align', 'border', 'hspace', 'vspace', 'title'] as const) { const value = node.attrs[name] === undefined ? undefined : plainWay(node.attrs[name]).trim(); if (value !== undefined && PLAIN.get(name)!.test(value)) open += ` ${name}="${escapeHtml(value)}"`; }
    if (this.sheet && node.attrs.class && PLAIN.get('class')!.test(node.attrs.class)) open += ` class="${escapeHtml(node.attrs.class)}"`;
    if (looks.length) open += ` style="${escapeHtml(looksText(looks))}"`;
    this.out.push(`${open}>`);
  }
}

/** Does it begin a line, and end one? Its style says it, and without one its kind. */
const standsAlone = (el: El, display: string | undefined): boolean => display === undefined ? BLOCKS.has(el.tag) || el.tag === 'td' || el.tag === 'th' : /^(block|flex|grid|table|list-item|flow-root|table-(?!column).*)$/.test(display);

function isPlainBlack([name, value]: Look): boolean {
  return name === 'color' && /^(black|#000|#000000|rgb\(0,\s*0,\s*0\)|rgba\(0,\s*0,\s*0,\s*1(\.0+)?\))(\s*!\s*important)?$/i.test(value.trim());
}

/** A web address in the form the browser itself would use, or null. Marks inside `java&#10;script:` are gone after this, so nothing can hide. */
export function webAddress(raw: string): string | null {
  if (raw.length > 8000) return null;
  try {
    const url = new URL(raw.trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? url.href : null;
  } catch { return null; }
}

export function linkAddress(raw: string): string | null {
  const text = raw.trim().replace(/[\t\r\n]/g, '');
  if (!text || text.length > 8000) return null;
  if (/^\/\//.test(text)) return webAddress(`https:${text}`);
  if (/^www\.[^\s/]+\.[a-z]/i.test(text)) return webAddress(`https://${text}`);
  if (/^https?:/i.test(text)) return webAddress(text);
  if (/^mailto:/i.test(text) || /^tel:/i.test(text)) {
    try { const url = new URL(text); return url.protocol === 'mailto:' || url.protocol === 'tel:' ? url.href.replace(/[\s"'<>`]/g, encodeURIComponent) : null; } catch { return null; }
  }
  return null;
}

const plainWay = (text: string): string => /[\0\u202d\u202e]/.test(text) ? text.replace(TURNED, '').replaceAll('\0', '') : text;

/** Endings of addresses that are far more often those of files, when there is one dot: `bank.com.py` is an address. */
const FILES = new Set(['cab', 'md', 'mov', 'py', 'sh', 'zip']);
/** The addresses a person sees in a text. A line that is one word can be an address without more, when it ends like a real one; among other words only what is surely one counts. */
function addressesIn(text: string): { host: string; email: string | null }[] {
  const out: { host: string; email: string | null }[] = [];
  // What no browser could open is no address.
  const add = (host: string, email: string | null = null) => { if (host) out.push({ host, email }); };
  for (const line of text.replace(NO_ROOM, '').split('\n')) {
    const all = line.trim().split(/\s+/), alone = all.length === 1;
    for (const one of alone ? all : all.flatMap((word) => word.split(/[<>"'()]+/))) {
      const word = strip(one, '(<["\'', '.,;:!?)…>]"\''), at = word.lastIndexOf('@');
      if (!/.[.@]./.test(word)) continue;
      const web = /(?:https?:\/\/|www\.).+/i.exec(word)?.[0];
      if (web) { const address = webAddress(/^http/i.test(web) ? web : `https://${web}`); if (address) add(new URL(address).hostname); continue; }
      if (at > 0 && /^[^@/]+$/.test(word.slice(0, at)) && /.\../.test(word.slice(at + 1))) { add(domainOf(word), word.replace(/^mailto:/i, '')); continue; }
      const name = alone ? /^([\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)(?::\d+)?(?:[/?#].*)?$/u.exec(word)?.[1] : undefined, [, last = '', ...more] = name?.toLowerCase().split('.') ?? [];
      if (name && (more.length || !FILES.has(last)) && hasRealEnding(name)) add(hostName(name));
    }
  }
  return out;
}
/** Words behind a link whose text shows one address while it goes to another. Empty when nothing is wrong. */
export function elsewhere(text: string, href: string): string {
  const shown = addressesIn(text), to = mailtoOf(href)?.to.filter((one) => one.includes('@'));
  if (!shown.length || /^tel:/i.test(href)) return '';
  if (to) {
    const emails = shown.flatMap((one) => one.email ?? []);
    const wrong = shown.some((one) => !to.some((email) => one.email ? sameEmail(one.email, email) : siteOf(one.host) === siteOf(domainOf(email)))) || (emails.length > 0 && to.some((email) => !emails.some((one) => sameEmail(one, email))));
    return wrong && to.length ? `writes to ${to.slice(0, 5).join(', ')}` : '';
  }
  const { hostname } = new URL(href), site = siteOf(withoutWww(hostname));
  return shown.some((one) => siteOf(withoutWww(one.host)) !== site) ? `goes to ${hostname}` : '';
}
