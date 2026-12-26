// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { REPLY_SIZE } from '../../../shared/api.ts';
import type { Reply } from '../../../shared/types.ts';
import { calledBy, forBox, glance, kept, matching, ready, REPLY_MOST, tooMuch } from './words.ts';

const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const to = (name: string, email = 'tomas@reyes.example') => [{ name, email }], none = () => { throw new Error('there is no picture'); };
const put = (html: string, name = 'Tomás Reyes') => ready(html, to(name), none);
const reply = (name: string, more: Partial<Reply> = {}): Reply => ({ id: name, name, html: '<div>x</div>', mailbox: null, mayChange: true, version: 1, ...more });

test('{first name} becomes the first name of the one written to', () => {
  expect(put('<div>Hi {first name},</div><div>thank you.</div>')).toBe('<div>Hi Tomás,</div><div>thank you.</div>');
  expect(put('<div><b>{First name}</b>, a word: {first&nbsp;name}!</div>')).toBe('<b>Tomás</b>, a word: Tomás!');
  expect([calledBy(to('Prof. Dr. Lena Quist')), calledBy(to('Reyes, Tomás')), calledBy(to('Lena')), calledBy([...to('Ana Ruiz'), ...to('Ben Ott')])]).toEqual(['Lena', 'Tomás', 'Lena', 'Ana']);
});
test('when the name is not known, it goes with the space before it', () => {
  expect(put('<div>Hi {first name},</div><div>{first name} and all</div>', '')).toBe('<div>Hi,</div><div> and all</div>');
  expect(put('<div>Hi <b>{first name}</b>, thanks</div>', '')).toBe('Hi<b></b>, thanks');
  expect(put('<div>Hello </div><div><i>{first name}</i> or not</div>', '')).toBe('<div>Hello</div><div><i></i> or not</div>');
  expect([calledBy(to('')), calledBy(to('tomas@reyes.example')), calledBy(to('Dr. Quist')), calledBy(to('Dr.')), calledBy([])]).toEqual(['', '', '', '', '']);
});
test('a name is words, whatever stands in it', () => { expect(put('<div>Hi {first name}</div>', '<img/src=x> Reyes')).toBe('Hi &lt;img/src=x&gt;'); });
test('looks and links stay, and nothing else comes along', () => {
  expect(put('<div>One <b>bold</b>, <i>two</i></div><ul><li>three</li></ul><div><a href="https://deft.example/x">four</a></div>')).toBe('<div>One <b>bold</b>, <i>two</i></div><ul><li>three</li></ul><div><a href="https://deft.example/x">four</a></div>');
  expect(put('<div onclick="x()">a<script>x()</script><img src="https://far.example/x.png"><a href="javascript:x()">b</a></div><form>c</form>')).toBe('<div>ab</div><div>c</div>');
});
test('a small picture becomes a file of the mail and stays where it stood', async () => {
  const files: File[] = [], html = ready(`<div>Our door: <img src="${DOT}" alt="A door"> is blue.</div>`, [], (one) => { files.push(one); return 'up-1'; });
  expect(html).toBe('Our door: <img src="mail-file:up-1" alt="A door"> is blue.');
  expect(files.map((one) => [one.name, one.type, one.size])).toEqual([['picture.png', 'image/png', 70]]);
});

test('a text out of a mail is kept without the signature and the quoted mail, and its pictures stand in it', async () => {
  const bytes = new Blob([Uint8Array.from(atob(DOT.split(',')[1]!), (one) => one.charCodeAt(0))], { type: 'image/png' });
  const from = '<div>Hello <img src="mail-file:f1"><img src="mail-file:gone"><img src="https://far.example/x.png"></div><div class="gmail_signature">Ines</div><div class="gmail_quote">You wrote</div>';
  expect(await kept(from, async (file) => (file === 'f1' ? bytes : null))).toEqual({ html: `<div>Hello <img src="${DOT}"></div>`, lost: 2 });
  expect(await kept('<div class="gmail_quote">You wrote</div>', async () => null)).toEqual({ html: '', lost: 0 });
});
test('what the server would refuse for its size is said here first', () => {
  expect(REPLY_MOST).toBe(REPLY_SIZE);
  expect(tooMuch('a'.repeat(REPLY_SIZE))).toBe('');
  expect([tooMuch('a'.repeat(REPLY_SIZE + 1)), tooMuch(`<img>${'a'.repeat(REPLY_SIZE)}`)]).toEqual([expect.stringContaining('too long'), expect.stringContaining('pictures are too big')]);
});

test('some letters of the name find it, and a name that begins with them stands first', () => {
  const all = [reply('A big thank you'), reply('Thank you'), reply('Opening hours')];
  expect(matching(all, 'th').map((one) => one.name)).toEqual(['Thank you', 'A big thank you']);
  expect(matching(all, '').map((one) => one.name)).toEqual(all.map((one) => one.name));
  expect(matching(all, 'zz')).toEqual([]);
});
test('only those of the mailbox one writes from are offered, beside one\'s own', () => {
  const all = [reply('mine'), reply('hello', { mailbox: 'hello' }), reply('accounts', { mailbox: 'accounts' })];
  expect(forBox(all, 'hello').map((one) => one.name)).toEqual(['mine', 'hello']);
  expect(forBox(null, 'hello')).toEqual([]);
});
test('its first words show what it is', () => { expect([glance(reply('x', { html: '<div>Hi {first name},</div><div><br></div><div>thanks</div>' })), glance(reply('x', { html: `<img src="${DOT}">` }))]).toEqual(['Hi {first name}, thanks', 'A picture']); });
