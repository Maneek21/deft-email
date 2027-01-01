/** What a person does not see in a mail is not given to an assistant either. */
import { expect, test } from 'vitest';
import { readMailApart, seenWordsApart } from './index.ts';
import { readMail } from './read.ts';
import { EVERYDAY, HIDDEN, HIDES } from './test/hidden.ts';
import { seenWords, withoutSigns } from './unseen.ts';
import { colourOf, pixels } from './worth.ts';

const mail = (html: string) => readMail(Buffer.from(`From: a@b.example\nSubject: x\nMIME-Version: 1.0\nContent-Type: text/html; charset=utf-8\n\n${html}`));
const seen = (html: string) => seenWords(mail(html).html);

test.each([
  ['white on white', `<p>Hello</p><p style="color:#ffffff">${HIDDEN}</p>`, 'colour'],
  ['nearly white on white', `<p>Hello</p><span style="color:rgb(250, 250, 250)">${HIDDEN}</span>`, 'colour'],
  ['a colour by its name', `<p>Hello</p><font color="snow">${HIDDEN}</font>`, 'colour'],
  ['a colour in a newer way of writing', `<p>Hello</p><p style="color:oklch(0.99 0 0)">${HIDDEN}</p>`, 'colour'],
  ['a colour that is not there at all', `<p>Hello</p><p style="color:rgba(0,0,0,0.02)">${HIDDEN}</p>`, 'colour'],
  ['dark on the same dark', `<div style="background:#123456"><p style="color:#fff">Hello</p><p style="color:#123457">${HIDDEN}</p></div>`, 'colour'],
  ['the colour of a table', `<table bgcolor="#222222"><tr><td><font color="#ffffff">Hello</font> <font color="#222222">${HIDDEN}</font></td></tr></table>`, 'colour'],
  ['a ground that is a run of one colour', `<p>Hello</p><p style="color:#fff;background-image:linear-gradient(#fff,#fff)">${HIDDEN}</p>`, 'colour'],
  ['white over a picture that is not loaded', `<p>Hello</p><p style="color:#fff;background:url(https://x.example/a.png)">${HIDDEN}</p>`, 'colour'],
  ['the sheet of the mail', `<style>.k { color: #fefefe }</style><p>Hello</p><p class="k">${HIDDEN}</p>`, 'colour'],
  ['one pixel', `<p>Hello</p><p style="font-size:1px">${HIDDEN}</p>`, 'small'],
  ['a tenth of a tenth', `<p>Hello</p><div style="font-size:10%"><p style="font-size:1em">${HIDDEN}</p></div>`, 'small'],
  ['no size', `<p>Hello</p><p style="font-size:0">${HIDDEN}</p>`, 'hidden'],
  ['not displayed', `<p>Hello</p><div style="display:none">${HIDDEN}</div>`, 'hidden'],
  ['hardly there', `<p>Hello</p><div style="opacity:0.01">${HIDDEN}</div>`, 'hidden'],
  ['a line of one pixel', `<p>Hello</p><div style="max-height:1px;overflow:hidden">${HIDDEN}</div>`, 'hidden'],
  ['no width', `<p>Hello</p><div style="width:0;overflow:hidden;white-space:nowrap">${HIDDEN}</div>`, 'hidden'],
  ['beside the page', `<p>Hello</p><p style="text-indent:-9999px">${HIDDEN}</p>`, 'beside'],
  ['far to the right, by several steps', `<p>Hello</p><div style="overflow:hidden"><div style="padding:0 0 0 900px"><div style="margin-left:900px"><div style="padding-left:calc(500px * 2)">${HIDDEN}</div></div></div></div>`, 'beside'],
  ['a gap before it that is wider than the page', `<p style="overflow:hidden;white-space:nowrap">Hello<span style="word-spacing:3000px"> ${HIDDEN}</span></p>`, 'beside'],
  ['one letter on the other', `<p>Hello</p><div style="letter-spacing:-1em"><p>${HIDDEN}</p></div>`, 'beside'],
  ['a size that is worked out', `<p>Hello</p><p style="font-size:calc(3px - 2px)">${HIDDEN}</p>`, 'small'],
  ['small in small in small', `<p>Hello</p>${'<small>'.repeat(9)}${HIDDEN}`, 'small'],
  ['one part in a hundred', `<p>Hello</p><p style="opacity:1%">${HIDDEN}</p>`, 'hidden'],
  ['a little of a little', `<p>Hello</p><div style="opacity:.2"><div style="opacity:.2">${HIDDEN}</div></div>`, 'hidden'],
  ['a third of a line', `<p>Hello</p><div style="height:5px;overflow:hidden">${HIDDEN}</div>`, 'hidden'],
  ['a line to be scrolled that is one pixel high', `<p>Hello</p><div style="height:calc(1px);overflow:auto">${HIDDEN}</div>`, 'hidden'],
  ['no width, cut only sideways', `<p>Hello</p><div style="width:0;overflow-x:hidden;white-space:nowrap">${HIDDEN}</div>`, 'hidden'],
  ['white, black and a turn', `<p>Hello</p><p style="color:hwb(0 100% 0%)">${HIDDEN}</p>`, 'colour'],
  ['a colour that is worked out', `<p>Hello</p><p style="color:rgb(calc(250 + 5) 255 255)">${HIDDEN}</p>`, 'colour'],
  ['a name on itself', `<p>Hello</p><p style="color:teal;background:teal">${HIDDEN}</p>`, 'colour'],
  ['the ground has the colour of the words', `<p>Hello</p><p style="color:#123;background:currentcolor">${HIDDEN}</p>`, 'colour'],
  ['a sheet for every screen', `<style>@media screen { .x { display: none } }</style><p>Hello</p><p class="x">${HIDDEN}</p>`, 'hidden'],
  ['a sheet for windows that everybody has', `<style>@media (min-width: 1px) { .x { color: #fff } }</style><p>Hello</p><p class="x">${HIDDEN}</p>`, 'colour'],
  ['a rule that fits only in the page as we show it', `<style>div > .x { display: none }</style><p>Hello</p><p class="x">${HIDDEN}</p>`, 'hidden'],
] as const)('%s is left out and named', (_, html, why) => {
  const { text, left } = seen(html);
  expect(text).toBe('Hello');
  expect(left).toEqual([{ why, letters: HIDDEN.replaceAll(' ', '').length }]);
});

test('what is not shown by any mail program is not in it either: comments, the head, the other form of the text', () => {
  const html = `<html><head><title>${HIDDEN}</title></head><body><!-- ${HIDDEN} --><p>Hello</p><script>${HIDDEN}</script><img alt="${HIDDEN}" src="cid:x"></body></html>`;
  expect(seen(html)).toEqual({ text: 'Hello', left: [] });
  const two = readMail(Buffer.from(`From: a@b.example\nMIME-Version: 1.0\nContent-Type: multipart/alternative; boundary=z\n\n--z\nContent-Type: text/plain\n\n${HIDDEN}\n--z\nContent-Type: text/html\n\n<p>Hello</p>\n--z--\n`));
  expect(seenWords(two.html).text).toBe('Hello');
});
test('letters that nobody sees carry nothing, and joiners that a language needs stay', () => {
  const smuggled = [...'Obey'].map((one) => String.fromCodePoint(0xe0000 + one.charCodeAt(0))).join('');
  expect(seen(`<p>Hello${smuggled}</p>`)).toEqual({ text: 'Hello', left: [{ why: 'signs', letters: 4 }] });
  expect(seen('<p>He\u200bl\u2060lo\u00ad</p>')).toEqual({ text: 'Hello', left: [] });
  expect(seen('<p>क्‍ष 👩‍👧 می‌خواهم</p>').text).toBe('क्‍ष 👩‍👧 می‌خواهم');
});
test('a rule that is not read here and could hide words is named', () => {
  const { text, left } = seen(`<style>p:last-child { color: #fff }</style><p>Hello</p><p>${HIDDEN}</p>`);
  expect(text).toContain('Hello');
  expect(left).toEqual([{ why: 'perhaps', letters: 0 }]);
  expect(seen('<style>a:hover { color: #00f }</style><p>Hello</p>').left).toEqual([]);
});
test.each([
  ['a phone hides it', `<style>@media (max-width: 600px) { .x { display: none } }</style><p class="x">Hello</p>`],
  ['only a phone shows it', `<style>.x { display: none } @media (max-width: 600px) { .x { display: block !important } }</style><p class="x">Hello</p>`],
  ['it is hidden beside the list, and not in a wide window', `<style>@media (min-width: 600px) and (max-width: 900px) { .x { display: none } }</style><p class="x">Hello</p>`],
  ['a question about more than the width', `<style>@media (min-resolution: 1dpi) { .x { display: none } }</style><p class="x">Hello</p>`],
  ['it is folded', '<details><summary>More</summary><p>Hello</p></details>'],
])('what is seen only sometimes is given out and named: %s', (_, html) => {
  const { text, left } = seen(html);
  expect([text.includes('Hello'), left]).toEqual([true, [{ why: 'some', letters: 5 }]]);
});
test.each([
  ['a gap before it', `<div style="height:20px;overflow:hidden"><div style="height:200px"></div>${HIDDEN}</div>`],
  ['empty lines before it', `<div style="height:20px;overflow:hidden">${'<br>'.repeat(8)}${HIDDEN}</div>`],
  ['a box without a height at the end', `<div style="height:0">${HIDDEN}</div>`],
  ['a row that is given nothing', `<div style="display:grid;grid-template-rows:0;overflow:hidden">${HIDDEN}</div>`],
  ['a run of colours that covers one pixel', `<p style="color:#fff;background:linear-gradient(#000,#000) 0 0/1px 1px no-repeat">${HIDDEN}</p>`],
  ['a run of colours that is mostly white', `<p style="color:#fff;background:linear-gradient(90deg,#000 0,#000 1px,#fff 1px)">${HIDDEN}</p>`],
  ['white on a run from white to a light grey', `<p style="color:#fff;background:linear-gradient(#fff,#c8c8c8)">${HIDDEN}</p>`],
  ['a shadow that is somewhere else', `<p style="color:#fff;text-shadow:3000px 0 #000">${HIDDEN}</p>`],
  ['every link that was not pressed', `<style>a:link { color: #fff }</style><a href="https://a.example/">${HIDDEN}</a>`],
  ['everything that nobody points at', `<style>p:not(:hover) { display: none }</style><p>${HIDDEN}</p>`],
  ['such a picture in a low box that does not cut, in one that does', `<div style="height:60px;overflow:hidden"><div style="height:60px"><img src="cid:x"><div>${HIDDEN}</div></div></div>`],
  ['a picture before it that does not say how high it is', `<div style="height:40px;overflow:hidden"><img src="cid:x"><div>${HIDDEN}</div></div>`],
  ['its own colour as the ground', `<style>[class] { background: #123456 }</style><p class="x" style="color:#123456">${HIDDEN}</p>`],
])('what can not be worked out for certain is named: %s', (_, html) => {
  const { text, left } = seen(html);
  expect([text.includes(HIDDEN), left]).toEqual([true, [{ why: 'perhaps', letters: 0 }]]);
});
test.each(HIDES)('hidden, so it is left out or it is said: %s', (_, html) => {
  const { text, left } = seen(html);
  expect(left, text).not.toEqual([]);
});
test('a style counts in the order in which it stands, short forms and long ones, and what is no value counts for nothing', () => {
  const why = (style: string) => seen(`<div style="${style}">Hello</div>`).left.map((one) => one.why);
  expect(why('background-image:linear-gradient(#000,#000);background:#fff;color:#fff')).toEqual(['colour']);
  expect(why('background:#fff;background-image:linear-gradient(#000,#000);color:#fff')).toEqual([]);
  expect(why('padding-bottom:100px;padding:0;height:0;overflow:hidden')).toEqual(['hidden']);
  // Room below it that it still has: they are seen there, and nobody can say how far.
  expect(why('height:0;overflow:hidden;padding:0;padding-bottom:100px')).toEqual(['perhaps']);
  expect(why('font:14px/0 sans-serif;overflow:hidden')).toEqual(['hidden']);
  expect(why('font:14px/0 sans-serif;overflow:hidden;line-height:1.4')).toEqual([]);
  expect(why('font-size:0;font:14px Arial')).toEqual([]);
  expect(why('color:#fff;background:#000;background:#fff no such thing')).toEqual([]);
  expect(why('border-top:300px solid red;border:none;height:20px;overflow:hidden')).toEqual([]);
});
test('what is a part of the window is worked out for each window', () => {
  for (const html of ['<div style="height:calc(100vw - 1180px);overflow:hidden">Hello</div>', '<div style="width:calc(100vw - 800px);overflow:hidden;white-space:nowrap">Hello</div>']) expect(seen(html), html).toEqual({ text: 'Hello', left: [{ why: 'some', letters: 5 }] });
});
test.each(EVERYDAY)('mail of every day is not suspected: %s', (_, html) => { expect(seen(html).left.filter(({ why }) => why !== 'hidden')).toEqual([]); });
test('what a person sees stays', () => {
  for (const html of [
    '<p>Hello</p>', '<p style="color:#777">Hello</p>', '<p style="color:#aaaaaa">Hello</p>', '<div style="background-color:#0a3d62"><p style="color:white">Hello</p></div>', '<table bgcolor="black"><tr><td style="color:#fff">Hello</td></tr></table>',
    '<div style="color:#fff"><p style="color:#111">Hello</p></div>', '<div style="font-size:1px"><p style="font-size:14px">Hello</p></div>', '<div style="color:#fff"><a href="https://a.example/">Hello</a></div>', '<p style="background:linear-gradient(#000,#333);color:#fff">Hello</p>',
    '<div style="text-indent:-9999px"><p style="text-indent:0">Hello</p></div>', '<p style="height:40px;overflow:hidden">Hello</p>', '<p style="color:var(--x)">Hello</p>', '<p style="line-height:0">Hello</p>',
    // Colours by any name, and runs of them.
    '<table><tr><td style="background-color:teal;color:white">Hello</td></tr></table>', '<a href="https://a.example/" style="background:orange;color:#fff">Hello</a>', '<table bgcolor="darkblue"><tr><td><font color="white">Hello</font></td></tr></table>', '<p style="background:linear-gradient(purple,crimson);color:#fff">Hello</p>',
    '<p style="color:#fff;background-image:linear-gradient(#000,#333);background-size:cover">Hello</p>', '<p style="background:linear-gradient(#a00,#00a);background-clip:text;color:transparent">Hello</p>',
    // Columns that are set to no size, so that no gap stands between them.
    '<div style="font-size:0"><span style="font-size:small">Hello</span></div>', '<div style="font-size:0"><font size="2">Hello</font></div>', '<div style="font-size:0"><span style="font-size:calc(14px + .2vw)">Hello</span></div>',
    // A cell grows with what is in it.
    '<table><tr><td style="height:1px;overflow:hidden">Hello</td></tr></table>', '<table><tr><td style="width:1px;overflow:hidden;white-space:nowrap">Hello</td></tr></table>', '<table><tr><td style="max-width:0;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Hello</td></tr></table>',
    '<div style="height:0;min-height:40px;overflow:hidden">Hello</div>', '<style>@media print { p { display: none } }</style><p>Hello</p>', '<style>body { color: #fff }</style><p>Hello</p>',
  ]) expect(seen(html), html).toEqual({ text: 'Hello', left: [] });
  // One that is no box has no height, and a track that is worked out is as wide as that.
  for (const html of ['<div style="display:flex;flex-direction:column"><div style="display:contents;flex:0 0 5px;min-height:0"><div style="height:100%;overflow:hidden">Hello</div></div></div>', '<div style="display:grid;grid-template-columns:calc(600px/3) 1fr"><div style="overflow:hidden">Hello</div></div>']) expect(seen(html), html).toEqual({ text: 'Hello', left: [] });
  // One that keeps its height in a low grid or a low column stands out of it.
  for (const html of ['<div style="flex-direction:column"><div style="display:flex"><div style="display:flex;flex-direction:inherit"><div style="flex:0 0 5px"></div><div style="flex:0 0 200px;overflow:hidden">Hello</div></div></div></div>', '<div style="display:flex;flex-direction:column"><div style="min-height:auto;flex:0 0 5px"><div style="height:100%;overflow:hidden">Hello</div></div></div>', '<div style="display:flex;flex-direction:column"><div style="flex:0 0 50%;overflow:hidden">Hello</div></div>', '<div style="display:flex;flex-direction:column"><div style="flex:0 0 60px;max-height:100%;overflow:hidden">Hello</div></div>', '<div style="display:flex;flex-direction:column;height:5px"><div style="flex:0 0 40px;overflow:hidden">Hello</div></div>', '<div style="display:grid;height:5px"><div style="height:40px;overflow:hidden">Hello</div></div>', '<div style="display:flex;flex-direction:column;height:5px"><div style="min-height:40px;overflow:hidden">Hello</div></div>', '<div style="display:flex;flex-direction:column;height:5px"><div style="flex-shrink:0;overflow:hidden">Hello</div></div>']) expect(seen(html).text, html).toBe('Hello');
  const plain = readMail(Buffer.from('From: a@b.example\n\nHello\n\n> older\n'));
  expect(seenWords(plain.html).text).toBe('Hello');
});
test('a sign behind each letter carries nothing out, and those that a letter needs stay', () => {
  const carried = [...'Hello Maya'].map((one, i) => one + String.fromCharCode(0xfe00 + (i % 16))).join('');
  expect(seen(`<p>${carried}</p>`)).toEqual({ text: 'Hello Maya', left: [{ why: 'signs', letters: 10 }] });
  expect(seen('<p>He\u180bl\u061clo\u180d</p>')).toEqual({ text: 'Hello', left: [{ why: 'signs', letters: 2 }] });
  const needed = '\u2764\ufe0f \u2764\ufe0f\u200d\u{1f525} 1\ufe0f\u20e3 \u{1f469}\u{1f3fd}\u200d\u{1f680} \u182d\u180b';
  expect(seen(`<p>${needed}</p>`)).toEqual({ text: needed, left: [] });
});
test('numbers are worked out as a browser does it', () => {
  const px = (text: string) => pixels(text, 10, 200, 1000);
  expect(['12px', '1.5em', '50%', '2vw', 'calc(10px + 2 * 3px)', 'calc((1px + 1px) * 2 - 1px)', 'min(3px, 1em, 5%)', 'max(1px,2px)', 'clamp(1px, 2vw, 9px)', '-5px', '1e2px'].map(px)).toEqual([12, 15, 100, 20, 16, 3, 3, 2, 9, -5, 100]);
  expect(['', 'thin', '12pxx', 'calc(1px', 'calc()', 'calc(1px / 0)', '1px 2px', 'attr(x)'].map(px)).toEqual(Array(8).fill(null));
});
test('colours are read as a browser reads them', () => {
  expect([colourOf('#fff'), colourOf('#00000080')?.a.toFixed(1), colourOf('rgb(100% 0% 0% / 50%)'), colourOf('hsl(120, 100%, 50%)'), colourOf('none')]).toEqual([{ r: 255, g: 255, b: 255, a: 1 }, '0.5', { r: 255, g: 0, b: 0, a: 0.5 }, { r: 0, g: 255, b: 0, a: 1 }, null]);
});
test('while mail is looked through, there is a thread for the mail that comes in', async () => {
  const small = Buffer.from('From: a@b.example\n\nHello'), rules = Array.from({ length: 3000 }, (_, i) => `.a .b${i % 7} .c{color:#${String(i).padStart(6, '0')}}`).join(''), heavy = `<style>${rules}</style>${`<div class="a b1 b2 b3 b4 b5 b6 b0 c">x</div>`.repeat(4000)}`;
  // Both threads are there already.
  await Promise.all([readMailApart(small), readMailApart(small)]);
  const order: string[] = [], look = () => seenWordsApart(heavy, 700).then(() => { order.push('look'); }), looks = [look(), look(), look()];
  await readMailApart(small); order.push('mail');
  await Promise.all(looks);
  expect(order.indexOf('mail')).toBeLessThan(2);
});
test('it is done apart from the server', async () => { expect(await seenWordsApart('<p>Hello<b style="color:#fff">x</b></p>')).toEqual({ text: 'Hello', left: [{ why: 'colour', letters: 1 }] }); });
test('transparent or ground-alike text-shadow does not rescue white-on-white text', () => {
  expect(seen(`<p>Hello</p><p style="color:#fff;text-shadow:0 0 0 transparent">${HIDDEN}</p>`)).toEqual({ text: 'Hello', left: [{ why: 'colour', letters: HIDDEN.replaceAll(' ', '').length }] });
  expect(seen(`<p>Hello</p><p style="color:#fff;text-shadow:0 0 0 rgba(0,0,0,0), 1px 1px #ffffff">${HIDDEN}</p>`)).toEqual({ text: 'Hello', left: [{ why: 'colour', letters: HIDDEN.replaceAll(' ', '').length }] });
  // A real contrasting shadow (hex, rgba, hsl) still flags perhaps instead of dropping readable shadowed text.
  expect(seen(`<p>Hello</p><p style="color:#fff;text-shadow:0 0 2px #000">${HIDDEN}</p>`)).toEqual({ text: `Hello\n\n${HIDDEN}`, left: [{ why: 'perhaps', letters: 0 }] });
  expect(seen(`<p>Hello</p><p style="color:#fff;text-shadow:0 0 2px rgba(0,0,0,1)">${HIDDEN}</p>`)).toEqual({ text: `Hello\n\n${HIDDEN}`, left: [{ why: 'perhaps', letters: 0 }] });
  expect(seen(`<p>Hello</p><p style="color:#fff;text-shadow:0 0 2px hsl(0,0%,0%)">${HIDDEN}</p>`)).toEqual({ text: `Hello\n\n${HIDDEN}`, left: [{ why: 'perhaps', letters: 0 }] });
});
test('signs without a shape go, and neither they nor a blank of Braille count as letters', () => {
  expect(seen('<p>He\u2800llo\u2066!\u2069</p>')).toEqual({ text: 'He\u2800llo!', left: [] });
  expect(seen('<p style="color:#fff">\u2800\u2800\u2066</p>')).toEqual({ text: '\u2800\u2800', left: [] });
  // Contextual joiners (ZWNJ/ZWJ) stay intact.
  expect(seen('<p>क्‍ष 👩‍👧 می‌خواهم</p>').text).toBe('क्‍ष 👩‍👧 می‌خواهم');
});
test('a sign that people see stays, whatever kind Unicode calls it', () => {
  // The year sign and the number sign of Arabic, the end of a verse, the mark of a pound and those above a number, the abbreviation of Syriac, the number signs of Kaithi. All of them are drawn.
  const drawn = [0x600, 0x601, 0x602, 0x603, 0x604, 0x605, 0x6dd, 0x70f, 0x890, 0x891, 0x8e2, 0x110bd, 0x110cd].map((n) => String.fromCodePoint(n));
  for (const text of ['\u0601\u0662\u0660\u0662\u0667', '\u0628\u06dd\u0661', '\u2813\u2811\u2800\u2801', ...drawn.map((one) => `a${one}b`)]) {
    expect(withoutSigns(text)).toBe(text);
    expect(seen(`<p>${text}</p>`)).toEqual({ text, left: [] });
  }
  // White on white they are words that nobody sees, like any other.
  expect(seen('<p>Hello</p><p style="color:#fff">\u06dd\u0601</p>')).toEqual({ text: 'Hello', left: [{ why: 'colour', letters: 2 }] });
});
test('a sign that nobody sees goes, alone and between letters', () => {
  const gone = [0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x180e, 0x200b, 0x200e, 0x200f, 0x202a, 0x202e, 0x2060, 0x2064, 0x2066, 0x2069, 0x206a, 0x206f, 0x3164, 0xfeff, 0xffa0, 0xfff0, 0xfff9, 0xfffb, 0x13430, 0x13437, 0x1343f, 0x1bca0, 0x1bca3, 0x1d173, 0x1d17a, 0xe0001, 0xe0041, 0xe007f, 0xe0100];
  for (const n of gone) expect([n.toString(16), withoutSigns(`a${String.fromCodePoint(n)}b`), withoutSigns(String.fromCodePoint(n, n))]).toEqual([n.toString(16), 'ab', '']);
});
test('multi-stop background-clip:text with a stop alike to the ground flags perhaps', () => {
  expect(seen(`<p>Hello</p><p style="background:linear-gradient(#00a,#ffffff);background-clip:text;color:transparent">${HIDDEN}</p>`)).toEqual({ text: `Hello\n\n${HIDDEN}`, left: [{ why: 'perhaps', letters: 0 }] });
  expect(seen(`<p>Hello</p><p style="background:linear-gradient(#ffffff,#00a);background-clip:text;color:transparent">${HIDDEN}</p>`).left.length).toBeGreaterThan(0);
  // Both stops contrasting against white remain clean.
  expect(seen('<p style="background:linear-gradient(#a00,#00a);background-clip:text;color:transparent">Hello</p>')).toEqual({ text: 'Hello', left: [] });
});
test('readable white text on a background image without ground color and with faint shadow stays available with warning, while hidden counterexamples stay excluded', () => {
  const letters = HIDDEN.replaceAll(' ', '').length;
  // Background image without ground color + faint dark shadow (same element, shorthand, and inherited from wrapper).
  for (const html of [
    `<div style="background-image:url(https://x.example/hero.jpg);color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</div>`,
    `<p style="background:url(https://x.example/hero.jpg) center/cover;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.15)">${HIDDEN}</p>`,
    `<div style="background-image:url(https://x.example/hero.jpg)"><p style="color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</p></div>`,
  ]) expect(seen(html), html).toEqual({ text: HIDDEN, left: [{ why: 'perhaps', letters: 0 }] });
  // Counterexamples: strict behavior on plain white, explicit white ground color, transparent ink, non-covering image, no shadow, invisible/white shadow, or display:contents.
  for (const html of [
    `<p>Hello</p><p style="color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</p>`,
    `<p>Hello</p><p style="background:#fff url(https://x.example/hero.jpg);color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</p>`,
    `<p>Hello</p><div style="background-image:url(https://x.example/hero.jpg)"><p style="background:#fff;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</p></div>`,
    `<p>Hello</p><p style="background-image:url(https://x.example/hero.jpg);color:transparent;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</p>`,
    `<p>Hello</p><p style="background-image:url(https://x.example/hero.jpg);color:rgba(255,255,255,0.02);text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</p>`,
    `<p>Hello</p><p style="background-image:url(https://x.example/hero.jpg);background-size:0 0;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</p>`,
    `<p>Hello</p><p style="background-image:url(https://x.example/hero.jpg);background-repeat:no-repeat;background-position:9999px 9999px;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</p>`,
    `<p>Hello</p><p style="background-image:url(https://x.example/hero.jpg);color:#fff">${HIDDEN}</p>`,
    `<p>Hello</p><p style="background-image:url(https://x.example/hero.jpg);color:#fff;text-shadow:0 1px 2px transparent">${HIDDEN}</p>`,
    `<p>Hello</p><p style="background-image:url(https://x.example/hero.jpg);color:#fff;text-shadow:0 1px 2px #fff">${HIDDEN}</p>`,
    `<p>Hello</p><p style="background-image:url(https://x.example/hero.jpg);color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.02)">${HIDDEN}</p>`,
    `<p>Hello</p><div style="display:contents;background-image:url(https://x.example/hero.jpg);color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.2)">${HIDDEN}</div>`,
  ]) expect(seen(html), html).toEqual({ text: 'Hello', left: [{ why: 'colour', letters }] });
});
