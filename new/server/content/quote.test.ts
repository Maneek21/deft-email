/** Where the older mail under an answer begins, and what is taken along of it. No word may get lost on the way. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { partHtml, partText } from './quote.ts';
import { readForQuote, readMail } from './read.ts';
import { textOf } from './text.ts';
import { readHtml } from './tree.ts';

const mail = (name: string) => readFileSync(join(import.meta.dirname, 'test/mails', `${name}.eml`));
const page = (html: string) => Buffer.from(`From: x@a.example\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`);

describe('the line over a quote in plain text', () => {
  const old = '> Thursday or Friday?';
  test.each([
    ['one line', 'Friday works.\nOn 2 Dec 2026, Sam Roe wrote:', 'Friday works.'],
    ['two lines, broken by the program', 'Friday works.\nOn Wed, 2 Dec 2026 at 09:00, Sam Roe\n<sam@b.example> wrote:', 'Friday works.'],
    ['three lines', 'Friday works.\nOn Wed, 2 Dec 2026\nat 09:00, Sam Roe\n<sam@b.example> wrote:', 'Friday works.'],
    ['a sentence that begins the same way', 'Hello,\nOn Friday I can.\nOn 2 Dec 2026, Sam Roe wrote:', 'Hello,\nOn Friday I can.'],
    ['a sentence with a date', 'Hello,\nI am here on 3 December.\nOn 2 Dec 2026, Sam Roe wrote:', 'Hello,\nI am here on 3 December.'],
    ['the name first', 'Am 3.12. passt es.\nSam Roe <sam@b.example> schrieb:', 'Am 3.12. passt es.'],
    ['in French', 'Le 3 me va.\nLe 2 déc. 2026 à 09:00, Sam Roe a écrit :', 'Le 3 me va.'],
  ])('%s', (_name, text, fresh) => {
    const parted = partText(`${text}\n${old}`);
    expect(parted).toEqual({ fresh, quoted: `${text.slice(fresh.length + 1)}\n${old}` });
  });
  test('without the signs of a quote too', () => {
    expect(partText('Hello,\nOn Friday I can.\nOn 2 Dec 2026, Sam Roe <sam@b.example> wrote:\n\nThursday or Friday?').fresh).toBe('Hello,\nOn Friday I can.');
  });
});

describe('in HTML', () => {
  const part = (html: string) => { const { fresh, quoted } = partHtml(readHtml(html).root); return [textOf(fresh), quoted && textOf(quoted)]; };
  test('words that also stand over the quote stay where they stand', () => {
    expect(part('On 2 Dec 2026, <b>we met</b>.<br>On 2 Dec 2026, <b>Sam</b> wrote:<blockquote>Old</blockquote>')).toEqual(['On 2 Dec 2026, we met.', 'On 2 Dec 2026, Sam wrote:\n\nOld']);
    expect(part('<p>-----Original Message-----x</p>\n<p>Yes</p>\n-----Original Message-----\n<p>Old</p>')).toEqual(['-----Original Message-----x\n\nYes', '-----Original Message-----\n\nOld']);
  });
  test('answers inside of the holder of a quote stay unfolded, a quote with older quotes in it does not', () => {
    const quote = (inside: string) => `<blockquote class="gmail_quote">${inside}</blockquote>`, holder = (inside: string) => `<p>Yes.</p><div class="gmail_quote"><div>On 2 Dec 2026, Sam wrote:</div>${inside}</div>`;
    expect(part(holder(`${quote('One?')}<div>Two.</div>`))[1]).toBeNull();
    expect(part(holder(`${quote('One?')}<div><br></div>&nbsp;`))[1]).toContain('One?');
    expect(part(holder(quote(`One?${holder(quote('Older'))}<p>Behind the older one.</p>`)))[1]).toContain('Behind the older one.');
  });
});

test('many quotes in each other around a very long text take no longer than one', () => {
  const { root } = readHtml(`Yes.${'<blockquote>'.repeat(150)}${'x '.repeat(2 * 1024 * 1024)}`), from = performance.now();
  expect(partHtml(root).quoted).toBeNull();
  expect(performance.now() - from).toBeLessThan(700);
  // Spaces are one space before anything is cut, so the line behind them is found.
  const far = `${' '.repeat(50_000)}On 2 Dec 2026, Sam wrote:<br><br>Old`;
  expect(partHtml(readHtml(`<p>Yes.</p><blockquote>${far}</blockquote>`).root).quoted).not.toBeNull();
});

describe('what is taken along of a mail', () => {
  test('is its plain text when its HTML says nothing', () => {
    for (const name of ['body-empty-html', 'body-only-tracker']) {
      const quote = readForQuote(mail(name));
      expect([name, quote.text]).toEqual([name, 'The words are only here.']);
      expect(quote.html).toContain('The words are only here.');
    }
    // A picture that is there says something, also without words.
    expect(readMail(page('<img src="https://a.example/a.png" width="600">')).html).toContain('mail-picture:1');
  });
  test('is without the words that nobody saw', () => {
    const quote = readForQuote(page('<style>.pre{display:none} #x{font-size:0}</style><div class="pre">Hidden by the sheet</div><p>Seen</p><p id="x">Hidden too</p><p style="display:none">Hidden by itself</p>'));
    expect(quote.text).toBe('Seen');
    expect(quote.html).toContain('Seen');
    expect(quote.html).not.toContain('Hidden');
  });
});

test('an invitation without a name is among the files', () => {
  const calendar = (more = '') => `Content-Type: text/calendar; method=REQUEST${more}\r\n\r\nBEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20270101\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
  const names = (parts: string[]) => readMail(Buffer.from(`Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n\r\nHi\r\n${parts.map((part) => `--b\r\n${part}`).join('')}--b--`)).files.map((file) => file.name);
  expect(names([calendar()])).toEqual(['invite.ics']);
  // The same one twice is one file, two different ones are two.
  expect(names([calendar(), calendar('; name="lunch.ics"')])).toEqual(['lunch.ics']);
  expect(names([calendar(), calendar('; name="lunch.ics"').replace('20270101', '20270102')])).toEqual(['invite.ics', 'lunch.ics']);
  expect(readMail(Buffer.from(calendar())).files.map((file) => file.name)).toEqual(['invite.ics']);
});
