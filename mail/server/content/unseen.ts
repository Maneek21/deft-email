/**
 * The words of a mail for somebody who reads it without eyes: an assistant. A person who looks at the mail does not see white words on white, words of one pixel, or words that stand beside the page. An assistant would read them like all the others,
 * and that is what some mail is written for. So they are left out here, and it is said that something was left out.
 * The measure is the page as we show it, in the windows that people mostly read in. What is seen in one of them is given, and what is not seen in all of them is named. So is what can not be worked out here: a browser knows more ways to hide a word than any list.
 */
import { partsOf, readLooks, unreadRules, usualWindows, type Around, type Say } from './css.ts';
import { LIMITS } from './limits.ts';
import { textOf } from './text.ts';
import { BLOCKS, El, readHtml } from './tree.ts';
import { colourOf, over, pixels, same, worth, type Colour } from './worth.ts';

/**
 * Why words were left out. `signs`: letters that nobody sees and that can carry words. Two of them are only named, and their words stand in the text. `some`: a person sees them only in some windows, or after a press. `perhaps`: the mail has looks that are not
 * worked out here, so some of the words that stand here may not be seen.
 */
export type Unseen = { why: 'hidden' | 'colour' | 'small' | 'beside' | 'signs' | 'some' | 'perhaps'; letters: number };
export type SeenWords = { text: string; left: Unseen[] };

/** The paper, the ink and the links of our page for a mail with looks of its own. */
const PAPER: Colour = { r: 255, g: 255, b: 255, a: 1 }, INK: Colour = { r: 28, g: 28, b: 26, a: 1 }, LINK: Colour = { r: 23, g: 86, b: 196, a: 1 };

/** A box that gives a ground. Its colour helps only the words that truly stand in it. `under`: what lies under it. `size`: of its letters: a line has its ground only as high as they are. */
type Ground = { el: El; under: Colour[]; before: Ground | null; inline: boolean; none: boolean; x: number; end: number; size: number };
/**
 * How the words that stand right in an element look, and where they stand. `ground`: the colours that can lie under them, and `on` the box that gave the last one. `odd`: something of it can not be worked out.
 * All lengths are pixels. `x` and `end`: where its room begins and ends, from the left edge of the page. `from` and `to`: what the boxes around it let through. `tall`: how high it is, when that is said. `line`: how high a line is, `times` the size of the letters or not. `side`: where its lines stand.
 * `flex`: how it places the boxes in it. `piles`: one under the other, or perhaps: only a row that does not wrap puts them side by side for certain. `columns`: the direction that is said on it goes down for certain, also when it is no such box itself. `grid`: it is a grid. `cut`: a box around it cuts off what does not fit, and `clip` is the lowest of them. `squeezed`: a box around it gives its boxes less room than they need. `pad`, `gap`: of the cells of its table, and `fixed`: how wide that is, when its cells do not grow with what is in them.
 */
type Look = {
  colour: Colour; ground: Colour[]; on: Ground | null; imageGround: boolean; shadow: Colour[]; size: number; root: number; opacity: number; gone: boolean; blind: boolean; odd: boolean; signs: boolean;
  line: number; times: boolean; indent: number; letters: number; words: number; nowrap: boolean; rtl: boolean; side: 'start' | 'left' | 'middle' | 'right';
  x: number; end: number; from: number; to: number; clip: number; cut: boolean; tall: number | null; flex: 'start' | 'middle' | 'end' | null; piles: 'wraps' | 'column' | null; columns: boolean; grid: boolean; squeezed: boolean; pad: number; gap: number; fixed: number | null;
};
/** What only counts for the element itself. `top` and `under`: the room it takes above and below what is in it. `high`: how high it is at the least. `keeps`: the height that it keeps, whatever is in it: what goes past that is cut off, lies over something else, or stands under the end of the page. `gives`: in a column it can become lower than what is in it. `beside`: it can stand beside another one. `clears`: not beside one that hangs before it. `cell`: it stands in the row of a table. `raised`: how far its line stands from the others. `covers`: it can lie over words that are not in it. */
type Box = { inline: boolean; top: number; under: number; high: number; keeps: number | null; gives: boolean; scrolls: boolean; cuts: boolean; floats: boolean; holds: boolean; beside: boolean; clears: boolean; cell: boolean; raised: number; covers: boolean };
const START: Look = {
  colour: INK, ground: [PAPER], on: null, imageGround: false, shadow: [], size: 14, root: 16, opacity: 1, gone: false, blind: false, odd: false, signs: false, line: 1.5, times: true, indent: 0, letters: 0, words: 0, nowrap: false, rtl: false, side: 'start',
  x: 0, end: 1200, from: 0, to: Infinity, clip: Infinity, cut: false, tall: null, flex: null, piles: null, columns: false, grid: false, squeezed: false, pad: 0, gap: 0, fixed: null,
};

const USUAL = /^(auto|none|normal|inherit|initial|unset|revert|revert-layer|(min|max|fit)-content)$/, AS_AROUND = /^(inherit|unset|revert|revert-layer|currentcolor|math)$/;
const SIZES: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48, initial: 16 }, NUMBERS = [10, 13, 16, 18, 24, 32, 48];
const TAGS: Record<string, number> = { small: 1 / 1.2, sub: 1 / 1.2, sup: 1 / 1.2, big: 1.2 }, THICK: Record<string, number> = { thin: 1, medium: 3, thick: 5 };
/** These grow with what is in them, whatever height they are given. Only they take a colour from `bgcolor`. */
const GROWS = new Set(['table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th']);
/** On a narrow page these are never wider than it (`shared/message-page.ts`). */
const LOOSE = new Set(['table', 'td', 'th', 'div', 'p', 'center', 'section']), NARROW = 600;
const COLOURS = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch))\((?:[^()]|\([^()]*\))*\)|[a-z][a-z-]*/g, NO_COLOUR = /^((-webkit-)?(repeating-)?(linear|radial|conic)-gradient|to|top|bottom|left|right|center|circle|ellipse|at|from|in|hue|longer|shorter|increasing|decreasing|srgb|srgb-linear|oklab|oklch|lab|lch|hsl|hwb|xyz|closest-side|closest-corner|farthest-side|farthest-corner|inset|none|calc|min|max|clamp)$/;
/** A picture that is as large as its box. Moved by a part of the room that is left it stays where it is. */
const FULL = /^(auto|cover|contain|100%)( (auto|100%))?$/, STILL = /^((top|bottom|left|right|center|0(px|%)?|\d+(\.\d+)?%)( |$))*$/;

/** What the ground is made of: one colour, or a run of several, of which each can lie under a word. A picture from a file is not loaded before a person asks for it, so what lies under it counts. Null: it can not be read. */
function groundOf(value: string, under: Colour[], own: Colour): Colour[] | null {
  const all: Colour[] = [];
  for (const [one] of value.replace(/url\([^()]*\)/g, ' ').replace(/(?<![\w#-])[+-]?[\d.]+[a-z]+/g, ' ').matchAll(COLOURS)) { const colour = one === 'currentcolor' ? own : colourOf(one); if (colour) all.push(colour); else if (!NO_COLOUR.test(one)) return null; }
  if (!all.length) return under;
  const out = all.flatMap((top) => under.map((one) => over(top, one)));
  return out.length > 16 ? null : out;
}
const layers = (value: string): string[] => value.match(/(?:[^,()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+/g) ?? [];

function lookOf(was: Look, say: Say, el: El | null, wide: number, blind = false): Look & Box {
  let { odd } = was;
  const tag = el?.tag ?? '', attr = (name: string) => el?.attrs[name]?.trim().toLowerCase() ?? '', around = Math.max(0, was.end - was.x);
  /** A length, or null when it says none. */
  const long = (text: string | undefined, whole: number, letters: number): number | null => { if (!text || USUAL.test(text)) return null; const is = pixels(text, letters, whole, wide, was.root); odd ||= is === null; return is; };
  const kept = (name: string, before: number): number => { const value = say(name); return value === undefined || AS_AROUND.test(value) ? before : long(value, around, size) ?? 0; };
  const size = ((raw = say('font-size')): number => {
    if (raw === undefined) { const number = tag === 'font' ? /^([+-]?)(\d+)/.exec(attr('size')) : null; return number ? NUMBERS[Math.max(1, Math.min(7, (number[1] ? 3 : 0) + Number(`${number[1]}${number[2]}`))) - 1]! : was.size * (TAGS[tag] ?? 1); }
    return AS_AROUND.test(raw) ? was.size : SIZES[raw] ?? (raw === 'smaller' ? was.size / 1.2 : raw === 'larger' ? was.size * 1.2 : long(raw, was.size, was.size) ?? 16);
  })();

  // What kind of box it is.
  const display = say('display') ?? '', grows = display ? /^(inline-)?table/.test(display) : GROWS.has(tag), cell = tag === 'td' || tag === 'th', aligned = tag === 'table' ? attr('align') : '', drift = say('float') ?? '', floats = /^(left|right)$/.test(drift) || (!drift && /^(left|right)$/.test(aligned)), boxed = floats || was.flex !== null;
  const none = display === 'contents', inline = none || (!boxed && tag !== 'img' && (display ? display === 'inline' : !BLOCKS.has(tag) && !GROWS.has(tag))), beside = was.flex !== null ? !was.piles : floats || /^inline-/.test(display) || tag === 'img', clears = /left|right|both|inline/.test(say('clear') ?? ''), inRow = !boxed && (display ? display === 'table-cell' : cell);
  const loose = wide <= NARROW && LOOSE.has(tag) && !none, small = loose && tag !== 'table';

  // How its lines run.
  const high = say('line-height'), turned = say('direction') ?? attr('dir'), rtl = turned === 'rtl' || (turned === 'initial' || turned === 'ltr' ? false : was.rtl), white = say('white-space') ?? (cell && attr('nowrap') !== '' || (cell && el!.attrs.nowrap !== undefined) ? 'nowrap' : tag === 'pre' ? 'pre-wrap' : undefined);
  let { line, times } = was;
  if (high !== undefined && !AS_AROUND.test(high)) { times = /^(normal|initial|[\d.]+)$/.test(high); line = times ? Number(high) || (high === 'normal' || high === 'initial' ? 1.2 : 0) : long(high, size, size) ?? 1.2 * size; }
  const align = say('text-align') ?? (tag === 'center' ? 'center' : tag === 'table' ? '' : attr('align')), side = align === '' || AS_AROUND.test(align) ? was.side : /center|middle/.test(align) ? 'middle' : /right/.test(align) || (align === 'end' && !rtl) ? 'right' : /left/.test(align) || align === 'end' ? 'left' : 'start';
  const raise = say('vertical-align') ?? '', raised = raise && !/^(baseline|top|middle|bottom|text-top|text-bottom|sub|super|inherit|initial|unset|revert|revert-layer)$/.test(raise) && !cell ? Math.abs(long(raise, line * (times ? size : 1), size) ?? 0) : 0;

  // The room it takes, and the room it has.
  const edge = (of: string): number => (/^(none|hidden|initial)?$/.test(say(`border-${of}-style`) ?? '') ? (tag === 'table' ? Number.parseInt(attr('border'), 10) || 0 : 0) : ((width = say(`border-${of}-width`) ?? 'medium') => THICK[width] ?? Math.max(0, long(width, around, size) ?? 0))());
  const pad = (of: string): number => Math.max(0, long(say(`padding-${of}`), around, size) ?? (cell ? was.pad : 0)), margin = (of: string): number => Math.max(0, long(say(`margin-${of}`), around, size) ?? 0);
  const left = pad('left') + edge('left'), right = pad('right') + edge('right'), low = pad('bottom'), whole = around - margin('left') - margin('right');
  const inner = (own: 'width' | 'height', of: number | null, more: number, basis?: string): number | null => {
    const least = loose && own === 'width' ? say('min-width', true) : say(`min-${own}`), most = loose && own === 'width' ? say('max-width', true) ?? '100%' : say(`max-${own}`), style = el?.attrs.style ?? '';
    const said = basis ?? say(own) ?? (GROWS.has(tag) || tag === 'img' || tag === 'hr' ? attr(own) || undefined : undefined), free = loose && !small || cell ? own === 'width' && wide <= NARROW && (attr('width') !== '' || /width:/.test(style)) && !attr('width').endsWith('%') && !style.includes('%') : false;
    // A part of a height that nobody has said is no height.
    const get = (value: string | undefined): number | null => (value?.includes('%') && of === null ? null : long(value, of ?? 0, size)), given = [free ? say(own, true) : said, most].flatMap((value) => get(value) ?? []);
    if (!given.length) return null;
    const full = Math.max(Math.min(...given), get(least) ?? 0);
    return Math.max(0, (small && own === 'width' ? say('box-sizing', true) ?? 'border-box' : say('box-sizing')) === 'border-box' ? full - more : full);
  };
  // What is only a line has no width and no height of its own.
  const above = pad('top') + edge('top'), below = low + edge('bottom'), within = (full: number | null, more: number): number | null => (full === null || say('box-sizing') !== 'border-box' ? full : Math.max(0, full - more));
  const asks = was.flex === null ? null : within(long(say('flex-basis'), was.piles === 'column' ? was.tall ?? 0 : whole, size), was.piles === 'column' ? above + below : left + right), wants = inline ? null : inner('width', whole, left + right);
  // In a row its basis counts more than its width. One that grows takes what is left, and no more than it may.
  const most = within(long(say('max-width'), whole, size), left + right) ?? Infinity, own = asks === null || was.piles === 'column' ? wants : Number(say('flex-grow') ?? 0) > 0 && asks <= whole ? (most < whole ? most : null) : Math.min(asks, most), shrinks = was.flex !== null && was.piles !== 'column' && say('flex-shrink') !== '0', width = own !== null && (shrinks || grows) ? Math.min(own, Math.max(0, whole - left - right)) : own;
  let height = inline ? null : inner('height', was.tall, above + below);
  const over_ = `${say('overflow-x') ?? ''} ${say('overflow-y') ?? ''}`, cuts = !inline && /hidden|clip|auto|scroll|overlay/.test(over_);
  // In a column its basis counts more than its height, when it cuts or says how low it may be: any other box is as high as what is in it. A part of a height that nobody has said is none.
  const least = long(say('min-height'), 0, size) ?? 0, spreads = Number(say('flex-grow') ?? 0) > 0, floor = say('min-height'), stands = !inline && was.columns && was.piles === 'column' && !was.grid && !grows && asks !== null && (was.tall !== null || !say('flex-basis')!.includes('%')) ? inner('height', was.tall, above + below, say('flex-basis')) : null;
  if ((cuts || (floor !== undefined && !USUAL.test(floor))) && stands !== null && !spreads) {
    // One that may shrink gets no more than the column has, when it does not say that it may not be so low.
    height = was.tall !== null && Number(say('flex-shrink') ?? 1) >= 1 ? Math.min(stands, Math.max(was.tall - above - below, within(long(floor, was.tall, size), above + below) ?? 0)) : stands;
  }
  const scrolls = cuts && !/hidden|clip/.test(over_), wider = width !== null && width + left + right > whole + 1, place = was.flex ?? (was.rtl || drift === 'right' || (!drift && aligned === 'right') ? 'end' : 'start');
  let x = was.x + (inline ? 0 : margin('left')) + left, end = inline ? was.end : was.end - margin('right') - right;
  // Wider than its room it stands out at the other side, when it is put to the right or into the middle.
  if (inline) { if (rtl) { x = was.x; end = was.end - margin('right') - right; } else x += margin('left'); }
  else if (wider && place !== 'start') { if (place === 'end') x = end - width!; else { x = was.x + (whole - width!) / 2; end = x + width!; } }
  else if (width === null) { if (end < x) { if (was.rtl) x = end; else end = x; } }
  else if (was.rtl) x = end - width; else end = x + width;
  // As high as its row, when the row has a height.
  if (height === null && was.flex !== null && was.piles !== 'column' && was.tall !== null && !say('align-self')) height = Math.max(0, was.tall - above - below);
  const ratio = cuts && height === null ? say('aspect-ratio') : undefined;
  if (ratio && !USUAL.test(ratio)) { const [a = NaN, b = 1] = ratio.replace(/auto/, '').split('/').map(Number); if (a > 0 && b > 0) height = Math.max(0, (end - x) * b / a); else odd = true; }
  // In a column one that cuts gives way to the others, and any other one only when it says how low it may be. One that says it does not shrink is as high as what is in it, or as its basis when it does not grow. In a grid none gives way that has a height of its own: a part is a part of its place there, and nobody knows that.
  const gives = was.piles === 'column' && !grows && (was.grid ? height === null || long(say('height'), was.tall ?? 0, size) === null || say('height')!.includes('%') : (cuts || floor !== undefined) && (say('flex-shrink') !== '0' || (stands !== null && spreads)));
  let { from, to, clip, squeezed } = was;
  if (cuts && (!grows || (cell && was.fixed !== null))) {
    from = Math.max(from, x - pad('left'));
    if (grows) to = Math.min(to, x + (own ?? was.fixed!) + pad('right')); else if (!scrolls || end + pad('right') - x + pad('left') < size) to = Math.min(to, end + pad('right'));
    if (height !== null && !grows) clip = Math.min(clip, height + low);
    // How far it gives way nobody can say here (`measure`). More than the column has it does not get, unless it asks for it.
    if (gives && was.tall !== null) clip = Math.min(clip, Math.max(was.tall, least, say('flex-shrink') === '0' ? stands ?? 0 : 0));
  }
  const container = /flex|grid/.test(display), way = say('flex-direction') ?? '', columns = way === 'inherit' ? was.columns : /column/.test(way), put = say(/grid/.test(display) ? 'justify-items' : columns ? 'align-items' : 'justify-content') ?? say('justify-content') ?? '', flex = !container ? null : /end|right/.test(put) !== rtl && !/center|space/.test(put) ? 'end' : /center|space-(around|evenly)/.test(put) ? 'middle' : 'start';
  const piles = !container ? null : /grid/.test(display) || columns || way === 'inherit' ? 'column' : /^(nowrap|initial|unset|revert|revert-layer)?$/.test(say('flex-wrap') ?? '') ? null : 'wraps';
  // Room that a row or a column gives, less than a word needs.
  const basis = say('flex-basis'), tracks = `${say('grid-template-rows') ?? ''} ${say('grid-template-columns') ?? ''}`, spare = [say('row-gap'), say('column-gap')].some((one) => (long(one, 0, size) ?? 0) > 4 * size);
  squeezed ||= (basis !== undefined && !none && !(Number(say('flex-grow') ?? 0) > 0) && (long(basis, 0, size) ?? Infinity) < 3 * size) || partsOf(tracks).flatMap((one) => (/^(repeat|minmax)\(/.test(one) ? partsOf(one.replace(/[(),]/g, ' ')) : one)).some((one) => /^([\d.]|(calc|min|max|clamp)\()/.test(one) && !/fr$/.test(one) ? (pixels(one, size, 0, wide, was.root) ?? 0) < 2 * size : one === '0fr') || (container && spare);
  const some = ['column-count', 'column-width'].some((name) => { const value = say(name); return value !== undefined && !USUAL.test(value) && value !== '1'; });
  // Such a cell is as wide as the others leave it, and without a width of its own that can be nothing. And what stands in columns goes to the side when it is not high enough.
  if ((cuts && ((grows && own !== null && own < size && !say('width')) || squeezed)) || (squeezed && was.cut) || (some && (height !== null || clip < Infinity))) odd = true;

  // Its colour, and what lies under it.
  const said = say('color') ?? (tag === 'font' ? attr('color') : ''), known = AS_AROUND.test(said) ? was.colour : said === 'initial' ? INK : colourOf(said);
  odd ||= said !== '' && !known;
  let colour = known ?? (said ? INK : tag === 'a' && el!.attrs.href !== undefined ? LINK : was.colour), { on } = was, { ground } = was;
  // What stands over a table has not the ground of the table.
  if ((tag === 'caption' || display === 'table-caption') && on && on.el === el?.parent) { ground = on.under; on = on.before; }
  const under = ground, image = say('background-image') ?? '', first = say('background-color') ?? (GROWS.has(tag) ? attr('bgcolor') : '');
  for (const one of [first, image]) if (one && !USUAL.test(one)) { const made = groundOf(one, ground, colour); odd ||= !made; ground = made ?? ground; }
  const hasImage = /\burl\(/i.test(image), hasGradient = /gradient/i.test(image), clipText = /text/.test(say('background-clip') ?? '');
  const coversBox = FULL.test(say('background-size') ?? 'auto') && (/^(repeat|initial)$/.test(say('background-repeat') ?? 'repeat') || [say('background-position'), say('background-position-x'), say('background-position-y')].every((one) => STILL.test(one ?? '')));
  const firstCol = first && !USUAL.test(first) ? (first === 'currentcolor' ? colour : colourOf(first)) : null;
  let imageGround = tag === 'caption' || display === 'table-caption' ? false : was.imageGround;
  if (!none && !clipText) { if ((firstCol && firstCol.a > 0) || hasGradient) imageGround = false; else if (hasImage && coversBox) imageGround = true; }
  // A run of colours that covers only a part of it.
  if (hasGradient && !coversBox) odd = true;
  if (/text/.test(say('background-clip') ?? '')) { if (ground !== under) { if (ground.length > 1 && colour.a * was.opacity < 0.9) odd ||= ground.some((one) => under.some((base) => alike(one, base))); colour = over(colour, ground[0]!); } ground = under; }
  // A shadow inside of a box lies on its ground. One around it, and a line around it, can lie over words that stand beside it.
  let covers = false;
  for (const one of layers(say('box-shadow') ?? '')) {
    if (USUAL.test(one.trim())) continue;
    const lengths = partsOf(one).flatMap((part) => (/^[+-]?[\d.]|^(calc|min|max|clamp)\(/.test(part) ? Math.abs(long(part, 0, size) ?? 0) : [])), [right_ = 0, down = 0, soft = 0, spread = 0] = lengths, far = Math.max(right_, down);
    if (/\binset\b/.test(one)) { if (Math.max(...lengths, 0) > 1) { const made = groundOf(one, ground, colour); odd ||= !made; ground = [...ground, ...made ?? []].slice(0, 16); } } else covers ||= spread > 6 || (far > 10 && soft < far);
  }
  covers ||= !/^(none|hidden|initial)?$/.test(say('outline-style') ?? '') && ((width_ = say('outline-width') ?? 'medium') => THICK[width_] ?? long(width_, 0, size) ?? 0)() > 6;
  // So does a box with a ground that stands far out of the small one around it.
  covers ||= ground !== under && !inline && !!el?.parent && !GROWS.has(el.parent.tag) && around < 100 && (x < was.x - size || end > was.end + size);
  if (ground !== under && el) on = { el, under, before: on, inline, none, x: x - pad('left'), end: end + pad('right'), size };
  const shade = say('text-shadow'), shadow: Colour[] = shade === undefined || AS_AROUND.test(shade) ? was.shadow : USUAL.test(shade) ? [] : layers(shade).flatMap((one) => {
    const trimmed = one.trim();
    if (!trimmed || USUAL.test(trimmed)) return [];
    const cols: Colour[] = [];
    for (const [token] of trimmed.replace(/url\([^()]*\)/g, ' ').replace(/(?<![\w#-])[+-]?[\d.]+[a-z]+/g, ' ').matchAll(COLOURS)) {
      const parsed = token === 'currentcolor' ? colour : colourOf(token);
      if (parsed) cols.push(parsed); else if (!NO_COLOUR.test(token)) odd = true;
    }
    return cols.length ? cols.filter((c) => c.a > 0) : [colour];
  }), struck = say('text-decoration-line') ?? (/^(s|strike|del)$/.test(tag) ? 'line-through' : ''), bar = say('text-decoration-thickness');
  // A bar over the words that is as thick as they are.
  if (/line-through/.test(struck) && bar && bar !== 'from-font' && (long(bar, size, size) ?? 0) > size / 4) odd = true;

  const seen = say('opacity'), part = seen === undefined || USUAL.test(seen) ? 1 : worth(seen, (number, unit) => (unit === '' ? number : unit === '%' ? number / 100 : null)), family = say('font-family');
  odd ||= part === null;
  const look: Look = {
    colour, ground, on, imageGround, shadow, size, root: was.root, opacity: was.opacity * Math.max(0, Math.min(1, part ?? 1)), gone: was.gone || display === 'none' || (display === '' && tag === 'rp') || (el !== null && el.attrs.hidden !== undefined), blind, odd: false, signs: family === undefined || AS_AROUND.test(family) ? was.signs : /^["' ]*(wingdings|webdings|symbol|zapf ?dingbats)/.test(family),
    line, times, indent: kept('text-indent', was.indent), letters: kept('letter-spacing', was.letters), words: kept('word-spacing', was.words), nowrap: white === undefined || AS_AROUND.test(white) ? was.nowrap : /(^| )(nowrap|pre)$|^nowrap /.test(white), rtl, side, x, end, from, to, clip, cut: was.cut || (cuts && !grows),
    tall: grows || say('height') === undefined && ratio === undefined && was.flex === null ? null : height, flex, piles, columns, grid: /grid/.test(display), squeezed, pad: tag === 'table' ? Number.parseInt(attr('cellpadding'), 10) || 0 : was.pad, gap: tag === 'table' ? long(say('border-spacing')?.split(' ').at(-1), 0, size) ?? (Number.parseInt(attr('cellspacing'), 10) || 0) : was.gap,
    fixed: tag === 'table' ? (say('table-layout') === 'fixed' && wide > NARROW && own !== null ? own : null) : was.fixed,
  };
  return {
    ...look, odd, inline, top: inline ? 0 : above + margin('top') + (tag === 'table' ? 2 * look.gap : 0), under: inline ? 0 : below + margin('bottom'), high: Math.max(grows ? height ?? 0 : 0, least, was.piles === 'column' ? asks ?? 0 : 0), keeps: grows ? null : height, gives, scrolls, cuts: cuts && !grows,
    floats, holds: grows || cuts || floats || /^(inline-|flow-root|flex|grid)/.test(display), beside, clears, cell: inRow, raised, covers,
  };
}
/** What the page keeps for itself, whatever a mail says about it. */
const OURS = /^(display|visibility|opacity|margin-.*|(min-|max-)?(width|height)|float|box-sizing|overflow-[xy])$/, BODY = /^padding-/;
/** What the page says about the place where the mail stands. A rule of the mail for the same place counts more. */
const PLACE = new Map([['font-size', '14px'], ['line-height', '1.5'], ['color', '#1c1c1a'], ['background-color', '#ffffff']]);
/** How words look that stand right in the page, after what the mail says about the page itself. */
function pageLook(wide: number, says: Map<Around, Say>): Look {
  let look: Look = { ...START, end: wide };
  for (const what of ['html', 'body', '#mail'] as const) {
    const its = says.get(what), mine = what === '#mail';
    if (!its && !mine) continue;
    look = lookOf(look, (name, must) => (OURS.test(name) || (!mine && BODY.test(name)) ? undefined : its?.(name, must) ?? (mine ? PLACE.get(name) : undefined)), null, wide);
    if (what === 'html') look.root = look.size;
  }
  return look;
}

/** Smaller letters than this nobody reads, and of a line that is cut off at half of its height nobody reads anything. In pixels. */
const SMALL = 5;
/** So wide is a letter, as a part of its height. */
const LETTER = 0.5;
/** Colours that are only as light as each other can still be told apart, by most. */
const alike = (one: Colour, other: Colour): boolean => Math.max(Math.abs(one.r - other.r), Math.abs(one.g - other.g), Math.abs(one.b - other.b)) < 64;
/** Dark letters on a dark ground: more than the same, and still nothing that anybody would read. */
const FAINT = 1.4;
const lineOf = ({ line, times, size }: Look): number => (times ? line * size : line);
/** From where to where the words of an element reach, as they stand in their first line. */
function reach({ x, end, size, indent, letters, nowrap, rtl, side }: Look, n: number): [number, number] {
  const run = Math.max(size, n * Math.max(0, LETTER * size + letters)), long = nowrap ? run : Math.min(run, Math.max(size, end - x)), right = side === 'right' || (side === 'start' && rtl);
  // In a room that is too small they go on over its end, which is on the left for what is written from the right.
  const at = right ? (rtl ? end - long : Math.max(x, end - long)) : side === 'middle' ? (rtl ? Math.min(end - long, x + (end - x - long) / 2) : x + Math.max(0, (end - x - long) / 2)) : rtl ? Math.min(x, end - long) : x;
  // A first line that is pushed to the right has room again in the next one.
  const moved = at + (rtl ? -1 : 1) * (indent < 0 || nowrap ? indent : 0);
  return [moved, moved + long];
}
/** Why `n` letters with this look are not seen. Null: they are. `odd`: nobody can say it for certain. */
function whyUnseen(look: Look, n: number): { why: Exclude<Unseen['why'], 'signs' | 'some' | 'perhaps'> | null; odd: boolean } {
  const { colour, ground, shadow, size, opacity, clip, indent, letters, words, gone, blind, from, to, signs, nowrap, x, end } = look, plain = (why: 'hidden' | 'beside' | 'small') => ({ why, odd: false });
  if (gone || blind || opacity < 0.1 || size <= 0 || clip < size / 2 || to - from < size * 0.6) return plain('hidden');
  const [left, right] = reach(look, n);
  if (indent < -400 || left > 2000 || right < from - 100 || left > to + 100 || letters < -0.4 * size || letters > 400 || words > 400) return plain('beside');
  if (size < SMALL) return plain('small');
  const text = { ...colour, a: colour.a * opacity }, near = ground.map((one) => same(text, one)), one = near.every(Boolean) && ground.every((under) => alike(over(text, under), under));
  const visibleShadow = shadow.some((raw) => { const s = { ...raw, a: raw.a * opacity }; return s.a >= 0.1 && ground.some((under) => !alike(over(s, under), under) || (look.imageGround && text.a >= 0.5 && !same(s, under))); });
  // Lines that stand one on the other.
  const piled = lineOf(look) < size * 0.4 && !nowrap && n * LETTER * 0.9 * size > Math.max(size, end - x);
  return { why: one && !visibleShadow ? 'colour' : null, odd: look.odd || piled || ground.some((under) => same(text, under, FAINT)) || clip < size * 0.8 || left < from - size / 2 || right > to + size || right < from + size / 2 || left > to - size / 2 || (signs && n > 2) };
}

/**
 * Signs without a shape, as Unicode itself lists them, and those that only carry a number. The joiners below are looked at one by one.
 * Not every sign that Unicode calls a format is one of them: the number and verse signs of Arabic, Syriac and Kaithi are drawn, and people read them. Nor is the blank of Braille: a person sees the gap.
 */
const SIGNS = /[[\p{Default_Ignorable_Code_Point}\ufff9-\uffff\u{13430}-\u{1343f}]--[\u200c\u200d\u180b-\u180d\u180f\ufe00-\ufe0f]]+/gv, TAGGED = /[\u{e0000}-\u{e0fff}]+/gu;
/** Joiners, and signs that choose the form of the letter before them. They belong into words of some languages and into pictures of faces, one at a time and behind the right letter. */
const JOINERS = /[\u200c\u200d\u180b-\u180d\u180f\ufe00-\ufe0f]+/g, JOINED = /[[\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}]--\p{Script=Latin}]$/v, FACE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]$/u;
/** A text without the signs that nobody sees in it. `coded`: how many of them can stand for letters. Mail of every kind is filled up with the others. */
function plainly(text: string): { text: string; coded: number } {
  let coded = 0;
  const out = text.replace(TAGGED, (run) => { coded += run.length / 2; return ''; }).replace(SIGNS, '').replace(JOINERS, (run, at: number, whole: string) => {
    const before = whole.slice(Math.max(0, at - 2), at), next = whole.slice(at + run.length, at + run.length + 2);
    if ((run === '\ufe0f' || run === '\ufe0e') && (FACE.test(before) || (/[\d#*]$/.test(before) && next.startsWith('\u20e3')))) return run;
    if (run === '\ufe0f\u200d' && FACE.test(before)) return run;
    if (/^[\u200c\u200d]$/.test(run) && JOINED.test(before)) return run;
    if (/^[\u180b-\u180f]$/.test(run) && /\p{Script=Mongolian}$/u.test(before)) return run;
    coded += run.replace(/[\u200c\u200d]/g, '').length;
    return '';
  });
  return { text: out, coded };
}
export const withoutSigns = (text: string): string => plainly(text).text;

const count = (text: string): number => text.replace(/[\s\u2800]/g, '').replace(SIGNS, '').length;
type Looks = Map<El, Look & Box>;
/** How high everything is that stands in each box, and which boxes hold more than has room in them, as far as that can be told without a browser. Walks once through all of them. */
function measure(root: El, looks: Looks): { high: Map<El, number>; full: Set<El> } {
  const highs = new Map<El, number>(), full = new Set<El>();
  /** For each column how high all of it is, and what stands in it: how high that is with everything in it (`all`), and how much of that counts here (`has`). Those further in come first. */
  const columns = new Map<El, { high: number; kids: { kid: El; all: number; has: number }[] }>();
  /** `run`: how long the words are that go on in the line around them, and `line` how high that line is. `open`: a picture in it does not say how high it is. */
  const room = (el: El): { high: number; run: number; line: number; open: boolean } => {
    const look = looks.get(el), size = look?.size ?? 14, own = look ? lineOf(look) + 2 * look.raised : 17, wide = Math.max(size, look ? look.end - look.x : 1200);
    let high = 0, run = 0, line = 0, side = 0, row = 0, far = 0, open = false;
    const kids: { kid: El; all: number; has: number }[] = [];
    if (look?.gone) return { high, run, line, open };
    const close = () => { high += row; row = far = 0; if (run) high += (look?.nowrap ? 1 : Math.ceil(run / wide)) * line; run = line = 0; };
    for (const kid of el.kids) {
      if (typeof kid === 'string') { const n = count(kid); if (n) { run += n * LETTER * 0.9 * size; line = Math.max(line, own); } continue; }
      if (kid.tag === 'br') { if (run || row) close(); else high += own; continue; }
      const one = room(kid), its = looks.get(kid);
      if (its?.gone) continue;
      open ||= kid.tag === 'img' ? its?.keeps == null : one.open;
      // A picture stands in the line, and is as high as it says.
      if (kid.tag === 'img' && look?.piles) { close(); high += one.high; continue; }
      if (kid.tag === 'img') { line = Math.max(line, one.high); run += its && (its.keeps !== null || one.high > size) ? Math.max(1, its.end - its.x) : 0; continue; }
      if (its?.inline ?? true) { high += one.high; run += one.run; if (one.run) line = Math.max(line, one.line); }
      else if (its!.cell) side = Math.max(side, one.high);
      else if (its!.beside) { const long = its!.end - its!.x; if (run) close(); if (row && (its!.clears || far + long > wide * 1.05)) { high += row; row = far = 0; } row = Math.max(row, one.high + 2 * its!.raised); far += long; }
      else { close(); high += one.high; if (look?.piles === 'column') kids.push({ kid, all: Math.max(one.open ? Infinity : 0, (highs.get(kid) ?? 0) + its!.top + its!.under), has: one.high }); }
    }
    if (look?.inline ?? true) { high += row; return { high, run, line: line && Math.max(line, own), open }; }
    close();
    high += side;
    highs.set(el, high);
    if (kids.length) columns.set(el, { high, kids });
    const { keeps, scrolls, cuts } = look!;
    if (!scrolls && keeps !== null && (high > keeps + size || (open && cuts))) full.add(el);
    return { high: look!.top + (keeps ?? Math.max(high, look!.high)) + look!.under, run: 0, line: 0, open: open && !(cuts && keeps !== null) };
  };
  room(root);
  // What gives way in a column has what the others leave of it, and so has a column that stands in it. The outer ones first.
  const least = new Map<El, number>();
  for (const [el, { high, kids }] of [...columns].reverse()) {
    const limit = Math.min(looks.get(el)!.keeps ?? Infinity, least.get(el) ?? Infinity);
    if (limit < Infinity) for (const { kid, all, has } of kids) {
      const its = looks.get(kid)!, left = Math.max(0, limit - (high - has));
      if (!its.gives) continue;
      if (its.cuts && !its.scrolls && all > left + Math.min(its.size, looks.get(el)!.size)) full.add(kid);
      least.set(kid, Math.max(0, left - its.top - its.under));
    }
  }
  return { high: highs, full };
}
/** Whether the box that gives the ground truly lies under these words. `path`: the elements from the words up to the root. */
function lies(on: Ground, look: Look, n: number, path: El[], looks: Looks, highs: Map<El, number>): boolean {
  if (on.none) return false;
  const between = path.slice(0, path.indexOf(on.el)).map((el) => looks.get(el)!), [left, right] = reach(look, n), box = looks.get(on.el)!;
  if (on.inline) return between.every((one) => one.inline && !one.raised) && look.size < on.size * 1.4;
  // Its height comes from what is in it. What floats gives it none, and neither does a line without one.
  const high = box.keeps ?? Math.max(box.high, highs.get(on.el) ?? 0), enough = high + box.top + box.under > look.size * 0.7;
  return enough && left > on.x - look.size && right < on.end + look.size && (box.keeps === null || (highs.get(on.el) ?? 0) < box.keeps + lineOf(look) / 2) && (box.holds || !between.some((one) => one.floats)) && between.every((one) => one.inline || one.keeps === null || one.keeps + one.under > look.size * 0.7);
}

/** The words of cleaned HTML that a person sees, and what was left out of them. `ms`: so long it may take. What there was no time for is not said. */
export function seenWords(html: string, ms: number = LIMITS.readMs): SeenWords {
  const until = Date.now() + ms, { root, styles } = readHtml(html, until), css = styles.join(''), windows = usualWindows(css), left = new Map<Unseen['why'], number>(), add = (why: Unseen['why'], letters: number) => { if (letters) left.set(why, (left.get(why) ?? 0) + letters); };
  const views = windows.flatMap(({ wides, rules }) => {
    const says = new Map<Around, Say>(), all = wides.map((wide): { wide: number; looks: Looks; page: Look | null } => ({ wide, looks: new Map(), page: null }));
    readLooks(root, css, until, rules, (el, say, blind) => { for (const one of all) one.looks.set(el, lookOf((el.parent && one.looks.get(el.parent)) ?? (one.page ??= pageLook(one.wide, says)), say, el, one.wide, blind)); }, (what, say) => { says.set(what, say); });
    return all.map(({ looks }) => ({ looks, ...measure(root, looks) }));
  });
  let perhaps = views.some(({ looks }) => [...looks.values()].some((look) => look.covers));
  const inks = new Map<string, Colour>(), grounds = new Map<string, Colour>(), keep = (all: Map<string, Colour>, one: Colour) => { if (all.size < 200) all.set(`${one.r} ${one.g} ${one.b} ${one.a}`, one); };
  /** `path`: the elements it stands in, the nearest first. */
  const pathOf = (el: El): El[] => { const out: El[] = []; for (let at: El | null = el; at; at = at.parent) out.push(at); return out; };
  /** `folded`: it shows only when somebody opens it. `full`: for each window, whether a box around it holds more than has room. `low`: for each, the lowest box around it that cuts, by what is in it. */
  const visit = (el: El, folded: boolean, full: boolean[], low: number[]): void => {
    const over = views.map((view, i) => full[i]! || view.full.has(el)), cut = views.map(({ looks, high }, i) => { const look = looks.get(el); return look?.cuts && look.keeps === null ? Math.min(low[i]!, (high.get(el) ?? 0) + look.top + look.under) : low[i]!; });
    const letters = el.kids.reduce((sum, kid) => sum + (typeof kid === 'string' ? count(kid) : 0), 0), closed = el.tag === 'details' && el.attrs.open === undefined, title = el.kids.find((kid) => typeof kid !== 'string' && kid.tag === 'summary');
    el.gone = false; el.quiet = false;
    if (letters) {
      const path = pathOf(el), said = views.map(({ looks, high }, i) => {
        const look = looks.get(el);
        if (!look) return { look: START, why: 'hidden' as const, odd: false };
        const is = whyUnseen(cut[i]! < look.clip ? { ...look, clip: cut[i]! } : look, letters), text = { ...look.colour, a: look.colour.a * look.opacity };
        // A ground that does not reach the words helps nobody: then they stand on what lies under it.
        if (is.why === null && !is.odd) for (let { on } = look; on && !lies(on, look, letters, path, looks, high); on = on.before) if (on.under.some((one) => same(text, one, FAINT))) { is.odd = true; break; }
        return { look, ...is };
      }), shown = said.filter((one) => one.why === null);
      if (!shown.length) { add(said[0]!.why!, letters); el.quiet = true; } else {
        if (folded || closed || shown.length < said.length) add('some', letters);
        perhaps ||= said.some((one, i) => one.why === null && (one.odd || over[i]));
        for (const { look } of shown) { keep(inks, look.colour); for (const one of look.ground) keep(grounds, one); }
      }
    }
    for (const kid of el.kids) if (typeof kid !== 'string') visit(kid, folded || (closed && kid !== title), over, cut);
  };
  visit(root, false, views.map(() => false), views.map(() => Infinity));
  // A rule that is not read here can stand for any of the words.
  if (inks.size) perhaps ||= unreadRules(css, new Set(windows.flatMap(({ rules }) => [...rules]))).some((say) => {
    const look = lookOf(START, say, null, 1200, /^(hidden|collapse)$/.test(say('visibility') ?? '')), { why, odd } = whyUnseen({ ...look, ground: look.ground === START.ground ? [PAPER] : look.ground, colour: INK }, 20);
    return why !== null || odd || look.covers || (say('color') !== undefined && [...grounds.values()].some((one) => same(look.colour, one))) || (look.ground !== START.ground && [...inks.values()].some((one) => look.ground.some((under) => same(one, under))));
  });
  const { text, coded } = plainly(textOf(root));
  add('signs', coded);
  if (perhaps) left.set('perhaps', 0);
  return { text, left: [...left].map(([why, letters]) => ({ why, letters })) };
}
