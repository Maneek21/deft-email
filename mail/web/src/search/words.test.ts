import { expect, test } from 'vitest';
import type { ThreadRow } from '../../../shared/types.ts';
import { pieces } from '../lib/text.ts';
import { fitsHere, marksOf, swapLast } from './words.ts';

test('the found words of the server are told apart from the rest', () => {
  expect(pieces('The \u0001spring\u0002 book, \u0001spring\u0002')).toEqual([['The ', false], ['spring', true], [' book, ', false], ['spring', true]]);
  expect(pieces('nothing')).toEqual([['nothing', false]]);
  expect(pieces('cut \u0001off')).toEqual([['cut off', false]]);
});
test('names and subjects are marked by the words that were typed, at their beginnings', () => {
  const marked = (typed: string, text: string) => text.split(marksOf(typed) ?? /$^/).filter((_, i) => i % 2);
  expect(marked('invoice kes', 'Paid: invoice 2037, Kestrel')).toEqual(['invoice', 'Kes']);
  expect(marked('from:"Marcus Hale" subject:proof has:file -draft', 'Marcus Hale: printer proof, draft file')).toEqual(['Marcus Hale', 'proof']);
  expect(marked('port', 'report')).toEqual([]);
  expect(marked('c++ (x', 'c++ and (x)')).toEqual(['c++', '(x']);
  expect(marksOf('is:unread')).toBeNull();
});
test('a person who was picked takes the place of the letters that were typed', () => {
  expect(swapLast('invoice kes', { name: 'Marcus Hale', email: 'marcus.hale@kestrelhousing.example' })).toBe('invoice from:"Marcus Hale" ');
  expect(swapLast('kes', { name: '', email: 'a@kestrelhousing.example' })).toBe('from:a@kestrelhousing.example ');
});
test('without a line the rows of this device are searched', () => {
  const row = { subject: 'Annual report', snippet: 'The proof came in', people: [{ name: 'Marcus Hale', email: 'marcus.hale@kestrelhousing.example' }], unread: true, files: 0, starred: false } as unknown as ThreadRow;
  for (const typed of ['report', 'mar proof', 'from:marcus', 'subject:annual is:unread', '"annual report"', '-spring']) expect(fitsHere(row, typed), typed).toBe(true);
  for (const typed of ['spring', 'from:felix', 'has:file', 'subject:proof', '-report', 'is:read', '"report annual"']) expect(fitsHere(row, typed), typed).toBe(false);
});
