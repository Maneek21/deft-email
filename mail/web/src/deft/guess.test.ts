import { describe, expect, test } from 'vitest';
import type { Message, ThreadRow } from '../../../shared/types.ts';
import { bare, findDate, guessEvent, guessTask, quoteOf, whatIsAsked } from './guess.ts';

/** Tuesday, December 8, 2026, 10:24, here. */
const NOW = new Date(2026, 11, 8, 10, 24).getTime();
const day = (found: ReturnType<typeof findDate>) => { if (!found) return null; const d = new Date(found.day); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}${found.minutes === null ? '' : ` ${Math.floor(found.minutes / 60)}:${String(found.minutes % 60).padStart(2, '0')}`}`; };

describe('a date in a mail', () => {
  test.each([
    ['They need a yes by tomorrow at 3 PM or we lose the Thursday slot.', '2026-12-9 15:00', 'by tomorrow at 3 PM'],
    ['Would 14:00 on Thursday work? Please answer until Friday noon.', '2026-12-11 12:00', 'until Friday noon'],
    ['Please say yes by Friday.', '2026-12-11', 'by Friday'],
    ['The review is on Thursday, 14:00.', '2026-12-10 14:00', 'Thursday, 14:00'],
    ['It is due on 15 January.', '2027-1-15', 'due on 15 January'],
    ['We print on December 21st, 2026.', '2026-12-21', 'December 21st, 2026'],
    ['Bitte bis 18.12.', '2026-12-18', 'bis 18.12.'],
    ['Deadline: 2027-02-03', '2027-2-3', 'Deadline: 2027-02-03'],
    ['See you Tuesday', '2026-12-15', 'Tuesday'],
    ['Let us meet next Friday', '2026-12-18', 'next Friday'],
    ['before the 3rd of March', '2027-3-3', 'before the 3rd of March'],
    ['by 29 February 2028', '2028-2-29', 'by 29 February 2028'],
    ['Can we talk today at 4:30 pm?', '2026-12-8 16:30', 'today at 4:30 pm'],
    ['Lunch on Thursday at 12 pm?', '2026-12-10 12:00', 'Thursday at 12 pm'],
    ['The night train, Thursday at 12:05 am.', '2026-12-10 0:05', 'Thursday at 12:05 am'],
    ['Thursday, 23:59 at the latest.', '2026-12-10 23:59', 'Thursday, 23:59'],
    ['Thursday at 0:30?', '2026-12-10 0:30', 'Thursday at 0:30'],
    ['Thursday at 13:30 pm?', '2026-12-10 13:30', 'Thursday at 13:30'],
    // No hours, but the day is one.
    ['Thursday, 10:75 is what the receipt says.', '2026-12-10', 'Thursday'],
    ['Thursday, 25:00 would be nice.', '2026-12-10', 'Thursday'],
    ['Thursday at 0pm?', '2026-12-10', 'Thursday'],
    ['Thursday at 13pm?', '2026-12-10', 'Thursday'],
    ['Thursday at 0:30 pm?', '2026-12-10', 'Thursday'],
    ['Thursday at 4:60 pm?', '2026-12-10', 'Thursday'],
    ['Thursday, 10:300 sheets.', '2026-12-10', 'Thursday'],
  ])('%s', (text, wanted, words) => { const found = findDate(text, NOW, NOW); expect([day(found), found?.words]).toEqual([wanted, words]); });
  test.each(['Nothing at all.', 'Since March 2024 we work with them.', 'Invoice 2026-118 is ready.', 'In May I may be away.', 'It came on 2026-11-02.', 'The 45.99. offer', 'Version 3.12. is out', 'We sat down, and the sun was out.', 'By 31 February.', 'Due 2027-02-30', 'bis 31.04.', 'By February 29, 2027.', 'By June 31st'])('none in: %s', (text) => { expect(findDate(text, NOW, NOW)).toBeNull(); });
  test('a day that was over a short while ago is not the one of the next year', () => {
    for (const text of ['Our partners meet on December 2.', 'It came on 1 October.', 'Bis 7.12. bitte.']) expect([text, findDate(text, NOW, NOW)]).toEqual([text, null]);
    expect(day(findDate('Our partners meet on August 20.', NOW, NOW))).toBe('2027-8-20');
    const january = new Date(2027, 0, 5, 9).getTime();
    expect(findDate('The fair was on December 17.', january, january)).toBeNull();
    expect(day(findDate('The fair is on January 9.', january, january))).toBe('2027-1-9');
  });
  test('counts from the day of the mail, and what is over by now is no date any more', () => {
    const lastWeek = NOW - 7 * 86_400_000;
    expect(findDate('By Friday, please.', lastWeek, NOW)).toBeNull();
    expect(day(findDate('By Friday, please. The fair is on December 12.', lastWeek, NOW))).toBe('2026-12-12');
  });
});

test('what is asked becomes the words of a list', () => {
  expect(whatIsAsked('Hi Maya,\n\nThe samples have arrived. Could you ask the mill whether they have it in a cooler shade?\n\nBea')).toBe('Ask the mill whether they have it in a cooler shade');
  expect(whatIsAsked('Please write down your days off for January until Friday.')).toBe('Write down your days off for January until Friday');
  expect(whatIsAsked('Can you check it once more and tell us if it is good to print? They need a yes.')).toBe('Check it once more and tell us if it is good to print');
  for (const text of ['The notebooks are lovely.', 'Please do not hesitate to write.', 'Would you mind?', 'Please find attached the invoice.', `Please ${'very '.repeat(40)}long`]) expect(whatIsAsked(text)).toBeNull();
});
test('the marks of an answer are taken off a subject', () => { expect(['Re: Re: Samples', 'AW: WG: Papier', 'Regarding: x', 'Fwd:Samples'].map(bare)).toEqual(['Samples', 'Papier', 'Regarding: x', 'Samples']); });

const message = (text: string, more: Partial<Message> = {}) => ({ text, mine: false, from: { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, at: NOW, ...more }) as Message;
const row = (more: Partial<ThreadRow> = {}) => ({ subject: 'Re: Paper samples', owner: null, ...more }) as ThreadRow;
const people = [['u_maya', 'Maya Lindqvist'], ['u_jonas', 'Jonas Weber'], ['u_hanne', 'Hanne Vik']].map(([id, name]) => ({ id: id!, name: name!, email: '', picture: null }));
const known = { me: 'u_maya', people, projects: [{ id: 'print', name: 'Print room' }, { id: 'site', name: 'Website' }], labels: [], now: NOW };

describe('a task', () => {
  test('title, person, date and project come from the mail', () => {
    expect(guessTask({ ...known, row: row(), messages: [message('An older one.'), message('Hi Jonas,\n\nCould you put the samples on the website by Friday?\n\nBea')] })).toMatchObject({ title: 'Put the samples on the website by Friday', who: 'u_jonas', due: { words: 'by Friday' }, project: 'site' });
  });
  test('without anything to go by it is an answer, for me, in the project of the last task', () => {
    expect(guessTask({ ...known, row: row(), messages: [message('Perfect.'), message('Thanks!', { mine: true })] })).toEqual({ title: 'Answer Bea: Paper samples', who: 'u_maya', due: null, project: 'print' });
    expect(guessTask({ ...known, row: row(), messages: [message('Do you have it?', { mine: true })] }).title).toBe('Paper samples');
    expect(guessTask({ ...known, projects: [], row: row({ subject: '' }), messages: [] })).toEqual({ title: 'Mail', who: 'u_maya', due: null, project: null });
  });
  test('whoever has taken the thread comes before the one who is greeted; a name that is only part of a word is no project', () => {
    expect(guessTask({ ...known, row: row({ owner: 'u_hanne' }), messages: [message('Hi Jonas,\nsee the websites.')] })).toMatchObject({ who: 'u_hanne', project: 'print' });
    expect(guessTask({ ...known, labels: ['Website'], row: row(), messages: [message('For the print room.')] }).project).toBe('site');
  });
});

test('quoting marks every line, also the empty ones, and cuts what is far too long', () => {
  expect(quoteOf(message('Hi Maya,\n\nyes.\n'), 'Tue, Dec 8')).toBe('Bea Oduya wrote on Tue, Dec 8:\n> Hi Maya,\n>\n> yes.');
  expect(quoteOf(message('x'.repeat(30_000)), 'today').length).toBeLessThan(11_000);
});
test('an event stands at the hour the mail names, or tomorrow at nine', () => {
  const at = (h: number, d = 10) => new Date(2026, 11, d, h).getTime();
  expect(guessEvent(row(), [message('Would Thursday at 14:00 work?')], NOW)).toEqual({ title: 'Paper samples', start: at(14), end: at(15), place: '' });
  expect(guessEvent(row(), [message('Let us talk.')], NOW)).toMatchObject({ start: at(9, 9), end: at(10, 9) });
  expect(guessEvent(row(), [message('Thursday at 13pm?')], NOW)).toMatchObject({ start: at(9), end: at(10) });
});
