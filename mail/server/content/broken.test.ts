/** Broken, giant and hostile input: every reader ends in time and never throws. Then the speed of a normal mail. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { messagePage } from '../../shared/message-page.ts';
import { LIMITS } from './limits.ts';
import { mailInvite, readFile, readForQuote, readMail, type ReadMail } from './read.ts';
import { giants, html } from './test/giants.ts';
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

test.each(giants)('%s', { timeout: 30_000 }, (_name, make) => {
  const bytes = make(), start = performance.now();
  const mail = readMail(bytes);
  const time = performance.now() - start;
  whole(mail);
  messagePage({ html: mail.html, dark: false, origin: 'https://mail.example' });
  readForQuote(bytes);
  expect(time).toBeLessThan(LIMITS.readMs * 1.5);
});

test('a normal mail is read and cleaned in under 10 ms', () => {
  const normal = ['body-newsletter', 'quote-gmail', 'quote-outlook-german', 'head-plain', 'body-inline-picture'].map((name) => readFileSync(join(folder, `${name}.eml`)));
  // A newsletter as they are sent: 60 KB of tables with a style on every cell.
  const row = '<tr><td align="center" valign="top" style="padding:12px 24px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#333333;border-bottom:1px solid #eeeeee"><a href="https://news.shop.example/go?id=ROW&u=1" style="color:#0077aa;text-decoration:none"><img src="https://img.shop.example/ROW.jpg" width="280" height="180" alt="Shoe ROW" style="display:block;border:0"></a><p style="margin:0 0 10px 0">A pair of shoes with a few words about them, number ROW.</p></td></tr>\n';
  const letter = Buffer.from(`${html}<html><head><style>.a{color:red}@media (max-width:600px){.a{width:100%}}</style></head><body><table width="600">${Array.from({ length: 130 }, (_one, i) => row.replaceAll('ROW', String(i))).join('')}</table></body></html>`);
  expect(letter.length).toBeGreaterThan(55_000);
  for (const bytes of [...normal, letter]) {
    for (let i = 0; i < 30; i++) readMail(bytes);
    // The best of some rounds: a computer with much else to do is slow now and then.
    let middle = Infinity, slowest = 0;
    for (let round = 0; round < 5 && middle >= 10; round++) {
      const times = Array.from({ length: 40 }, () => { const start = performance.now(); readMail(bytes); return performance.now() - start; }).sort((a, b) => a - b);
      if (times[20]! < middle) [middle, slowest] = [times[20]!, times.at(-1)!];
    }
    expect(middle).toBeLessThan(10);
    if (process.env.SHOW_SPEED) console.log(`${bytes.length} bytes: ${middle.toFixed(2)} ms, slowest ${slowest.toFixed(2)} ms`);
  }
});
