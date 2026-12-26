import { expect, test } from 'vitest';
import { readTnef } from './tnef.ts';

/** A packet with nothing in it but the packed text of the mail. */
function packet(packed: Buffer): Buffer {
  const number = (value: number, size = 4) => { const out = Buffer.alloc(size); out.writeUIntLE(value, 0, size); return out; };
  const text = Buffer.concat([number(1), number(0x10090102), number(1), number(packed.length), packed, Buffer.alloc((4 - packed.length % 4) % 4)]);
  return Buffer.concat([number(0x223e9f78), number(1, 2), Buffer.of(1), number(0x00069003), number(text.length), text, number(text.reduce((sum, one) => (sum + one) & 0xffff, 0), 2)]);
}
const bytes = (hex: string) => Buffer.from(hex.replace(/\s/g, ''), 'hex');

test('text as Outlook packs it: the two examples of the published format', () => {
  expect(readTnef(packet(bytes('2d000000 2b000000 4c5a4675 f1c5c7a7 03000a00 72637067 31323542 320af320 68656c09 00206277 05b06c64 7d0a800f a0')))!.text).toBe('hello world');
  // This one repeats what it is still writing.
  expect(readTnef(packet(bytes('1a000000 1c000000 4c5a4675 e2d44b51 41000420 5758595a 0d6e7d01 0eb0')))!.text).toBe('WXYZWXYZWXYZWXYZWXYZ');
});

test('letters of other scripts and signs in the text', () => {
  const rtf = Buffer.from('{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0 Arial;}}\\f0 Gr\\\'fc\\\'dfe \\u2344?\\u2350?\\par a \\{b\\} \\emdash  c\\~d}', 'latin1');
  const head = Buffer.alloc(16); head.writeUInt32LE(rtf.length + 12, 0); head.writeUInt32LE(rtf.length, 4); head.writeUInt32LE(0x414c454d, 8);
  expect(readTnef(packet(Buffer.concat([head, rtf])))!.text).toBe('Grüße नम\na {b} — c\u00a0d');
});

test('a packet that is cut anywhere gives what is there, or nothing', () => {
  const whole = packet(bytes('1a000000 1c000000 4c5a4675 e2d44b51 41000420 5758595a 0d6e7d01 0eb0'));
  for (let end = 0; end < whole.length; end++) expect(() => readTnef(whole.subarray(0, end))).not.toThrow();
  expect(readTnef(Buffer.from('nothing of the kind'))).toBeNull();
});
