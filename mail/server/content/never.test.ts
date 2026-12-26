/** Reading never throws. Words of a mail that are also names inside JavaScript, very many pieces, and what is kept when reading fails all the same. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { rig, type Rig } from '../../test/help/server.ts';
import type { RemoteMessage } from '../providers/provider.ts';
import { put, type Here } from '../sync/changes.ts';
import { charsetName } from './charset.ts';
import { safeName, typeOf } from './files.ts';
import { readOptionsFor, type View } from './index.ts';
import { readForStore } from './kept.ts';
import { ruleInWords } from './invite.ts';
import { LIMITS } from './limits.ts';
import { readForQuote, readMail } from './read.ts';
import { packet, rtfPacket } from './test/giants.ts';
import { textOf } from './text.ts';
import { readTnef } from './tnef.ts';
import { El } from './tree.ts';

const words = ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', '__defineGetter__'];
const page = (html: string) => Buffer.from(`From: a@a.example\r\nContent-Type: text/html\r\n\r\n${html}`);

test('words that JavaScript knows are only words', () => {
  for (const word of words) {
    const tag = word.replace(/^_+/, ''), mail = readMail(page(`<${tag}>In</${tag}><p ${word}="x" style="${word}:x;color:${word}">Hi</p><img ${word}=x src="${word}"><ol type="${word}"><li>x</li></ol>`));
    expect([word, mail.text]).toEqual([word, 'In\n\nHi\n\n1. x']);
    expect(mail.html).not.toMatch(/native code|=x|undefined/);
    expect([word, charsetName(word), typeOf(`a.${word}`, word, Buffer.from('x')), safeName(word, word)]).toEqual([word, null, 'application/octet-stream', word]);
    expect(ruleInWords(`FREQ=${word};BYDAY=${word};BYMONTH=${word};BYSETPOS=${word}`)).toBe('Repeats');
    expect(readTnef(rtfPacket(`{\\rtf1 a\\${word} b}`))!.text).not.toMatch(/native code|\[object/);
    expect(readMail(Buffer.from(`${word}: x\r\nDate: 3 Mar 2026 10:00 ${word}\r\nContent-Type: text/${word}; charset=${word}; ${word}=x\r\n\r\nHi`)).cut).toBe(false);
  }
});

test('hundreds of thousands of pieces are not too many', () => {
  const many = 400_000;
  expect(textOf(new El('body', {}, [new El('pre', {}, ['x\n'.repeat(many)])])).length).toBe(many * 2 - 1);
  expect(textOf(new El('body', {}, ['x\u2028'.repeat(many)])).split('\n').length).toBe(many);
  expect(readMail(page(`${'<style></style>'.repeat(200_000)}<p>Hi</p>`)).cut).toBe(true);
  expect(() => readMail(Buffer.from(`List-Unsubscribe: ${'http:,'.repeat(150_000)}\r\n\r\nHi`))).not.toThrow();
  // Packets with files in several forms of one mail: 60 times 200.
  const file = [0x00069002, 0x00018010].map((id) => packet(id, Buffer.from('a.txt\0')).subarray(6)), one = Buffer.concat([packet(0x00069002, Buffer.alloc(1)).subarray(0, 6), ...Array.from({ length: 200 }, () => file).flat()]);
  const mail = Buffer.concat([Buffer.from('Content-Type: multipart/alternative; boundary=b\r\n\r\n'), ...Array.from({ length: 990 }, () => [Buffer.from('--b\r\nContent-Type: application/ms-tnef\r\n\r\n'), one, Buffer.from('\r\n')]).flat()]);
  expect(readMail(mail).files.length).toBe(LIMITS.files);
});

test('what an Outlook packet holds counts like all other text', () => {
  const text = (letter: string) => `\r\n--b\r\nContent-Type: application/ms-tnef; name=winmail.dat\r\n\r\n${packet(0x0002800c, Buffer.from(letter.repeat(LIMITS.bodyBytes - 10))).toString('latin1')}`;
  const mail = Buffer.from(`Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: message/rfc822\r\n\r\nx${text('a')}\r\n--b\r\nContent-Type: text/plain\r\n\r\n${'b'.repeat(1000)}\r\n--b--`, 'latin1');
  const read = readMail(mail);
  expect(read.cut).toBe(true);
  expect(read.html.length).toBeLessThan(LIMITS.bodyBytes + 5000);
  expect(readForQuote(mail).text.length).toBeLessThan(LIMITS.bodyBytes + 5000);
});

/** Nothing is known that makes the reader fail. So it is given an address of ours that is none, and an invitation, which asks for it. */
const broken = { mine: [undefined as never] };
const invitation = Buffer.from('From: Pat Doe <pat@a.example>\r\nTo: sam@b.example\r\nSubject: Lunch\r\nMessage-ID: <lunch@a.example>\r\nContent-Type: text/calendar; method=REQUEST\r\n\r\nBEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20270101\r\nATTENDEE:mailto:sam@b.example\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');
test('when reading fails all the same, the mail stays with its head, a line of ours beside it, and its original', () => {
  expect(() => readMail(invitation, broken)).toThrow();
  const kept = readForStore({ raw: invitation, headers: null }, broken), view = kept.parts.view as View;
  expect(kept).toMatchObject({ from: { name: 'Pat Doe', email: 'pat@a.example' }, to: [{ name: '', email: 'sam@b.example' }], subject: 'Lunch', files: [] });
  expect(kept.snippet).toMatch(/^This mail could not be read\. Save the original/);
  // Our words never stand where the words of the mail belong.
  expect([view.unread, view.text, view.html, kept.text]).toEqual([kept.snippet, '', '', '']);
  expect([view.cut, view.invite, view.quoted]).toEqual([true, null, null]);
  expect(kept.parts.raw).toBe(invitation);
});

let one: Rig;
beforeAll(async () => { one = await rig(); await one.signIn('u_maya'); });
afterAll(() => one.stop());
test('one mail that cannot be taken in does not hold up the others', async () => {
  const { box, id: mailbox } = one.connect('u_maya', 'maya@studio.example'), refs = ['first', 'second', 'third'].map((subject) => box.deliver({ subject, text: 'Hi' }));
  const mails = await one.deps.providers.of(mailbox).get(refs, AbortSignal.timeout(1000));
  const bad = Object.defineProperty({ ...mails[1]! }, 'raw', { get: () => { throw new Error('a fault'); } }) as RemoteMessage;
  await put({ deps: one.deps, mailbox, file: one.store.mail(mailbox) } as Here, [mails[0]!, bad, mails[2]!]);
  const file = one.store.mail(mailbox);
  expect(refs.map((ref) => file.byRef(ref)?.subject)).toEqual(['first', undefined, 'third']);
  expect(one.lines.filter((line) => line.includes('one mail'))).toHaveLength(1);
  expect(readOptionsFor(one.deps, mailbox).mine).toEqual(['maya@studio.example', 'maya@studio.example']);
});
