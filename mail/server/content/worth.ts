/** What the values of a style are worth, as far as a person's eyes are concerned: a length in pixels, a colour, and whether two colours can be told apart. For `unseen.ts`. Null always means: this can not be read here. */

/** Works out one number, also in `calc`, `min`, `max` and `clamp`: outside of them there is nothing to work out. `unit` says what a number with a unit is worth. */
export function worth(text: string, unit: (number: number, unit: string) => number | null): number | null {
  let at = 0;
  const OPEN = /(calc|min|max|clamp)?\(\s*/y, NUMBER = /([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z]+|%)?\s*/y;
  const take = (what: RegExp) => { what.lastIndex = at; const found = what.exec(text); if (found) at = what.lastIndex; return found; }, mark = (marks: string) => { const one = text[at] ?? ''; if (!one || !marks.includes(one)) return ''; at++; while (text[at] === ' ') at++; return one; };
  const one = (): number => {
    const open = take(OPEN);
    if (!open) { const found = take(NUMBER); return found ? unit(Number(found[1]), found[2] ?? '') ?? NaN : NaN; }
    const all = [sum()];
    while (mark(',')) all.push(sum());
    if (!mark(')')) return NaN;
    switch (open[1]) { case 'min': return Math.min(...all); case 'max': return Math.max(...all); case 'clamp': return all.length === 3 ? Math.max(all[0]!, Math.min(all[1]!, all[2]!)) : NaN; default: return all.length === 1 ? all[0]! : NaN; }
  };
  const part = (): number => { let out = one(); for (let sign; (sign = mark('*/'));) { const by = one(); out = sign === '*' ? out * by : out / by; } return out; };
  const sum = (): number => { let out = part(); for (let sign; (sign = mark('+-'));) { const by = part(); out = sign === '+' ? out + by : out - by; } return out; };
  const out = text.startsWith('(') ? NaN : one();
  return at === text.length && Number.isFinite(out) ? out : null;
}

const UNITS: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 37.8, mm: 3.78, q: 0.945, rem: 16, rex: 8, rch: 8, ric: 16, rcap: 11, rlh: 19 }, OF_LETTERS: Record<string, number> = { em: 1, ex: 0.5, ch: 0.5, cap: 0.7, ic: 1, lh: 1.2 };
/** A length in pixels. `letters`: how large the letters are there. `whole`: what a part (%) is a part of. `wide`: the window. `root`: how large the letters of the page are, for `rem`. */
export const pixels = (text: string, letters: number, whole: number, wide: number, root = 16): number | null => worth(text, (number, unit) => {
  const one = unit in UNITS ? UNITS[unit]! * (/^r/.test(unit) ? root / 16 : 1) : (unit in OF_LETTERS ? OF_LETTERS[unit]! * letters : unit === '%' ? whole / 100 : /^[sld]?v[wi]$/.test(unit) ? wide / 100 : null);
  return one === null ? null : number * one;
});

export type Colour = { r: number; g: number; b: number; a: number };
/** Every name that browsers know, and those of the paper and the ink. */
const NAMES = new Map(`aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00
chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f
darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969
dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c
indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1
lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd
mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080
oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6
purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090
snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32
transparent 00000000 canvas ffffff window ffffff field ffffff canvastext 000000 windowtext 000000 fieldtext 000000`.split(/\s+/).flatMap((one, i, all) => (i % 2 ? [] : [[one, all[i + 1]!] as const])));

function hex(digits: string): Colour | null {
  const long = digits.length < 5 ? [...digits].map((one) => one + one).join('') : digits, at = (i: number) => parseInt(long.slice(i, i + 2), 16);
  return /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(long) ? { r: at(0), g: at(2), b: at(4), a: long.length === 8 ? at(6) / 255 : 1 } : null;
}
const wheel = (h: number, s: number, l: number, a: number): Colour => { const one = (n: number) => { const k = (((n + h / 30) % 12) + 12) % 12; return (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; }; return { r: one(0), g: one(8), b: one(4), a }; };
const TURNS: Record<string, number> = { '': 1, deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };
/** One colour, or null for what is none that is known here. */
export function colourOf(raw: string): Colour | null {
  const text = raw.trim().toLowerCase(), name = NAMES.get(text);
  if (name) return hex(name);
  if (/^#?[0-9a-f]{3,8}$/.test(text)) return hex(text.replace('#', ''));
  const [, kind = '', inside = ''] = /^([a-z]+)\((.*)\)$/s.exec(text) ?? [], parts = inside.match(/(?:calc|min|max|clamp)?\((?:[^()]|\([^()]*\))*\)|[^\s,/()]+/g) ?? [];
  if (parts.length < 3) return null;
  let known = true;
  /** `whole`: what 100% is. */
  const number = (i: number, whole: number, most = whole): number => { const part = parts[i]!; if (part === 'none') return 0; const out = worth(part, (value, unit) => (unit === '%' ? value / 100 * whole : unit === '' ? value : null)); known &&= out !== null; return Math.max(0, Math.min(most, out ?? 0)); };
  const turn = (i: number): number => { const part = parts[i]!; if (part === 'none') return 0; const out = worth(part, (value, unit) => (TURNS[unit] === undefined ? null : value * TURNS[unit])); known &&= out !== null; return out ?? 0; }, clear = () => (parts.length > 3 ? number(3, 1) : 1);
  // Of the last ones how light they are says enough.
  const grey = (light: number): Colour => ({ r: light * 255, g: light * 255, b: light * 255, a: clear() });
  const made = /^rgba?$/.test(kind) ? { r: number(0, 255), g: number(1, 255), b: number(2, 255), a: clear() } : /^hsla?$/.test(kind) ? wheel(turn(0), number(1, 100) / 100, number(2, 100) / 100, clear())
    : kind === 'hwb' ? mixed(wheel(turn(0), 1, 0.5, clear()), number(1, 100) / 100, number(2, 100) / 100) : /^ok(lab|lch)$/.test(kind) ? grey(number(0, 1)) : /^(lab|lch)$/.test(kind) ? grey(number(0, 100) / 100) : null;
  return known ? made : null;
}
/** A colour with so much white and so much black in it. */
function mixed({ r, g, b, a }: Colour, white: number, black: number): Colour {
  const all = white + black, one = (value: number) => (all >= 1 ? white / all * 255 : value * (1 - all) + white * 255);
  return { r: one(r), g: one(g), b: one(b), a };
}
/** What is seen of a colour that lets something of the one under it through. */
export const over = (top: Colour, under: Colour): Colour => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
const light = ({ r, g, b }: Colour): number => { const one = (value: number) => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; }; return 0.2126 * one(r) + 0.7152 * one(g) + 0.0722 * one(b); };
/** Two colours that nobody can tell apart in a text. Black on white is 21, and what is made to be read is over 3. */
const SAME = 1.2;
export const same = (text: Colour, ground: Colour, most = SAME): boolean => { const a = light(over(text, ground)), b = light(ground); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < most; };
