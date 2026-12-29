import PostalMime from 'postal-mime';
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { picturesIn } from '../../shared/pictures.ts';
import type { Attachment } from '../../shared/types.ts';
import { buildMail, CannotBuild, messageIdFor, plainDraft, referencesFor, type MailToBuild } from './build.ts';
import { safeName } from './files.ts';
import { withoutLines } from './headers.ts';
import { filesToPassOn, ORIGINAL, originalFiles, readFile, readForQuote, readMail } from './read.ts';
import { subjectFor, tidySubject } from './subject.ts';
import { escapeHtml } from './tree.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const pdf = Buffer.from('%PDF-1.4\nmade up\n%%EOF\n');
const pat = { name: 'Pat Doe', email: 'pat@a.example' }, sam = { name: 'Sam Roe', email: 'sam@b.example' };
const file = (id: string, name: string, type: string, size: number, inline = false): Attachment => ({ id, name, type, size, inline });
function mail(draft: Partial<MailToBuild['draft']>, rest: Partial<MailToBuild> = {}): MailToBuild {
  return { draft: { mode: 'new', to: [sam], cc: [], bcc: [], subject: 'Lunch', html: '<div>Hello</div>', files: [], signature: false, ...draft }, from: pat, messageId: messageIdFor('op-1', pat.email), operation: 'op-1', draftId: 'draft-1', date: Date.UTC(2026, 11, 3, 4, 45), ...rest };
}
const old = (extra = '', body = 'Thursday or Friday?') => Buffer.from(`From: Sam Roe <sam@b.example>\r\nTo: pat@a.example\r\nSubject: Plans\r\nDate: Wed, 02 Dec 2026 09:00:00 +0530\r\nMessage-ID: <last@b.example>\r\n${extra}Content-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`);
const mails = (name: string) => readFileSync(join(import.meta.dirname, 'test/mails', `${name}.eml`));

/** Everything a mail server may refuse or change. */
function safeForSmtp(bytes: Buffer, utf8 = false): void {
  const text = bytes.toString('latin1');
  expect(text.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
  expect(Math.max(...text.split('\r\n').map((line) => line.length))).toBeLessThanOrEqual(998);
  expect(text).not.toContain('\0');
  if (!utf8) expect(text).toMatch(/^[\x01-\x7f]*$/);
  expect(text.endsWith('\r\n')).toBe(true);
}

test('built and read back, it is the same', async () => {
  const html = '<div>Grüße, नमस्ते, こんにちは &amp; <b>bold</b> 👩‍👩‍👧</div><div><a href="https://a.example/?x=1&amp;y=2">a link</a></div><img src="mail-file:pic1" width="20">';
  const built = await buildMail(mail({ html, subject: 'Grüße aus Köln – योजना für das nächste Jahr, wirklich sehr lang und mit 👩‍👩‍👧 darin', to: [{ name: 'Roe, Sam "S"', email: 'sam@b.example' }, { name: 'देव कुमार', email: 'dev@c.example' }], cc: [{ name: '', email: 'kim@bücher.example' }], files: [file('pic1', 'Bild ü.png', 'image/png', png.length, true), file('f1', 'रिपोर्ट दिसंबर 2026 – final "v2".pdf', 'application/pdf', pdf.length)] }, { files: [{ id: 'pic1', name: 'Bild ü.png', type: 'image/png', bytes: png }, { id: 'f1', name: 'रिपोर्ट दिसंबर 2026 – final "v2".pdf', type: 'application/pdf', bytes: pdf }] }));
  safeForSmtp(built.wire);
  const back = readMail(built.wire);
  expect(back.subject).toBe('Grüße aus Köln – योजना für das nächste Jahr, wirklich sehr lang und mit 👩‍👩‍👧 darin');
  expect([back.from, back.to, back.cc]).toEqual([pat, [{ name: 'Roe, Sam "S"', email: 'sam@b.example' }, { name: 'देव कुमार', email: 'dev@c.example' }], [{ name: '', email: 'kim@xn--bcher-kva.example' }]]);
  expect(back.text).toBe('Grüße, नमस्ते, こんにちは & bold 👩‍👩‍👧\na link');
  expect([back.messageId, back.operation, back.draft, back.date]).toEqual(['<op-1@a.example>', 'op-1', 'draft-1', Date.UTC(2026, 11, 3, 4, 45)]);
  expect(back.files.map(({ name, type, size, inline }) => ({ name, type, size, inline }))).toEqual([{ name: 'Bild ü.png', type: 'image/png', size: png.length, inline: true }, { name: 'रिपोर्ट दिसंबर 2026 – final _v2_.pdf', type: 'application/pdf', size: pdf.length, inline: false }]);
  expect(back.html).toContain(`<img src="mail-file:${back.files[0]!.id}" alt="" width="20">`);
  expect(readFile(built.wire, back.files[1]!.id)!.bytes.equals(pdf)).toBe(true);
  expect(built.to).toEqual(['sam@b.example', 'dev@c.example', 'kim@xn--bcher-kva.example']);
});

test('another reader sees the same mail', async () => {
  const built = await buildMail(mail({ html: '<p>Grüße, <i>Pat</i></p>', subject: 'Schöne Grüße', files: [file('f1', 'März.pdf', 'application/pdf', pdf.length)] }, { files: [{ id: 'f1', name: 'März.pdf', type: 'application/pdf', bytes: pdf }] }));
  const back = await PostalMime.parse(built.wire);
  expect([back.subject, back.from?.address, back.text?.trim(), back.attachments[0]?.filename]).toEqual(['Schöne Grüße', 'pat@a.example', 'Grüße, Pat', 'März.pdf']);
  expect(back.html).toContain('<p>Grüße, <i>Pat</i></p>');
});

test('the wire never names the Bcc people, the copy does, and nothing else is different', async () => {
  const bcc = [{ name: 'Quiet Kim', email: 'kim@secret.example' }, { name: 'Zoë', email: 'zoe@secret.example' }, ...Array.from({ length: 30 }, (_one, i) => ({ name: '', email: `hidden${i}@secret.example` }))];
  const built = await buildMail(mail({ bcc, to: [sam, { name: 'Sam again', email: 'SAM@b.example' }] }));
  // The line between two parts is a name by chance, and can hold these letters.
  expect(built.wire.toString('latin1').toLowerCase().replace(/^--.*$|boundary="?[^"\s]*"?/gm, '')).not.toMatch(/bcc|secret|quiet|hidden/);
  expect(built.copy.subarray(built.copy.length - built.wire.length).equals(built.wire)).toBe(true);
  expect(readMail(built.copy).bcc).toEqual(bcc);
  expect(built.to).toEqual(['sam@b.example', ...bcc.map((one) => one.email)]);
  safeForSmtp(built.copy);
  const none = await buildMail(mail({}));
  expect(none.copy.equals(none.wire)).toBe(true);
  // However long the first of them is, and without a name.
  for (let length = 20; length <= 120; length++) {
    const long = [{ name: '', email: `${'k'.repeat(length - 15)}@secret.example` }, { name: '', email: 'zoe@secret.example' }];
    expect(readMail((await buildMail(mail({ bcc: long }))).copy).bcc).toEqual(long);
  }
});

describe('answers', () => {
  test('carry the head of the thread and the older mail', async () => {
    const built = await buildMail(mail({ mode: 'reply', subject: 'Re: Plans', html: '<div>Friday works.</div>', signature: true }, { answers: old('References: <first@b.example> <second@a.example>\r\n'), signature: '<b>Pat</b><br>A Company', zone: 'Asia/Kolkata' }));
    safeForSmtp(built.wire);
    const back = readMail(built.wire);
    expect([back.inReplyTo, back.references]).toEqual([['<last@b.example>'], ['<first@b.example>', '<second@a.example>', '<last@b.example>']]);
    expect(back.text).toBe('Friday works.\n\nPat\nA Company');
    expect(back.quoted).toMatch(/On 2 December 2026 at 09:00 (GMT\+5:30|IST), Sam Roe &lt;sam@b\.example&gt; wrote:[^]*Thursday or Friday\?/);
    const plain = (await PostalMime.parse(built.wire)).text!;
    expect(plain).toMatch(/^Friday works\.\n\n-- \nPat\nA Company\n\nOn 2 December 2026 at 09:00 .+ wrote:\n> Thursday or Friday\?/);
  });
  test.each([20, 200])('with %i references stay in their thread', async (count) => {
    const ids = Array.from({ length: count }, (_one, i) => `<mail-${i}-${'x'.repeat(50)}@b.example>`);
    const built = await buildMail(mail({ mode: 'reply' }, { answers: old(`References: ${ids.join('\r\n ')}\r\n`) }));
    safeForSmtp(built.wire);
    const back = readMail(built.wire);
    expect(back.references[0]).toBe(ids[0]);
    expect(back.references.at(-1)).toBe('<last@b.example>');
    expect(back.references.at(-2)).toBe(ids.at(-1));
    expect(back.references.join(' ').length).toBeLessThan(3200);
    if (count === 20) expect(back.references).toEqual([...ids, '<last@b.example>']);
    // What is left out is only in the middle.
    expect(ids.slice(-(back.references.length - 2))).toEqual(back.references.slice(1, -1));
  });
  test('ids that are too long, broken or missing do no harm', async () => {
    expect(referencesFor({ messageId: null, references: [], inReplyTo: [] })).toEqual([]);
    expect(referencesFor({ messageId: '<b@x>', references: [], inReplyTo: ['<a@x>'] })).toEqual(['<a@x>', '<b@x>']);
    expect(referencesFor({ messageId: '<b@x>', references: ['<a@x>', '<b@x>', '<ü@x>', '<a@x>'], inReplyTo: [] })).toEqual(['<a@x>', '<b@x>']);
    const long = `<${'y'.repeat(300)}@b.example>`;
    const built = await buildMail(mail({ mode: 'reply' }, { answers: old(`References: ${long}\r\n`) }));
    safeForSmtp(built.wire);
    expect(readMail(built.wire).references[0]).toBe(long);
  });
  test('to a mail with styles and pictures keep the pictures and drop what is not safe', async () => {
    const built = await buildMail(mail({ mode: 'reply', html: '<div>Nice.</div>' }, { answers: mails('body-newsletter') }));
    const back = readMail(built.wire);
    expect(back.outside).toContain('https://img.shop.example/logo.png');
    expect(built.wire.toString()).not.toMatch(/track\.shop|<style|<script|fonts\.shop/);
    expect(back.text).toBe('Nice.');
  });
  test('take the pictures of the older mail along', async () => {
    const built = await buildMail(mail({ mode: 'reply', html: '<div>Nice.</div>' }, { answers: mails('body-inline-picture') }));
    const back = readMail(built.wire);
    expect(back.files.map((one) => [one.name, one.inline])).toEqual([['photo.png', true]]);
    expect(back.quoted).toContain('mail-file:');
  });
  test('do not get a second quote or signature when the draft has them', async () => {
    const built = await buildMail(mail({ mode: 'reply', signature: true, html: '<div>Yes.</div><div class="gmail_signature">Mine</div><div class="gmail_quote"><blockquote>only this line</blockquote></div>' }, { answers: old(), signature: 'Pat' }));
    const text = (await PostalMime.parse(built.wire)).text!;
    expect(text).toContain('only this line');
    expect(text).not.toMatch(/Thursday|^Pat$/m);
  });
});

test('a mail that is passed on has its files, and the person can take one out', async () => {
  const first = mails('body-inline-picture'), files = readMail(first).files;
  const built = await buildMail(mail({ mode: 'forward', subject: subjectFor('forward', 'A picture'), html: '<div>For you.</div>', files: files.filter((one) => !one.inline) }, { answers: first }));
  const back = readMail(built.wire);
  expect(back.subject).toBe('Fwd: A picture');
  expect(back.files.map((one) => [one.name, one.inline])).toEqual([['photo.png', true], ['plan.pdf', false]]);
  expect(back.text).toMatch(/For you\.[^]*Forwarded message[^]*From: Pat Doe <pat@a\.example>[^]*Subject: A picture[^]*Look:/);
  expect(back.quoted).toBeNull();
  expect(readMail((await buildMail(mail({ mode: 'forward', files: [] }, { answers: first }))).wire).files.map((one) => one.name)).toEqual(['photo.png']);
});

test('a mail inside a mail comes out as it went in', async () => {
  const inner = Buffer.from('From: a@a.example\r\nSubject: x\r\n\r\nHello\r\n'), wild = Buffer.from('From: a@a.example\nSubject: \xfc\n\nHello\n', 'latin1');
  // A bare line end at the very start or the very end has nothing beside it that shows it.
  const [first, last] = [Buffer.concat([Buffer.from('\n'), inner]), Buffer.concat([inner, Buffer.from('\r')])];
  for (const bytes of [inner, wild, first, last]) {
    const built = await buildMail(mail({ files: [file('m', 'old.eml', 'message/rfc822', bytes.length)] }, { files: [{ id: 'm', name: 'old.eml', type: 'message/rfc822', bytes }] }));
    safeForSmtp(built.wire);
    const back = readMail(built.wire);
    expect(readFile(built.wire, back.files[0]!.id)!.bytes.equals(bytes)).toBe(true);
    expect(/Content-Type: message\/rfc822/.test(built.wire.toString('latin1'))).toBe(bytes === inner);
  }
});

test('names in any script before the @ need a server that knows them, and we say so', async () => {
  const built = await buildMail(mail({ to: [{ name: 'देव', email: 'देव@उदाहरण.example' }] }));
  expect([built.utf8, built.to]).toEqual([true, ['देव@उदाहरण.example']]);
  safeForSmtp(built.wire, true);
  expect(readMail(built.wire).to).toEqual([{ name: 'देव', email: 'देव@उदाहरण.example' }]);
  expect((await buildMail(mail({}))).utf8).toBe(false);
});

test('nothing a person types can add a line to the head', async () => {
  const evil = 'x\r\nBcc: spy@evil.example\r\n\r\nbody\u2028\u0000';
  const built = await buildMail(mail({ subject: evil, to: [{ name: evil, email: 'sam@b.example' }], files: [file('f', evil, 'text/plain\r\nX-Evil: 1', 2)] }, { operation: evil, draftId: evil, files: [{ id: 'f', name: evil, type: 'text/plain\r\nX-Evil: 1', bytes: Buffer.from('hi') }] }));
  const back = readMail(built.wire);
  expect(back.bcc).toEqual([]);
  expect(built.wire.toString()).not.toMatch(/^(X-Evil|Bcc):/mi);
  expect(back.text).toBe('Hello');
  safeForSmtp(built.wire);
});

test('it says what is wrong in words', async () => {
  expect(await code(buildMail(mail({ to: [] })))).toBe('no-people');
  for (const email of ['sam', 'sam@', 'sam@b example', 'sam@b.example\r\nBcc: x@x.example', '<sam@b.example>', 'a@b@c']) expect(await code(buildMail(mail({ to: [{ name: '', email }] })))).toBe('bad-address');
  expect(await code(buildMail(mail({ files: [file('gone', 'a.pdf', 'application/pdf', 1)] })))).toBe('file-gone');
  expect(await code(buildMail(mail({ files: [file('big', 'a.bin', '', 1)] }, { files: [{ id: 'big', name: 'a.bin', type: '', bytes: Buffer.alloc(28 * 1024 * 1024, 1) }] })))).toBe('mail-too-big');
});

const code = (promise: Promise<unknown>) => promise.then(() => 'built', (error: unknown) => error instanceof CannotBuild ? error.code : String(error));
describe('nothing of what we send gets lost in silence', () => {
  test('a draft or a signature that is too long for the reader is refused', async () => {
    const long = '<i></i>'.repeat(130_000), deep = '<div>'.repeat(2500);
    for (const html of [`${long}The end`, `${deep}The end`]) expect(await code(buildMail(mail({ html })))).toBe('too-long');
    expect(await code(buildMail(mail({ signature: true }, { signature: `${long}The end` })))).toBe('too-long');
    // Deep, but not too deep: every word is there.
    expect(readMail((await buildMail(mail({ html: `${'<div>'.repeat(300)}The end` }))).wire).text).toBe('The end');
  });
  const long = old('', `${'A long line of words.\r\n'.repeat(90_000)}The very end.`), LEFT = '[The rest of this mail is left out, because it is too long.]';
  test('a forwarded mail that is too long for the text goes along whole when it is among the files, and the text says so', async () => {
    const files = originalFiles(long), before = Buffer.from(long);
    expect(files).toEqual([{ id: ORIGINAL, name: 'Plans.eml', type: 'message/rfc822', size: long.length, inline: false }]);
    const built = await buildMail(mail({ mode: 'forward', html: '<div>For you.</div>', files }, { answers: long })), back = readMail(built.wire);
    expect(back.text).toMatch(/^For you\.[^]*From: Sam Roe <sam@b\.example>[^]*Subject: Plans\nTo: pat@a\.example\n\nThis mail is too long to stand here whole\. All of it is in the file “Plans\.eml”\.\n\nA long line of words\./);
    expect(back.text).not.toContain('The very end.');
    expect((await PostalMime.parse(built.wire)).text).toContain('All of it is in the file “Plans.eml”.');
    expect(built.wire.toString()).not.toContain(LEFT);
    expect(back.files.map((one) => [one.name, one.type])).toEqual([['Plans.eml', 'message/rfc822']]);
    expect(readFile(built.wire, back.files[0]!.id)!.bytes.equals(before)).toBe(true);
    expect(built.wire.toString()).toMatch(/Content-Type: message\/rfc822/);
    // One that fits stands in the text and brings no file.
    expect(readMail(old()).original).toBeNull();
    expect(readMail((await buildMail(mail({ mode: 'forward' }, { answers: old() }))).wire).files).toEqual([]);
  });
  test('when the person took it out it does not go along, and the text says that the rest is left out, as in an answer', async () => {
    const built = await buildMail(mail({ mode: 'forward', html: '<div>For you.</div>' }, { answers: long })), back = readMail(built.wire);
    expect([back.files, back.text.includes('A long line of words.'), back.text.trimEnd().endsWith(LEFT)]).toEqual([[], true, true]);
    expect((await PostalMime.parse(built.wire)).text!.trimEnd().endsWith(LEFT)).toBe(true);
    expect(built.wire.toString()).not.toMatch(/All of it is|too long to stand here/);
  });
  test('an answer to a mail that is too long says that a part of it is left out', async () => {
    const built = await buildMail(mail({ mode: 'reply' }, { answers: old('', `${'A long line of words.\r\n'.repeat(90_000)}The very end.`) }));
    expect((await PostalMime.parse(built.wire)).text).toMatch(/> A long line of words\.\n[^]*> \[The rest of this mail is left out, because it is too long\.\]\s*$/);
    expect(readMail(built.wire).quoted).toContain('The rest of this mail is left out');
  });
  test('a picture whose bytes are gone is refused like a file', async () => {
    const html = '<p>Look</p><img src="mail-file:pic1">';
    expect(await code(buildMail(mail({ html, files: [file('pic1', 'photo.png', 'image/png', 9, true)] })))).toBe('file-gone');
    expect(await code(buildMail(mail({ html })))).toBe('file-gone');
    expect(await code(buildMail(mail({ html: '<table background="mail-file:pic1"><tr><td>x</td></tr></table>' })))).toBe('file-gone');
    await expect(buildMail(mail({ html, files: [file('pic1', 'photo.png', 'image/png', 9, true)] }))).rejects.toMatchObject({ text: expect.stringContaining('photo.png') });
  });
});

describe('what is in no list never goes out', () => {
  const part = (type: string, name: string, body: string) => `--b\r\nContent-Type: ${type}\r\nContent-Disposition: attachment; filename="${name}"\r\n\r\n${body}\r\n`;
  const mixed = (body: string, files: string) => old('', 'x').toString().replace(/Content-Type:[^]*$/, `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n${body}\r\n${files}--b--\r\n`);
  const words = 'A long line of words.\r\n'.repeat(90_000), two = part('text/plain', 'one.txt', 'one') + part('text/plain', 'Plans.eml', 'two');
  const quotes = `Content-Type: text/html\r\n\r\n<p>New words.</p><blockquote type="cite">${'<p>Old words in a long thread.</p>\r\n'.repeat(20_000)}</blockquote>`;
  const bcc = 'Bcc: Quiet Kim <kim@secret.example>,\r\n Zoe <zoe@secret.example>\r\nX-Deft-Mail-Operation: o_1\r\nX-Deft-Mail-Draft: d_1\r\n';
  /** The other reader takes the liberty to write line ends of its own. */
  const plain = (bytes: Buffer) => bytes.toString('latin1').replaceAll('\r', '').trimEnd();
  const kinds: Record<string, Buffer> = {
    'a short one': old(), 'one with two files': Buffer.from(mixed('Content-Type: text/plain\r\n\r\nSee both.', two)), 'a long one': old('', words), 'a long one with two files': Buffer.from(mixed(`Content-Type: text/plain\r\n\r\n${words}`, two)),
    'a long thread with two files': Buffer.from(mixed(quotes, two)), 'one that is too deep': Buffer.from(mixed(`Content-Type: text/html\r\n\r\n${'<div>'.repeat(2500)}The end`, two)), 'our own with Bcc': Buffer.concat([Buffer.from(bcc), old()]), 'our own long one with Bcc': Buffer.concat([Buffer.from(bcc), old('', words)]),
    ...Object.fromEntries(['body-inline-picture', 'body-newsletter', 'body-only-picture', 'file-winmail', 'file-mail-in-mail', 'file-only-a-mail', 'file-bounce', 'invite-request', 'look-mjml', 'broken-cut-off'].map((name) => [name, mails(name)])),
  };
  test.each(Object.entries(kinds))('%s', { timeout: 60_000 }, async (_name, raw) => {
    const read = readMail(raw), all = filesToPassOn(read), own = { id: 'f_1', name: 'mine.txt', type: 'text/plain', bytes: Buffer.from('mine') };
    const lists = [all, [], all.slice(1), all.slice(0, -1), [...all, file('f_1', 'mine.txt', 'text/plain', 4)]].filter((list, i, every) => every.findIndex((other) => JSON.stringify(other) === JSON.stringify(list)) === i);
    for (const mode of ['forward', 'reply', 'new'] as const) for (const files of mode === 'forward' ? lists : [[], [file('f_1', 'mine.txt', 'text/plain', 4)]]) for (const quote of mode === 'reply' ? [true, false] : [true]) {
      const built = await buildMail(mail({ mode, files, quote, html: '<p>See.</p>' }, { answers: raw, files: files.some((one) => one.id === 'f_1') ? [own] : [] })), { attachments, html } = await PostalMime.parse(built.wire), where = [mode, quote, files.map((one) => one.name)];
      const listed = attachments.filter((one) => one.disposition !== 'inline').map((one) => [one.filename, plain(Buffer.from(one.content as ArrayBuffer))]);
      expect([where, listed]).toEqual([where, files.map((one) => [one.name, plain(one.id === 'f_1' ? own.bytes : readFile(raw, one.id)!.bytes)])]);
      // The rest are pictures that stand in the text.
      for (const one of attachments.filter((one) => one.disposition === 'inline')) expect(html).toContain(`cid:${one.contentId!.replace(/[<>]/g, '')}`);
      if (mode === 'new' || !quote) expect(attachments.filter((one) => one.disposition === 'inline')).toEqual([]);
      expect(built.wire.toString('latin1')).not.toMatch(/secret\.example|^X-Deft-Mail-Operation: o_1/m);
    }
  });
  test('the mail itself is offered exactly when something of it stays behind', () => {
    for (const [name, raw] of Object.entries(kinds)) expect([name, readMail(raw).original !== null]).toEqual([name, readForQuote(raw).short]);
    expect(filesToPassOn(readMail(kinds['a long one with two files']!)).map((one) => one.name)).toEqual(['one.txt', 'Plans.eml', 'Plans (2).eml']);
    // A long letter that quotes nothing stands whole in the text. One whose pictures have long addresses is longer than it looks.
    expect(readMail(old('', 'A long line of words.\r\n'.repeat(35_000))).original).toBeNull();
    const pictures = page(`<p>New.</p><blockquote type="cite">${Array.from({ length: 300 }, (_one, i) => `<img src="https://a.example/${i}${'x'.repeat(3000)}">`).join('')}</blockquote>`);
    expect([readMail(pictures).original?.name, readForQuote(pictures).short]).toEqual(['Mail.eml', true]);
  });
});
const page = (html: string) => Buffer.from(`From: x@a.example\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`);

test('the Bcc line and our own marks are taken out of a head, folded lines and all, and not one other byte changes', () => {
  const names = /^(bcc|x-deft-mail-.*)$/, out = (text: string) => withoutLines(Buffer.from(text, 'latin1'), names).toString('latin1');
  const rest = 'From: a@a.example\r\nX-Bcc: stays\r\nSubject: Bcc: x\r\n folded \xfc\r\n', body = '\r\nBcc: these are words\r\nX-Deft-Mail-Draft: too\r\n\0\xff';
  for (const ours of ['Bcc: a@b.example\r\n', 'BCC:\r\n a@b.example,\r\n\tc@d.example\r\n', 'bcc : a@b.example\r\nX-Deft-Mail-Operation: o\r\nX-DEFT-MAIL-DRAFT: d\r\n d\r\n', 'Bcc: a\r\nBcc: b\r\n']) for (const text of [ours + rest, rest + ours, rest.replace('X-Bcc', `${ours}X-Bcc`)]) expect([text, out(text + body)]).toEqual([text, rest + body]);
  // Other line ends, a head without an end, and the first line of an old mailbox file.
  expect(out('From x\nA: b\nBcc: c\n d\nE: f\n\nBcc: g')).toBe('From x\nA: b\nE: f\n\nBcc: g');
  expect(out('A: b\rBcc: c\r d\rE: f\r\rBcc: g')).toBe('A: b\rE: f\r\rBcc: g');
  expect([out('A: b\r\nBcc: c'), out('Bcc: c\r\n\r\n'), out('Hello\r\nBcc: c'), out('')]).toEqual(['A: b\r\n', '\r\n', 'Hello\r\nBcc: c', '']);
  // Longer than what is read of a head.
  const many = `A: b\r\n${'X: y\r\n'.repeat(3000)}Bcc: ${'a@b.example,\r\n '.repeat(100_000)}z@b.example\r\nE: f\r\n\r\nHi`;
  expect(out(many)).toBe(`A: b\r\n${'X: y\r\n'.repeat(3000)}E: f\r\n\r\nHi`);
  const same = Buffer.from(rest + body, 'latin1');
  expect(withoutLines(same, names)).toBe(same);
});

describe('the text part', () => {
  const plain = async (one: MailToBuild) => (await PostalMime.parse((await buildMail(one)).wire)).text!.replace(/\n$/, '');
  test('of a mail we write ourselves is its own text', async () => {
    const text = 'Pat will come:  Team lunch\n\n  1. https://a.example/x\n> not a quote\n<pat@a.example>';
    expect(await plain({ ...mail({}), draft: plainDraft(sam, 'Accepted', text) })).toBe(text);
  });
  test('of a plain signature is its own text, and an address in < > does not make it HTML', async () => {
    const signature = 'Pat <pat@a.example>\nA Company\n  +49 30 1234', built = await buildMail(mail({ signature: true }, { signature }));
    expect(await plain(mail({ signature: true }, { signature }))).toBe(`Hello\n\n-- \n${signature}`);
    expect(readMail(built.wire).text).toBe(`Hello\n\n${signature}`);
    for (const one of ['Pat <b@a.example>', 'a < b > c', '<3 Pat', 'Pat <https://a.example/>']) expect([one, await plain(mail({ signature: true }, { signature: one }))]).toEqual([one, `Hello\n\n-- \n${one}`]);
    for (const [html, text] of [['<b>Pat</b><br>A', 'Pat\nA'], ['Pat<br/>A', 'Pat\nA'], ['<div class="x">Pat</div>', 'Pat']]) expect([html, await plain(mail({ signature: true }, { signature: html }))]).toEqual([html, `Hello\n\n-- \n${text}`]);
  });
});

test('what stands in the list of files goes along as a file, and what is seen in the text does not go twice: the page and the mail decide it alike', async () => {
  const words = 'mail-file:words <img src="mail-file:words">', html = `<div>${escapeHtml(words)}</div><div title='<img src="mail-file:words">'><img src="mail-file:shown" alt=""></div><div style="background-image:url(mail-file:under)">x</div>`;
  const files = ['words', 'shown', 'under'].map((id) => ({ id, name: `${id}.png`, type: 'image/png', bytes: png, size: png.length, inline: false }));
  expect([...picturesIn(html)]).toEqual(['shown']);
  const { wire } = await buildMail(mail({ html, files }, { files })), text = wire.toString();
  expect([...text.matchAll(/Content-Disposition: (\w+); filename=(\w+)/g)].map(([, how, name]) => `${how} ${name}`).sort()).toEqual(['attachment under', 'attachment words', 'inline shown', 'inline under']);
});
test('only files that stand in an address go along, not ones that are named in words', async () => {
  const files = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: `${id}.png`, type: 'image/png', bytes: png })), html = '<p title="url(mail-file:a)">See url(mail-file:b) and src="mail-file:b"</p><img alt="mail-file:a" src="mail-file:c"><div style="background-image:url(mail-file:d)">x</div>';
  const built = await buildMail(mail({ html }, { files })), back = readMail(built.wire);
  expect(back.files.map((one) => one.name)).toEqual(['c.png', 'd.png']);
  expect(built.wire.toString()).toMatch(/background-image:url\(cid:d\./);
  expect(back.text).toContain('See url(mail-file:b) and src="mail-file:b"');
  expect(back.html).toContain('title="url(mail-file:a)"');
  // The same in the older mail that goes along.
  const quoted = await buildMail(mail({ mode: 'reply' }, { answers: Buffer.from(mails('body-inline-picture').toString('latin1').replace('Look:', 'Look: url(mail-file:p1-2)'), 'latin1') }));
  expect(readMail(quoted.wire).files.map((one) => one.name)).toEqual(['photo.png']);
  expect(readMail(quoted.wire).quoted).toContain('url(mail-file:p1-2)');
});

test('a forwarded mail stays in its thread', async () => {
  const back = readMail((await buildMail(mail({ mode: 'forward' }, { answers: old('References: <first@b.example>\r\n') }))).wire);
  expect([back.inReplyTo, back.references]).toEqual([['<last@b.example>'], ['<first@b.example>', '<last@b.example>']]);
  expect(readForQuote(old()).short).toBe(false);
});

test('what we send is cleaned too', async () => {
  const built = await buildMail(mail({ html: '<div onclick="x()">Hi<script>alert(1)</script><img src="https://pic.example/a.png"><iframe src="https://evil.example"></iframe></div>' }));
  const text = built.wire.toString();
  expect(text).not.toMatch(/onclick|script|iframe|evil/);
  expect(text).toContain('https://pic.example/a.png');
});

test('both forms of a mail say the same: a sheet in a draft goes with neither, and hides nothing in the text', async () => {
  const built = await buildMail(mail({ html: '<style>.x{display:none}</style><p class="x">One</p><p style="font-size:0">no<b style="font-size:12px">Two</b></p>' })), { text, html } = await PostalMime.parse(built.wire);
  expect(text!.trim()).toBe('One\n\nTwo');
  expect(html).toMatch(/<p>One<\/p>/);
  expect(html).not.toContain('<style');
});

test('a long line of letters is cut on the way and whole at the end', async () => {
  const word = 'x'.repeat(5000), built = await buildMail(mail({ html: `<p>${word}</p>`, subject: word.slice(0, 1500) }));
  safeForSmtp(built.wire);
  expect(readMail(built.wire).text).toBe(word);
  expect(readMail(built.wire).subject.replaceAll(' ', '')).toBe(word.slice(0, 1500));
});

test('three hundred made-up drafts come back as they went', async () => {
  let seed = 11;
  const next = (below: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return Math.floor(seed / 0x80000000 * below); };
  const signs = ['a', 'b', 'Z', '9', ' ', ' ', '.', ',', ';', ':', '"', "'", '\\', '(', ')', '<', '>', '@', '=', '?', '=?', '?=', '_', '%', '&', '&amp;', '-', '--', 'ü', 'ß', 'é', 'ж', 'ا', 'ש', 'न', 'मस्ते', 'क्ष', '中', '文', '안', '👩‍👩‍👧', '🇮🇳', '\u00a0', '\u200d', '\ud800', '\t', '\r\n', '\0'];
  const words = (most: number) => Array.from({ length: next(most) }, () => signs[next(signs.length)]).join('');
  const line = (text: string) => text.replace(/[\0\u200d]/g, (one) => one === '\0' ? '' : one).toWellFormed().replace(/\s+/g, ' ').trim();
  for (let round = 0; round < 300; round++) {
    const text = words(120), subject = words(80), name = words(20), fileName = words(30), bytes = Buffer.from(words(200));
    const built = await buildMail(mail({ subject, to: [{ name, email: 'sam@b.example' }], html: `<div>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</div>`, files: [file('f', `x${fileName}.bin`, 'application/octet-stream', bytes.length)] }, { files: [{ id: 'f', name: 'x', type: 'application/octet-stream', bytes }] }));
    safeForSmtp(built.wire);
    const back = readMail(built.wire), where = `round ${round}`;
    expect([where, back.subject]).toEqual([where, tidySubject(line(subject))]);
    expect([where, back.to[0]!.email]).toEqual([where, 'sam@b.example']);
    expect([where, back.to[0]!.name.replace(/["'\s]/g, '')]).toEqual([where, line(name).replace(/["'\s]/g, '')]);
    expect([where, back.text.replace(/\s+/g, '')]).toEqual([where, line(text).replace(/\s+/g, '')]);
    expect([where, back.files.length, readFile(built.wire, back.files[0]!.id)!.bytes.equals(bytes)]).toEqual([where, 1, true]);
    expect(back.files[0]!.name).toBe(safeName(`x${fileName}.bin`));
  }
});

test('a mail we write ourselves', async () => {
  const built = await buildMail({ ...mail({}), draft: plainDraft({ name: '', email: 'out@club.example' }, 'unsubscribe', 'please') });
  expect([readMail(built.wire).subject, readMail(built.wire).text]).toEqual(['unsubscribe', 'please']);
});

test('subjects', () => {
  expect(['Plans', 'Re: Plans', 'RE: Re: AW: Plans', 'Re[3]: Plans', 'SV: Fwd: Plans', 'Fwd: Re: Plans', ''].map((one) => subjectFor('reply', one))).toEqual(['Re: Plans', 'Re: Plans', 'Re: Plans', 'Re: Plans', 'Re: Fwd: Plans', 'Re: Fwd: Plans', 'Re:']);
  expect(['Plans', 'FW: Plans', 'WG: Fwd: Plans', 'Re: Plans'].map((one) => subjectFor('forward', one))).toEqual(['Fwd: Plans', 'Fwd: Plans', 'Fwd: Plans', 'Fwd: Plans']);
  expect(['Re: Re: Plans', 'Re: Plans', 'Report: re: Plans', 'A new subject', 'Research: x'].map(tidySubject)).toEqual(['Re: Plans', 'Re: Plans', 'Report: re: Plans', 'A new subject', 'Research: x']);
});
