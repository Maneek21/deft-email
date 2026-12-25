/** Styles of a mail: only looks stay. Nothing in them can load, cover, move or run anything. */
import { strip } from './ends.ts';
import type { El } from './tree.ts';

/** Gives back the marker for a picture from outside, or null when it is not wanted. */
export type Picture = (address: string) => string | null;

const LOOKS = new Set(`background background-color background-image background-position background-position-x background-position-y background-repeat background-size background-clip background-origin
border border-top border-right border-bottom border-left border-color border-style border-width border-collapse border-spacing border-radius
border-top-color border-right-color border-bottom-color border-left-color border-top-style border-right-style border-bottom-style border-left-style border-top-width border-right-width border-bottom-width border-left-width
border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius box-shadow box-sizing caption-side clear color direction display empty-cells float
font font-family font-size font-style font-variant font-weight font-stretch height letter-spacing line-height list-style list-style-type list-style-position
margin margin-top margin-right margin-bottom margin-left max-height max-width min-height min-width object-fit object-position opacity outline outline-color outline-style outline-width overflow overflow-x overflow-y overflow-wrap
padding padding-top padding-right padding-bottom padding-left table-layout text-align text-align-last text-decoration text-decoration-color text-decoration-line text-decoration-style text-decoration-thickness text-indent text-overflow text-shadow text-transform text-underline-offset
unicode-bidi vertical-align visibility white-space width word-break word-spacing word-wrap hyphens align-items align-content align-self justify-content justify-items justify-self flex flex-basis flex-direction flex-flow flex-grow flex-shrink flex-wrap gap row-gap column-gap order
grid-template-columns grid-template-rows grid-column grid-row columns column-count column-width aspect-ratio`.split(/\s+/));
const FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'calc', 'min', 'max', 'clamp', 'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient', '-webkit-linear-gradient', 'repeat', 'minmax', 'url']);
const PICTURED = new Set(['background', 'background-image']);

/** Takes out comments, also one that never ends. */
function noComments(css: string): string {
  if (!css.includes('/*')) return css;
  let out = '', at = 0;
  for (;;) {
    const start = css.indexOf('/*', at);
    if (start === -1) return out + css.slice(at);
    out += `${css.slice(at, start)} `;
    const end = css.indexOf('*/', start + 2);
    if (end === -1) return out;
    at = end + 2;
  }
}

/** Splits at `mark`, but not inside quotes or brackets. */
function split(text: string, mark: string): string[] {
  if (!/["'(]/.test(text)) return text.split(mark);
  const out: string[] = [];
  let start = 0, depth = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const letter = text[i]!;
    if (letter === '\\') { i++; continue; }
    if (quote) { if (letter === quote) quote = ''; continue; }
    if (letter === '"' || letter === "'") quote = letter;
    else if (letter === '(') depth++;
    else if (letter === ')') depth = Math.max(0, depth - 1);
    else if (letter === mark && depth === 0) { out.push(text.slice(start, i)); start = i + 1; }
  }
  out.push(text.slice(start));
  return out;
}

export type Look = [name: string, value: string];

/** The declarations of one `style`, checked one by one. */
export function cleanLooks(css: string, picture: Picture): Look[] {
  const out: Look[] = [];
  for (const piece of split(noComments(css), ';')) {
    const colon = piece.indexOf(':');
    if (colon < 1 || out.length >= 200) continue;
    const name = piece.slice(0, colon).trim().toLowerCase();
    if (!LOOKS.has(name)) continue;
    const value = cleanValue(name, piece.slice(colon + 1).replace(/\s+/g, ' ').trim(), picture);
    if (value !== null) out.push([name, value]);
  }
  return out;
}

function cleanValue(name: string, raw: string, picture: Picture): string | null {
  let value = raw;
  if (value === '' || value.length > 4000) return null;
  // Letters written as numbers can hide a word from every check below. Honest mail does not need them.
  if (/[\\<>{}@\u0000-\u001f\u007f]/.test(value)) return null;
  if ((value.match(/\(/g)?.length ?? 0) !== (value.match(/\)/g)?.length ?? 0)) return null;
  if (value.includes('(')) {
    if (/url\s*\(/i.test(value)) {
      if (!PICTURED.has(name)) return null;
      let fine = true;
      const made = new Set<string>();
      value = value.replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^()"']*))\s*\)/gi, (_all, a?: string, b?: string, c?: string) => {
        const marker = picture((a ?? b ?? c ?? '').trim());
        if (marker === null) { fine = false; return ''; }
        const safe = `url(${marker.replace(/[()'"\\\s]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`)})`;
        made.add(safe);
        return safe;
      });
      if ((value.match(/url\s*\(/gi)?.length ?? 0) !== (value.match(/url\([^()\s]*\)/g) ?? []).filter((one) => made.has(one)).length) return null;
      if (!fine) { value = strip(value.replace(/\s+/g, ' '), ','); if (value === '' || name === 'background-image') return null; }
    }
    for (const found of value.matchAll(/(?<![\w-])([\w-]*)\s*\(/g)) if (!FUNCTIONS.has(found[1]!.toLowerCase())) return null;
  }
  const quotes = value.match(/["']/g);
  if (quotes && (quotes.filter((one) => one === '"').length % 2 || quotes.filter((one) => one === "'").length % 2)) return null;
  // Sizes that depend on the height of the window would make the frame grow without end. Giant ones only hide things.
  if (/\d(?:\.\d+)?(?:[sld]?v(?:h|min|max|b))\b/i.test(value) || /(?<!\d)\d{5,}(?:\.\d+)?(?:px|pt|em|rem|ex|ch|in|cm|mm|pc|%)/i.test(value)) return null;
  if (name.startsWith('margin') && /(^|\s)-\s*[\d.]/.test(value)) return null;
  if (name === 'color' && /^(windowtext|inherit|initial|unset)(\s*!\s*important)?$/i.test(value)) return null;
  if (name === 'unicode-bidi' && /override/i.test(value)) return null;
  if (name === 'display' && !/^(none|block|inline|inline-block|table|table-[a-z-]+|inline-table|flex|inline-flex|grid|inline-grid|list-item|contents|flow-root)(\s*!\s*important)?$/i.test(value)) return null;
  return value;
}

export const looksText = (looks: Look[]): string => looks.map(([name, value]) => `${name}:${value}`).join(';');

/** True when the person would not see it. Such text is not read out, not searched and not in the short line of a list. */
export function isHidden(looks: Look[]): boolean {
  let still = false;
  for (const [name, raw] of looks) {
    const value = raw.toLowerCase().replace(/\s*!\s*important$/, '');
    if (name === 'display' && value === 'none') return true;
    if (name === 'visibility' && (value === 'hidden' || value === 'collapse')) return true;
    if (name === 'opacity' && Number(value) === 0) return true;
    if (name === 'font-size' && /^0(\.0+)?([a-z%]*)$/.test(value)) return true;
    if ((name === 'max-height' || name === 'height') && /^0(px|pt|em)?$/.test(value)) still = true;
    if (name === 'overflow' && value === 'hidden' && looks.some(([other, size]) => (other === 'max-height' || other === 'height') && /^0(px|pt|em)?(\s*!\s*important)?$/i.test(size))) return true;
  }
  return still && looks.some(([name]) => name === 'overflow');
}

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

/** The classes and ids that a sheet hides outright: `.pre`, `span.pre`, `#pre`. Rules for special windows do not count. */
export function hiddenNames(css: string): Set<string> {
  const out = new Set<string>();
  if (!/none|hidden|collapse|opacity|font-size/i.test(css)) return out;
  for (const rule of cleanSheet(css, () => null).replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\}/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!isHidden(cleanLooks(rule[2]!, () => null))) continue;
    for (const one of rule[1]!.split(',')) { const name = /^\s*\w*([.#][\w-]+)\s*$/.exec(one)?.[1]; if (name) out.add(name); }
  }
  return out;
}

/** A whole `<style>`: plain rules and `@media` by size. Fonts, imports, movement and everything unknown are left out. */
export function cleanSheet(css: string, picture: Picture, nested = false): string {
  const text = noComments(css).replace(/<!--|-->/g, ' ');
  let out = '', at = 0;
  while (at < text.length) {
    const open = next(text, at, '{;');
    if (open === -1) break;
    if (text[open] === ';') { at = open + 1; continue; }
    const head = text.slice(at, open).replace(/\s+/g, ' ').trim();
    const close = closingBrace(text, open);
    const inside = text.slice(open + 1, close);
    at = close + 1;
    if (head.startsWith('@')) {
      // A question about the height of the window has no good answer: the frame grows with its mail, and the two would push each other for ever.
      const media = /^@media\s+([\w\s():,.<>=/-]{1,500})$/i.exec(head)?.[1]!.split(',').map((one) => one.trim()).filter((one) => one && !/prefers-|<|orientation|aspect-ratio|(?<!device-)\bheight|block-size|\d[sld]?v(?:h|b|min|max)\b/i.test(one)).join(', ');
      if (!media || nested) continue;
      const rules = cleanSheet(inside, picture, true);
      if (rules) out += `@media ${media}{${rules}}`;
      continue;
    }
    if (inside.includes('{')) continue;
    const who = split(head, ',').map((one) => one.trim()).filter((one) => one.length > 0 && one.length < 500 && /^[\w\s.#>+~*:()[\]="'^$|-]+$/u.test(one) && !/["'][^"']*$/.test(one.replace(/(["'])[^"']*\1/g, '')));
    if (!who.length) continue;
    const looks = cleanLooks(inside, picture);
    if (looks.length) out += `${who.join(',')}{${looksText(looks)}}`;
  }
  // `<` would end the element it stands in. Nothing above lets one through; this makes sure.
  return out.includes('<') ? '' : out;
}

function next(text: string, from: number, marks: string): number {
  let quote = '';
  for (let i = from; i < text.length; i++) {
    const letter = text[i]!;
    if (letter === '\\') i++;
    else if (quote) { if (letter === quote || letter === '\n') quote = ''; }
    else if (letter === '"' || letter === "'") quote = letter;
    else if (marks.includes(letter)) return i;
  }
  return -1;
}
function closingBrace(text: string, open: number): number {
  let depth = 1, at = open;
  while (depth > 0) {
    at = next(text, at + 1, '{}');
    if (at === -1) return text.length;
    depth += text[at] === '{' ? 1 : -1;
  }
  return at;
}
