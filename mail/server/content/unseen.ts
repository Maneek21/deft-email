/**
 * The words of a mail for somebody who reads it without eyes: an assistant. A person who looks at the mail does not see white words on white, words of one pixel, or words that stand beside the page. An assistant would read them like all the others,
 * and that is what some mail is written for. So they are left out here, and it is said that something was left out.
 * The measure is the page as we show it, in the windows that people mostly read in. What is seen in one of them is given, and what is not seen in all of them is named. So is what can not be worked out here: a browser knows more ways to hide a word than any list.
 */
import { readLooks, unreadRules, usualWindows, type Say } from './css.ts';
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

/** How the words that stand right in an element look. `ground`: the colours that can lie under them. `clip`, `slim`: the lowest and the narrowest box around them that cuts off what does not fit. `odd`: something of it can not be worked out. */
type Look = { colour: Colour; ground: Colour[]; shadow: boolean; size: number; opacity: number; clip: number; slim: number; shift: number; indent: number; letters: number; words: number; gone: boolean; blind: boolean; odd: boolean };
/** What only counts for the element itself: `top` and `high` are the room it takes, `cut` the height that it keeps, whatever is in it: what goes past that is cut off, lies over something else, or stands under the end of the page. */
type Box = { inline: boolean; top: number; high: number; cut: number | null };
const START: Look = { colour: INK, ground: [PAPER], shadow: false, size: 14, opacity: 1, clip: Infinity, slim: Infinity, shift: 0, indent: 0, letters: 0, words: 0, gone: false, blind: false, odd: false };

const USUAL = /^(auto|none|normal|inherit|initial|unset|revert|revert-layer|(min|max|fit)-content)$/, AS_AROUND = /^(inherit|unset|revert|revert-layer|currentcolor|math)$/;
const SIZES: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48, initial: 16 }, NUMBERS = [10, 13, 16, 18, 24, 32, 48];
const TAGS: Record<string, number> = { small: 1 / 1.2, sub: 1 / 1.2, sup: 1 / 1.2, big: 1.2 };
/** These grow with what is in them, whatever height they are given. */
const GROWS = new Set(['table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th']);
const COLOURS = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch))\((?:[^()]|\([^()]*\))*\)|[a-z][a-z-]*/g, FULL = /^(auto|cover|contain|100%)( (auto|100%))?$/;

/** What the ground is made of: one colour, or a run of several, of which each can lie under a word. A picture from a file is not loaded before a person asks for it, so what lies under it counts. Null: it can not be read. */
function groundOf(value: string, under: Colour[], own: Colour): Colour[] | null {
  const all: Colour[] = [];
  for (const [one] of value.replace(/url\([^()]*\)/g, ' ').matchAll(COLOURS)) { const colour = one === 'currentcolor' ? own : colourOf(one); if (colour) all.push(colour); else if (/[#(]/.test(one)) return null; }
  if (!all.length) return under;
  const out = all.flatMap((top) => under.map((one) => over(top, one)));
  return out.length > 16 ? null : out;
}

function lookOf(was: Look, say: Say, el: El | null, wide: number, blind = false): Look & Box {
  let { odd } = was;
  const tag = el?.tag ?? '', attr = (name: string) => el?.attrs[name]?.trim().toLowerCase() ?? '';
  const long = (text: string | undefined, whole: number, letters: number): number | null => { if (!text || USUAL.test(text)) return null; const is = pixels(text, letters, whole, wide); odd ||= is === null; return is; };
  const size = ((raw = say('font-size')): number => {
    if (raw === undefined) { const number = tag === 'font' ? /^([+-]?)(\d+)/.exec(attr('size')) : null; return number ? NUMBERS[Math.max(1, Math.min(7, (number[1] ? 3 : 0) + Number(`${number[1]}${number[2]}`))) - 1]! : was.size * (TAGS[tag] ?? 1); }
    return AS_AROUND.test(raw) ? was.size : SIZES[raw] ?? (raw === 'smaller' ? was.size / 1.2 : raw === 'larger' ? was.size * 1.2 : long(raw, was.size, was.size) ?? 16);
  })();

  // Its colour, and what lies under it.
  const said = say('color') ?? (tag === 'font' ? attr('color') : ''), known = AS_AROUND.test(said) ? was.colour : said === 'initial' ? INK : colourOf(said);
  odd ||= said !== '' && !known;
  let colour = known ?? (said ? INK : tag === 'a' && el!.attrs.href !== undefined ? LINK : was.colour), { ground } = was;
  const image = say('background-image') ?? '', first = say('background-color') ?? attr('bgcolor'), run = `${first} ${image}`;
  for (const one of [first, image]) if (one && !USUAL.test(one)) { const made = groundOf(one, ground, colour); odd ||= !made; ground = made ?? ground; }
  // A run of colours that covers only a part of it.
  if (/gradient/.test(run) && (!FULL.test(say('background-size') ?? 'auto') || /\/ ?(?!(auto|cover|contain|100%))/.test(run))) odd = true;
  if (/text/.test(say('background-clip') ?? '')) { if (ground !== was.ground) colour = over(colour, ground[0]!); ({ ground } = was); }
  const shade = say('text-shadow'), shadow = shade === undefined || AS_AROUND.test(shade) ? was.shadow : !USUAL.test(shade);

  // The room it has, and where it stands.
  const sides = (name: string) => say(name)?.match(/(?:[^\s()]|\((?:[^()]|\([^()]*\))*\))+/g) ?? [], pads = sides('padding'), margins = sides('margin');
  const side = (all: string[], at: number, own: string) => Math.max(0, long(all[[0, all.length > 1 ? 1 : 0, all.length > 2 ? 2 : 0, all.length > 3 ? 3 : all.length > 1 ? 1 : 0][at]!], wide, size) ?? 0, long(say(own), wide, size) ?? 0);
  const box = (name: string, more: number): number | null => {
    // A part of a height that nobody has said is no height.
    const given = [name, `max-${name}`].flatMap((one) => { const value = say(one); return name === 'height' && value?.endsWith('%') ? [] : long(value, wide, size) ?? []; });
    return given.length ? Math.max(Math.min(...given), long(say(`min-${name}`), wide, size) ?? 0) + (say('box-sizing') === 'border-box' ? 0 : more) : null;
  };
  const display = say('display') ?? '', grows = display ? /^(inline-)?table/.test(display) : GROWS.has(tag), overflow = say('overflow') ?? '', cuts = /hidden|clip|auto|scroll/.test(`${overflow} ${say('overflow-x') ?? ''}`);
  const high = box('height', side(pads, 2, 'padding-bottom')), width = box('width', side(pads, 1, 'padding-right')), left = side(pads, 3, 'padding-left') + side(margins, 3, 'margin-left'), line = say('line-height');
  let { clip, slim } = was;
  if (cuts && !grows) { clip = Math.min(clip, high ?? (line && (long(line, size, size) ?? 1) < 0.1 ? 0 : Infinity)); slim = Math.min(slim, width ?? Infinity); }
  // Such a cell is as wide as the others leave it, and without a width of its own that can be nothing. And a row or a column can be given none.
  if (cuts && ((grows && width !== null && width < size && !say('width')) || /(^|[\s(])0(px|%|\s|$)/.test(['flex', 'flex-basis', 'grid-template-rows', 'grid-template-columns'].map((name) => say(name) ?? '').join(' ')))) odd = true;
  const kept = (name: string, before: number): number => { const value = say(name); return value === undefined || AS_AROUND.test(value) ? before : long(value, wide, size) ?? 0; };
  const seen = say('opacity'), part = seen === undefined || USUAL.test(seen) ? 1 : worth(seen, (number, unit) => (unit === '' ? number : unit === '%' ? number / 100 : null));
  odd ||= part === null;
  const look = {
    colour, ground, shadow, size, clip, slim, opacity: was.opacity * Math.max(0, Math.min(1, part ?? 1)), shift: was.shift + left, indent: kept('text-indent', was.indent), letters: kept('letter-spacing', was.letters), words: kept('word-spacing', was.words),
    gone: was.gone || display === 'none' || (el !== null && el.attrs.hidden !== undefined), blind,
    inline: display ? /^inline$|^contents$/.test(display) : !BLOCKS.has(tag), top: side(pads, 0, 'padding-top') + side(margins, 0, 'margin-top'), high: Math.max(high ?? 0, long(attr('height'), wide, size) ?? 0), cut: grows || /auto|scroll/.test(overflow) ? null : high,
  };
  return { ...look, odd };
}

/** Smaller letters than this nobody reads, and of a line that is cut off at half of its height nobody reads anything. In pixels. */
const SMALL = 5;
/** Colours that are only as light as each other can still be told apart, by most. */
const alike = (one: Colour, other: Colour): boolean => Math.max(Math.abs(one.r - other.r), Math.abs(one.g - other.g), Math.abs(one.b - other.b)) < 64;
/** Why words with this look are not seen. Null: they are. `odd`: nobody can say it for certain. */
function whyUnseen({ colour, ground, shadow, size, opacity, clip, slim, shift, indent, letters, words, gone, blind, odd }: Look): { why: Exclude<Unseen['why'], 'signs' | 'some' | 'perhaps'> | null; odd: boolean } {
  const plain = (why: 'hidden' | 'beside' | 'small') => ({ why, odd: false });
  if (gone || blind || opacity < 0.1 || size <= 0 || clip < size / 2 || slim < size * 0.6) return plain('hidden');
  if (Math.abs(indent) > 400 || shift > 2000 || letters < -0.4 * size || letters > 400 || words > 400) return plain('beside');
  if (size < SMALL) return plain('small');
  const text = { ...colour, a: colour.a * opacity }, near = ground.map((one) => same(text, one)), one = near.every(Boolean) && ground.every((under) => alike(over(text, under), under));
  return { why: one && !shadow ? 'colour' : null, odd: odd || near.some(Boolean) };
}

/** Letters that take no room, and those that only carry a number. */
const SIGNS = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\uffff\u{1d173}-\u{1d17a}]+/gu, TAGGED = /[\u{e0000}-\u{e0fff}]+/gu;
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

const count = (text: string): number => text.replace(/\s/g, '').length;
/** Whether more stands in a box than has room in it, as far as that can be told without a browser. Walks once through all of them. */
function overfull(root: El, looks: Map<El, Look & Box>, wide: number): Set<El> {
  const out = new Set<El>(), lines = (run: number, size: number) => (run ? Math.ceil(run / wide) * 1.2 * size : 0);
  const room = (el: El): { high: number; run: number } => {
    const look = looks.get(el), size = look?.size ?? 14;
    let high = 0, run = 0, side = 0;
    if (look?.gone) return { high, run };
    for (const kid of el.kids) {
      if (typeof kid === 'string') { run += count(kid) * 0.45 * size; continue; }
      if (kid.tag === 'br') { high += run ? lines(run, size) : 1.2 * size; run = 0; continue; }
      const one = room(kid);
      if (looks.get(kid)?.inline ?? true) { high += one.high; run += one.run; } else if (kid.tag === 'td' || kid.tag === 'th') side = Math.max(side, one.high); else { high += lines(run, size) + one.high; run = 0; }
    }
    high += side;
    if (!look || look.inline) return { high, run };
    high += lines(run, size);
    if (look.cut !== null && high + look.top > look.cut + size) out.add(el);
    return { high: look.top + (look.cut ?? Math.max(high, look.high)), run: 0 };
  };
  room(root);
  return out;
}

/** The words of cleaned HTML that a person sees, and what was left out of them. `ms`: so long it may take. What there was no time for is not said. */
export function seenWords(html: string, ms: number = LIMITS.readMs): SeenWords {
  const until = Date.now() + ms, { root, styles } = readHtml(html, until), css = styles.join(''), windows = usualWindows(css), left = new Map<Unseen['why'], number>(), add = (why: Unseen['why'], letters: number) => { if (letters) left.set(why, (left.get(why) ?? 0) + letters); };
  const views = windows.map(({ wide, rules }) => {
    const looks = new Map<El, Look & Box>();
    readLooks(root, css, until, rules, (el, say, blind) => { looks.set(el, lookOf((el.parent && looks.get(el.parent)) ?? START, say, el, wide, blind)); });
    return { looks, full: overfull(root, looks, wide) };
  });
  let perhaps = false;
  const inks = new Map<string, Colour>(), grounds = new Map<string, Colour>(), keep = (all: Map<string, Colour>, one: Colour) => { if (all.size < 200) all.set(`${one.r} ${one.g} ${one.b} ${one.a}`, one); };
  /** `folded`: it shows only when somebody opens it. `full`: for each window, whether a box around it holds more than has room. */
  const visit = (el: El, folded: boolean, full: boolean[]): void => {
    const over = views.map((view, i) => full[i]! || view.full.has(el)), letters = el.kids.reduce((sum, kid) => sum + (typeof kid === 'string' ? count(kid) : 0), 0);
    el.gone = false; el.quiet = false;
    if (letters) {
      const said = views.map(({ looks }) => { const look = looks.get(el); return look ? { look, ...whyUnseen(look) } : { look: START, why: 'hidden' as const, odd: false }; }), shown = said.filter((one) => one.why === null);
      if (!shown.length) { add(said[0]!.why!, letters); el.quiet = true; } else {
        if (folded || shown.length < said.length) add('some', letters);
        perhaps ||= said.some((one, i) => one.why === null && (one.odd || over[i]));
        for (const { look } of shown) { keep(inks, look.colour); for (const one of look.ground) keep(grounds, one); }
      }
    }
    const closed = el.tag === 'details' && el.attrs.open === undefined, title = el.kids.find((kid) => typeof kid !== 'string' && kid.tag === 'summary');
    for (const kid of el.kids) if (typeof kid !== 'string') visit(kid, folded || (closed && kid !== title), over);
  };
  visit(root, false, views.map(() => false));
  // A rule that is not read here can stand for any of the words.
  if (inks.size) perhaps ||= unreadRules(css, new Set(windows.flatMap(({ rules }) => [...rules]))).some((say) => {
    const look = lookOf(START, say, null, 1200, /^(hidden|collapse)$/.test(say('visibility') ?? ''));
    return whyUnseen(look).why !== null || (say('color') !== undefined && [...grounds.values()].some((one) => same(look.colour, one))) || (look.ground !== START.ground && [...inks.values()].some((one) => look.ground.some((under) => same(one, under))));
  });
  const { text, coded } = plainly(textOf(root));
  add('signs', coded);
  if (perhaps) left.set('perhaps', 0);
  return { text, left: [...left].map(([why, letters]) => ({ why, letters })) };
}
