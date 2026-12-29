/** Who wrote a mail, and where its links lead: what a person is told. */
import { describe, expect, test } from 'vitest';
import { mailtoOf } from '../../shared/message-page.ts';
import { domainOf, looksLikeEmail, readAddresses, siteOf } from './addresses.ts';
import { elsewhere } from './html.ts';
import { readMail } from './read.ts';
import { readMailto } from './unsubscribe.ts';

const mail = (head: string, body = 'Hi') => readMail(Buffer.from(`${head}\r\n\r\n${body}`));
const page = (html: string) => mail('From: x@a.example\r\nContent-Type: text/html; charset=utf-8', html);
const checked = (result: string, more = '') => mail(`Received: from x by mx.b.example\r\nAuthentication-Results: mx.b.example; ${result}\r\n${more || 'From: Pat <pat@a.example>'}`).warning;

test('a sender with a comma in the name, and more than one sender', () => {
  expect(readAddresses('Support Team, <x@a.example>')).toEqual([{ name: 'Support Team', email: 'x@a.example' }]);
  expect(readAddresses('Doe, Pat, <pat@a.example>, sam@b.example')).toEqual([{ name: 'Doe, Pat', email: 'pat@a.example' }, { name: '', email: 'sam@b.example' }]);
  expect(readAddresses('"Pat", <pat@a.example>')).toEqual([{ name: 'Pat', email: 'pat@a.example' }]);
  for (const from of ['Support Team, <x@a.example>', 'Support Team; x@a.example', 'service@, x@a.example', '"Support, Team" <x@a.example>']) expect([from, mail(`From: ${from}`).from.email]).toEqual([from, 'x@a.example']);
  expect(mail('From: Pat <pat@a.example>, Sam <sam@b.example>').warning).toBe('This mail names more than one sender: pat@a.example and sam@b.example.');
  expect(mail('From: Pat <pat@a.example>\r\nFrom: Sam <sam@b.example>').warning).toContain('more than one sender: pat@a.example and sam@b.example.');
  expect(mail(`From: ${Array.from({ length: 30 }, (_one, i) => `p${i}@a.example`).join(', ')}`).warning).toBe('This mail names more than one sender: p0@a.example, p1@a.example, p2@a.example and 27 more.');
  for (const from of ['Pat <pat@a.example>', 'Pat <pat@a.example>, <PAT@a.example>', 'Friends, all of them']) expect([from, mail(`From: ${from}`).warning]).toEqual([from, null]);
});

test('an address ends at the > that belongs to it, and not at one in quotation marks or in a remark', () => {
  const email = (from: string) => mail(`From: ${from}`).from;
  expect(email('Pat <"pat@b.example>"@a.example>')).toEqual({ name: 'Pat', email: '"pat@b.example>"@a.example' });
  expect(email('Pat <"pat@b.example>".x@a.example>')).toEqual({ name: 'Pat', email: '"pat@b.example>".x@a.example' });
  expect(email('Pat <"a \\" > b" @ A.example>')).toEqual({ name: 'Pat', email: '"a \\" > b"@a.example' });
  for (const from of ['Pat <pat(@b.example>)@a.example>', 'Pat <pat(one (two) @b.example>) @a.example>', '(<x@b.example>) Pat <(y@b.example>)pat@a.example(>)>', 'Pat (x(y) <x@b.example>) <pat@a.example>', 'G: Pat <pat(;)@a.example>;']) expect([from, email(from)]).toEqual([from, { name: 'Pat', email: 'pat@a.example' }]);
  for (const from of ['Pat <@r.example:pat(@b.example>)@a.example>', 'Pat <@r.example, @s.example : pat(@b.example>)@a.example>', 'Pat <@r(x@b.example>).example:pat@a.example>']) expect([from, email(from)]).toEqual([from, { name: 'Pat', email: 'pat@a.example' }]);
  for (const from of ['Pat <@r.example:(x@b.example>)pat@a.example>', 'Pat <,@r.example,,@s.example:pat@a.example>', `Pat <${' '.repeat(5000)}pat(@b.example>)@a.example>`, `Pat <pat(@b.example>)${'\r\n '.repeat(5000)}@a.example>`]) expect([from, email(from)]).toEqual([from, { name: 'Pat', email: 'pat@a.example' }]);
  expect(email('Pat <<"pat@b.example>"@a.example>>').email).toBe('"pat@b.example>"@a.example');
  expect(readAddresses('"Team@Work": "pat@b.example>"(x)@a.example, sam@b.example;').map((one) => one.email)).toEqual(['"pat@b.example>"@a.example', 'sam@b.example']);
  // Without a < too, where a remark is the name.
  expect(email('pat@b.example (Pat) .a.example')).toEqual({ name: 'Pat', email: 'pat@b.example.a.example' });
  expect(email('"pat@b.example>"(Pat) @ (x@c.example) a.example')).toEqual({ name: 'Pat x@c.example', email: '"pat@b.example>"@a.example' });
  expect(email('Pat <pat@[b.example>]>').email).toBe('pat@[b.example>]');
  // Not one letter of it changes, but for the quotation marks around a whole one.
  for (const [from, is] of [['<\'pat@a.example\'>', 'pat@a.example'], ['<\'pat@A.example.>', '\'pat@a.example'], ['<\'pat@a.example\'.>', 'pat@a.example'], ['<pat..x.@a.example>', 'pat..x.@a.example'], ['<x."a  > b"@a.example>', 'x."a  > b"@a.example']] as const) expect(email(from).email).toBe(is);
  expect(mail('Return-Path: <"pat@b.example>"@a.example>').from.email).toBe('"pat@b.example>"@a.example');
  // A remark is nobody, and a group with a remark behind it has nobody more.
  expect(readAddresses('Team: pat@a.example (Pat); (weekly), (work), sam@b.example')).toEqual([{ name: 'Pat', email: 'pat@a.example' }, { name: '', email: 'sam@b.example' }]);
  // What is too long keeps the end: there it says whose mail it is.
  expect(email(`pat@b.example.${'a'.repeat(500)}.a.example`).email).toMatch(/^@a+\.a\.example$/);
  expect(email(`${'a:'.repeat(5000)}pat@a.example;`).email).toBe('pat@a.example');
  for (const from of [`Pat <"pat@b.example${'\u2800'.repeat(320)}"@a.example>`, `"pat@b.example${'\u2800'.repeat(5000)}"@a.example`]) expect([domainOf(email(from).email), looksLikeEmail(email(from).email)]).toEqual(['a.example', false]);
  // Who made a line that takes too long to read is not guessed at, and no other line speaks for it.
  expect(mail(`From: ${'<(>'.repeat(3000)}Pat <"pat@b.example>"@a.example>\r\nSender: pat@b.example`).from).toEqual({ name: '…', email: '' });
  // Two words with a remark between them never become one, and the address is nobody else's.
  expect(email('Pat <pat@b.example(x).a.example>').email).toBe('pat@b.example.a.example');
  expect(email('Pat <pat@b.example(x)a.example>').email).toBe('pat@b.example(x)a.example');
  // What is broken is read as before: a quotation mark or a bracket too many takes nobody along.
  expect(readAddresses('Pat <pat"@a.example>, "Sam" <sam@b.example>').map((one) => one.email)).toEqual(['pat"@a.example', 'sam@b.example']);
  expect(readAddresses('Pat <pat(@a.example>, Sam (x) <sam@b.example>').map((one) => one.email)).toEqual(['pat(@a.example', 'sam@b.example']);
  expect(readAddresses('Pat <pat"@a.example>, Sam <sam"@b.example>').map((one) => one.email)).toEqual(['pat"@a.example', 'sam"@b.example']);
  expect(readAddresses('<"pat@a.example>, <"sam@b.example>').map((one) => one.email)).toEqual(['"pat@a.example', '"sam@b.example']);
  expect(readAddresses('<pat@[a.example>, [Sam] <sam@b.example>').map((one) => one.email)).toEqual(['pat@[a.example', 'sam@b.example']);
  expect(readAddresses('Pat <(pat@a.example>, Sam <sam@b.example>').map((one) => one.email).at(-1)).toBe('sam@b.example');
});

test('every address that RFC 5322 allows, with its old forms, is read as what it is', () => {
  let seed = 1;
  const below = (most: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % most; };
  const pick = <T>(all: T[]): T => all[below(all.length)]!, few = (most: number, one: () => string) => Array.from({ length: 1 + below(most) }, one);
  // Each piece can stand with remarks and blanks around it, and those say nothing.
  const gap = () => pick(['', '', '', ' ', '\t', ' '.repeat(1200), '(x)', ' (a (b) @c.example>) ', '(<y@b.example>)', '(\\))', '(")', '(,;:)']), wide = (all: string[], between = '.') => all.map((one) => gap() + one + gap()).join(between);
  const word = () => pick(['pat', 'sam+1', "o'k", '"pat@b.example>"', '"a  b"', '"=?utf-8?q?x?="', '"\\">"', '"(x"', '"<"', '"@b.example>, <sam@b.example"']), label = () => pick(['a', 'example', 'b-c']);
  const name = () => pick(['', 'Pat ', '"Doe, Pat" ', '"a <x@b.example>" ', 'Pat (x <y@b.example>) ', '("<y@b.example>) "Sam" ']), route = () => pick(['', '', `${few(2, () => `${pick(['', ','])}${gap()}@${pick([wide(few(2, label)), '[IPv6:2001:db8::1]'])}`).join(',')}:`]);
  for (let round = 0; round < 3000; round++) {
    const people = Array.from({ length: 1 + below(3) }, () => {
      const local = few(2, word), host = below(8) ? few(3, label) : [pick(['[10.0.0.1]', '[b.example>]', '[a.(b)c]'])], address = `${wide(local)}@${wide(host)}`;
      return { raw: below(3) ? `${name()}<${route()}${address}>${gap()}` : address, email: `${local.join('.')}@${host.join('.')}` };
    });
    const raw = people.map((one) => one.raw).join(pick([',', ' , ']));
    expect([round, raw, readAddresses(raw).map((one) => one.email)]).toEqual([round, raw, people.map((one) => one.email)]);
  }
});

test('a failed check counts wherever it stands in the line of our own server', () => {
  const failed = expect.stringContaining('the check of the sender failed');
  expect(checked('dmarc=fail')).toEqual(failed);
  expect(checked('spf=pass smtp.mailfrom="x dmarc=pass y"@evil.example; dmarc=fail')).toEqual(failed);
  expect(checked('spf=pass (dmarc=pass) smtp.mailfrom=";dmarc=pass"; dmarc = FAIL (p=reject)')).toEqual(failed);
  expect(checked('spf=fail; dkim=fail; dmarc=pass')).toBeNull();
  expect(checked('dmarc=none; x=nodmarc=fail')).toBeNull();
  // On a list the check breaks by itself, unless the sender asks for strictness.
  const list = 'From: Pat <pat@a.example>\r\nList-Id: <club.example>';
  expect([checked('dmarc=fail (p=NONE)', list), checked('dmarc=fail (p=REJECT)', list)]).toEqual([null, failed]);
});

test('every address that answers go to is looked at', () => {
  const from = 'From: Pat <pat@a.example>\r\nTo: sam@b.example, kim@c.example';
  expect(mail(`${from}\r\nReply-To: kim@c.example, thief@evil.example`).warning).toBe('Answers go to thief@evil.example, not to the address it came from (pat@a.example).');
  expect(mail(`${from}\r\nReply-To: pat@news.a.example, one@evil.example, two@evil.example`).warning).toBe('Answers go to one@evil.example and two@evil.example, not to the address it came from (pat@a.example).');
  expect(mail(`${from}\r\nReply-To: kim@c.example, pat@a.example`).warning).toBeNull();
});

test('a name that shows another address is said on lists too', () => {
  const said = 'The name shows pay@bank.example, but the mail came from club@lists.example.';
  for (const more of ['', '\r\nList-Id: <club.lists.example>']) for (const name of ['pay@bank.example', "'pay@bank.example' via Club", 'club@lists.example pay@bank.example']) expect(mail(`From: "${name}" <club@lists.example>${more}`).warning).toBe(said);
  expect(mail('From: "Pat via Club" <club@lists.example>\r\nList-Id: <club.lists.example>').warning).toBeNull();
});

test('one site and two', () => {
  const same = (a: string, b: string) => siteOf(a) === siteOf(b);
  for (const [a, b] of [['web.de', 'produkte.web.de'], ['shop.example', 'news.shop.example'], ['bank.co.in', 'login.bank.co.in'], ['BÜCHER.example', 'xn--bcher-kva.example'], ['a.example.', 'a.example'], ['10.0.0.1', '10.0.0.1'], ['_x.a.example', 'a.example']] as const) expect([a, b, same(a, b)]).toEqual([a, b, true]);
  for (const [a, b] of [['a.github.io', 'b.github.io'], ['a.co.in', 'b.co.in'], ['a.example', 'b.example'], ['10.0.0.1', '10.0.1.1'], ['co.uk', 'a.co.uk']] as const) expect([a, b, same(a, b)]).toEqual([a, b, false]);
  expect(mail('From: "help@a.github.io" <x@b.github.io>').warning).toContain('The name shows');
});

describe('a link that shows another address than it opens', () => {
  const evil = 'https://evil.example/', note = '(goes to evil.example)';
  const said = (html: string) => page(html).html.split(note).length - 1;
  test('what nobody sees does not count, and every address that is seen does', () => {
    expect(said(`<a href="${evil}"><span style="display:none">evil.example</span>https://bank.example</a>`)).toBe(1);
    expect(said(`<a href="${evil}">https://bank.example<span style="font-size:0">/x </span></a>`)).toBe(1);
    expect(said(`<style>.h{display:none}</style><a href="${evil}"><span class="h">Go to evil.example</span>https://bank.example</a>`)).toBeGreaterThan(0);
    expect(said(`<a href="${evil}">https://evil.example and https://bank.example</a>`)).toBe(1);
    expect(said(`<a href="${evil}">Log in<br>bank.example.com</a>`)).toBe(1);
    expect(said(`<a href="${evil}"><div>bank.example.com</div><div>Log in</div></a>`)).toBe(1);
    expect(said(`<a href="${evil}">${'words '.repeat(600)}https://bank.example</a>`)).toBe(1);
    expect(said(`<a href="${evil}">https://www.evil.example</a>`)).toBe(0);
  });
  test('endings that are addresses far more often than files', () => {
    for (const end of ['net', 'app', 'ai', 'pl', 'cc', 'so', 'com.py']) expect([end, elsewhere(`bank.${end}`, evil)]).toEqual([end, 'goes to evil.example']);
    for (const file of ['plan.pdf', 'node.js', 'README.md', 'invoice.zip', 'run.sh', 'a.py', 'jquery.min.js', 'backup.tar.gz']) expect([file, elsewhere(file, evil)]).toEqual([file, '']);
  });
  test('one word without http and www counts only with a real ending', () => {
    for (const text of ['7.30pm', '2.5kg', '1.5GB', 'Dr.Smith', 'node.js', 'a.example', '10.0.0.1', '3.14']) expect([text, elsewhere(text, evil), elsewhere(`Lunch\n${text}\nPat`, evil)]).toEqual([text, '', '']);
    for (const text of ['example.com', 'Example.ORG', 'www-1.example.net/login?x=1', 'example.co.uk', 'пример.рф', 'example.com:8080/x', 'gov.uk', 'GOV.UK/browse']) expect([text, elsewhere(text, evil)]).toEqual([text, 'goes to evil.example']);
    expect(elsewhere('пример.рф', 'https://xn--e1afmkfd.xn--p1ai/')).toBe('');
    expect([elsewhere('GOV.UK', 'https://www.gov.uk/browse'), elsewhere('https://www.gov.uk', 'https://gov.uk/'), elsewhere('gov.uk', 'https://gov.uk.evil.example/')]).toEqual(['', '', 'goes to gov.uk.evil.example']);
    expect([elsewhere('https://github.io', 'https://www.github.io/'), elsewhere('www.bank.co.in', 'https://bank.co.in/')]).toEqual(['goes to www.github.io', '']);
    // With one of the two it is an address, whatever it ends with.
    expect([elsewhere('https://bank.example', evil), elsewhere('www.bank.example', evil)]).toEqual(['goes to evil.example', 'goes to evil.example']);
  });
  test('what is no address that could be opened says nothing', () => {
    for (const text of ['pat@bank_\u00a0.example', 'a..b', 'pat@ba%nk.example', '-.-', 'x.y/z']) expect([text, elsewhere(text, evil)]).toEqual([text, '']);
  });
  test('to a person', () => {
    expect(elsewhere('pat@bank.example', 'mailto:pat@bank.example?subject=a@b.example')).toBe('');
    expect(elsewhere('pat@bank.example', 'mailto:pat@bank.example,thief@evil.example')).toBe('writes to pat@bank.example, thief@evil.example');
    expect(elsewhere('Write to pat@bank.example or kim@bank.example', 'mailto:kim@bank.example')).toBe('writes to kim@bank.example');
    expect([elsewhere('Email:pat@bank.example', 'mailto:pat@bank.example'), elsewhere('Email:pat@bank.example', 'mailto:pat@evil.example')]).toEqual(['', 'writes to pat@evil.example']);
    expect(elsewhere('www.bank.example', 'mailto:thief@evil.example')).toBe('writes to thief@evil.example');
    expect(elsewhere('pat@bank.example', 'mailto:%zz@evil.example')).toBe('writes to %zz@evil.example');
  });
  test('the mail cannot hide the words behind it', () => {
    const link = `<a href="${evil}">bank.example.com</a>`, end = (html: string) => page(html).html.replace(/^[^]*<\/div>/, '');
    // Nothing around it that could: the words stand behind the link, and that is all.
    for (const html of [`<p>${link}</p>`, `<p style="color:red">${link}</p>`]) expect([html, said(html), end(html)]).toEqual([html, 1, '']);
    for (const html of [`<div style="height:20px">${link}</div>`, `<div style="overflow:hidden"><p>${link}</p></div>`, `<td style="max-width:90px">${link}</td>`, `<table width="90"><tr><td>${link}</td></tr></table>`, `<style>p{color:red}</style>${link}`, `<body style="height:0">${link}</body>`]) {
      expect([html, said(html)]).toEqual([html, 2]);
      expect(end(html)).toContain(note);
      expect(end(html)).toMatch(/^<small style="all:initial!important;/);
    }
    // Once, however often it is said above.
    expect(said(`<div style="height:20px">${link.repeat(5)}</div>`)).toBe(6);
  });
});

test('letters are not turned around, in a style or in plain text', () => {
  const html = page('<p style="unicode-bidi:bidi-override;direction:rtl">a</p><p style="unicode-bidi:isolate-override">b</p><p style="unicode-bidi:embed">c</p><p title="\u202ex">d</p><style>p{unicode-bidi:bidi-override;color:red}</style>');
  expect(html.html).not.toMatch(/override|\u202e/);
  expect(html.html).toContain('unicode-bidi:embed');
  const plain = mail('From: x@a.example\r\nContent-Type: text/plain; charset=utf-8', 'See \u202emoc.elpmaxe.knab\u202c and \u202dthis');
  expect(plain.text + plain.html + plain.snippet).not.toMatch(/[\u202d\u202e]/);
  expect(page('<p>&#8238;moc.elpmaxe</p>').text).toBe('moc.elpmaxe');
});

test('mailto: a plus is a plus, and nothing in it makes trouble', () => {
  expect(readMailto('mailto:out+123@club.example?subject=leave+me%20now&body=a%0Ab+c')).toEqual({ to: 'out+123@club.example', subject: 'leave+me now', text: 'a\nb+c' });
  expect(readMailto('mailto:out@club.example?subject=100%&body=%zz%C3')).toEqual({ to: 'out@club.example', subject: '100%', text: '%zz%C3' });
  expect(readMailto('MAILTO:out@club.example?SUBJECT=x&&=&subject=second')).toEqual({ to: 'out@club.example', subject: 'x', text: '' });
  expect(readMailto('mailto:%zz')).toBeNull();
  expect(mail('List-Unsubscribe: <mailto:out+1@club.example?subject=a+b>').unsubscribe).toEqual({ way: 'mail', to: 'out+1@club.example' });
  expect(mailtoOf('mailto:Pat%20Doe%3Cpat@a.example%3E,sam+x@b.example?to=kim@c.example&cc=lee@d.example&subject=Hi%20there&body=1%0D%0A2')).toEqual({ to: ['Pat Doe<pat@a.example>', 'sam+x@b.example', 'kim@c.example'], cc: ['lee@d.example'], bcc: [], subject: 'Hi there', text: '1\n2' });
  expect(mailtoOf('mailto:')).toEqual({ to: [], cc: [], bcc: [], subject: '', text: '' });
  expect(mailtoOf('https://a.example')).toBeNull();
});

test('a page to leave a list is given whole, so that it can be opened', () => {
  expect(mail('List-Unsubscribe: <http://club.example/out?x=1&y=2>').unsubscribe).toEqual({ way: 'page', to: 'http://club.example/out?x=1&y=2' });
  expect(mail('List-Unsubscribe: <https://club.example/out?x=1>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click').unsubscribe).toEqual({ way: 'press', to: 'club.example' });
});

test('no control signs in an address', () => {
  for (const email of ['"a\u0000b"@a.example', '"a\u0007b"@a.example', '"a\tb"@a.example', 'a\u0001@a.example', '"a\u0085b"@a.example']) expect([email, looksLikeEmail(email)]).toEqual([email, false]);
  for (const email of ['a@a.example', '"a b"@a.example', 'देव@उदाहरण.example']) expect([email, looksLikeEmail(email)]).toEqual([email, true]);
});
