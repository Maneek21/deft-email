import { expect, test } from 'vitest';
import { toField } from './time.ts';
import { timeOf } from './typed.ts';

// A Tuesday. The clocks of Berlin go forward on March 28, 2027, and back on October 31.
process.env.TZ = 'Europe/Berlin';
const said = (typed: string, now = '2026-12-08 10:24', language = 'en-US') => { const t = timeOf(typed, new Date(now).getTime(), language); return typeof t === 'number' ? toField(t).replace('T', ' ') : t; };

test.each([
  // A time: the next one there is.
  ['9', '2026-12-09 09:00'], ['11', '2026-12-08 11:00'], ['9am', '2026-12-09 09:00'], ['9 pm', '2026-12-08 21:00'], ['9 p.m.', '2026-12-08 21:00'], ['12am', '2026-12-09 00:00'], ['12 pm', '2026-12-08 12:00'], ['9:30am', '2026-12-09 09:30'],
  ['14:30', '2026-12-08 14:30'], ['10:24', '2026-12-09 10:24'], ['10:25', '2026-12-08 10:25'], ['1430', '2026-12-08 14:30'], ['14.30', '2026-12-08 14:30'], ['3', '2026-12-08 15:00'], ['3:00', '2026-12-09 03:00'], ['0:15', '2026-12-09 00:15'], ['noon', '2026-12-08 12:00'],
  // Words for a day, in the morning when nothing else is said.
  ['tomorrow', '2026-12-09 08:00'], ['tom', '2026-12-09 08:00'], ['tomo', '2026-12-09 08:00'], ['tom 8', '2026-12-09 08:00'], ['Tomorrow at 9:15', '2026-12-09 09:15'], ['9 tomorrow', '2026-12-09 09:00'], ['tomorrow afternoon', '2026-12-09 15:00'], ['tomorrow evening', '2026-12-09 18:00'], ['tom 2', '2026-12-09 14:00'],
  ['today', '2026-12-08 15:00'], ['today 16', '2026-12-08 16:00'], ['tonight', '2026-12-08 18:00'], ['tonight 8pm', '2026-12-08 20:00'], ['eod', '2026-12-08 17:00'], ['tomorrow eod', '2026-12-09 17:00'], ['fri eod', '2026-12-11 17:00'], ['morning', '2026-12-09 08:00'],
  // Days of the week. "Next" is in the week after this one.
  ['fri', '2026-12-11 08:00'], ['fri 9', '2026-12-11 09:00'], ['Friday, 9 AM', '2026-12-11 09:00'], ['on friday at 14:30', '2026-12-11 14:30'], ['this fri', '2026-12-11 08:00'], ['fr', '2026-12-11 08:00'], ['weds', '2026-12-09 08:00'], ['thurs 9', '2026-12-10 09:00'], ['tue', '2026-12-15 08:00'], ['tue 9', '2026-12-15 09:00'], ['tue 11', '2026-12-08 11:00'],
  ['mon', '2026-12-14 08:00'], ['next mon', '2026-12-14 08:00'], ['next fri', '2026-12-18 08:00'], ['next sun 10', '2026-12-20 10:00'], ['weekend', '2026-12-12 08:00'], ['this weekend', '2026-12-12 08:00'], ['next weekend', '2026-12-19 08:00'], ['next week', '2026-12-14 08:00'], ['next week 9', '2026-12-14 09:00'], ['next month', '2027-01-01 08:00'],
  // From now on.
  ['in 2 weeks', '2026-12-22 08:00'], ['2w', '2026-12-22 08:00'], ['in 2 weeks 9', '2026-12-22 09:00'], ['in 3 hours', '2026-12-08 13:24'], ['2h', '2026-12-08 12:24'], ['an hour', '2026-12-08 11:24'], ['in 45 min', '2026-12-08 11:09'], ['30m', '2026-12-08 10:54'], ['3 days', '2026-12-11 08:00'], ['in a week', '2026-12-15 08:00'], ['in 1 month', '2027-01-08 08:00'],
  // Dates: the next one there is, when no year is said.
  ['24 jan', '2027-01-24 08:00'], ['jan 24 9:00', '2027-01-24 09:00'], ['jan 24 9', '2027-01-24 09:00'], ['24 jan 9', '2027-01-24 09:00'], ['24. january', '2027-01-24 08:00'], ['Jan 24th', '2027-01-24 08:00'], ['24 dec', '2026-12-24 08:00'], ['8 dec', '2027-12-08 08:00'], ['8 dec 17:00', '2026-12-08 17:00'], ['24 jan 2028', '2028-01-24 08:00'], ['jan 24, 2028 9am', '2028-01-24 09:00'], ['2027-01-24', '2027-01-24 08:00'], ['may 3 10', '2027-05-03 10:00'], ['mar 9', '2027-03-09 08:00'],
])('%s', (typed, means) => { expect(said(typed)).toBe(means); });

test('3/4 is read as the language writes a date, and what can be read in one way only in that way', () => {
  expect(['en-US', 'en-GB', 'de-DE', 'fr-FR', 'sv-SE', 'ja-JP'].map((one) => said('3/4', undefined, one))).toEqual(['2027-03-04 08:00', '2027-04-03 08:00', '2027-04-03 08:00', '2027-04-03 08:00', '2027-03-04 08:00', '2027-03-04 08:00']);
  expect([said('24/12'), said('12/24', undefined, 'en-GB'), said('3/4/27 9'), said('3/4/2028', undefined, 'de-DE')]).toEqual(['2026-12-24 08:00', '2026-12-24 08:00', '2027-03-04 09:00', '2028-04-03 08:00']);
  expect([said('3.4.', undefined, 'de-DE'), said('24.12.', undefined, 'de-DE'), said('24.12.2027 9', undefined, 'de-DE'), said('3.12', undefined, 'de-DE'), said('9.30', undefined, 'de-DE'), said('9.10')]).toEqual(['2027-04-03 08:00', '2026-12-24 08:00', '2027-12-24 09:00', '2027-12-03 08:00', '2026-12-09 09:30', '2026-12-09 09:10']);
});
test('the same words on other days', () => {
  // On a Sunday tomorrow is in the week after this one. On a Friday morning Friday is today, until the hour is over.
  expect([said('next mon', '2026-12-13 12:00'), said('mon', '2026-12-13 12:00'), said('weekend', '2026-12-13 12:00'), said('weekend', '2026-12-12 07:00'), said('weekend', '2026-12-12 09:00')]).toEqual(['2026-12-14 08:00', '2026-12-14 08:00', '2026-12-19 08:00', '2026-12-12 08:00', '2026-12-19 08:00']);
  expect([said('fri 9', '2026-12-11 08:59'), said('fri 9', '2026-12-11 09:00'), said('next fri', '2026-12-11 08:59'), said('next mon', '2026-12-07 07:00')]).toEqual(['2026-12-11 09:00', '2026-12-18 09:00', '2026-12-18 08:00', '2026-12-14 08:00']);
  expect([said('eod', '2026-12-08 17:30'), said('today', '2026-12-08 16:00'), said('fri 9', '2026-12-27 12:00'), said('in a month', '2027-01-31 12:00'), said('29 feb', '2028-01-01 12:00')]).toEqual(['2026-12-09 17:00', '2026-12-08 18:00', '2027-01-01 09:00', '2027-02-28 08:00', '2028-02-29 08:00']);
});
test('when the clocks change, a day is still that day and an hour is an hour', () => {
  expect([said('tomorrow', '2027-03-27 10:00'), said('in 2 weeks', '2027-03-20 10:00'), said('sun 9', '2027-10-30 10:00')]).toEqual(['2027-03-28 08:00', '2027-04-03 08:00', '2027-10-31 09:00']);
  expect([said('3h', '2027-03-28 00:30'), said('3h', '2027-10-31 00:30')]).toEqual(['2027-03-28 04:30', '2027-10-31 02:30']);
  // This hour is left out that night, and that one comes twice: the first one counts.
  expect(said('tomorrow 2:30', '2027-03-27 10:00')).toBe('2027-03-28 03:30');
  expect(timeOf('tomorrow 2:30', new Date('2027-10-30 10:00').getTime(), 'en-US')).toBe(Date.UTC(2027, 9, 31, 0, 30));
});
test('what is over, and what nobody understands', () => {
  for (const typed of ['today 9', '2025-01-01', '24 jan 2026', 'dec 1, 2026']) expect(said(typed), typed).toBe('past');
  for (const typed of ['', ' ', 'soon', 'fri sat', '25', '25:00', '9:75', '13pm', '31 feb', '30 feb 2027', '9 10', 'fri 9 10', '0 days', '0h', 'am', 'in', 'next', 'week', 'friend', 'monkey', '9am 10am', '2h 9', '13/13', 'me 9', '1/2/3/4', 'tomorrow fri', '99999']) expect(said(typed), typed).toBe(null);
});
