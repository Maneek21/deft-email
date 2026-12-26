/** The made-up mails in `test/mails`, one line of truth for each. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Message } from '../../shared/types.ts';
import { readFile, readMail, type ReadMail } from './read.ts';

const folder = join(import.meta.dirname, 'test/mails');
const now = Date.UTC(2026, 11, 24);
const raw = (name: string) => readFileSync(join(folder, `${name}.eml`));
const read = (name: string) => readMail(raw(name), { mine: ['sam@b.example'], now });
const all = readdirSync(folder).filter((name) => name.endsWith('.eml')).map((name) => name.slice(0, -4));

/** Texts and names are compared exactly. A function looks at the rest. */
type Truth = { subject?: string; from?: string; to?: string[]; cc?: string[]; text?: string; quoted?: boolean | string; snippet?: string; files?: string[]; also?: (mail: ReadMail, raw: Buffer) => void };
const show = (one: { name: string; email: string }) => one.name ? `${one.name} <${one.email}>` : one.email;

const truth: Record<string, Truth> = {
  // Heads
  'head-plain': { subject: 'Lunch on Friday', from: 'Pat Doe <pat@a.example>', to: ['Sam Roe <sam@b.example>'], text: 'Hello Sam,\n\nshall we have lunch on Friday?\n\nPat', snippet: 'Hello Sam, shall we have lunch on Friday? Pat', also: (mail) => { expect(mail.date).toBe(Date.UTC(2026, 11, 3, 4, 45)); expect(mail.messageId).toBe('<head-plain@a.example>'); } },
  'head-comma-name': { from: 'Doe, Pat <pat@a.example>', to: ['Roe, Sam <sam@b.example>', 'Lee, Kim <kim@c.example>'] },
  'head-letter-cut-in-half': { subject: 'Grüße aus Köln', from: 'Jörg Müller <joerg@a.example>' },
  'head-japanese': { subject: '会議のお知らせ', from: '山田太郎 <taro@a.example>' },
  'head-russian-koi8': { subject: 'Привет из Казани' },
  'head-russian-1251': { subject: 'Счёт за март' },
  'head-chinese': { subject: '项目进度', from: '王伟 <wei@a.example>' },
  'head-raw-utf8': { subject: 'Réunion à midi – नमस्ते', from: 'Zoë Müller <zoe@a.example>' },
  'head-raw-latin1': { subject: 'Réunion à midi', from: 'Zoë Müller <zoe@a.example>' },
  'head-ugly-addresses': { from: 'Pat Doe <pat@a.example>', to: ['a@a.example', 'Bo <b@b.example>', 'c@c.example', 'd@d.example', 'e@e.example', 'Fay <f@f.example>'], cc: ['Gil <g@g.example>', 'Hal <h@h.example>', 'root', 'Ivy "I" Yu <i@i.example>'] },
  'head-no-from': { from: 'Robot <robot@a.example>' },
  'head-undisclosed': { to: [] },
  'head-folded': { subject: 'A subject that goes over three lines', from: 'Pat <pat@a.example>', to: ['sam@b.example', 'kim@c.example'] },
  'head-mbox-lf': { subject: 'From a mail file', text: 'Lines end with LF only.\nSecond line.' },
  'head-cr-only': { subject: 'Old Mac', text: 'Lines end with CR only.\nSecond line.' },
  'head-no-empty-line': { subject: 'No gap', text: 'This line has no colon and is the text already.\nMore text.' },
  'head-turned-name': { from: 'Bank support <x@a.example>', subject: 'Turned around' },
  'head-bad-date': { also: (mail) => expect(mail.date).toBe(Date.UTC(2026, 11, 3, 4, 50)) },
  'head-old-date': { also: (mail) => expect(mail.date).toBe(Date.UTC(2026, 11, 3, 16, 45, 30)) },
  'head-only': { subject: 'Just a head', text: '', also: (mail) => expect(mail.html).toBe('') },
  'empty': { subject: '', from: '', text: '' },
  // Letters
  'body-latin1-8bit': { text: 'Déjà vu à Zürich, 5 £' },
  'body-says-ascii-is-utf8': { text: 'Déjà vu – नमस्ते' },
  'body-smart-quotes': { text: '“Quotes” and a dash – and 5 €' },
  'body-shift-jis': { text: 'こんにちは、山田です。' }, 'body-euc-kr': { text: '안녕하세요, 김입니다.' }, 'body-big5': { text: '您好，這是測試。' }, 'body-gb18030': { text: '你好，这是测试。' }, 'body-cp936': { text: '你好，这是测试。' },
  'body-hindi': { text: 'नमस्ते सैम,\n\nकल दोपहर को मिलते हैं।\n\nदेव', snippet: 'नमस्ते सैम, कल दोपहर को मिलते हैं। देव' },
  'body-utf16': { text: 'Grüße aus Köln' }, 'body-utf7': { text: 'Grüße aus Köln 1 + 1' }, 'body-thai-unknown-name': { text: 'สวัสดี' },
  'body-broken-utf8': { text: 'Gute Grüße: \ufffd and \ufffd end' },
  'body-broken-qp': { text: 'A long line that is one line. 100=% sure, été =XY' },
  'body-broken-base64': { text: 'First part, second part.!' },
  'body-flowed': { quoted: 'quoted words that go on', also: (mail) => expect(mail.text).toContain('This is one paragraph that a program broke into lines of seventy letters.\n\nIndented line') },
  'body-flowed-delsp': { text: '長い文です。' },
  'body-html-names-its-letters': { text: 'Привет, Сэм' },
  'body-empty-html': { text: 'The words are only here.' },
  'body-uuencoded-file': { files: ['note.txt'], also: (_mail, bytes) => expect(readFile(bytes, 'p1-2')!.bytes.toString()).toBe('hello world') },
  'body-apple-mixed': { text: 'Before the file.\n\nAfter the file.', files: ['plan.pdf'] },
  'body-newsletter': {
    snippet: 'New shoes are here Take a look at the first pairs of spring. See them',
    also: (mail) => {
      // The picture behind the text and the logo. The two that only tell that the mail was opened do not count.
      expect(mail.outside).toEqual(['https://img.shop.example/back.jpg', 'https://img.shop.example/logo.png']);
      expect(mail.html).not.toMatch(/https?:\/\/(img|track|fonts)/);
      expect(mail.html).toContain('background-image:url(mail-picture:1)');
      expect(mail.html).toContain('.wrap{width:600px;background-color:#ffffff}@media only screen and (max-width: 600px){.wrap{width:100% !important}}');
      expect(mail.html).toContain('background-color:#f4f4f4');
      expect(mail.text).not.toContain('20% off');
      expect([mail.list, mail.unsubscribe]).toEqual([true, { way: 'press', to: 'news.shop.example' }]);
    },
  },
  'body-inline-picture': { files: ['photo.png (in the text)', 'plan.pdf'], also: (mail) => { expect(mail.html).toContain('<img src="mail-file:p1-1-2"'); expect(mail.html).toContain('<img alt="lost">'); } },
  'body-saved-page': { files: ['Picture.png (in the text)'], also: (mail) => expect(mail.outside).toEqual(['https://site.example/other.png']) },
  'body-inline-named': { text: 'The words are in a named part.', files: ['notes.txt', 'plan.pdf'] },
  'body-html-says-utf16': { text: 'Grüße aus Köln' },
  'body-only-tracker': { text: 'The words are only here.', also: (mail) => expect(mail.outside).toEqual([]) },
  'body-only-picture': { text: '', snippet: 'beach.png', files: ['beach.png'] },
  'body-enriched': { text: 'Now is the time.' },
  // The older mail
  'quote-gmail': { text: 'Friday works.\n\n--\nPat, A Company', quoted: 'Thursday or Friday?' },
  'quote-gmail-hindi-text': { text: 'शुक्रवार ठीक है।', quoted: 'गुरुवार या शुक्रवार?' },
  'quote-outlook-german': { text: 'Freitag passt.', quoted: 'Donnerstag oder Freitag?' },
  'quote-outlook-web': { text: 'Friday works.', quoted: 'Thursday or Friday?' },
  'quote-outlook-text': { text: 'Friday works.', quoted: 'Original Message' },
  'quote-outlook-text-line': { text: 'Vendredi me va.', quoted: 'Jeudi ou vendredi ?' },
  'quote-apple-french': { text: 'Vendredi me va.', quoted: 'Jeudi ou vendredi ?' },
  'quote-thunderbird-spanish': { text: 'El viernes está bien.', quoted: 'escribió:' },
  'quote-italian': { text: 'Venerdì va bene.', quoted: 'Giovedì o venerdì?' }, 'quote-dutch': { text: 'Vrijdag is goed.', quoted: 'schreef' }, 'quote-swedish': { text: 'Fredag går bra.', quoted: 'skrev' }, 'quote-danish': { text: 'Fredag er fint.', quoted: 'skrev' },
  'quote-polish': { text: 'Piątek pasuje.', quoted: 'napisał(a):' }, 'quote-portuguese': { text: 'Sexta está bem.', quoted: 'escreveu:' }, 'quote-russian': { text: 'Пятница подходит.', quoted: 'Четверг' }, 'quote-german-text': { text: 'Freitag passt.', quoted: 'schrieb' }, 'quote-czech': { text: 'Pátek se hodí.', quoted: 'napsal' },
  'quote-answer-below': { text: 'Friday works.\n\nPat', quoted: 'Thursday or Friday?' },
  'quote-between-the-lines': { quoted: false, also: (mail) => expect(mail.html).toMatch(/Which day\?[^]*Friday\.[^]*Which place\?[^]*The usual one\./) },
  'quote-html-between': { quoted: false, also: (mail) => expect(mail.html).toMatch(/Which day\?[^]*Friday\.[^]*Which place\?[^]*The usual one\./) },
  'quote-gmail-between': { quoted: false, text: 'On Wed, 2 Dec 2026 at 09:00, Sam Roe <sam@b.example> wrote:\n\nWhich day?\n\nFriday.\n\nWhich place?\n\nThe usual one.' },
  'quote-gmail-between-below': { quoted: false, also: (mail) => expect(mail.text).toMatch(/^See below\.[^]*Which day\?[^]*Friday\.[^]*Which place\?[^]*The usual one\.$/) },
  'quote-no-empty-line': { text: 'Hello Sam,\nFriday works for me.', quoted: 'On Wed, 2 Dec 2026 at 09:00, Sam Roe\n&lt;' },
  'quote-gmail-forward': { quoted: false, also: (mail) => expect(mail.text).toContain('The plans are ready.') },
  'quote-outlook-forward': { quoted: false, also: (mail) => expect(mail.text).toContain('The plans are ready.') },
  'quote-with-list-footer': { quoted: 'Thursday or Friday?', also: (mail) => { expect(mail.text).toMatch(/^Friday works\./); expect(mail.text).toContain('You received this message'); } },
  'quote-nothing-else': { quoted: false, snippet: 'Thursday or Friday? Sam' },
  'quote-not-one': { quoted: false },
  // Files
  'file-long-hindi-name': { files: ['रिपोर्ट दिसंबर.pdf'] }, 'file-coded-name': { files: ['Übersicht März.pdf'] }, 'file-no-quotes': { files: ['my long plan.pdf'] },
  'file-bad-names': {
    files: ['photo.jpg', 'invoicefdp.exe', '_con.pdf', 'File.txt', 'a.txt', 'A (2).txt'],
    also: (mail) => expect(mail.files.map((file) => file.type)).toEqual(['application/x-msdownload', 'application/x-msdownload', 'application/pdf', 'text/plain', 'text/plain', 'text/plain']),
  },
  'file-says-png-is-svg': { files: ['x.png'], also: (mail) => { expect(mail.files[0]!.type).toBe('image/svg+xml'); expect(mail.html).not.toContain('mail-file'); } },
  'file-winmail': { text: 'The plan is in the packet, café.', files: ['Plan für Mai.pdf'], also: (_mail, bytes) => expect(readFile(bytes, 'p1-2-1')!.bytes.toString()).toMatch(/^%PDF-1\.4/) },
  'file-winmail-broken': { text: 'See the plan.', files: ['winmail.dat'], also: (mail) => expect(mail.html).toContain('could not be opened') },
  'file-mail-in-mail': { text: 'See the mail inside.', files: ['Pläne.eml'], also: (_mail, bytes) => expect(readMail(readFile(bytes, 'p1-2')!.bytes).text).toBe('The plans are ready.') },
  'file-only-a-mail': { files: ['Pläne.eml'], also: (mail) => expect(mail.text).toContain('The plans are ready.') },
  'file-digest': { text: 'Two mails today.', files: ['Pläne.eml', 'Second.eml'] },
  'file-bounce': { files: ['Delivery details.txt', 'Pläne.eml'], also: (mail) => expect(mail.automatic).toBe(true) },
  // Broken and locked
  'broken-cut-off': { text: 'Words in HTML that stop in the mid' }, 'broken-no-boundary': { text: 'The line between the parts never comes.' }, 'broken-boundary-inside-boundary': { text: 'Inner words.\n\nOuter words.' },
  'broken-very-deep': { also: (mail) => { expect(mail.cut).toBe(true); expect(mail.html).toContain('is not shown'); } },
  'sealed-signed': { text: 'Signed words.', files: [] },
  'sealed-encrypted': { files: ['encrypted.asc'], also: (mail) => expect(mail.html).toContain('locked with a key') },
  // Invitations: more in invite.test.ts
  'invite-request': { files: ['invite.ics'], also: (mail) => expect(mail.invite).toEqual({ uid: 'lunch@a.example', title: 'Team lunch, with cake', start: Date.UTC(2026, 11, 11, 7, 30), end: Date.UTC(2026, 11, 11, 8, 30), allDay: false, place: 'The garden, table 4', organiser: { name: 'Pat Doe', email: 'pat@a.example' }, method: 'request', answer: null, repeats: null }) },
  'invite-outlook-weekly': { also: (mail) => expect(mail.invite).toMatchObject({ start: Date.UTC(2027, 6, 5, 7), end: Date.UTC(2027, 6, 5, 7, 30), answer: 'maybe' }) },
  'invite-whole-day': { also: (mail) => expect(mail.invite).toMatchObject({ allDay: true, start: Date.UTC(2026, 11, 24), end: Date.UTC(2026, 11, 27) }) },
  'invite-reply': { files: ['invite.ics'], also: (mail) => expect(mail.invite).toMatchObject({ method: 'reply', answer: 'no' }) },
  'invite-cancel': { also: (mail) => expect(mail.invite).toMatchObject({ method: 'cancel', end: Date.UTC(2026, 11, 11, 9) }) },
  'invite-own-zone': { also: (mail) => expect(mail.invite).toMatchObject({ start: Date.UTC(2027, 6, 6, 8, 30) }) },
  'invite-published': { also: (mail) => expect(mail.invite).toMatchObject({ method: 'publish', title: 'Concert', organiser: { name: '', email: '' } }) },
  'invite-broken': { text: 'You are invited.', also: (mail) => expect(mail.invite).toBeNull() },
  // Lists and senders
  'list-press': { also: (mail) => expect(mail.unsubscribe).toEqual({ way: 'press', to: 'club.example' }) },
  'list-press-not-safe': { also: (mail) => expect(mail.unsubscribe).toEqual({ way: 'page', to: 'http://club.example/out?x=1' }) },
  'list-mail': { also: (mail) => expect(mail.unsubscribe).toEqual({ way: 'mail', to: 'out@club.example' }) },
  'list-page': { also: (mail) => expect(mail.unsubscribe).toEqual({ way: 'page', to: 'https://club.example/out' }) },
  'list-bad': { also: (mail) => expect(mail.unsubscribe).toBeNull() },
  'sender-check-failed': { also: (mail) => expect(mail.warning).toContain('the check of the sender failed') },
  'sender-check-outlook': { also: (mail) => expect(mail.warning).toContain('the check of the sender failed') },
  'sender-check-passed': { also: (mail) => expect(mail.warning).toBeNull() }, 'sender-check-forged': { also: (mail) => expect(mail.warning).toBeNull() }, 'sender-check-list': { also: (mail) => expect(mail.warning).toBeNull() },
  'sender-name-lies': { also: (mail) => expect(mail.warning).toBe('The name shows service@bank.example, but the mail came from x93@mailer.example.') },
  'sender-name-same-site': { also: (mail) => expect(mail.warning).toBeNull() }, 'sender-answers-to-list': { also: (mail) => expect(mail.warning).toBeNull() },
  'sender-answers-elsewhere': { also: (mail) => expect(mail.warning).toContain('Answers go to pat.bank@free.example') },
  // HTML with bad intent: more in html.test.ts and frame.test.ts
  'bad-scripts': { also: (mail) => { expect(mail.html.replace(/title="[^"]*"/, '')).not.toMatch(/script|onerror=|onload|onclick|evil|<form|<input|<iframe|<svg|<meta|<base/i); expect(mail.text).toContain('Kept words'); expect(mail.outside).toEqual([]); } },
  'bad-styles': { also: (mail) => { expect(mail.html).not.toMatch(/evil|import|font-face|position|z-index|expression|behavior|transform|100vh|9999999|-500px/i); expect(mail.html).toContain('.ok{color:green;font-weight:bold}'); } },
  'bad-links': { also: (mail) => { expect(mail.html.match(/\((?:goes|writes) to [^)]+\)/g)).toEqual(['(goes to evil.example)', '(writes to thief@evil.example)', '(goes to evil.example)', '(goes to xn--bnk-ela.example)']); } },
  'bad-hidden-words': { text: 'Seen words.\n\nMore seen words.' },
  // Pages of the kind that three well-known tools write.
  'look-mjml': { text: 'The kettle is back\n\nIt holds one litre.\n\nAnd it whistles.\n\nSee the kettle', snippet: 'The kettle is back It holds one litre. And it whistles. See the kettle', also: (mail) => expect(mail.pictures).toBe(1) },
  'look-foundation': { text: 'Your booking is done\n\nHello Sam,\n\nwe meet on Tuesday at the old mill.\n\nBring boots.\n\nAnd a coat.\n\nMap\n\nUntil then a kind greeting', snippet: 'Your booking is done Hello Sam, we meet on Tuesday at the old mill. Bring boots. And a coat. Map Until then a kind greeting' },
  'look-mailchimp': { text: 'View this email in your browser\n\nThe first beans are up\n\nCome and see them on Saturday.\n\nThe Garden Club\nLeave this list', snippet: 'The first beans are up Come and see them on Saturday. The Garden Club Leave this list' },
  'look-dark-text': { also: (mail) => { expect(mail.html).toContain('<p>On nothing</p><p>Word</p><font>Font</font>'); expect(mail.html).toContain('<td style="color:#000">On yellow'); expect(mail.html).toContain('color:#c00'); } },
  'look-long-words': { also: (mail) => expect(mail.html).toContain('<table width="2000">') },
};

test('there are at least 60 mails, and each has its truth', () => {
  expect(all.length).toBeGreaterThanOrEqual(60);
  expect(all.filter((name) => !truth[name])).toEqual([]);
  expect(Object.keys(truth).filter((name) => !all.includes(name))).toEqual([]);
});

const Parts = Message.pick({ from: true, to: true, cc: true, bcc: true, replyTo: true, html: true, quoted: true, text: true, files: true, invite: true, pictures: true, unsubscribe: true, warning: true });
describe.each(all)('%s', (name) => {
  const mail = read(name), want = truth[name] ?? {};
  test('reads as it should', () => {
    if (want.subject !== undefined) expect(mail.subject).toBe(want.subject);
    if (want.from !== undefined) expect(show(mail.from)).toBe(want.from);
    if (want.to) expect(mail.to.map(show)).toEqual(want.to);
    if (want.cc) expect(mail.cc.map(show)).toEqual(want.cc);
    if (want.text !== undefined) expect(mail.text).toBe(want.text);
    if (want.snippet !== undefined) expect(mail.snippet).toBe(want.snippet);
    if (want.files) expect(mail.files.map((file) => file.name + (file.inline ? ' (in the text)' : ''))).toEqual(want.files);
    if (want.quoted === false) expect(mail.quoted).toBeNull();
    if (typeof want.quoted === 'string') { expect(mail.quoted).toContain(want.quoted); expect(mail.html).not.toContain(want.quoted); }
    want.also?.(mail, raw(name));
  });
  test('fits the contract, and is the same each time', () => {
    expect(() => Parts.strict().parse(Object.fromEntries(Object.keys(Parts.shape).map((key) => [key, mail[key as keyof ReadMail]])))).not.toThrow();
    expect(read(name)).toEqual(mail);
    for (const file of mail.files) { const bytes = readFile(raw(name), file.id); expect([bytes?.name, bytes?.bytes.length]).toEqual([file.name, file.size]); }
  });
});

test('HTML that says it is UTF-16 in single bytes is UTF-8, whatever name it uses for it', () => {
  const page = (name: string, more = '') => Buffer.from(`Content-Type: text/html${more}\r\n\r\n<html><head><meta charset="${name}"></head><body>Grüße, नमस्ते</body></html>`);
  for (const name of ['unicode', 'ucs-2', 'csUnicode', 'iso-10646-ucs-2', 'unicodefeff', 'unicodefffe', 'utf-16', 'UTF-16LE', 'utf-16be', 'utf16', 'utf-8']) expect([name, readMail(page(name)).text]).toEqual([name, 'Grüße, नमस्ते']);
  // Another name still counts.
  expect(readMail(Buffer.from('Content-Type: text/html\r\n\r\n<meta charset="windows-1251"><p>\xcf\xf0\xe8\xe2\xe5\xf2</p>', 'latin1')).text).toBe('Привет');
});
