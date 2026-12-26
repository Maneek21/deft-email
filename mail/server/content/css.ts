/** Styles of a mail: only looks stay. Nothing in them can load, cover, move or run anything. */
import { strip } from './ends.ts';
import type { El } from './tree.ts';
import { colourOf, worth } from './worth.ts';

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

// ── What a person does not see ──────────────────────────────────
/** One thing a style says about being seen. `must`: it says `!important`. */
type Says = { name: string; value: string; must: boolean };
/** The looks that decide it, for the list, the search and a quote. Two of them are another name for one, or hold it. */
const SEEING = new Map([['font', 'font-size'], ['overflow-y', 'overflow'], ...['display', 'visibility', 'opacity', 'font-size', 'height', 'max-height', 'overflow'].map((name) => [name, name] as const)]);

function measure(value: string): { number: number; unit: string } | null {
  const [, digits = '', unit = ''] = /^\+?([\d.]+(?:e[+-]?\d+)?)([a-z]*|%)$/.exec(value) ?? [], number = Number(digits || NaN);
  return Number.isNaN(number) ? null : { number, unit };
}
const isNothing = (value: string | undefined): boolean => value !== undefined && measure(value)?.number === 0;
/** `same`: as large as the words around it, or a part of that, and a part of nothing is nothing. Null: no browser takes it for a size. */
function sizeOf(value: string): 'none' | 'some' | 'same' | null {
  if (/^(smaller|larger|inherit|unset|revert|revert-layer|math)$/.test(value)) return 'same';
  if (/^((x{1,2}-)?(small|large)|xxx-large|medium|initial)$/.test(value)) return 'some';
  if (/^(calc|min|max|clamp)\(/.test(value)) return !/[1-9]/.test(value) ? 'none' : /\d(px|pt|pc|cm|mm|in|q|rem|vw|vi)\b/.test(value) ? 'some' : 'same';
  const size = measure(value);
  if (!size) return null;
  return size.number === 0 ? 'none' : /^(em|%|ex|ch|cap|ic|lh)$/.test(size.unit) ? 'same' : /^(px|pt|pc|cm|mm|in|q|rem|rex|rch|ric|rcap|rlh|[sld]?v[wi])$/.test(size.unit) ? 'some' : null;
}
/** The size in `font: bold 12px/1.5 Arial`. Null when there is none in it. */
function sizeInFont(value: string): string | null {
  if (/^(inherit|initial|unset|revert|revert-layer)$/.test(value)) return value;
  if (/^(caption|icon|menu|message-box|small-caption|status-bar)$/.test(value)) return 'medium';
  const pieces = value.replace(/ ?\/ ?/g, '/').split(' ').map((piece) => piece.split('/', 1)[0]!), at = pieces.findIndex((piece) => sizeOf(piece) !== null);
  // Without the name of a letter behind it, it counts for nothing.
  return at === -1 || at === pieces.length - 1 ? null : pieces[at]!;
}

const NOTHING: Says[] = [];
type Reader = (css: string) => Says[];
/** What one declaration says about looks, in the names that are looked at. */
type Forms = (look: string, value: string) => [name: string, value: string][];
/** Reads out of the declarations of one style what they say about these looks. `any`: without one of these words there is nothing to read. `picture`: what becomes of the address of a picture. What a browser takes for no value counts for nothing, so the one before it stays. */
function readerOf(forms: Forms, any: RegExp, picture: Picture): Reader {
  const said = new Map<string, Says[]>();
  return (css) => {
    if (!any.test(css)) return NOTHING;
    let out = said.get(css);
    if (out) return out;
    out = [];
    for (const [look, raw] of cleanLooks(css, picture)) {
      const whole = raw.toLowerCase(), must = /!\s*important$/.test(whole), plain = must ? whole.slice(0, whole.lastIndexOf('!')).trim() : whole;
      for (const [name, value] of forms(look, plain)) if (name === 'font-size' ? sizeOf(value) !== null : VALUES[name]?.test(value) ?? true) out.push({ name, value, must });
    }
    if (said.size > 2000) said.clear();
    said.set(css, out);
    return out;
  };
}
const AS_ALWAYS = 'inherit|initial|unset|revert|revert-layer', ALWAYS = new RegExp(`^(${AS_ALWAYS})$`), OVERFLOW = new RegExp(`^(visible|hidden|clip|scroll|auto|overlay|${AS_ALWAYS})( (visible|hidden|clip|scroll|auto|overlay))?$`);
/** Of these a browser knows only some words. */
const VALUES: Record<string, RegExp> = { visibility: new RegExp(`^(visible|hidden|collapse|${AS_ALWAYS})$`), overflow: OVERFLOW, 'overflow-x': OVERFLOW, 'overflow-y': OVERFLOW, opacity: new RegExp(`^([+-]?[\\d.]+(e[+-]?\\d+)?%?|(calc|min|max|clamp)\\(.*\\)|${AS_ALWAYS})$`), direction: new RegExp(`^(ltr|rtl|${AS_ALWAYS})$`),
  'white-space': new RegExp(`^((normal|pre|pre-wrap|pre-line|break-spaces|wrap|nowrap|collapse|preserve|preserve-breaks|preserve-spaces)( (wrap|nowrap|collapse|preserve|preserve-breaks|preserve-spaces|break-spaces))?|${AS_ALWAYS})$`), 'flex-direction': new RegExp(`^((row|column)(-reverse)?|${AS_ALWAYS})$`), 'flex-wrap': new RegExp(`^(nowrap|wrap|wrap-reverse|${AS_ALWAYS})$`),
  float: new RegExp(`^(left|right|none|inline-start|inline-end|${AS_ALWAYS})$`), 'flex-basis': /^(?!((calc|min|max|clamp)?\(|[-+*/).,\s\d]|e[+-]?\d)+$|-(?!0*\.?0*(e[+-]?\d+)?([a-z]+|%)$))|^[+-]?(0+\.?0*|\.0+)(e[+-]?\d+)?$/, 'box-sizing': new RegExp(`^(content-box|border-box|${AS_ALWAYS})$`), 'table-layout': new RegExp(`^(auto|fixed|${AS_ALWAYS})$`) };
/** What the declarations of one style say about being seen. */
const seeing = readerOf((look, value) => { const name = SEEING.get(look), is = look === 'font' ? sizeInFont(value) : value; return name && is !== null ? [[name, is]] : []; }, /display|visibility|opacity|font|height|overflow/i, () => null);

/** The parts of a value: what stands between its spaces, and brackets with all that is in them. */
export const partsOf = (value: string): string[] => value.match(/(?:[^\s()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+/g) ?? [];
const SIDES = ['top', 'right', 'bottom', 'left'] as const, GRADIENT = /[a-z-]*gradient\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, LENGTH = /^[+-]?[\d.]+(e[+-]?\d+)?([a-z]+|%)?$|^(calc|min|max|clamp)\(/, STYLE = /^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset|auto)$/, THICK = /^(thin|medium|thick)$/;
/** Colours that a computer or a page gives, by their names. What stands in brackets may be one that is not known here. */
const GIVEN = /^(currentcolor|(accent|button|canvas|field|gray|highlight|link|mark|visited|active|selecteditem|caption|info|menu|window|inactive|threed|three|scrollbar|background|appworkspace)[a-z]*|-webkit-(link|activelink|text|focus-ring-color)|[a-z-]+\(.*\))$/, isColour = (one: string): boolean => GIVEN.test(one) || colourOf(one) !== null;
/** A number without a unit, or null. */
const numberIn = (one: string): number | null => worth(one, (number, unit) => (unit === '' ? number : null));
/** One, two, three or four values for the four sides. Any other number is no value. */
const four = (all: string[], name: (side: string) => string): [string, string][] => (all.length < 1 || all.length > 4 ? [] : SIDES.map((side, i): [string, string] => [name(side), all[i] ?? all[i - 2] ?? all[0]!]));
/** `1px solid red`, taken apart. What is left out is as in the beginning. Null: it is no value, so the one before it stays. */
function lineOf(value: string): { width: string; style: string; colour: string } | null {
  const all = partsOf(value), style = all.find((one) => STYLE.test(one)), width = all.find((one) => LENGTH.test(one) || THICK.test(one)), rest = all.filter((one) => one !== style && one !== width);
  if (!all.length || rest.length > 1 || (!ALWAYS.test(value) && rest.length === 1 && !isColour(rest[0]!)) || all.length !== rest.length + Number(style !== undefined) + Number(width !== undefined)) return null;
  return ALWAYS.test(value) ? { width: value, style: value, colour: value } : { width: width ?? 'medium', style: style ?? 'none', colour: rest[0] ?? 'currentcolor' };
}
/** `#fff linear-gradient(…) no-repeat 0 0 / 10px`, taken apart. Several grounds that lie on each other are read as one: what is said of one of them counts for all. */
function groundIn(value: string): [string, string][] {
  if (ALWAYS.test(value)) return ['color', 'image', 'size', 'repeat', 'position', 'clip'].map((one) => [`background-${one}`, value]);
  const pictures = value.match(new RegExp(`${GRADIENT.source}|url\\([^()]*\\)`, 'g')) ?? [], rest = partsOf(value.replace(GRADIENT, ' ').replace(/url\([^()]*\)/g, ' ').replace(/[,/]/g, ' $& ')), sizes: string[] = [], places: string[] = [], colours: string[] = [], repeats: string[] = [], boxes: string[] = [];
  let behind = false;
  for (const one of rest) {
    if (one === '/' || one === ',') behind = one === '/';
    else if (/^(no-repeat|repeat|repeat-x|repeat-y|space|round)$/.test(one)) repeats.push(one);
    else if (/^((border|padding|content)-box|text)$/.test(one)) boxes.push(one);
    else if (/^(scroll|fixed|local|none)$/.test(one)) continue;
    else if (LENGTH.test(one) || /^(top|bottom|left|right|center|cover|contain|auto)$/.test(one)) (behind ? sizes : places).push(one);
    else colours.push(one);
  }
  // Two colours are no value, so the one before it stays.
  if (colours.length > 1) return [];
  return [['background-color', colours[0] ?? 'transparent'], ['background-image', pictures.join(' ') || 'none'], ['background-size', sizes.join(' ') || 'auto'], ['background-repeat', repeats.join(' ') || 'repeat'], ['background-position', places.join(' ') || '0 0'], ['background-clip', boxes.includes('text') ? 'text' : 'border-box']];
}
/**
 * What a declaration sets, in long forms alone. So a short form counts in the place where it stands: it takes back what the long forms before it said, also where it does not name it, and those behind it change it once more, as in a browser.
 */
function longForms(look: string, value: string): [string, string][] {
  const same = (...names: string[]) => names.map((name): [string, string] => [name, value]), parts = partsOf(value), edge = /^border(?:-(top|right|bottom|left))?$/.exec(look);
  if (edge) { const line = lineOf(value); if (!line) return []; const { width, style } = line; return SIDES.filter((side) => !edge[1] || side === edge[1]).flatMap((side): [string, string][] => [[`border-${side}-width`, width], [`border-${side}-style`, style]]); }
  switch (look) {
    case 'padding': case 'margin': return four(parts, (side) => `${look}-${side}`);
    case 'border-width': case 'border-style': return four(parts, (side) => `border-${side}-${look.slice(7)}`);
    case 'overflow': return OVERFLOW.test(value) ? [['overflow-x', parts[0]!], ['overflow-y', parts[1] ?? parts[0]!]] : [];
    case 'font': { const size = sizeInFont(value); return size === null ? [] : ALWAYS.test(value) ? same('font-size', 'line-height', 'font-family') : [['font-size', size], ['line-height', /\/ ?([^\s/]+)/.exec(value.replace(/\([^()]*\)/g, (all) => all.replace(/[\s/]/g, '')))?.[1] ?? 'normal']]; }
    case 'background': return groundIn(value);
    case 'flex-flow': { const [way, other] = parts.filter((one) => /^(row|column)(-reverse)?$/.test(one)), [wraps, more] = parts.filter((one) => /^(nowrap|wrap|wrap-reverse)$/.test(one)); return ALWAYS.test(value) ? same('flex-direction', 'flex-wrap') : other || more || !parts.length || parts.length !== Number(!!way) + Number(!!wraps) ? [] : [['flex-direction', way ?? 'row'], ['flex-wrap', wraps ?? 'nowrap']]; }
    case 'gap': return parts.length > 2 ? [] : [['row-gap', parts[0] ?? value], ['column-gap', parts[1] ?? parts[0] ?? value]];
    case 'columns': return [['column-width', value], ['column-count', value]];
    // Up to two numbers and a length. Only a nought needs no unit, and only behind two others.
    case 'flex': {
      if (ALWAYS.test(value)) return same('flex-basis', 'flex-grow', 'flex-shrink');
      if (value === 'none') return [['flex-basis', 'auto'], ['flex-grow', '0'], ['flex-shrink', '0']];
      const numbers = parts.filter((one) => !/^-(?!0*\.?0*(e[+-]?\d+)?$)/.test(one) && numberIn(one) !== null), [grow = '1', shrink = '1', nought] = numbers, [basis = nought === undefined ? '0%' : '0px', more] = parts.filter((one) => !numbers.includes(one));
      return more || !parts.length || parts.length > 3 || (nought !== undefined && numberIn(nought) !== 0) || !((LENGTH.test(basis) && VALUES['flex-basis']!.test(basis)) || /^(auto|content|(min|max|fit)-content)$/.test(basis)) ? [] : [['flex-basis', basis], ['flex-grow', String(Math.max(0, numberIn(grow)!))], ['flex-shrink', String(Math.max(0, numberIn(shrink)!))]];
    }
    case 'outline': { const line = lineOf(value); if (!line) return []; const { width, style, colour } = line; return [['outline-width', width], ['outline-style', style], ['outline-color', colour]]; }
    case 'text-decoration': return ALWAYS.test(value) ? same('text-decoration-line', 'text-decoration-thickness') : !parts.length || !parts.every((one) => /^(none|underline|overline|line-through|blink|solid|double|dotted|dashed|wavy|auto|from-font)$/.test(one) || LENGTH.test(one) || isColour(one)) ? [] : [['text-decoration-line', parts.filter((one) => /^(none|underline|overline|line-through)$/.test(one)).join(' ') || 'none'], ['text-decoration-thickness', parts.find((one) => LENGTH.test(one)) ?? 'auto']];
    default: return READ.has(look) ? same(look) : [];
  }
}
/** The looks that can keep somebody from reading: no sight, no size, the colour and what lies under it, no room, another place, and something that lies over it. */
const READ = new Set(`display visibility opacity font-size font-family color background-color background-image background-size background-repeat background-position background-position-x background-position-y background-clip text-shadow box-shadow outline-width outline-style outline-color
text-decoration-line text-decoration-thickness text-indent letter-spacing word-spacing line-height vertical-align white-space direction text-align width max-width min-width height max-height min-height aspect-ratio box-sizing overflow-x overflow-y table-layout
padding-top padding-right padding-bottom padding-left margin-top margin-right margin-bottom margin-left border-top-width border-right-width border-bottom-width border-left-width border-top-style border-right-style border-bottom-style border-left-style border-spacing
float clear justify-content justify-items justify-self align-items align-content align-self flex-basis flex-grow flex-shrink flex-direction flex-wrap row-gap column-gap grid-template-rows grid-template-columns column-count column-width`.split(/\s+/));
/** The same as `seeing`, and everything else that can keep somebody from reading. For `unseen.ts`. */
const reading = readerOf(longForms, /./s, () => 'picture');

/** How strong a style is that stands on the element itself, and what `!important` adds. The rules of a sheet are weaker: names count more than tags, and the later one more than the one before. */
const OWN = 1e12, MUST = 1e13;
/** `div#x > p.a`, taken apart: one step for each element. `last` stands on the element that the rule is for. */
type Step = { first: boolean; child: boolean; tag: string; names: string[]; last: { says: Says[]; rank: number } | null };
/** The rules of a sheet that say something about being seen (`read`), found by a name or a tag of each step. Rules for special windows count only for the questions in `yes` (see `windowsOf`), and selectors with more in them than tags, names, spaces and `>` never do. */
function stepsOf(css: string, yes?: Set<string>, read: Reader = seeing): { steps: Step[]; byKey: Map<string, number[]> } {
  const steps: Step[] = [], byKey = new Map<string, number[]>();
  if (!css) return { steps, byKey };
  let order = 0;
  for (const [head, inside] of rulesFor(css, yes)) {
    if (head.startsWith('@') || inside.includes('{')) continue;
    const says = read(inside);
    if (!says.length) continue;
    order++;
    for (const selector of head.split(',')) {
      const chain = chainOf(selector);
      if (!chain) continue;
      const rank = chain.reduce((sum, one) => sum + (one.tag ? 1 : 0) + one.names.reduce((all, name) => all + (name.startsWith('#') ? 10_000 : 100), 0), 0) * 1e6 + order;
      chain.forEach((one, i) => {
        const key = one.names.find((name) => name.startsWith('#')) ?? one.names[0] ?? one.tag, known = byKey.get(key);
        if (known) known.push(steps.length); else byKey.set(key, [steps.length]);
        steps.push({ ...one, first: i === 0, last: i === chain.length - 1 ? { says, rank: Math.min(rank, OWN - 1) } : null });
      });
    }
  }
  return { steps, byKey };
}
/** The rules of a sheet, and in their place those that stand behind one of the questions in `yes`. */
function* rulesFor(css: string, yes?: Set<string>): Generator<[head: string, inside: string]> { for (const rule of rulesIn(css)) if (yes?.has(rule[0])) yield* rulesFor(rule[1], yes); else yield rule; }
function chainOf(selector: string): Pick<Step, 'child' | 'tag' | 'names'>[] | null {
  if (selector.length > 500) return null;
  const out: Pick<Step, 'child' | 'tag' | 'names'>[] = [];
  for (const piece of selector.trim().replace(/ ?> ?/g, ' >').split(' ')) {
    const [all, child, tag = '', names = ''] = /^(>?)([a-z][a-z0-9]*)?((?:[.#][\w-]+)*)$/i.exec(piece) ?? [];
    if (all === undefined || !(tag || names) || (child && !out.length)) return null;
    out.push({ child: child !== '', tag: tag.toLowerCase(), names: names.match(/[.#][^.#]+/g) ?? [] });
  }
  // What is read here begins with the body.
  if (out.length > 1 && out[0]!.tag === 'html' && !out[0]!.names.length) out.shift();
  return out;
}

/**
 * Marks every element of a page with what a person sees of it: `gone`, `quiet`, `blind` and `display` (see tree.ts). It is the one place that decides it, and it is done before anything is taken out of the page, because what hides words can stand far above them.
 * - `display: none`, `opacity: 0`, no height with hidden overflow and the attribute `hidden` hide everything below. `mso-hide` does not count: only Outlook knows it, and everybody else sees what stands there.
 * - No size and `visibility: hidden` go down to the children, and end where a child has a size or `visible` of its own.
 * True when the time was over. What was not looked at then is not in the page any more.
 */
export const markSeen = (root: El, css = '', until = Infinity): boolean => walk(root, css, until, (el, is, shows) => { el.gone = is.gone; el.quiet = is.tiny || is.blind; el.blind = is.blind; el.display = is.display; el.shows = shows; });

const WIDTH = /\((min|max)-(device-)?width ?: ?([\d.]+)(px|r?em)\)/gi;
/** What one `@media …` is meant for: windows and screens from so wide to so wide. `more`: it asks for something else too. */
type Meant = { window: [number, number]; screen: [number, number]; more: boolean };
const meantFor = (head: string): Meant[] => head.slice(6).split(',').flatMap((one) => {
  const out: Meant = { window: [0, Infinity], screen: [0, Infinity], more: false };
  const rest = one.replace(WIDTH, (_all, end: string, device: string | undefined, number: string, unit: string) => {
    const at = device ? out.screen : out.window, edge = Number(number) * (unit.toLowerCase() === 'px' ? 1 : 16);
    if (/min/i.test(end)) at[0] = Math.max(at[0], Math.ceil(edge)); else at[1] = Math.min(at[1], Math.floor(edge));
    return '';
  }).replace(/\b(only|screen|all|and)\b|\s/gi, '');
  return /^print/i.test(rest) ? [] : [{ ...out, more: rest !== '' }];
});
/** Whether it is meant for a window so wide on a screen so wide. `more`: what else it asks for is so. */
const isFor = (meant: Meant[], width: number, screen: number, more: boolean): boolean => meant.some((one) => width >= one.window[0] && width <= one.window[1] && screen >= one.screen[0] && screen <= one.screen[1] && (more || !one.more));
/**
 * The windows in which people mostly read: a phone, beside the list, and a wide one. For each the `@media …` of the sheet that are meant for it, out of those that say anything about what `reading` looks at. Windows with the same rules stand together with all of their widths (`wides`):
 * the rules are asked once for them, and what is a part of the window, or as wide as it, is worked out for each.
 * What a question asks for besides a width nobody knows here, so there it is once so and once not.
 */
export function usualWindows(css: string): { wides: number[]; rules: Set<string> }[] {
  const heads = new Map<string, Meant[]>(), out = new Map<string, { wides: number[]; rules: Set<string> }>();
  for (const [head, inside] of rulesIn(css)) if (/^@media\b/i.test(head) && !heads.has(head) && [...rulesIn(inside)].some(([, looks]) => reading(looks).length)) heads.set(head, meantFor(head));
  for (const [wide, screen] of [[1200, 2560], [700, 1440], [390, 390]] as const) for (const more of [false, true]) {
    const some = [...heads].filter(([, meant]) => isFor(meant, wide, screen, more)).map(([head]) => head), key = some.join('\n'), there = out.get(key);
    if (!there) out.set(key, { wides: [wide], rules: new Set(some) }); else if (!there.wides.includes(wide)) there.wides.push(wide);
  }
  return [...out.values()];
}
/** The windows in which a sheet says different things about being seen: of each one the `@media …` that are meant for it. Two that are never true together are in no window together. More than these nobody has a use for. */
export function windowsOf(css: string): Set<string>[] {
  const says = [...rulesIn(css)].flatMap(([head, inside]) => /^@media\b/i.test(head) && [...rulesIn(inside)].some(([, looks]) => seeing(looks).length) ? [head] : []);
  const heads = [...new Set(says)].map((head) => ({ head, meant: meantFor(head) })).filter(({ meant }) => meant.length).slice(0, 50), out = new Map<string, Set<string>>();
  // A phone, and a wide window on a wide screen. Then every width at which the sheet says something else: a window as wide as each screen, and the narrower ones on it.
  const widths = (most: number, first: number[], which: 'window' | 'screen') => [...new Set([...first, ...heads.flatMap(({ meant }) => meant.flatMap(({ [which]: [min, max] }) => [...min > 0 ? [min, min - 1] : [], ...max < Infinity ? [max, max + 1] : []]))])].slice(0, most);
  const windows = widths(40, [390, 1200], 'window'), screens = widths(20, [Math.max(2560, ...windows), 390], 'screen');
  for (const [width, screen] of [[390, 390], [1200, 2560], ...screens.flatMap((screen) => [...windows.filter((width) => width < screen), screen].map((width) => [width, screen]))] as [number, number][]) for (const more of [false, true]) {
    if (out.size === 12) return [...out.values()];
    const some = heads.filter(({ meant }) => isFor(meant, width, screen, more)).map(({ head }) => head);
    out.set(some.join('\n'), new Set(some));
  }
  return [...out.values()];
}
/** The page as we show it. Some elements are others there, and its body is an element in a body of ours (`shared/message-page.ts`), so not every rule of the sheet still fits. */
type Ours = { /** What an element is there. Null: it is taken off, and what is in it stays. */ tag: (el: El) => string | null; /** The window it stands in: one of `windowsOf`. */ window: Set<string>; around?: (what: Around, say: Say) => void };
/** What is seen of one element of it: see `El`. */
export type Here = Pick<El, 'gone' | 'quiet' | 'display'>;
/** What a person sees of the page as we show it. Nothing in `root` is changed. */
export function seenHere(root: El, css: string, until: number, ours: Ours): Map<El, Here> {
  const out = new Map<El, Here>();
  walk(root, css, until, (el, is) => { out.set(el, { gone: is.gone, quiet: is.tiny || is.blind, display: is.display }); }, ours);
  return out;
}

/** What the strongest rule says about one look of an element. `must`: only when it says `!important`. */
export type Say = (name: string, must?: boolean) => string | undefined;
/** What the page around a mail is made of, from the outside. A rule of the mail can be meant for each of them, and what it says goes down to the words like anything else. */
export type Around = 'html' | 'body' | '#mail';
/**
 * What counts for each element of a cleaned page out of everything that its style and the sheet say, a parent before its children: also its colours, its room and its place. It stands in the page as we show it (`shared/message-page.ts`), in a window
 * for which the `@media …` in `rules` are meant (`usualWindows`). `around` hears before all of them what the sheet says about the page itself. `blind`: its words have no sight. Nothing in `root` is changed.
 */
export function readLooks(root: El, css: string, until: number, rules: Set<string>, tell: (el: El, say: Say, blind: boolean) => void, around: (what: Around, say: Say) => void): void {
  walk(root, css, until, (el, is) => tell(el, is.look, is.blind), { tag: (el) => (el === root ? null : el.tag), window: rules, around }, reading);
}
/** The rules of the sheet that nobody can read here, because their selectors have more in them than tags and names, and what each says. Those that count only while somebody points at something are none of them. */
export function unreadRules(css: string, rules: Set<string>): Say[] {
  return [...rulesFor(css, rules)].flatMap(([head, inside]) => {
    if (head.startsWith('@') || inside.includes('{') || head.split(',').every((selector) => chainOf(selector) || (/:(hover|active|visited|focus[\w-]*)\b/i.test(selector) && !/:(not|is|where|has)\(/i.test(selector)))) return [];
    const says = new Map(reading(inside).map((one) => [one.name, one]));
    return says.size ? [(name, must) => { const one = says.get(name); return !must || one?.must ? one?.value : undefined; }] : [];
  });
}

/** Goes through a page and tells of each element what is seen of it. `shows`: the looks out of the sheet without which it would not be seen. */
function walk(root: El, css: string, until: number, tell: (el: El, is: Seen, shows: string) => void, ours?: Ours, read: Reader = seeing): boolean {
  const { steps, byKey } = stepsOf(css, ours?.window, read), above = new Uint32Array(steps.length), none = new Set<number>();
  let work = 0, over = false;
  const late = () => { if ((++work & 4095) === 0 && Date.now() > until) over = true; return over; };
  /** The steps that end at this element. `parent`: those that end at the one it stands in. */
  const stepsAt = (tag: string, names: string[], parent: Set<number>): Set<number> => {
    if (!steps.length) return none;
    const out = new Set<number>();
    for (const key of [tag, ...names]) for (const i of byKey.get(key) ?? []) {
      if (late()) return out;
      const one = steps[i]!;
      if ((one.tag === '' || one.tag === tag) && one.names.every((name) => names.includes(name)) && (one.first || (one.child ? parent.has(i - 1) : above[i - 1]! > 0))) out.add(i);
    }
    return out;
  };
  const visit = (el: El, parent: Set<number>, tiny: boolean, blind: boolean): void => {
    const tag = ours ? ours.tag(el) : el.tag;
    if (tag === null) {
      tell(el, { gone: false, tiny, blind, display: 'inline', sheet: '', look: silent }, '');
      for (const kid of el.kids) { if (late()) return; if (typeof kid !== 'string') visit(kid, parent, tiny, blind); }
      return;
    }
    const id = el.attrs.id, names = [...el.attrs.class ? el.classes().filter(Boolean).map((name) => `.${name}`) : [], ...id ? [`#${id}`] : []];
    // What a rule for the body shows is written on the element that we make of it (`Cleaner`).
    const style = ours && el.tag === 'body' && el.shows ? `${el.attrs.style ?? ''};${el.shows}` : el.attrs.style;
    const at = stepsAt(tag, names, parent), own = style ? read(style) : NOTHING;
    const rules = (some: number[]) => some.flatMap((i) => steps[i]!.last ?? []);
    let sheet = at.size ? rules([...at]) : [];
    let is: Seen = own.length || sheet.length || el.attrs.hidden !== undefined || el.tag === 'font' ? judge(el, own, sheet, tiny, blind) : { gone: false, tiny, blind, display: undefined, sheet: '', look: silent };
    // A rule for `body` hides nothing in the page we show, so it hides nothing here.
    if (!ours && el === root && sheet.length && (is.gone || is.tiny || is.blind)) { sheet = rules([...at].filter((i) => steps[i]!.tag !== 'body')); is = judge(el, own, sheet, tiny, blind); }
    let shows = '';
    // The sheet shows what the style alone would hide: it, or only things in it. Without the sheet the element has to say it itself.
    if (sheet.length && !is.gone) { const alone = byStyle(el, tiny, blind); if (alone.gone || (alone.tiny && !is.tiny) || (alone.blind && !is.blind)) shows = is.sheet; }
    tell(el, is, shows);
    if (!el.kids.length) return;
    for (const i of at) above[i]!++;
    // A browser puts a `tbody` around rows that have none.
    const table = tag === 'table' && steps.length > 0, body = table ? stepsAt('tbody', [], at) : none;
    for (const [i, kid] of el.kids.entries()) {
      if (late()) { if (!ours) el.kids.length = i; break; }
      if (typeof kid === 'string') continue;
      const row = kid.tag === 'tr' && (ours ? table : body.size > 0);
      if (row) for (const one of body) above[one]!++;
      visit(kid, !row ? at : ours ? body : new Set([...at, ...body]), is.tiny, is.blind);
      if (row) for (const one of body) above[one]!--;
    }
    for (const i of at) above[i]!--;
  };
  let start = none;
  if (ours) for (const what of ['html', 'body', '#mail'] as const) {
    // A selector that goes on from `html` begins with the body here (`chainOf`), so this one stands above nothing.
    const at = stepsAt(what === '#mail' ? 'div' : what, what === '#mail' ? ['#mail'] : [], start), its = [...at].flatMap((i) => steps[i]!.last ?? []);
    if (its.length) ours.around?.(what, judge(root, NOTHING, its, false, false).look);
    if (what === 'html') continue;
    start = at;
    for (const i of start) above[i]!++;
  }
  visit(root, start, false, false);
  return over;
}
/** What an element shows by its own style alone, without any sheet. `tiny` and `blind`: how it is around it. */
export const byStyle = (el: El, tiny = false, blind = false): Seen => judge(el, el.attrs.style ? seeing(el.attrs.style) : NOTHING, [], tiny, blind);
/** Does the style of this picture hide it? What a sheet hides is not hidden here, because on another screen it may show it. */
export function hidesItself(el: El): boolean { const is = byStyle(el); return is.gone || is.blind; }
type Seen = { gone: boolean; tiny: boolean; blind: boolean; display: string | undefined; /** What the sheet decided, as a style. */ sheet: string; /** What counts of one look. */ look: Say };
const silent = () => undefined;
/** Of everything that is said about one element the strongest counts, as in a browser. `tiny` and `blind`: how it is around it. */
function judge(el: El, own: Says[], sheet: { says: Says[]; rank: number }[], tiny: boolean, blind: boolean): Seen {
  const wins = new Map<string, { value: string; weight: number }>();
  for (const { says, rank } of [...sheet, { says: own, rank: OWN }]) for (const { name, value, must } of says) {
    const weight = rank + (must ? MUST : 0);
    if (weight >= (wins.get(name)?.weight ?? 0)) wins.set(name, { value, weight });
  }
  const is: Say = (name, must) => { const one = wins.get(name); return !must || (one?.weight ?? 0) >= MUST ? one?.value : undefined; }, size = is('font-size'), sight = is('visibility');
  const how = size !== undefined ? sizeOf(size) : el.tag === 'font' && /^\s*[+-]?\d/.test(el.attr('size')) ? 'some' : 'same';
  return {
    gone: el.attrs.hidden !== undefined || is('display') === 'none' || isNothing(is('opacity')) || (['height', 'max-height'].some((name) => isNothing(is(name)) && !is(name)!.endsWith('%')) && /hidden|clip|auto|scroll/.test(is('overflow') ?? '')),
    tiny: how === 'same' ? tiny : how === 'none', blind: sight === 'hidden' || sight === 'collapse' ? true : sight === 'visible' || sight === 'initial' ? false : blind,
    display: is('display'), sheet: [...wins].filter(([, { weight }]) => weight % MUST < OWN).map(([name, { value }]) => `${name}:${value}`).join(';'), look: is,
  };
}

/** The rules of a sheet: what stands before the bracket, and what stands in it. */
function* rulesIn(css: string): Generator<[head: string, inside: string]> {
  const text = noComments(css).replace(/<!--|-->/g, ' ');
  for (let at = 0; at < text.length;) {
    const open = next(text, at, '{;');
    if (open === -1) return;
    if (text[open] === ';') { at = open + 1; continue; }
    const close = closingBrace(text, open);
    yield [text.slice(at, open).replace(/\s+/g, ' ').trim(), text.slice(open + 1, close)];
    at = close + 1;
  }
}
/** A whole `<style>`: plain rules and `@media` by size. Fonts, imports, movement and everything unknown are left out. */
export function cleanSheet(css: string, picture: Picture, nested = false): string {
  let out = '';
  for (const [head, inside] of rulesIn(css)) {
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
