import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import createPurify from 'dompurify';
// @ts-expect-error jsdom brings no types, and the package file is not ours.
import { JSDOM } from 'jsdom';
import { describe, expect, test } from 'vitest';
import { CLEAN_AGAIN, coloursOf, DATA_PICTURE, messagePage, ready } from '../../shared/message-page.ts';
import { cleanLooks, cleanSheet, looksText } from './css.ts';
import { Cleaner, elsewhere, linkAddress } from './html.ts';
import { readMail } from './read.ts';
import { snippet, textOf, textToHtml } from './text.ts';
import { readHtml } from './tree.ts';

const clean = (html: string) => { const page = readHtml(html); return new Cleaner({ file: (address) => address === 'cid:a' ? 'p1' : null }, page.styles).clean(page.root); };
const body = (html: string) => clean(html).replace(/^<div>|<\/div>$/g, '');

const tricks = [
  '<img src=x onerror=alert(1)>', '<IMG SRC="javascript:alert(1)">', '<img src=`javascript:alert(1)`>', '<img """><script>alert(1)</script>">', '<img src=x:x onerror\n=alert(1)>', '<img/src/onerror=alert(1)>',
  '<a href="javascript:alert(1)">a</a>', '<a href="JaVaScRiPt:alert(1)">a</a>', '<a href=" javascript:alert(1)">a</a>', '<a href="jav&#x09;ascript:alert(1)">a</a>', '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">a</a>', '<a href="java\0script:alert(1)">a</a>', '<a href="data:text/html;base64,PHNjcmlwdD4=">a</a>', '<a href="blob:https://a.example/1">a</a>', '<a href="mail-file:p1">a</a>', '<a href="about:blank">a</a>', '<a xlink:href="javascript:alert(1)">a</a>', '<a href="https://a.example/" ping="https://evil.example/">a</a>', '<a href="https://a.example" onclick=alert(1) target=_top>a</a>',
  '<svg/onload=alert(1)>', '<svg><script>alert(1)</script></svg>', '<svg><style><img src=x onerror=alert(1)></style></svg>', '<svg><image href="https://evil.example/a"/></svg>', '<svg><use href="https://evil.example/a#b"/></svg>', '<svg><animate attributeName=href values=javascript:alert(1) /></svg>', '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">', '<math><mi//xlink:href="data:x,<script>alert(1)</script>">', '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>">', '<textarea><img src=x onerror=alert(1)></textarea>', '<title><img src=x onerror=alert(1)></title>', '<xmp><img src=x onerror=alert(1)></xmp>', '<plaintext><img src=x onerror=alert(1)>', '<listing>&lt;img src=x onerror=alert(1)&gt;</listing>',
  '<style><img src=x onerror=alert(1)></style>', '<style>a{}</style ><img src=x onerror=alert(1)>', '<style>@import "https://evil.example/a.css";</style>', '<style>*{background:url(https://evil.example/a)}</style>', '<style>a{color:red}</sty</style>le><script>alert(1)</script>', '<style>\\3c /style><img src=x onerror=alert(1)></style>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>', '<iframe src=https://evil.example>', '<object data=https://evil.example>', '<embed src=https://evil.example>', '<applet code=x>', '<frameset><frame src=https://evil.example></frameset>', '<portal src=https://evil.example>', '<fencedframe>',
  '<form action=https://evil.example><input name=a><button formaction=javascript:alert(1)>b</button></form>', '<isindex action=javascript:alert(1)>', '<input type=image src=https://evil.example/a>', '<select><option>x</select>', '<keygen>',
  '<meta http-equiv=refresh content="0;url=https://evil.example">', '<base href=https://evil.example/>', '<link rel=stylesheet href=https://evil.example/a.css>', '<link rel=prefetch href=https://evil.example>', '<link rel=dns-prefetch href=//evil.example>',
  '<video src=https://evil.example/a poster=https://evil.example/b><source src=https://evil.example/c></video>', '<audio src=https://evil.example/a autoplay>', '<picture><source srcset=https://evil.example/a><img src=x></picture>', '<img srcset="https://evil.example/a 1x, https://evil.example/b 2x">', '<img lowsrc=https://evil.example/a>', '<img src=x longdesc=https://evil.example/a>', '<input src=x>',
  '<table background="javascript:alert(1)"><tr><td background="https://evil.example/a">x</table>', '<body background="https://evil.example/a" onload=alert(1)>x', '<div style="background:url(https://evil.example/a)">x</div>', '<div style="width:expression(alert(1))">x</div>', '<div style="behavior:url(#a)">x</div>', '<div style="-moz-binding:url(https://evil.example/a)">x</div>', '<div style="background:\\75 rl(https://evil.example/a)">x</div>', '<div style="background:url(https://evil.example/a">x</div>', '<div style="background:u/**/rl(https://evil.example/a)">x</div>', '<div style="background-image:image-set(\'https://evil.example/a\' 1x)">x</div>', '<div style="background:image(https://evil.example/a)">x</div>', '<div style="--x:url(https://evil.example/a);background:var(--x)">x</div>', '<div style="content:url(https://evil.example/a)">x</div>', '<div style="border-image:url(https://evil.example/a)">x</div>', '<div style="mask:url(https://evil.example/a)">x</div>', '<div style="filter:url(https://evil.example/a#b)">x</div>', '<div style="shape-outside:url(https://evil.example/a)">x</div>', '<div style="position:fixed;inset:0;z-index:99">x</div>',
  '<!--<img src="--><img src=x onerror=alert(1)//">', '<!--[if IE]><script>alert(1)</script><![endif]-->', '<![CDATA[<img src=x onerror=alert(1)>]]>', '<?xml version="1.0"?><script>alert(1)</script>', '<!DOCTYPE x [<!ENTITY a "<script>alert(1)</script>">]>&a;', '</p><script>alert(1)', '<scr<script>ipt>alert(1)</scr</script>ipt>', '<<script>alert(1)//<</script>', '<script src=//evil.example/a.js>', '<ScRiPt>alert(1)</sCrIpT>', '<a href="https://a.example/&quot; onmouseover=&quot;alert(1)">a</a>', '<p title=\'"><img src=x onerror=alert(1)>\'>x</p>', '<div id="mail" name="x" is="x-y" slot="z" contenteditable autofocus tabindex=1 accesskey=x>x</div>', '<custom-el onclick=alert(1)>x</custom-el>', '<template><img src=x onerror=alert(1)></template>', '<dialog open>x</dialog>', '<marquee onstart=alert(1)>x</marquee>', '<details open ontoggle=alert(1)>x</details>', '<map name=m><area href=javascript:alert(1)></map><img usemap=#m src=x>',
];
const TAGS = /^(html|head|body|a|abbr|b|blockquote|br|code|details|div|font|i|img|li|p|pre|small|span|style|table|tbody|tr|td|ul|summary)$/;
const NAMES = /^(href|target|rel|src|alt|title|style|class|id|open|width|height|align|bgcolor|color|border|dir|lang)$/;
test.each(tricks)('%s', (trick) => {
  for (const html of [clean(trick), clean(`<table><tr><td>${trick}</td></tr></table>`), clean(`<style>.a{color:red}</style>${trick}`)]) {
    // What counts is what a browser makes of it.
    const page = new JSDOM(html);
    for (const el of page.window.document.querySelectorAll('*')) {
      expect(el.localName).toMatch(TAGS);
      expect(el.namespaceURI).toBe('http://www.w3.org/1999/xhtml');
      for (const { name, value } of el.attributes) {
        expect(name).toMatch(NAMES);
        if (name === 'href') expect(value).toMatch(/^(https?:|mailto:|tel:)/);
        if (name === 'src') expect(value).toMatch(/^(mail-file:[\w.-]+|mail-picture:\d+|data:image\/(png|jpeg|gif|webp|bmp);)/);
        if (name === 'style') expect(value).not.toMatch(/https?:|evil|position|expression|behavior/i);
      }
      if (el.localName === 'style') expect(el.textContent).not.toMatch(/https?:|@import|evil|</);
    }
    // Clean twice is clean once.
    const again = readHtml(html.replace(/mail-picture:\d+/g, 'https://evil.example/a')), bare = (one: string) => one.replace(/<\/?div>|<style>[^]*?<\/style>/g, '').replace(/mail-picture:\d+/g, 'mail-picture:1');
    expect(bare(new Cleaner({ file: () => null }, again.styles).clean(again.root))).toBe(bare(html));
  }
});

test('the second cleaner, the one a page has, finds nothing left to take out, and the markers survive it', () => {
  const window = new JSDOM('').window, page = createPurify(window);
  const folder = join(import.meta.dirname, 'test/mails');
  const mails = readdirSync(folder).filter((name) => name.endsWith('.eml')).flatMap((name) => { const mail = readMail(readFileSync(join(folder, name))); return [mail.html, mail.quoted ?? '']; });
  for (const html of [...tricks.map(clean), ...mails]) {
    // `<remove>` is what FORCE_BODY itself puts in front and takes out again.
    const again = page.sanitize(html, CLEAN_AGAIN);
    expect(page.removed.map((one: { element?: { outerHTML?: string }; attribute?: { name: string } | null }) => one.attribute?.name ?? one.element?.outerHTML).filter((one) => one !== '<remove></remove>')).toEqual([]);
    const shown = messagePage({ html: again, dark: false, origin: 'https://mail.example', files: { 'p1-1-2': '/api/signed/a' }, pictures: { 1: '/api/signed/b' } });
    expect(shown).not.toMatch(/(?:src="|url\()["']?mail-/);
    if (html.includes('mail-file:p1-1-2')) expect(shown).toContain('src="/api/signed/a"');
    if (/url\(mail-picture:1\)/.test(html)) expect(shown).toMatch(/--mail-picture-1:url\("\/api\/signed\/b"\).*var\(--mail-picture-1,none\)/s);
  }
});

test('the empty lines over a folded quote go with it, and only those', () => {
  const read = (html: string) => readMail(Buffer.from(`From: x@a.example\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`)), old = '<div class="gmail_quote"><div>On 3 March 2026, Pat wrote:</div><blockquote>Old words</blockquote></div>';
  expect(read(`<p>Yes.<br><br>Maya</p><br><div><br></div>${old}`)).toMatchObject({ html: '<div><p>Yes.<br><br>Maya</p></div>', quoted: expect.stringContaining('Old words') });
  expect(read(`<div>Yes.<br>&nbsp;<br></div>${old}`).html).toBe('<div><div>Yes.</div></div>');
  expect(read('<p>Yes.</p><br>').html).toBe('<div><p>Yes.</p><br></div>');
});

test('a mail takes the look of the page when it brings none of its own', () => {
  const said = (html: string) => coloursOf(clean(html));
  // Black is what a program writes when nobody chose a colour, and our own note behind a link says nothing about the mail.
  for (const html of ['<p>Hello <b>there</b></p>', '<p style="color:#000">Hello</p>', '<p><a href="https://evil.example/">https://bank.example</a> background:red</p>', '<p title="color: red">x</p>']) expect([html, said(html)]).toEqual([html, 'always']);
  for (const html of ['<p style="color:#1f497d">Hello</p>', '<font color="red">Hello</font>', '<p style="margin:0;color:red">x</p>']) expect([html, said(html)]).toEqual([html, 'light']);
  for (const html of ['<table bgcolor="#fff"><tr><td>x</td></tr></table>', '<div style="background-color:#eee">x</div>', '<style>p{margin:0}</style><p>x</p>']) expect([html, said(html)]).toEqual([html, 'never']);
});

test('styles: what stays and what goes', () => {
  const one = (css: string) => looksText(cleanLooks(css, (url) => url === 'https://a.example/b' ? 'mail-picture:1' : null));
  expect(one('COLOR : Red !important; font-family: "Segoe UI", Arial; padding:1px 2px')).toBe('color:Red !important;font-family:"Segoe UI", Arial;padding:1px 2px');
  expect(one('background:#fff url("https://a.example/b") no-repeat center; background-color:#eee')).toBe('background:#fff url(mail-picture:1) no-repeat center;background-color:#eee');
  expect(one('background:#fff url(https://other.example/b) no-repeat')).toBe('background:#fff no-repeat');
  expect(one('background-image:linear-gradient(to right, rgba(0,0,0,.5), #fff)')).toBe('background-image:linear-gradient(to right, rgba(0,0,0,.5), #fff)');
  expect(one('width:calc(100% - 20px);height:100vh;margin:-10px;margin-left:5px;display:none;position:absolute')).toBe('width:calc(100% - 20px);margin-left:5px;display:none');
  expect(one('mso-hide:all;color:red;;:;x;font-size')).toBe('color:red');
  expect(cleanSheet('a{color:red}@media screen and (max-width:600px){.b,.c > td{width:100%}}@media (prefers-color-scheme:dark){a{color:#fff}}@keyframes x{from{top:0}}.d{', () => null)).toBe('a{color:red}@media screen and (max-width:600px){.b,.c > td{width:100%}}');
  expect(cleanSheet('a{color:red}}}} b{color:blue} c{color:"</style>"} [x="]{}"]{color:green}', () => null)).not.toMatch(/</);
});

test('a sheet cannot ask how high its window is: the frame grows with its mail, and the two would push each other for ever', () => {
  const sheet = (query: string) => cleanSheet(`@media ${query}{a{color:red}}`, () => null);
  for (const query of ['(min-height:500px)', 'screen and (max-height: 9999px)', '(height > 400px)', '(orientation:portrait)', '(min-aspect-ratio:1/1)', '(aspect-ratio:1)', '(MIN-HEIGHT:1px)', '(max-width:50vh)', '(min-width:10dvmax)', '(min-block-size:1px)', 'not all and (min-height:1px)']) expect([query, sheet(query)]).toEqual([query, '']);
  for (const query of ['(max-width:600px)', 'only screen and (min-device-height:600px) and (max-device-height:900px)', 'print', '(min-width:20em)', '(-webkit-min-device-pixel-ratio:2)']) expect([query, sheet(query)]).toEqual([query, `@media ${query}{a{color:red}}`]);
  // Of several the harmless ones stay.
  expect(sheet('(max-width:600px), (orientation:portrait)')).toBe('@media (max-width:600px){a{color:red}}');
});

test('a picture in the text counts however its address is spelled', () => {
  expect(body('<img src="DATA:image/PNG;base64,iVBORw0KGgo=">')).toBe('<img src="data:image/png;base64,iVBORw0KGgo=" alt="">');
  expect(body('<img src="Data:image/svg+xml;base64,AA">')).toBe('<img alt="">');
});

test('the second cleaner lets the same kinds of pictures through as the first', () => {
  for (const kind of ['png', 'jpeg', 'jpg', 'gif', 'webp', 'bmp', 'svg+xml', 'x']) expect([kind, CLEAN_AGAIN.ALLOWED_URI_REGEXP.test(`data:image/${kind};base64,AA`), DATA_PICTURE.test(`data:image/${kind};base64,AA`)]).toEqual([kind, ...body(`<img src="data:image/${kind};base64,AA">`).includes('src=') ? [true, true] : [false, false]]);
});

test('only markers in tags and styles wait for an address, words are left alone', () => {
  const words = '<p title="url(mail-file:a) src=&quot;mail-file:a&quot;">See url(mail-file:b) and src=&quot;mail-file:c&quot;, or data-file</p>';
  expect(ready(words)).toEqual({ html: words, files: [] });
  const marked = ready('<style>.x{background:url(mail-file:s)}</style><img alt="url(mail-file:a)" src="mail-file:i"><td style="color:red;background:url(&quot;mail-file:t&quot;)">url(mail-file:b)</td>');
  expect(marked.files.sort()).toEqual(['i', 's', 't']);
  expect(marked.html).toBe('<style>.x{background:var(--mail-file-s,none)}</style><img alt="url(mail-file:a)" data-file="i"><td style="color:red;background:var(--mail-file-t,none)">url(mail-file:b)</td>');
});

test('links', () => {
  expect(linkAddress('https://a.example/?q=ü b')).toBe('https://a.example/?q=%C3%BC%20b');
  expect([linkAddress('mailto:a@b.example?subject=x'), linkAddress('tel:+91 12'), linkAddress('sms:12'), linkAddress('#top'), linkAddress('')]).toEqual(['mailto:a@b.example?subject=x', 'tel:+91%2012', null, null, null]);
  const goes = (text: string, href: string) => elsewhere(text, href);
  expect(goes('https://bank.example', 'https://evil.example/')).toBe('goes to evil.example');
  expect(goes('www.bank.example/login', 'https://login.bank.example/x')).toBe('');
  expect(goes('bank.co.in', 'https://evil.co.in/')).toBe('goes to evil.co.in');
  expect(goes('bänk.example.com', 'https://xn--bnk-qla.example.com/')).toBe('');
  expect(goes('b\u200bank.example.com', 'https://evil.example/')).toBe('goes to evil.example');
  expect(goes('Go to https://www.bank.example/login now.', 'https://evil.example/')).toBe('goes to evil.example');
  expect(goes('Write to pat@bank.example', 'mailto:thief@evil.example')).toBe('writes to thief@evil.example');
  expect(goes('Go to https://www.bank.example', 'https://bank.example/')).toBe('');
  expect(clean('<a href="https://bank.example/">\u202eelpmaxe.live</a><bdo dir="rtl">abc</bdo>')).not.toMatch(/\u202e|bdo/);
  for (const text of ['Read more', 'plan.pdf', 'node.js', '1.2.3', 'v2.0', 'e.g.', 'a b.example']) expect([text, goes(text, 'https://evil.example/')]).toEqual([text, '']);
});

test('what is taken off hides what its style has hidden, and shows what the sheet shows', () => {
  expect(body('a<form style="display:none">b</form><label hidden>c</label><form style="color:red">d</form>')).toBe('a<div style="display:none">b</div><span style="display:none">c</span>d');
  expect(body('<form style="max-height:0;overflow:hidden">b</form>')).toBe('<div style="max-height:0;overflow:hidden">b</div>');
  expect(clean('<style>.s{display:block!important}</style><form class="s" style="display:none">Seen</form>')).toContain('Seen');
});

test('the note behind a link that lies cannot be hidden by the mail', () => {
  const html = clean('<style>small{display:none!important;font-size:0!important}</style><a href="https://evil.example/">bank.example.com</a>');
  expect(html).toContain('<small style="all:initial!important;');
  expect(html).toContain('(goes to evil.example)');
});

test('pictures that only tell that a mail was opened are not there', () => {
  for (const img of ['<img src="https://t.example/a" width=1 height=1>', '<img src="https://t.example/a" style="width:1px;height:1px">', '<img src="https://t.example/a" style="display:none">', '<img src="https://t.example/a" width="0" height="0">', '<img src="https://t.example/a" hidden>']) expect([img, body(img)]).toEqual([img, '']);
  expect(body('<img src="https://t.example/a" width=1 height=20>')).toContain('mail-picture:1');
  expect(body('<img src="cid:a"><img src="cid:b"><img src="//t.example/a"><img src="http://t.example/a">')).toBe('<img src="mail-file:p1" alt=""><img alt=""><img src="mail-picture:1" alt=""><img src="mail-picture:2" alt="">');
});

test('words the sender hid are not read out', () => {
  const mail = (styles: string, html: string) => readMail(Buffer.from(`Content-Type: text/html\r\n\r\n<style>${styles}</style><p>Seen</p>${html}`)).text;
  expect(mail('.pre, span.x{display:none!important} #y{font-size:0}', '<p class="a pre">One</p><span class="x">Two</span><div id="y">Three</div>')).toBe('Seen');
  expect(mail('@media print{.pre{display:none}} .q .pre{display:none}', '<p class="pre">One</p>')).toBe('Seen\n\nOne');
  expect(mail('.pre{display:none}', '<p class="pre" style="display:block">One</p>')).toBe('Seen\n\nOne');
});

test('plain text becomes HTML', () => {
  expect(textToHtml('See https://a.example/x_(y). Or (www.b.example), or mail me@c.example!')).toBe('<div style="white-space:pre-wrap">See <a href="https://a.example/x_(y)" target="_blank" rel="noopener noreferrer nofollow">https://a.example/x_(y)</a>. Or (<a href="https://www.b.example/" target="_blank" rel="noopener noreferrer nofollow">www.b.example</a>), or mail <a href="mailto:me@c.example" target="_blank" rel="noopener noreferrer nofollow">me@c.example</a>!</div>');
  expect(textToHtml('a <b> & "c"')).toBe('<div style="white-space:pre-wrap">a &lt;b&gt; &amp; &quot;c&quot;</div>');
  expect(textToHtml('x\n> a\n>> b\ny')).toBe('<div style="white-space:pre-wrap">x</div><blockquote><div style="white-space:pre-wrap">a</div><blockquote><div style="white-space:pre-wrap">b</div></blockquote></blockquote><div style="white-space:pre-wrap">y</div>');
});

test('HTML becomes plain text', () => {
  const text = (html: string) => textOf(readHtml(html).root, { links: true });
  expect(text('<h1>Title</h1><p>One<br>two</p><ul><li>a</li><li>b <b>c</b></li></ul><ol><li>x</li><li>y</li></ol>')).toBe('Title\n\nOne\ntwo\n\n- a\n- b c\n\n1. x\n2. y');
  expect(text('<p><a href="https://a.example/">here</a> <a href="https://a.example/">https://a.example</a> <a href="mailto:x@a.example">x@a.example</a></p>')).toBe('here <https://a.example/> https://a.example x@a.example');
  expect(text('<div>a</div><div>b</div><div><br></div><div>c</div><blockquote>q<br>r</blockquote><pre>  p\n    q</pre>')).toBe('a\nb\n\nc\n\n> q\n> r\n\n  p\n    q');
});

test('lines and spaces stay where the style keeps them', () => {
  const text = (html: string) => textOf(readHtml(html).root);
  expect(text('<div style="white-space:pre-wrap">One\n  two  three\n\nfour</div>')).toBe('One\n  two  three\n\nfour');
  expect(text('<div style="WHITE-SPACE : pre !important">One\n<b>two\nthree</b></div>')).toBe('One\ntwo\nthree');
  expect(text('<div style="white-space:pre-line">One\n  two  three</div>')).toBe('One\ntwo three');
  expect(text('<div style="white-space:pre">a\n<p style="white-space:normal">b\nc</p></div>')).toBe('a\n\nb c');
  expect(text('<div>One\n  two</div>')).toBe('One two');
  expect(text('<pre>a <b>b</b>\n  c</pre>')).toBe('a b\n  c');
  // What we make of plain text comes back as it was.
  for (const one of ['a\n\n  b  c\nhttps://a.example/x', 'x\n1\n2']) expect(text(textToHtml(one))).toBe(one);
});

describe('the short line', () => {
  test.each([
    ['View this email in your browser\n\nBig news', 'Big news'],
    ['https://a.example/very/long\n==========\nHello', 'Hello'],
    ['\u200b\u200c \u034f\u00a0\nHello  there', 'Hello there'],
    ['Im Browser ansehen\nNeue Schuhe', 'Neue Schuhe'],
    ['> old\nnew', 'new'], ['', ''], ['क्\u200dष और 👩‍👧', 'क्\u200dष और 👩‍👧'],
  ])('%j', (text, short) => expect(snippet(text)).toBe(short));
  test('has at most 200 letters and ends at a word', () => {
    const long = snippet('word '.repeat(100));
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long).toMatch(/word…$/);
    expect(snippet('👩‍👩‍👧'.repeat(100)).isWellFormed()).toBe(true);
  });
});
