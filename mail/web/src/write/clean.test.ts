// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { cleanPaste, forEditor } from './clean.ts';

const paste = (html: string) => cleanPaste(html).html;

test('words from Word: its own marks go, bold, links and paragraphs stay', () => {
  const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta name=Generator content="Microsoft Word 15"><style>p.MsoNormal{margin:0cm;font-size:11.0pt;font-family:"Calibri"}</style>
<!--[if gte mso 9]><xml><o:OfficeDocumentSettings/></xml><![endif]--></head><body lang=EN-GB style='word-wrap:break-word'><!--StartFragment-->
<p class=MsoNormal><b><span style='font-size:14.0pt;color:#2F5496'>The spring book<o:p></o:p></span></b></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoNormal>Paper number <i>14</i> is
cooler. See <a href="https://paper.example/14"><span style='color:blue'>the sheet</span></a>.<o:p></o:p></p><!--EndFragment--></body></html>`;
  expect(paste(word)).toBe('<div><b>The spring book</b></div><div><br></div><div>Paper number <i>14</i> is cooler. See <a href="https://paper.example/14">the sheet</a>.</div>');
});
test('lists from Word become lists', () => {
  const item = (text: string, level: number, mark: string) => `<p class=MsoListParagraphCxSpMiddle style='margin-left:36.0pt;text-indent:-18.0pt;mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>${mark}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></p>`;
  expect(paste(`<p class=MsoNormal>We need:</p>${item('covers', 1, '·')}${item('grey', 2, 'o')}${item('paper', 1, '·')}<p class=MsoNormal>Thank you</p>`)).toBe('<div>We need:</div><ul><li>covers</li><ul><li>grey</li></ul><li>paper</li></ul><div>Thank you</div>');
  expect(paste(`${item('first', 1, '1.')}${item('second', 1, '2.')}`)).toBe('<ol><li>first</li><li>second</li></ol>');
});
test('words from Google Docs: the bold around everything is not bold', () => {
  const docs = `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1"><h1 dir="ltr" style="line-height:1.38"><span style="font-size:20pt;font-weight:400">Plan</span></h1><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial;color:#000000;font-weight:400;">We </span><span style="font-weight:700;">start</span><span style="font-weight:400;font-style:italic"> soon</span></p><br /><ul style="margin-top:0"><li dir="ltr" style="list-style-type:disc" aria-level="1"><p dir="ltr" role="presentation"><span style="text-decoration:underline">one</span></p></li><ul><li aria-level="2"><p><span style="text-decoration:line-through">two</span></p></li></ul></ul></b><br class="Apple-interchange-newline">`;
  expect(paste(docs)).toBe('<div><b>Plan</b></div><div>We <b>start</b><i> soon</i></div><div><br></div><ul><li><u>one</u></li><ul><li><s>two</s></li></ul></ul>');
});
test('a piece of a web page: no looks, no scripts, no buttons, only words', () => {
  const page = `<div class="wrap" style="background:#000;color:#fff;font-size:30px"><script>x()</script><style>p{color:red}</style><nav hidden>menu</nav><h2>Opening hours</h2><p style="font-size:9px" onclick="x()">Monday to <strong>Friday</strong>,<br>9 to 5.</p><p>Call <a href="javascript:x()">us</a> or <a href="tel:+4930123" onclick="x()">+49 30 123</a>.</p><button>Book</button><svg><text>no</text></svg><section><div><div>Deep inside</div></div></section></div>`;
  expect(paste(page)).toBe('<div><b>Opening hours</b></div><p>Monday to <b>Friday</b>,<br>9 to 5.</p><p>Call us or <a href="tel:+4930123">+49 30 123</a>.</p><div>Deep inside</div>');
});
test('a small table stays a table, one that only holds a page together goes', () => {
  expect(paste('<table class="x"><thead><tr><th>Paper</th><th>Price</th></tr></thead><tbody><tr><td><p>No. 14</p></td><td>12 €</td></tr></tbody></table>')).toMatch(/^<table[^>]*><tbody><tr><td[^>]*><b>Paper<\/b><\/td><td[^>]*><b>Price<\/b><\/td><\/tr><tr><td[^>]*>No. 14<\/td><td[^>]*>12 €<\/td><\/tr><\/tbody><\/table>$/);
  expect(paste('<table><tr><td><table><tr><td>One</td></tr></table></td><td><p>Two</p></td></tr></table>')).toBe('<div>One</div><p>Two</p>');
});
test('only words: one line stays inside the line it is pasted into', () => {
  expect(paste('<span style="color:red">just <b>this</b></span>')).toBe('just <b>this</b>');
  expect(paste('<meta charset="utf-8"><p>just this</p>')).toBe('<p>just this</p>');
  expect(paste('')).toBe('');
});
test('quotes and code stay what they are', () => {
  expect(paste('<blockquote style="x"><p>He said so.</p></blockquote>')).toBe('<blockquote><p>He said so.</p></blockquote>');
  expect(paste('<pre>a\n  b</pre>')).toBe('<pre>a\n  b</pre>');
});
test('pictures: those that are in the text come along, those from outside are counted', () => {
  const dot = 'data:image/png;base64,iVBORw0KGgo=';
  const { html, lost } = cleanPaste(`<p>Look <img src="${dot}" alt="a dot" width="40" onerror="x()"> here <img src="https://t.example/a.png" width="300" height="200"><img src="https://t.example/p.gif" width="1" height="1"><img src="file:///C:/a.png"></p>`);
  expect(html).toBe(`<p>Look <img src="${dot}" alt="a dot" width="40"> here</p>`);
  expect(lost).toBe(2);
});
test('nothing that runs or asks gets through, whatever it hides in', () => {
  const bad = paste(`<img src=x onerror=alert(1)><a href=" java\nscript:alert(1)">a</a><iframe srcdoc="<script>1</script>"></iframe><form action="https://t.example"><input value=x></form><math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math><a href="data:text/html,x">b</a><p style="background:url(https://t.example)">c</p>`);
  expect(bad).not.toMatch(/onerror|script|iframe|form|input|style|t\.example|data:|math/);
});
test('a draft keeps its looks, and its own pictures wait for their bytes', () => {
  const html = forEditor('<p style="color:#8a5812">Hello <strong>you</strong></p><img src="mail-file:f_1" alt="x"><img src="https://t.example/p.gif"><script>x()</script><p onclick="x()">there</p>');
  expect(html).toContain('<p style="color:#8a5812">Hello <strong>you</strong></p>');
  expect(html).toContain('<img data-file="f_1" alt="x">');
  expect(html).not.toMatch(/script|onclick/);
});
test('a draft that somebody else wrote cannot lay itself over the page', () => {
  const html = forEditor('<div class="scrim gmail_quote" id="root" style="position:fixed;inset:0;z-index:99;color:red;margin-top:-900px;background-color:#fff;background:url(https://t.example)">x</div>');
  expect(html).toBe('<div class="gmail_quote" style="color:red;background-color:#fff">x</div>');
});

test('what is shown in the page itself brings no styles, no names, no address but links that open a page, a mail or a call', () => {
  const html = forEditor(`<style>.app{display:none}</style><div class="scrim toast" id="root" name="mail">a</div>
    <a href="https://ok.example/">1</a><a href="mailto:felix@northgatecycles.example">2</a><a href="tel:+4930123">3</a><a href="javascript:x()">4</a><a href="data:text/html,x">5</a><a href="/settings">6</a><a href="blob:https://t.example/1">7</a><a href="ftp://t.example/">8</a>
    <img src="https://t.example/p.gif"><img src="blob:https://t.example/1"><img src="/api/me"><img src="mail-file:f_1"><img srcset="https://t.example/2.png 2x"><img data-picture="x"><svg><style>*{color:red}</style><image href="https://t.example/3.png"/></svg>
    <video src="https://t.example/v.mp4" poster="https://t.example/4.png"></video><table background="https://t.example/5.png"><tr><td>b</td></tr></table>`);
  const page = new DOMParser().parseFromString(html, 'text/html'), all = [...page.body.querySelectorAll('*')];
  expect(page.querySelectorAll('style, svg, video, [id], [name], [class], [src], [srcset], [poster], [background], [data-picture]')).toHaveLength(0);
  expect(all.flatMap((el) => el.getAttribute('href') ?? [])).toEqual(['https://ok.example/', 'mailto:felix@northgatecycles.example', 'tel:+4930123']);
  expect([...page.querySelectorAll('img[data-file]')].map((el) => el.getAttribute('data-file'))).toEqual(['f_1']);
  // The address of a picture from elsewhere is kept with the words and asks for nothing.
  expect([...page.querySelectorAll('[data-away]')].map((el) => el.getAttribute('data-away'))).toEqual(['https://t.example/p.gif']);
});
test('a picture that says it is of this draft is one only when the draft has it', () => {
  const both = '<p>x<img data-file="f_1" src="blob:x" alt="ours"><img data-file="f_2" alt="not ours" width="300" height="200"><img data-file="../me" width="300"></p>';
  expect(cleanPaste(both, (file) => file === 'f_1')).toEqual({ html: '<p>x<img data-file="f_1" alt="ours"></p>', lost: 2 });
  expect(cleanPaste(both).html).toBe('<p>x</p>');
});
