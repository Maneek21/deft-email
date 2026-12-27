import { expect, test } from 'vitest';
import { pieces } from '../lib/text.ts';
import { lastWith, marksOf, swapLast, swapWith } from './words.ts';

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
test('behind "with:" a name takes the place of its first letters', () => {
  expect([lastWith('invoice with:'), lastWith('with:ha'), lastWith('-with:"Ada We'), lastWith('with:ada invoice'), lastWith('ada')]).toEqual(['', 'ha', 'Ada We', 'ada invoice', null]);
  expect([swapWith('invoice with:ha', 'Hanne'), swapWith('-with:"Ada W', 'Ada Weber'), swapWith('with:', 'me')]).toEqual(['invoice with:Hanne ', '-with:"Ada Weber" ', 'with:me ']);
});
