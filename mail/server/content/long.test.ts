/** Every reader by itself on 200 KB of each sign that it treats specially: it ends in under a second. What takes the square of its length takes minutes here. */
import { expect, test } from 'vitest';
import { ready } from '../../shared/message-page.ts';
import { readAddresses } from './addresses.ts';
import { charsetName, decodeBytes } from './charset.ts';
import { cleanLooks, cleanSheet, markSeen } from './css.ts';
import { downloadHeaders, safeName, typeOf } from './files.ts';
import { cleanLine, decodeWords, Headers, readHeaders, readValue } from './headers.ts';
import { Cleaner, elsewhere, linkAddress } from './html.ts';
import { readInvite, ruleInWords } from './invite.ts';
import { decodeTransfer, readTree } from './mime.ts';
import { isAttribution, partHtml, partText } from './quote.ts';
import { ids, parseDate, readMail } from './read.ts';
import { subjectFor, tidySubject } from './subject.ts';
import { packet, rtfPacket } from './test/giants.ts';
import { snippet, textOf, textToHtml, unflow } from './text.ts';
import { readTnef } from './tnef.ts';
import { El, readHtml } from './tree.ts';
import { readMailto, wayOut } from './unsubscribe.ts';
import { senderWarning } from './warning.ts';
import { zoneName } from './zones.ts';

/** Every reader of the folder, and the signs that it treats specially. */
const mail = (start: string) => (run: string) => { readMail(Buffer.from(start.replace('RUN', () => run))); };
const readers: [string, (run: string) => unknown][] = [
  ['readAddresses', readAddresses], ['readAddresses behind a letter', (run) => readAddresses(`a${run}b@c.example`)], ['readAddresses in < >', (run) => readAddresses(`<${run}x>`)],
  ['decodeWords', decodeWords], ['a coded word', (run) => decodeWords(`=?utf-8?Q?${run}?=`)], ['a coded word of base64', (run) => decodeWords(`=?utf-8?B?${run}x?=`)],
  ['readValue', readValue], ['a parameter', (run) => readValue(`a/b; name=${run}x`)], ['a coded parameter', (run) => readValue(`a/b; name*0*=utf-8''${run}x`)], ['cleanLine', cleanLine],
  ['charsetName', (run) => charsetName(`a${run}b`)], ['decodeBytes of UTF-7', (run) => decodeBytes(Buffer.from(run), 'utf-7')], ['decodeBytes', (run) => decodeBytes(Buffer.from(run), null)],
  ['readHeaders', (run) => readHeaders(Buffer.from(`${run}x: y\n\n`))], ['a transfer coding', (run) => readTree(Buffer.from(`Content-Transfer-Encoding: ${run}x\nContent-ID: ${run}x\nContent-Type: ${run}x\n\nx`)).root.cid],
  ...['base64', 'quoted-printable', 'x-uuencode'].map((how): [string, (run: string) => unknown] => [how, (run) => decodeTransfer(Buffer.from(`M${run}x`), how)]),
  ['safeName', (run) => safeName(`a${run}b.pdf`)], ['safeName and its end', (run) => safeName(`${run}.pdf`)], ['typeOf', (run) => typeOf(`a${run}b`, `text/${run}x`, Buffer.from(run))], ['downloadHeaders', (run) => downloadHeaders({ name: `a${run}b`, type: 'text/plain', size: 1 }, true)],
  ['cleanSheet', (run) => cleanSheet(run, () => null)], ['a selector', (run) => cleanSheet(`a${run}b{color:red}`, () => null)], ['a rule', (run) => cleanSheet(`a{color:${run}x}`, () => 'mail-picture:1')], ['@media', (run) => cleanSheet(`@media ${run}x{a{color:red}}`, () => null)], ['markSeen', (run) => markSeen(new El('p', { class: `a${run}` }), `a${run}{display:none} .a${run.slice(0, 400)} > p{display:none} b{color:none}`)], ['the size of a letter', (run) => markSeen(new El('p', { style: `font-size:${run.slice(0, 3900)};font:bold ${run.slice(0, 3900)}x Arial` }))],
  ['cleanLooks', (run) => cleanLooks(`width:1${run}x;background:url(${run.slice(0, 3900)}x)`, () => 'mail-picture:1')], ['many looks', (run) => cleanLooks(`background:${run.slice(0, 3900)}x;`.repeat(50), () => 'mail-picture:1')],
  ['readHtml', (run) => readHtml(`<p>${run}</p>`)], ['an attribute', (run) => readHtml(`<p title="x" ${run} class='y'>x</p>`)],
  ...['width', 'color', 'title', 'class', 'style', 'align'].map((name): [string, (run: string) => unknown] => [`the attribute ${name}`, (run) => new Cleaner({ file: () => null }).clean(new El('p', { [name]: `a${run}b` }))]),
  ['a picture', (run) => new Cleaner({ file: () => null }).clean(new El('div', {}, [new El('img', { src: `https://a.example/${run}`, width: `1${run}x`, height: run, srcset: run })]))],
  ['linkAddress', (run) => linkAddress(`https://a.example/${run}x`)], ['linkAddress to a person', (run) => linkAddress(`mailto:${run}x`)], ['elsewhere', (run) => elsewhere(`a${run}b`, 'https://b.example/')], ['elsewhere with words', (run) => elsewhere(`a ${run.slice(0, 1900)}b www.x.example`, 'https://b.example/')], ['elsewhere to a person', (run) => elsewhere(`a${run.slice(0, 1900)}b`, `mailto:${run.slice(0, 1900)}@b.example`)],
  ['textOf', (run) => textOf(new El('body', {}, [`a${run}b`, new El('pre', {}, [`a${run}b`])]), { links: true })], ['unflow', (run) => unflow(run, true)], ['textToHtml', textToHtml], ['an address in a text', (run) => textToHtml(`https://a.example/${run}x`)], ['a mail address in a text', (run) => textToHtml(`${run}a@a.example${run}`)], ['snippet', snippet],
  ['partText', (run) => partText(`Hi\n${run}x`)], ['partText in lines', (run) => partText(`Hi\n${run.replace(/.{60}/g, '$&:\n')}`)], ['partText behind a name of a field', (run) => partText(`Hi\nFrom${run}x\nTo${run}x\n`)], ['partText of a passed on mail', (run) => partText(`Hi\nforwarded message${run}x\n--- original message${run}x`)], ['partText of a writer', (run) => partText(`Hi\nOn 1 May 2026 ${run}x wrote${run}:\n> y`)],
  ['isAttribution', (run) => isAttribution(`${run.slice(0, 380)}1:`)], ['many lines for isAttribution', (run) => { for (let i = 0; i < 500; i++) isAttribution(`1:11 ${run.slice(0, 380)} :`); }],
  ['partHtml', (run) => partHtml(readHtml(`<p>Hi</p><p>From${run}</p><blockquote>${run}</blockquote>`).root)],
  ['wayOut', (run) => wayOut(new Headers([{ name: 'list-unsubscribe', value: `<${run}x> ${run}` }]))], ['readMailto', (run) => readMailto(`mailto:a@b.example?subject=${run}x`)],
  ['senderWarning', (run) => senderWarning({ headers: new Headers([{ name: 'authentication-results', value: `mx.a.example; dmarc=fail (p${run}x)` }, { name: 'received', value: `by${run}x by mx.a.example` }]), from: { name: run.slice(0, 300), email: 'a@b.example' }, senders: [], replyTo: [], to: [], cc: [] })],
  ['readInvite', (run) => readInvite(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART${run}:20270101\nDTSTART;TZID=${run}:20270101T101010\nATTENDEE;CN="${run}":mailto:${run}@a.example\nSUMMARY:${run}\nDURATION:${run}\nEND:VEVENT`, { mine: ['a@b.example'] })],
  ['ruleInWords', (run) => ruleInWords(`FREQ=${run}`)], ['ruleInWords of days', (run) => ruleInWords(`FREQ=MONTHLY;BYDAY=${run}MO;BYMONTHDAY=${run}1;UNTIL=${run}20270101;COUNT=${run}`)], ['zoneName', (run) => zoneName(`/${run}/Europe/${run}Berlin`)],
  ['readTnef', (run) => readTnef(packet(0x0002800c, Buffer.from(`${run}x`)))], ['RTF', (run) => readTnef(rtfPacket(`{\\rtf1 ${run}x}`))], ['ids', (run) => ids(`<${run}x${run}>`)], ['parseDate', parseDate], ['subjectFor', (run) => subjectFor('reply', `Re${run}:x`)], ['tidySubject', (run) => tidySubject(run)],
  ['ready', (run) => ready(new Cleaner({ file: () => null }).clean(new El('p', { title: run.slice(0, 900) }, [run])))],
  ...['From', 'To', 'Subject', 'Date', 'Received', 'Message-ID', 'References', 'Content-Type', 'Content-Transfer-Encoding', 'Content-Disposition', 'List-Unsubscribe', 'Authentication-Results', 'Auto-Submitted', 'Return-Path'].map((name): [string, (run: string) => unknown] => [`the head ${name}`, mail(`${name}: aRUNb\n\nHi`)]),
  ['a plain mail', mail('From: a@a.example\n\nHi\nRUNx')], ['a mail in HTML', mail('Content-Type: text/html\n\n<p>HiRUNx</p>')], ['a boundary', mail('Content-Type: multipart/mixed; boundary="-"\n\n---\n\nHi\nRUN\n---')], ['enriched text', mail('Content-Type: text/enriched\n\nHiRUNx')], ['a flowed text', mail('Content-Type: text/plain; format=flowed\n\nHi\nRUNx')],
];
const LONG = 200_000;
const runs = [...` .,;:!?'"\`()[]{}<>|\\/=_-*~#%&@+^$a1\n\r\t\0\u00a0\u200b\u2028ü`, ...['\\"', '=?', '?=', '=A', 'a:', '"a"', '<a>', '()', '(a', "a'", 'a@', '@a,', '> ', '>\n', ' \n', '\r\n', '\n\n', '* ', ': ', ' :', 'a ', '1 ', '1.', 'x_', '%4', '&#', '&amp;', '<b>', '</b>', '<!--', '/*', '*/', 'url(', 'a{', '{}', '@media x{', '[image', 'wrote ', 'from ', 'From:', 'schrieb ', 'www.', 'http://', 'a.b', 'Re:', 'fw: ', '\\u1', "\\'e1", '\\par', '{\\*', '+A', '+-', '*0*=', 'MO,', 'Etc/', '=\n']];
test.each(readers)('%s ends in time on long runs of every sign', { timeout: 120_000 }, (_name, read) => {
  const slow: string[] = [];
  for (const sign of runs) {
    const run = sign.repeat(LONG / sign.length), start = performance.now();
    read(run);
    const time = performance.now() - start;
    if (time > 1000) slow.push(`${JSON.stringify(sign)}: ${Math.round(time)} ms`);
  }
  expect(slow).toEqual([]);
});
