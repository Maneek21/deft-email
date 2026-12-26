import { expect, test } from 'vitest';
import { checkFile, downloadHeaders, namesApart, pictureSize, realType, safeName, typeOf } from './files.ts';
import { LIMITS } from './limits.ts';

const bytes = (text: string) => Buffer.from(text, 'latin1');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('safe names', () => {
  expect(safeName('../../etc/passwd')).toBe('passwd');
  expect(safeName('C:\\Users\\pat\\plan.pdf')).toBe('plan.pdf');
  expect(safeName('invoice\u202efdp.exe')).toBe('invoicefdp.exe');
  expect(safeName('.htaccess')).toBe('htaccess');
  expect(safeName('a\r\nSet-Cookie: x.txt')).toBe('a Set-Cookie_ x.txt');
  for (const name of ['', '...', '/', null, undefined, '\u0000']) expect(safeName(name, 'application/pdf')).toBe('File.pdf');
  expect(safeName('nul.txt')).toBe('_nul.txt');
  expect(safeName('photo', 'image/jpeg')).toBe('photo.jpg');
  const long = safeName(`${'रिपोर्ट '.repeat(60)}.pdf`);
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(LIMITS.fileName);
  expect(long).toMatch(/\.pdf$/);
  expect(namesApart(['a.pdf', 'A.pdf', 'a.pdf', 'a (2).pdf', 'b'])).toEqual(['a.pdf', 'A (2).pdf', 'a (3).pdf', 'a (2) (2).pdf', 'b']);
});

test('what a file really is', () => {
  expect(realType(png)).toBe('image/png');
  expect(typeOf('a.png', 'image/png', bytes('<svg onload=x>'))).toBe('image/svg+xml');
  expect(typeOf('a.png', 'image/png', bytes('<html><script>'))).toBe('text/html');
  expect(typeOf('a.png', 'image/png', bytes('just words'))).toBe('application/octet-stream');
  expect(typeOf('a.pdf', 'application/pdf', bytes('MZ\x90'))).toBe('application/x-msdownload');
  expect(typeOf('a.txt', 'text/plain', bytes('a\0b'))).toBe('application/octet-stream');
  expect(typeOf('a.txt', 'text/plain', bytes('<html>'))).toBe('text/plain');
  expect(typeOf('a.docx', 'application/octet-stream', bytes('PK\x03\x04'))).toMatch(/wordprocessingml/);
  expect(typeOf('a.pdf', 'application/pdf', bytes('PK\x03\x04'))).toBe('application/zip');
  expect(typeOf('a', 'text/plain\r\nX: y', bytes('hello'))).toBe('application/octet-stream');
  expect(pictureSize(png)).toEqual({ width: 1, height: 1 });
});

test('a download is shown only when it is on the short list, and it never runs', () => {
  const head = (name: string, type: string, show: boolean) => downloadHeaders({ name, type, size: 3 }, show);
  expect(head('a.png', 'image/png', true)).toMatchObject({ 'content-type': 'image/png', 'content-disposition': `inline; filename="a.png"; filename*=UTF-8''a.png` });
  expect(head('a.png', 'image/png', false)).toMatchObject({ 'content-type': 'application/octet-stream', 'content-disposition': expect.stringMatching(/^attachment/) });
  for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/javascript', 'message/rfc822', 'image/tiff']) expect(head('a', type, true)).toMatchObject({ 'content-type': 'application/octet-stream', 'content-disposition': expect.stringMatching(/^attachment/), 'x-content-type-options': 'nosniff', 'content-security-policy': expect.stringContaining('sandbox') });
  const hard = head('Über "x"\r\n; रिपोर्ट.pdf', 'application/pdf', false)['content-disposition']!;
  expect(hard).toMatch(/^attachment; filename="[ !#-~]*"; filename\*=UTF-8''[\w.%~-]+$/);
  expect(decodeURIComponent(hard.split("UTF-8''")[1]!)).toBe('Über _x_ ; रिपोर्ट.pdf');
});

test('a file for a draft', () => {
  expect(checkFile({ name: '/tmp/a.png', type: 'text/plain', bytes: png })).toEqual({ ok: true, name: 'a.png', type: 'image/png', size: png.length });
  expect(checkFile({ name: 'a', bytes: Buffer.alloc(0) })).toMatchObject({ ok: false, code: 'file-empty' });
  expect(checkFile({ name: 'a', bytes: Buffer.alloc(LIMITS.file + 1) })).toMatchObject({ ok: false, code: 'file-too-big' });
  expect(checkFile({ name: 'a', bytes: Buffer.alloc(10) }, LIMITS.file)).toMatchObject({ ok: false, code: 'files-too-big' });
});
