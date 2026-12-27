import { expect, test } from 'vitest';
import { firstName } from './first-name.ts';

test.each([
  ['Ines Marlow', 'Ines'], ['Dr. Lena Fisk', 'Dr. Fisk'], ['Dr Fisk', 'Dr Fisk'], ['Priya', 'Priya'],
  // The last name first, as some companies write it.
  ['Lindqvist, Maya', 'Maya'], ['Lindqvist, Maya Sofia', 'Maya'], ['Reed, Okoro and Sons', 'Reed'],
  // What stands there is no name: a company, or a title.
  ['Tidewater, Inc.', 'Tidewater'], ['Oakline, LLC', 'Oakline'], ['Harbour, S.A.', 'Harbour'], ['Gutter, Pvt Ltd', 'Gutter'], ['Fisk, Jr.', 'Fisk'], ['Fisk, M.D.', 'Fisk'], [' Fisk, Lena ', 'Lena'],
  // Not a person: the first word alone says nothing.
  ['The Weekly Sheet', 'The Weekly Sheet'], ['La Boutique', 'La Boutique'], ['3 Oaks', '3 Oaks'], ['Theo Lamb', 'Theo'],
  [',', ','], ['', 'ada.marsh'], ['ada.marsh@post.example', 'ada.marsh@post.example'],
])('%s is called %s', (name, called) => { expect(firstName({ name, email: 'ada.marsh@post.example' })).toBe(called); });
