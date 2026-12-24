/** Broken, giant and hostile input: every reader ends in time and never throws. Then the speed of a normal mail. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { messagePage } from '../../shared/message-page.ts';
import { readAddresses } from './addresses.ts';
import { cleanSheet } from './css.ts';
import { decodeWords, readValue } from './headers.ts';
import { readInvite } from './invite.ts';
import { LIMITS } from './limits.ts';
import { mailInvite, readFile, readForQuote, readMail, type ReadMail } from './read.ts';
import { readTnef } from './tnef.ts';

const folder = join(import.meta.dirname, 'test/mails');
const mails = readdirSync(folder).filter((name) => name.endsWith('.eml')).map((name) => readFileSync(join(folder, name)));
/** The same numbers in every run, so that a failure can be made again. */
function numbers(seed: number): (below: number) => number {
  return (below) => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % below; };
}
function whole(mail: ReadMail): void {
  expect(mail.html).not.toMatch(/<(script|iframe|object|embed|form|input|meta|base|link|svg)\b/i);
  // Outside a link no address of the outside is left in a tag or a style. As words for the person it may stand there.
  const tags = (mail.html.match(/<style>[^<]*<\/style>|<(?:[^>"]|"[^"]*")*>/g) ?? []).join('').replace(/ (?:href|alt|title)="[^"]*"/g, '');
  expect(tags).not.toMatch(/https?:|url\((?!mail-)| on\w+=/i);
  for (const text of [mail.html, mail.text, mail.subject, mail.snippet, mail.quoted ?? '', mail.from.name]) { expect(text.isWellFormed()).toBe(true); expect(text).not.toContain('\0'); }
  expect(mail.snippet.length).toBeLessThanOrEqual(LIMITS.snippet);
}

const ROUNDS = Number(process.env.FUZZ_ROUNDS ?? 3000), FROM = Number(process.env.FUZZ_FROM ?? 0);
test(`${ROUNDS} broken mails`, { timeout: 600_000 }, () => {
  const spice = ['=?utf-8?Q?', '?=', '"', '<', '>', '(', '\r\n', '\n', '\r', '\r\n\r\n', '--', '--b\r\n', '--b--', 'Content-Type: multipart/mixed; boundary=b\r\n', 'Content-Transfer-Encoding: base64\r\n', '\0', '\x1b$B', '\xff\xfe', '\xc3', '<style>', '</style>', '<!--', '<table>', '<a href="', '<blockquote>', 'url(', '/*', '{', '}', '\\', '&#0;', '&#x110000;', 'BEGIN:VEVENT\r\n', 'END:VCALENDAR\r\n', ':', ';', ',', ' ', '\u202e'].map((one) => Buffer.from(one, 'latin1'));
  let slowest = 0;
  for (let round = FROM; round < FROM + ROUNDS; round++) {
    const next = numbers(round);
    let bytes = Buffer.from(mails[next(mails.length)]!);
    for (let change = 0, count = 1 + next(12); change < count; change++) {
      const at = next(bytes.length + 1), length = next(200);
      const kind = next(6);
      if (kind === 0) bytes = Buffer.concat([bytes.subarray(0, at), bytes.subarray(Math.min(bytes.length, at + length))]);
      else if (kind === 1) bytes = Buffer.concat([bytes.subarray(0, at), spice[next(spice.length)]!, bytes.subarray(at)]);
      else if (kind === 2 && bytes.length) bytes[Math.min(at, bytes.length - 1)] = next(256);
      else if (kind === 3) bytes = bytes.subarray(0, at);
      else if (kind === 4) bytes = Buffer.concat([bytes.subarray(0, at), bytes.subarray(at, at + length), bytes.subarray(at)]);
      else { const other = mails[next(mails.length)]!, from = next(other.length + 1); bytes = Buffer.concat([bytes.subarray(0, at), other.subarray(from, from + length * 5)]); }
    }
    const start = performance.now();
    try {
      const mail = readMail(bytes, { mine: ['sam@b.example'] });
      whole(mail);
      for (const file of mail.files.slice(0, 5)) expect(readFile(bytes, file.id)?.bytes.length).toBe(file.size);
      mailInvite(bytes); readForQuote(bytes);
      messagePage({ html: mail.html, dark: true, origin: 'https://mail.example' });
    } catch (error) { throw new Error(`round ${round}: ${error instanceof Error ? error.stack : error}`); }
    slowest = Math.max(slowest, performance.now() - start);
  }
  expect(slowest).toBeLessThan(1000);
});

test('bytes that are no mail at all', () => {
  const next = numbers(7);
  for (let round = 0; round < 500; round++) {
    const bytes = Buffer.from(Array.from({ length: next(3000) }, () => next(256)));
    whole(readMail(bytes)); readTnef(bytes); readTnef(Buffer.concat([Buffer.from([0x78, 0x9f, 0x3e, 0x22, 0, 0]), bytes]));
  }
});

const head = 'From: a@a.example\r\nSubject: x\r\n', html = `${head}Content-Type: text/html; charset=utf-8\r\n\r\n`;
const giants: [string, () => Buffer][] = [
  ['a head that never ends', () => Buffer.from(`${head}X: ${'a'.repeat(5_000_000)}`)],
  ['a hundred thousand lines of head', () => Buffer.from(head + 'X: y\r\n'.repeat(100_000) + '\r\nHi')],
  ['a subject of coded words', () => Buffer.from(`Subject: ${'=?utf-8?Q?a?= '.repeat(60_000)}\r\n\r\nHi`)],
  ['a subject that only begins coded words', () => Buffer.from(`Subject: ${'=?x?q?'.repeat(150_000)}\r\n\r\nHi`)],
  ['thirty thousand people', () => Buffer.from(`To: ${'Pat <pat@a.example>, '.repeat(30_000)}\r\n\r\nHi`)],
  ['open brackets for people', () => Buffer.from(`To: ${'<('.repeat(400_000)}\r\nCc: ${'",'.repeat(400_000)}\r\nBcc: ${':<'.repeat(400_000)}\r\n\r\nHi`)],
  ['ten thousand parts', () => Buffer.from(`${head}Content-Type: multipart/mixed; boundary=b\r\n\r\n${'--b\r\nContent-Type: text/plain\r\n\r\nx\r\n'.repeat(10_000)}--b--`)],
  ['parts in parts in parts', () => Buffer.from(head + Array.from({ length: 3000 }, (_one, i) => `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n`).join(''))],
  ['mails in mails in mails', () => Buffer.from(head + 'Content-Type: message/rfc822\r\n\r\n'.repeat(5000) + 'Hi')],
  ['HTML a hundred thousand elements deep', () => Buffer.from(html + '<div>'.repeat(100_000) + 'x')],
  ['tables in tables', () => Buffer.from(html + '<table><tr><td>'.repeat(30_000) + 'x')],
  ['a million elements', () => Buffer.from(html + '<b>x</b>'.repeat(600_000))],
  ['formatting that never closes', () => Buffer.from(html + '<b><i><a href=x><font>'.repeat(50_000))],
  ['one tag with a hundred thousand attributes', () => Buffer.from(`${html}<p ${Array.from({ length: 100_000 }, (_one, i) => `a${i}=b`).join(' ')}>x</p>`)],
  ['a comment and quotes that never close', () => Buffer.from(html + '<!-- <p title="'.repeat(100_000))],
  ['a giant style', () => Buffer.from(`${html}<style>${'a{color:red}'.repeat(200_000)}</style><p>x</p>`)],
  ['styles that never close', () => Buffer.from(`${html}<style>${'@media x{a{b:"'.repeat(50_000)}</style><style>${'/*'.repeat(100_000)}</style><p style="${'('.repeat(100_000)}">x</p>`)],
  ['a giant line', () => Buffer.from(html + 'x'.repeat(10_000_000))],
  ['a giant plain text', () => Buffer.from(`${head}\r\n${'> On 1 2 a@a.example wrote:\n'.repeat(200_000)}`)],
  ['words that look like the start of quotes', () => Buffer.from(`${head}\r\n${'On 1 Jan 2026 at 10:00 someone a@a.example\n'.repeat(100_000)}`)],
  ['quotes in quotes', () => Buffer.from(html + 'On 1 Jan 2026 x wrote:<blockquote>'.repeat(20_000))],
  ['heads of older mail', () => Buffer.from(html + '<p>x</p><p>From: a</p><p>To: b</p>'.repeat(20_000))],
  ['a wide soup of addresses', () => Buffer.from(`${head}\r\n${'a.b+c-'.repeat(300_000)}@${'www.'.repeat(200_000)}`)],
  ['quoted-printable of nothing', () => Buffer.from(`${head}Content-Transfer-Encoding: quoted-printable\r\n\r\n${'='.repeat(5_000_000)}`)],
  ['forty megabytes of file', () => Buffer.concat([Buffer.from(`${head}Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n\r\nHi\r\n--b\r\nContent-Type: application/octet-stream; name=a.bin\r\nContent-Transfer-Encoding: base64\r\n\r\n`), Buffer.from(`${'QUJD'.repeat(19)}\r\n`.repeat(500_000)), Buffer.from('--b--')])],
];
test.each(giants)('%s', { timeout: 30_000 }, (_name, make) => {
  const bytes = make(), start = performance.now();
  const mail = readMail(bytes);
  const time = performance.now() - start;
  whole(mail);
  messagePage({ html: mail.html, dark: false, origin: 'https://mail.example' });
  readForQuote(bytes);
  expect(time).toBeLessThan(LIMITS.readMs * 1.5);
});

test('small readers on long nonsense', () => {
  const start = performance.now(), n = 200_000;
  for (const piece of ['"', '<', '(', '\\', ',', ';', '=?', '?=', "'", '*0*=', '%', ':', ' ', 'a@', '@a,']) { readAddresses(piece.repeat(n)); decodeWords(piece.repeat(n)); readValue(piece.repeat(n)); }
  for (const piece of ['BEGIN:VEVENT\n', 'A;', '"', ' x\n', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20270101\n']) readInvite(`BEGIN:VCALENDAR\n${piece.repeat(20_000)}`);
  for (const piece of ['{', '}', 'a{', '@media x{', '"', '/*', 'url(', 'a,']) cleanSheet(piece.repeat(50_000), () => null);
  expect(performance.now() - start).toBeLessThan(5000);
});

test('a normal mail is read and cleaned in under 10 ms', () => {
  const normal = ['body-newsletter', 'quote-gmail', 'quote-outlook-german', 'head-plain', 'body-inline-picture'].map((name) => readFileSync(join(folder, `${name}.eml`)));
  // A newsletter as they are sent: 60 KB of tables with a style on every cell.
  const row = '<tr><td align="center" valign="top" style="padding:12px 24px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#333333;border-bottom:1px solid #eeeeee"><a href="https://news.shop.example/go?id=ROW&u=1" style="color:#0077aa;text-decoration:none"><img src="https://img.shop.example/ROW.jpg" width="280" height="180" alt="Shoe ROW" style="display:block;border:0"></a><p style="margin:0 0 10px 0">A pair of shoes with a few words about them, number ROW.</p></td></tr>\n';
  const letter = Buffer.from(`${html}<html><head><style>.a{color:red}@media (max-width:600px){.a{width:100%}}</style></head><body><table width="600">${Array.from({ length: 130 }, (_one, i) => row.replaceAll('ROW', String(i))).join('')}</table></body></html>`);
  expect(letter.length).toBeGreaterThan(55_000);
  for (const bytes of [...normal, letter]) {
    for (let i = 0; i < 30; i++) readMail(bytes);
    const times = Array.from({ length: 40 }, () => { const start = performance.now(); readMail(bytes); return performance.now() - start; }).sort((a, b) => a - b);
    expect(times[20]!).toBeLessThan(10);
    if (process.env.SHOW_SPEED) console.log(`${bytes.length} bytes: ${times[20]!.toFixed(2)} ms, slowest ${times.at(-1)!.toFixed(2)} ms`);
  }
});
