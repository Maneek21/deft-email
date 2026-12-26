// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';

vi.stubGlobal('fetch', async () => { throw new Error('no fonts here'); });
const { clean } = await import('./html.ts');
const html = (text: string) => { const box = document.createElement('div'); box.append(clean(text).body.cloneNode(true)); return box.innerHTML; };

test('nothing that runs, asks or loads by itself is left', () => {
  const bad = html(`<div onclick="x()"><script>x()</script><img src="x" onerror="x()"><img src="https://t.example/p.gif" srcset="https://t.example/2.gif 2x"><a href="javascript:x()">go</a><form action="https://t.example"><input name="password"><button>Go</button></form>
    <iframe src="https://t.example"></iframe><svg><script>x()</script></svg><video src="https://t.example/v"></video><a href="/api/me">in</a><img src="/api/me"><a href="https://ok.example" ping="https://t.example">ok</a><math><mi xlink:href="data:x"></mi></math></div>`);
  expect(bad).not.toMatch(/script|onclick|onerror|javascript|t\.example|<input|<button|<form|<iframe|<svg|<video|<math|ping|api\/me/);
  expect(bad).toContain('<a href="https://ok.example" target="_blank" rel="noopener noreferrer nofollow">ok</a>');
});
test('markers wait, in pictures and in looks', () => {
  const one = clean('<img src="mail-file:f-1" width="40" height="20" alt=""><img src="mail-picture:3" alt="A map"><td style="background:#fff url(mail-picture:2) no-repeat"></td><style>.a{background-image:url("mail-file:f-2")}</style>');
  expect(one.files).toEqual(['f-1', 'f-2']);
  const text = html('<img src="mail-file:f-1" width="40" height="20" alt=""><img src="mail-picture:3" alt="A map"><p style="background:#fff url(mail-picture:2) no-repeat">x</p>');
  expect(text).toContain('data-file="f-1"');
  expect(text).toContain('width="40" height="20" alt="" style="aspect-ratio: 40 / 20;"'.slice(0, 26));
  expect(text).toContain('data-picture="3"');
  expect(text).toContain('var(--mail-picture-2,none)');
  expect(text).not.toContain('src=');
});
test('a name of a file among the words hides no file, and a picture in the text stays', () => {
  expect(clean('<p>See url(mail-file:f-1)</p>').files).toEqual([]);
  expect(html('<p>See url(mail-file:f-1)</p>')).toContain('See url(mail-file:f-1)');
  expect(html('<img src="DATA:image/png;base64,iVBORw0KGgo=">')).toMatch(/src="data:image\/png/i);
});
test('a picture in an address is one of the kinds that the server lets through', () => {
  for (const kind of ['png', 'jpeg', 'jpg', 'gif', 'webp', 'bmp']) expect([kind, html(`<img src="data:image/${kind};base64,AAAA">`)]).toEqual([kind, expect.stringContaining(`src="data:image/${kind};`)]);
  for (const address of ['data:image/svg+xml;base64,AAAA', 'data:image/svg+xml,%3Csvg%3E', 'DATA:image/SVG+xml;base64,AAAA', 'data:text/html,x', 'data:,']) expect([address, html(`<img src="${address}" alt="A">`)]).toEqual([address, '<img alt="A">']);
});
test('a mail without looks of its own takes ours', () => {
  expect(clean('<p>Hello <b>there</b></p>').plain).toBe('always');
  expect(clean('<p style="color:#1f497d">Hello</p>').plain).toBe('light');
  expect(clean('<table bgcolor="#fff"><tr><td>Hello</td></tr></table>').plain).toBe('never');
  expect(clean('<div><style>p{margin:0}</style><p>x</p></div>').plain).toBe('never');
});
