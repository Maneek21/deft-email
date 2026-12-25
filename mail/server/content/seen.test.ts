/** What a person sees of a mail, and what not. One rule for the list, the search, an agent, the note behind a link, the older mail under an answer, and what is passed on. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { buildMail, messageIdFor, plainDraft } from './build.ts';
import { readForQuote, readMail } from './read.ts';

const page = (html: string) => Buffer.from(`From: x@a.example\r\nSubject: x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`);
const me = { name: 'Pat', email: 'pat@a.example' };
/** The mail as somebody gets it to whom it was passed on. */
const passedOn = async (raw: Buffer) => readMail((await buildMail({ draft: { ...plainDraft({ name: '', email: 'sam@b.example' }, 'Fwd: x', 'See'), mode: 'forward' }, from: me, messageId: messageIdFor('o', me.email), operation: 'o', draftId: 'd', date: 1, answers: raw })).wire);
/** Every word here is one that can be seen, `no…` is one that can not. */
async function sees(html: string, words: string): Promise<void> {
  const raw = page(html), read = readMail(raw), quote = readForQuote(raw), other = await passedOn(raw), plain = (text: string) => text.replace(/\s+/g, ' ').trim();
  expect([html, plain(read.text)]).toEqual([html, words]);
  expect([html, plain(quote.text), /\bno[a-z]+/.exec(quote.html)?.[0]]).toEqual([html, words, undefined]);
  expect([html, plain(other.text).endsWith(words), /\bno[a-z]+/.exec(other.text)?.[0]]).toEqual([html, true, undefined]);
}

describe('no size and no sight go down to the children', () => {
  test.each([
    ['and end at a size of their own', '<td style="font-size:0px"><div style="font-size:13px">yes</div>nope</td>', 'yes'],
    ['at one in points, in words, in `rem`', '<div style="font-size:0"><p style="font-size:9pt">one</p><p style="font-size:small">two</p><p style="font-size:1rem">three</p></div>', 'one two three'],
    ['at the shorthand', '<div style="font:0/0 a">nope<p style="font:bold 12px/1.5 Arial">one</p><p style="font: 14px / 20px \'Some Face\', serif">two</p><p style="font:italic">nothing</p></div>', 'one two'],
    ['at the size of an old `font`', '<div style="font-size:0">nope<font size="2">yes</font><font color="red">nor</font></div>', 'yes'],
    ['a part of nothing is nothing', `<div style="font-size:0">${['2em', '150%', 'smaller', 'larger', 'inherit', '1.5ex', 'calc(2em + 10%)', '0', '0em', '.0px'].map((size) => `<p style="font-size:${size}">nope</p>`).join('')}</div>yes`, 'yes'],
    ['deep down too', `<div style="font-size:0">${'<div><b>'.repeat(20)}nope<i style="font-size:13px">yes</i>`, 'yes'],
    ['at `visible`', '<div style="visibility:hidden">nope<p style="visibility:visible">one <b>two</b></p><p style="visibility:inherit">nor</p></div>', 'one two'],
    ['each by itself', '<div style="visibility:hidden;font-size:0"><p style="visibility:visible">nope</p><p style="font-size:12px">nor</p><p style="font-size:12px;visibility:visible">yes</p></div>', 'yes'],
    ['what hides all below does not end', `${['display:none', 'opacity:0', 'opacity:0%', 'max-height:0;overflow:hidden', 'height:0px;overflow-y:hidden'].map((style) => `<div style="${style}">nope<p style="font-size:13px;visibility:visible;display:block;opacity:1;height:20px">nor</p></div>`).join('')}<div hidden><p style="font-size:13px">not</p></div>yes`, 'yes'],
    ['no height hides nothing when what is too much is shown', '<div style="max-height:0;overflow:visible">one</div><div style="height:0">two</div>', 'one two'],
    ['a class and an id end it', '<style>.zero{font-size:0} .words{font-size:14px} #more{font:12px Arial} .off{visibility:hidden} .on{visibility:visible}</style><div class="zero">nope<p class="words">one</p><p id="more">two</p></div><div class="off">nor<p class="a on">three</p></div>', 'one two three'],
    ['and so does a tag', '<style>.zero{font-size:0} p{font-size:14px}</style><div class="zero">nope<p>yes</p></div>', 'yes'],
    ['own size and class', '<style>.words{font-size:14px} .big{font-size:20px!important}</style><p class="words" style="font-size:0">nope</p><p class="big" style="font-size:0">yes</p>', 'yes'],
    ['it begins at the body', '<body style="font-size:0">nope<p style="font-size:14px">yes</p></body>', 'yes'],
    ['and can hide all of it', '<body style="opacity:0">nope<p>nor</p></body>', ''],
    ['a rule for the body hides nothing, because the page we show has another one', '<style>body.off{display:none} body{font-size:0;visibility:hidden}</style><body class="off">one<p>two</p></body>', 'one two'],
    ['its class does', '<style>.off{visibility:hidden}</style><body class="off">nope<p style="visibility:visible">yes</p></body>', 'yes'],
    ['and it can show', '<style>body{opacity:1!important}</style><body style="opacity:0">yes</body>', 'yes'],
    ['words of a size in what has none, and only the sheet shows it', '<style>.show{opacity:1!important}</style><div class="show" style="opacity:0;font-size:0">nope<b style="font-size:16px">yes</b></div>', 'yes'],
    ['what only Outlook hides is seen', '<style>.mso{mso-hide:all}</style><p class="mso">one</p><p style="mso-hide:all">two</p>', 'one two'],
    ['a rule for special windows does not count', '<style>@media (max-width:600px){.words{font-size:14px}}</style><div style="font-size:0"><p class="words">nope</p></div>yes', 'yes'],
  ])('%s', async (_name, html, words) => { await sees(html, words); });

  test('what a rule for the body shows is written on the element that we make of it', () => {
    expect(readMail(page('<style>body{opacity:1!important}</style><body style="opacity:0">yes</body>')).html).toMatch(/^<div style="opacity:0;opacity:1">/);
  });
  test('a button that only Outlook hides goes along', () => {
    expect(readForQuote(page('<!--[if mso]><b>nope</b><![endif]--><a href="https://shop.example/pay" style="color:#fff;mso-hide:all">Pay now</a>')).html).toMatch(/<a [^>]*href="https:\/\/shop\.example\/pay"[^>]*>Pay now<\/a>/);
  });
  test('two words with something unseen between them stay two words', () => {
    expect(readMail(page('<p style="font-size:0"><b style="font-size:12px">one</b> <b style="font-size:12px">two</b></p>')).text).toBe('one two');
  });
  test('what only the sheet shows has its size with it when it is passed on, and the sheet stays behind', () => {
    const { html } = readForQuote(page('<style>.words{font-size:14px;color:red} .on{visibility:visible}</style><div style="font-size:0"><p class="words">one</p></div><div style="visibility:hidden"><p class="on" style="color:blue">two</p></div>'));
    expect(html).toContain('<p style="font-size:14px">one</p>');
    expect(html).toContain('<p style="color:blue;visibility:visible">two</p>');
    expect(html).not.toContain('<style');
  });
});

describe('a sheet hides by a chain', () => {
  test.each([
    ['.wrapper .secret{display:none}', '<div class="wrapper"><p><b class="x secret">nope</b></p>one</div><b class="secret">two</b>', 'one two'],
    ['table.a > tr td.b{display:none}', '<table class="a"><tr><td class="b">nope</td><td>one</td></tr></table><table><tr><td class="b">two</td></tr></table>', 'one two'],
    ['table.a > tbody > tr > td.b, table.c tbody td{display:none}', '<table class="a"><tr><td class="b">nope</td><td>one</td></tr></table><table class="a"><tbody><tr><td class="b">nor</td></tr></tbody></table><table class="c"><tr><td>not</td></tr></table>', 'one'],
    ['div#x p{font-size:0}', '<div id="x"><blockquote><p>nope</p></blockquote>one</div><p>two</p>', 'one two'],
    ['.a>.b>p{display:none}', '<div class="a"><div class="b"><p>nope</p><div><p>one</p></div></div><p>two</p></div>', 'one two'],
    // The nearest one does not fit, one farther up does.
    ['.a > .b p{display:none}', '<div class="a"><div class="b"><div class="b"><p>nope</p></div></div></div><div class="b"><p>one</p></div>', 'one'],
    ['html body .x, body > .y{display:none}', '<p class="x">nope</p><p class="y">nor</p><div><p class="y">one</p></div>', 'one'],
    ['P.Pre.two{display:none}', '<p class="two Pre">nope</p><p class="Pre">one</p><p class="pre two">two</p>', 'one two'],
    // What is stronger wins, and of two that are the same the later one.
    ['.a .b{display:none} p{display:block}', '<div class="a"><p class="b">nope</p></div>one', 'one'],
    ['#x .b{display:block} .a .b{display:none}', '<div class="a" id="x"><p class="b">one</p></div>', 'one'],
    ['.b{display:none} .c{display:block}', '<p class="b c">one</p>', 'one'],
    ['.b{display:none!important} #x{display:block}', '<p class="b" id="x" style="display:block">nope</p>one', 'one'],
    // Whatever else stands in a selector counts for nothing.
    ['p:first-child, p[class], *, .a + p, .a ~ p, p:hover, .a::before, > p{display:none}', '<p class="a">one</p><p class="b">two</p>', 'one two'],
  ])('%s', async (sheet, html, words) => { await sees(`<style>${sheet}</style>${html}`, words); });
  test('in a mail of several pieces too', () => {
    const piece = (html: string) => `--b\r\nContent-Type: text/html\r\n\r\n${html}\r\n`;
    expect(readMail(Buffer.from(`Content-Type: multipart/mixed; boundary=b\r\n\r\n${piece('<div class="a"><p>nope</p>one</div>')}${piece('<style>.a p{display:none}</style>two')}--b--`)).text).toBe('one\ntwo');
  });
});

describe('the older mail under an answer', () => {
  const old = '<div class="gmail_quote"><div>On 3 March 2026, Pat wrote:</div><blockquote>Old words</blockquote></div>';
  test('keeps what hides words above it', () => {
    const read = readMail(page(`<style>.box .secret{display:none} .zero{font-size:0} .words{font-size:14px}</style><p>Yes.</p><div class="box"><div class="zero" style="visibility:visible">${old.replace('Old words', '<p class="words">Old words<b class="secret">nope</b></p>nor')}</div></div>`));
    expect(read.text).toBe('Yes.');
    // Read by itself, with its own sheet, nothing is there that was not there before.
    expect(readMail(page(read.quoted!)).text.replace(/\s+/g, ' ')).toBe('Old words');
  });
  test('and what shows them', () => {
    const read = readMail(page(`<style>.box .show{display:block!important}</style><p>Yes.</p><div class="box">${old.replace('Old words', '<p class="show" style="display:none">Old words</p>')}</div>`));
    expect([read.text, readMail(page(read.quoted!)).text]).toEqual(['Yes.', expect.stringContaining('Old words')]);
  });
  test('is cut off by what a person sees, and hidden words change nothing', () => {
    expect(readMail(page(`<p style="display:none">nope</p>${old}`)).quoted).toBeNull();
    expect(readMail(page(`<p>Yes.</p>${old}<p style="font-size:0">nope</p>`)).quoted).toContain('Old words');
    expect(readMail(page('<p>Yes.</p><p style="font-size:0">-----Original Message-----</p><p>More.</p>'))).toMatchObject({ quoted: null, text: 'Yes.\n\nMore.' });
    expect(readMail(page(`<p style="font-size:0"><b style="font-size:12px">Yes.</b></p>${old}`))).toMatchObject({ text: 'Yes.', quoted: expect.stringContaining('Old words') });
  });
});

describe('what a link shows', () => {
  const note = '(goes to evil.example)', said = (html: string) => readMail(page(html)).html.includes(note), link = (words: string) => `<a href="https://evil.example">${words}</a>`;
  test.each([
    ['a line that is not broken', 'https://bank<br style="display:none">.example'], ['by the sheet neither', 'https://bank<br class="h">.example'], ['nor by the attribute', 'https://bank<br hidden>.example'],
    ['two blocks in one line', '<div style="display:inline">https://bank</div><div style="display:inline">.example</div>'], ['two that the sheet puts there', '<p class="i">https://bank</p><p class="i">.example</p>'], ['beside each other', '<div style="display:inline-block">https://bank</div><div style="display:inline-block">.example</div>'],
    ['many spaces before it', `${' '.repeat(20_000)}https://bank.example`], ['and many letters without room', `${'\u200b\u2060\u00ad'.repeat(20_000)}https://bank\u200b.example`], ['many empty words', `${'<b> </b>&nbsp;'.repeat(9000)}https://bank.example`],
    ['words without size', 'https://bank<b style="font-size:0"> nope </b>.example'], ['and without sight', 'https://bank<b style="visibility:hidden"> nope </b>.example'], ['a word that is seen in one that is not', '<b style="font-size:0">nope <i style="font-size:12px">https://bank.example</i></b>'],
    ['a line of its own', 'Shop<span style="display:block">example.com</span>now'], ['and one by the sheet', 'Shop<span class="b">example.com</span>now'],
  ])('%s', (_name, words) => { expect(said(`<style>.h{display:none}.i{display:inline}.b{display:block}</style>${link(words)}`)).toBe(true); });
  test.each([
    ['its own address twice, and one of them only for another screen', '<span>example.com</span><span class="h">example.com</span>'], ['two lines by the sheet', '<span class="b">Read</span><span class="b">example.com</span>'], ['the end of a word on a line that is hidden', 'Read<div class="h">.org</div>'],
    ['the end of the address, only in a wide window', 'https://example.com/<span class="wide">logo.ai</span>'], ['a name and a sign', '<span class="b">Pat Doe</span><span>@pat.doe</span>'], ['one for a small window and one for a wide one', '<b class="wide">example.com</b><b class="small">Go</b>'],
    ['two that are never seen together', '<b class="m">Go</b><b class="d">example.com</b>'], ['two of which one goes', '<b class="n">Go</b><b class="e">example.com</b>'],
    ['a file that a small window does not name', 'Read <b class="wide">logo.ai</b>'], ['a hidden name of the same place', 'Read <b class="h">example.com</b>'],
    ['two words for two windows, and one for none', '<b class="e">Follow</b><b class="m">@pat.doe</b><b class="h">us</b>'],
  ])('no note behind an honest link: %s', (_name, words) => { expect(readMail(page(`<style>.h,.wide{display:none}.b{display:block}@media (min-width:600px){.wide{display:inline}.small{display:none}}.m,.d{display:none}@media only screen and (max-width:480px){.m{display:inline}.e{display:none}}@media (min-width:481px){.d{display:inline}.n{display:none}}</style><a href="https://www.example.com">${words}</a>`)).html).not.toContain('goes to'); });
  test.each([
    ['a hidden address', 'Shop<span style="display:none">https://bank.example</span>'], ['one without size', 'Shop<b style="font-size:0">https://bank.example</b>'], ['two lines', 'Shop<br>.example.com'], ['a word in a sentence', 'Shop<span>example.com</span>now'], ['its own address in two pieces', '<div style="display:inline">https://evil</div><div style="display:inline">.example</div>'], ['a hidden one in what we take off', 'Shop<label style="display:none">https://bank.example</label>'],
  ])('no note: %s', (_name, words) => { expect(said(link(words))).toBe(false); });
  test.each([
    ['the body is no body any more', '<style>body > a > .x{display:none}</style>', '<b class="x">https://bank.example</b>'], ['a form is taken off', '<style>form .x{display:none}</style><form>', '<b class="x">https://bank.example</b>'],
    ['and so is its style', '', '<label style="font-size:0">https://bank.example</label>'], ['and its line', '', '<form>https://bank</form><form>.example</form>'],
    ['another window', '<style>.x{display:none}@media (min-width:1px){.x{display:inline!important}}</style>', '<b class="x">https://bank.example</b>'], ['only Outlook hides it', '', '<b style="mso-hide:all">https://bank.example</b>'],
    ['a word is seen that the sheet has hidden', '<style>body > a > .x{display:none}</style>', '<b class="x">my</b>evil.example.com'], ['also beside one that is true', '<style>body > a > .x{display:none}</style>', 'evil.example<br>example<b class="x">.com</b>'], ['a row has a table body around it', '<style>.t > tr > .x{display:none}</style>', '<table class="t"><tr><td class="x">https://bank.example</td></tr></table>'],
    ['a small window', '<style>.m,.d{display:none}@media (max-width:600px){.m{display:inline}}@media (min-width:601px){.d{display:inline}}</style>', '<b class="m">bank.example.com</b><b class="d">www.evil.example</b>'],
    ['no line ends there', '<style>body > a > span{display:block}</style>', '<span>example</span><span>.com</span>'], ['a line of its own', '<style>body > a > .x{display:none}</style>', 'Log in at <div class="x">example.com</div>'],
    ['a rule that is not read here shows it', '<style>.x{display:none}b[class]{display:inline}</style>', '<b class="x">https://bank.example</b>'], ['also its size', '<style>.x{font-size:0}b[class]{font-size:16px}</style>', '<b class="x">https://<i>bank</i>.example</b>'], ['its name can not stay', '<style>.x{display:none}</style>', 'Shop<b class="x &amp;">example.com</b>'],
    ['the last window does not count for the others', '<style>.x{display:none}@media (min-width:600px){.x{display:inline}}@media (max-width:599px){.x{display:none}}</style>', '<b class="x">https://bank.example</b>'], ['a narrow window on a wide screen', '<style>.x{display:none}@media (min-device-width:900px) and (max-width:600px){.x{display:inline}}</style>', '<b class="x">my</b>evil.example.com'], ['only a small screen', '<style>@media (max-device-width:360px){.x{display:inline!important}}</style>', '<b class="x" style="display:none">https://bank.example</b>'], ['only a very wide window', '<style>@media (min-width:3000px){.x{display:inline!important}}</style>', '<b class="x" style="display:none">https://bank.example</b>'], ['one window of many that say nothing about being seen', `<style>${Array.from({ length: 20 }, (_, i) => `@media (min-width:${i + 700}px){.y{width:${i}px}}`).join('')}@media (max-width:360px){.x{display:inline!important}}</style>`, '<b class="x" style="display:none">https://bank.example</b>'], ['paper is no window', '<style>.x{display:none}@media (max-width:600px){.x{display:inline!important}}@media print{.x{display:none!important}}</style>', '<b class="x">https://bank.example</b>'],
    ['two forms that a window shows', '<style>@media (min-width:1px){.x{opacity:1!important;display:inline!important}}</style>', '<form class="x" style="opacity:0">https://bank</form><form class="x" style="opacity:0">.example</form>'],
  ])('the page we show is another one than the one that came: %s', (_name, before, words) => { expect(said(before + link(words))).toBe(true); });
  test('a sheet for thousands of windows takes no longer than one for a few', () => {
    const windows = Array.from({ length: 5000 }, (_, i) => `@media ${i % 2 ? 'print and ' : ''}(min-width:${i + 700}px) and (max-width:${i % 600}px){.x{display:inline}}`).join(''), start = performance.now();
    expect(said(`<style>.x{display:none}${windows}</style>${link('Shop').repeat(500)}${link('<b class="x">https://bank.example</b>')}`)).toBe(true);
    expect(performance.now() - start).toBeLessThan(2000);
  });
  test('in a part that only another screen shows it counts too', () => {
    expect(said('<style>@media (max-width:600px){.d{display:none}}</style><a href="https://evil.example" style="font-size:0"><span class="d">https://bank.example</span></a>')).toBe(true);
    expect(said('<style>@media (min-width:1px){.m{font-size:16px!important}}</style><a href="https://evil.example" style="font-size:0"><span class="m" style="font-size:0">https://bank.example</span></a>')).toBe(true);
    for (const style of ['display:none', 'font-size:0', 'display:none;font-size:0;max-height:0;overflow:hidden']) expect([style, said(`<style>.m{${style}}@media (max-width:600px){.m{display:block!important;font-size:14px!important}}</style><div class="m">${link('https://bank.example')}</div>`)]).toEqual([style, true]);
  });
});

test.each(['look-mjml', 'look-foundation', 'look-mailchimp'])('%s: what is passed on has every word that was seen, and shows it without the sheet', async (name) => {
  const raw = readFileSync(join(import.meta.dirname, 'test/mails', `${name}.eml`)), read = readMail(raw), quote = readForQuote(raw), other = await passedOn(raw);
  expect(read.text.length).toBeGreaterThan(60);
  expect(quote.text).toBe(read.text);
  expect(readMail(page(quote.html)).text).toBe(read.text);
  expect(other.text.replace(/\s+/g, ' ')).toContain(read.text.replace(/\s+/g, ' '));
  for (const one of [read.text, read.snippet, quote.html, other.html]) expect(one).not.toMatch(/only stands in a list|Only the machine|Only small screens|Nobody sees|hidden word/);
});
