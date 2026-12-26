/**
 * The words of a mail for somebody who reads it without eyes: an assistant. A person who looks at the mail does not see white words on white, words of one pixel, or words that stand beside the page. An assistant would read them like all the others,
 * and that is what some mail is written for. So they are left out here, and it is said that something was left out.
 * What has no sight at all (`display: none` and its like) is known already: `markSeen` in css.ts has found it. This looks at colours, sizes and places too. It is asked only for assistants: where it errs, a person still sees everything.
 */
import { readLooks } from './css.ts';
import { LIMITS } from './limits.ts';
import { textOf } from './text.ts';
import { El, readHtml } from './tree.ts';

/** Why words were left out. `signs`: letters that nobody sees and that can carry words. `perhaps`: the sheet says something that is not read here, so some of the words that stand here may not be seen. */
export type Unseen = { why: 'hidden' | 'colour' | 'small' | 'beside' | 'signs' | 'perhaps'; letters: number };
export type SeenWords = { text: string; left: Unseen[] };

type Colour = { r: number; g: number; b: number; a: number };
/** The names of light colours, which vanish on paper, and the few that everybody uses. Any other name counts as seen, except on itself. */
const NAMES: Record<string, string> = {
  white: 'ffffff', snow: 'fffafa', ivory: 'fffff0', ghostwhite: 'f8f8ff', whitesmoke: 'f5f5f5', floralwhite: 'fffaf0', mintcream: 'f5fffa', azure: 'f0ffff', aliceblue: 'f0f8ff', honeydew: 'f0fff0', seashell: 'fff5ee', lavenderblush: 'fff0f5',
  linen: 'faf0e6', oldlace: 'fdf5e6', cornsilk: 'fff8dc', lightyellow: 'ffffe0', lightcyan: 'e0ffff', beige: 'f5f5dc', lemonchiffon: 'fffacd', papayawhip: 'ffefd5', antiquewhite: 'faebd7', lavender: 'e6e6fa', mistyrose: 'ffe4e1', gainsboro: 'dcdcdc',
  black: '000000', gray: '808080', grey: '808080', silver: 'c0c0c0', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00', navy: '000080', maroon: '800000', transparent: '00000000',
};
const PAPER: Colour = { r: 255, g: 255, b: 255, a: 1 }, INK: Colour = { r: 0, g: 0, b: 0, a: 1 }, LINK: Colour = { r: 0, g: 0, b: 238, a: 1 };

function hex(digits: string): Colour | null {
  const long = digits.length < 5 ? [...digits].map((one) => one + one).join('') : digits, at = (i: number) => parseInt(long.slice(i, i + 2), 16);
  return /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(long) ? { r: at(0), g: at(2), b: at(4), a: long.length === 8 ? at(6) / 255 : 1 } : null;
}
/** One colour, or null for what is none that is known here. */
export function colourOf(raw: string): Colour | null {
  const text = raw.trim().toLowerCase(), name = NAMES[text], [, kind = '', inside = ''] = /^([a-z]+)\(([^()]*)\)$/.exec(text) ?? [];
  if (name) return hex(name);
  if (/^#?[0-9a-f]{3,8}$/.test(text)) return hex(text.replace('#', ''));
  if (!kind) return null;
  const parts = inside.split(/[\s,/]+/).filter(Boolean), number = (i: number, whole: number) => { const one = parts[i] ?? '', value = parseFloat(one); return Number.isNaN(value) ? 0 : one.endsWith('%') ? value / 100 * whole : value; };
  const a = parts.length > 3 ? number(3, 1) : 1;
  if (kind.startsWith('rgb')) return { r: number(0, 255), g: number(1, 255), b: number(2, 255), a };
  const grey = (light: number): Colour => ({ r: light * 255, g: light * 255, b: light * 255, a });
  // Of these how light they are says enough.
  if (kind.startsWith('ok')) return grey(number(0, 1));
  if (kind === 'lab' || kind === 'lch') return grey(number(0, 100) / 100);
  if (kind.startsWith('hsl')) {
    const h = number(0, 360) / 30, s = parseFloat(parts[1] ?? '0') / 100, l = parseFloat(parts[2] ?? '0') / 100, one = (n: number) => { const k = (n + h) % 12; return (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; };
    return { r: one(0), g: one(8), b: one(4), a };
  }
  return null;
}
/** What is seen of a colour that lets something of the one under it through. */
const over = (top: Colour, under: Colour): Colour => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
const light = ({ r, g, b }: Colour): number => { const one = (value: number) => { const part = Math.max(0, Math.min(255, value)) / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; }; return 0.2126 * one(r) + 0.7152 * one(g) + 0.0722 * one(b); };
/** Two colours that nobody can tell apart in a text. Black on white is 21, and what is made to be read is over 3. */
const SAME = 1.2;
const same = (text: Colour, ground: Colour): boolean => { const a = light(over(text, ground)), b = light(ground); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < SAME; };

/** What the ground is made of: one colour, or a run of several, which counts as what lies between them. A picture from a file is not loaded before a person asks for it, so what lies under it counts. */
function groundOf(value: string, under: Colour): Colour {
  const plain = value.replace(/url\([^()]*\)/g, ' '), all = [...plain.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\([^()]*\)|\b(?:ok)?l(?:ab|ch)\([^()]*\)|\b[a-z]+\b/g)].flatMap(([one]) => colourOf(one) ?? []);
  const mean = (of: (one: Colour) => number) => all.reduce((sum, one) => sum + of(one), 0) / all.length;
  return all.length ? over({ r: mean((one) => one.r), g: mean((one) => one.g), b: mean((one) => one.b), a: mean((one) => one.a) }, under) : under;
}

/** Smaller letters than this nobody reads. In pixels. */
const SMALL = 5;
const pixels = (value: string | undefined, around: number): number | null => {
  const [, digits, unit = ''] = /^([+-]?[\d.]+)([a-z%]*)$/.exec(value ?? '') ?? [], number = Number(digits ?? NaN);
  if (Number.isNaN(number)) return null;
  return number * ({ px: 1, '': 1, pt: 4 / 3, pc: 16, in: 96, cm: 37.8, mm: 3.78, em: around, '%': around / 100, rem: 16, ex: around / 2, ch: around / 2 }[unit] ?? 16);
};

/** How the words that stand right in an element look. */
type Look = { colour: Colour; ground: Colour; size: number; none: boolean; beside: boolean };
const START: Look = { colour: INK, ground: PAPER, size: 16, none: false, beside: false };
function lookOf(was: Look, look: (name: string) => string | undefined, el: El | null): Look {
  const size = pixels(look('font-size'), was.size) ?? was.size, attr = (name: string) => el?.attr(name).trim() ?? '';
  const ground = [look('background-color') ?? attr('bgcolor'), look('background-image')].reduce<Colour>((under, one) => (one ? groundOf(one, under) : under), was.ground);
  const own = look('color') ?? ((el?.tag === 'font' && attr('color')) || (el?.tag === 'body' && attr('text')) || ''), colour = (own && colourOf(own)) || (own ? INK : el?.tag === 'a' && el.attrs.href !== undefined ? LINK : was.colour);
  const cut = /hidden|clip/.test(look('overflow') ?? ''), no = (name: string, most: number) => { const value = look(name), is = value?.endsWith('%') ? parseFloat(value) : pixels(value, size); return is !== null && is < most; };
  return {
    size, ground, colour,
    none: was.none || Number(look('opacity') ?? 1) < 0.1 || (cut && (no('height', 4) || no('max-height', 4) || no('width', 4) || no('max-width', 4) || no('line-height', 0.1))),
    beside: Math.abs(pixels(look('text-indent'), size) ?? (was.beside ? Infinity : 0)) > 400 || (pixels(look('letter-spacing'), size) ?? 0) < -0.4 * size,
  };
}
const whyUnseen = ({ colour, ground, size, none, beside }: Look): Exclude<Unseen['why'], 'signs' | 'perhaps'> | null => (none ? 'hidden' : beside ? 'beside' : size < SMALL ? 'small' : same(colour, ground) ? 'colour' : null);

/** Letters that take no room, and those that only carry a number. Joiners belong into words of some languages and into pictures of faces, one at a time. */
const SIGNS = /[\u00ad\u034f\u115f\u1160\u17b4\u17b5\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\uffff]|[\u200c\u200d\ufe00-\ufe0f]{2,}|[\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/gu;
/** Those of them that can stand for letters. Mail of every kind is filled up with the others. */
const CODED = /[\ufe00-\ufe0f]{2,}|[\u{e0000}-\u{e0fff}]/gu;
/** A text without the signs that nobody sees in it. */
export const withoutSigns = (text: string): string => text.replace(SIGNS, '');

const count = (text: string): number => text.replace(/\s/g, '').length;
/** The words of cleaned HTML that a person sees, and what was left out of them. */
export function seenWords(html: string): SeenWords {
  const until = Date.now() + LIMITS.readMs, { root, styles } = readHtml(html, until), looks = new Map<El, Look>(), left = new Map<Unseen['why'], number>(), add = (why: Unseen['why'], letters: number) => { if (letters) left.set(why, (left.get(why) ?? 0) + letters); };
  const { unread } = readLooks(root, styles.join(''), until, (el, look) => { looks.set(el, lookOf((el.parent && looks.get(el.parent)) ?? START, look, el)); });
  const visit = (el: El, gone: boolean): void => {
    const look = looks.get(el), here = gone || el.gone;
    // What there was no time for is not said.
    const why = here || el.quiet ? 'hidden' : look ? whyUnseen(look) : 'hidden';
    if (why) { for (const kid of el.kids) if (typeof kid === 'string') add(why, count(kid)); el.quiet = true; }
    for (const kid of el.kids) if (typeof kid !== 'string') visit(kid, here);
  };
  visit(root, false);
  if (unread.some((look) => look('display') === 'none' || /^(hidden|collapse)$/.test(look('visibility') ?? '') || whyUnseen(lookOf(START, look, null)))) left.set('perhaps', 0);
  const text = textOf(root), coded = [...text.matchAll(CODED)].reduce((sum, [one]) => sum + [...one].length, 0);
  if (coded) add('signs', coded);
  return { text: withoutSigns(text), left: [...left].map(([why, letters]) => ({ why, letters })) };
}
