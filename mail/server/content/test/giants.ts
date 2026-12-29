/** Mails that are made to cost time: each of them once took the square of its length, or could. */
const MB = 1_000_000, many = (piece: string, bytes = MB) => piece.repeat(Math.floor(bytes / piece.length));
export const head = 'From: a@a.example\r\nSubject: x\r\n', html = `${head}Content-Type: text/html; charset=utf-8\r\n\r\n`;
const mixed = (parts: string[]) => Buffer.from(`${head}Content-Type: multipart/mixed; boundary=b\r\n\r\n${parts.map((part) => `--b\r\n${part}\r\n`).join('')}--b--`, 'latin1');
/** The start of winmail.dat, and one text in it. */
export function packet(id: number, data: Buffer): Buffer {
  const number = (value: number, size = 4) => { const out = Buffer.alloc(size); out.writeUIntLE(value, 0, size); return out; };
  return Buffer.concat([number(0x223e9f78), number(1, 2), Buffer.of(1), number(id), number(data.length), data, number(0, 2)]);
}
/** The same with the text as RTF, not packed. */
export function rtfPacket(rtf: string): Buffer {
  const text = Buffer.from(rtf, 'latin1'), head = Buffer.alloc(32);
  for (const [i, value] of [1, 0x10090102, 1, text.length + 16, text.length + 12, text.length, 0x414c454d, 0].entries()) head.writeUInt32LE(value, i * 4);
  return packet(0x00069003, Buffer.concat([head, text, Buffer.alloc((4 - text.length % 4) % 4)]));
}

export const giants: [string, () => Buffer][] = [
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
  // One pattern or one loop each.
  ['a way out of a list that is mostly spaces', () => Buffer.from(`${head}List-Unsubscribe: <${many(' ')}x\r\n\r\nHi`)],
  ['a file with a very long name', () => mixed(['\r\nHi', `Content-Disposition: attachment; filename="${many('a')}.pdf"\r\n\r\nx`])],
  ['a file with a name of dots', () => mixed(['\r\nHi', `Content-Disposition: attachment; filename="x${many('.')}x"\r\n\r\nx`])],
  ['five hundred files with one name', () => mixed(Array.from({ length: 500 }, () => `Content-Disposition: attachment; filename="${'a'.repeat(190)}.pdf"\r\n\r\nx`))],
  ['a list of a hundred thousand', () => Buffer.from(`${html}<ol>${'<li></li>'.repeat(100_000)}</ol>`)],
  ['a list of lines and words', () => Buffer.from(`${html}<ol>${'<li>x'.repeat(59_000)}</ol>`)],
  ['set text with many spaces', () => Buffer.from(`${html}<pre>${many(' ')}x</pre>`)],
  ['set text of a million lines', () => Buffer.from(`${html}<pre>${many('\n')}x</pre>`)],
  ['line ends that only old programs know', () => Buffer.from(`${html}<p>${'x\u2028'.repeat(300_000)}</p>`)],
  ['addresses with brackets behind them', () => Buffer.from(`${head}\r\n${many(`https://a.example/${')'.repeat(3900)} `)}`)],
  ['addresses with dots behind them', () => Buffer.from(`${head}\r\n${many(`https://a.example/${'.'.repeat(3900)}x `)}`)],
  ['a size that is mostly spaces', () => Buffer.from(`${html}<table width="1${many(' ')}x"><tr><td>x</td></tr></table>`)],
  ['a picture whose size is mostly spaces', () => Buffer.from(`${html}<img src="https://a.example/a" width="${many(' ')}x" height="${many(' ')}x">`)],
  ['a line of spaces and a letter', () => Buffer.from(`${head}\r\nHi\r\n${many(' ')}x`)],
  ['a line of stars and a letter', () => Buffer.from(`${head}\r\nHi\r\n${many('* ')}x`)],
  ['a packing with open brackets', () => Buffer.from(`${head}Content-Transfer-Encoding: ${many('(')}\r\n\r\nHi`)],
  ['a mark of a part that is mostly brackets', () => mixed(['\r\nHi', `Content-Type: image/png\r\nContent-ID: ${many('>')}x\r\n\r\nx`])],
  ['the start of a page that is mostly brackets', () => Buffer.from(`${head}Content-Type: multipart/related; boundary=b; start="${many('>')}x"\r\n\r\n--b\r\n\r\nHi\r\n--b--`)],
  ['twenty megabytes the old Unix way', () => mixed(['\r\nHi', `Content-Type: application/octet-stream; name=a.bin\r\nContent-Transfer-Encoding: x-uuencode\r\n\r\nbegin 644 a.bin\r\n${`M${'A'.repeat(60)}\r\n`.repeat(320_000)}end`])],
  ['people without a comma', () => Buffer.from(`To: ${many('<a>')}\r\n\r\nHi`)],
  ['remarks in people that never close', () => Buffer.from(`To: ${many('<(@>')}\r\nCc: ${many('<"@>')}\r\n\r\nHi`)],
  ['blanks in people that never end', () => Buffer.from(`To: ${many(`${'<(>'.repeat(83)}${')'.repeat(83)}${' '.repeat(666)}>`)}\r\n\r\nHi`)],
  ['commas between nobody', () => Buffer.from(`To: <(>)${many(',')}\r\n\r\nHi`)],
  ['a quotation mark and many that do not count', () => Buffer.from(`To: "${many('\\"')}\r\n\r\nHi`)],
  ['quoted names without a comma', () => Buffer.from(`To: ${many('"a"')}\r\n\r\nHi`)],
  ['groups without an end', () => Buffer.from(`To: ${many('a:')}\r\n\r\nHi`)],
  ['names of apostrophes', () => Buffer.from(`To: ${many(`${"'".repeat(3990)} @, `)}\r\n\r\nHi`)],
  ['addresses of apostrophes', () => Buffer.from(`To: ${many(`<${"'".repeat(990)}x>, `)}\r\n\r\nHi`)],
  ['a head whose lines end with CR only, over thirty megabytes', () => Buffer.concat([Buffer.from(`Subject: x\r${many('X: y\r')}\r`), Buffer.alloc(30 * MB, 'x')])],
  ['a character set of apostrophes', () => Buffer.from(`${head}Content-Type: text/plain; charset="a${many("'")}b"\r\n\r\nHi`)],
  ['a check of the sender that is mostly spaces', () => Buffer.from(`Authentication-Results: mx.b.example; dmarc=fail p${many(' ')}x\r\nReceived: from a by mx.b.example\r\n${head}\r\nHi`)],
  ['styles of digits', () => Buffer.from(`${html}<style>${`a{width:${'1'.repeat(3990)}}`.repeat(120)}</style>${many(`<p style="width:${'1'.repeat(3980)}">x</p>`)}`)],
  ['styles of letters and one bracket', () => Buffer.from(html + Array.from({ length: 1000 }, (_one, i) => `<p style="width:${'a'.repeat(3900)}${i} (">x</p><p style="width:${'a'.repeat(3900)}${i} ( )">x</p>`).join(''))],
  ['styles that begin a picture again and again', () => Buffer.from(html + Array.from({ length: 1000 }, (_one, i) => `<p style="background:${'url('.repeat(800)}'${i}'${')'.repeat(800)}">x</p>`).join(''))],
  ['empty lines of an older mail', () => Buffer.from(`${head}\r\nHi\r\n${many('>\r\n')}`)],
  ['empty lines', () => Buffer.from(`${head}\r\nHi\r\n${many('\r\n')}x`)],
  ['words of a forwarded mail and many spaces', () => Buffer.from(`${head}\r\nHi\r\nforwarded message${many(' ')}x`)],
  ['an Outlook packet of nothing', () => mixed(['\r\nHi', `Content-Type: application/ms-tnef; name=winmail.dat\r\n\r\n${packet(0x0002800c, Buffer.from(`${many('\0')}x`)).toString('latin1')}`])],
  ['base64 in pieces', () => Buffer.from(`${head}Content-Transfer-Encoding: base64\r\n\r\n${many('=A', 4 * MB)}`)],
  ['a subject of base64 in pieces', () => Buffer.from(`Subject: =?utf-8?B?${many('=A')}?=\r\n\r\nHi`)],
  ['four hundred thousand empty styles', () => Buffer.from(html + '<style></style>'.repeat(270_000) + 'x')],
  ['lines that nearly name a writer', () => Buffer.from(`${head}\r\nHi\r\n${many(`${'1:11 '.repeat(35)}<${'@'.repeat(180)} :\r\n`, 4 * MB)}`)],
  ['lines that nearly say who wrote', () => Buffer.from(`${head}\r\nHi\r\n${many(`1 ${'schrieb '.repeat(45)}: :\r\n`, 4 * MB)}`)],
  ['commas before a colon', () => Buffer.from(`${head}\r\nHi\r\n${many(`1${','.repeat(95)}:\r\n`, 4 * MB)}`)],
  ['links with long words', () => Buffer.from(html + many(`<a href="https://a.example/">a ${'x'.repeat(1990)}</a>`, 4 * MB))],
  ['links with many dots', () => Buffer.from(html + many(`<a href="https://a.example/">www.${'.'.repeat(1980)}x x</a>`, 4 * MB))],
  ['links with many signs of an address', () => Buffer.from(html + many(`<a href="https://a.example/">a ${'@'.repeat(1990)}</a>`, 4 * MB))],
  ['links in links', () => Buffer.from(html + '<a href="https://a.example/">'.repeat(150) + many('words ', 4 * MB))],
  ['words in quotes in quotes', () => Buffer.from(html + 'x' + '<blockquote>'.repeat(150) + many('x ', 4 * MB))],
  ['a sheet of one rule again and again', () => Buffer.from(`${html}<style>${many('.a .a{font-size:0}', MB / 2)}</style>${'<p class="a">x</p>'.repeat(40_000)}`)],
  ['empty quotes', () => Buffer.from(html + 'x<blockquote></blockquote>'.repeat(59_000))],
  ['empty elements in quotes in quotes', () => Buffer.from(html + '<blockquote>'.repeat(150) + '<i></i>'.repeat(110_000))],
  ['a picture of three megabytes in the text', () => Buffer.from(`${html}<img src="data:image/png;base64,${many('iVBORw0K', 3 * MB)}">`)],
  ['an invitation of colons', () => Buffer.from(`${head}Content-Type: text/calendar\r\n\r\nBEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20270101\r\nSUMMARY${many(':')}\r\nEND:VEVENT`)],
];
