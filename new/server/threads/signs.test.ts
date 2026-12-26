/** Anybody can write a mail. The rules that read it run while the server waits, so none of them may be slow, whatever the words are. */
import { describe, expect, test } from 'vitest';
import { signsOf, spoken, type Spoken } from './signs.ts';

const mail = (text: string, more: Partial<Spoken> = {}): Spoken => ({ from: { name: 'Ana', email: 'ana@northwind.example' }, at: Date.UTC(2026, 11, 14, 9), mine: false, text, list: false, automatic: false, invite: null, whole: true, ...more });
const said = (text: string, called: string[] = ['Maya']) => signsOf(mail(text), called);

describe('no mail makes the rules slow', () => {
  const HOSTILE: [string, string][] = [
    ['the start of a question again and again', `${'do you '.repeat(2000)}x?`], ['the same with many small words', `${'do you have any more '.repeat(900)}x?`],
    ['only empty lines', '\n'.repeat(200_000)], ['empty lines and then a word', `${'\n'.repeat(200_000)}unsubscribe x`], ['only blanks', ' '.repeat(200_000)], ['old line ends', '\r'.repeat(200_000)], ['line ends of another kind', '\u2028'.repeat(200_000)],
    ['only closing brackets', `.${')'.repeat(40_000)}`], ['a line of dashes', `${'-'.repeat(200_000)}x`], ['dashes with blanks', '-- '.repeat(20_000)], ['question marks', '? '.repeat(20_000)], ['full stops', '.\n'.repeat(20_000)],
    ['the word for leaving, many times', 'unsubscribe '.repeat(20_000)], ['places to press', 'click'.repeat(40_000)], ['numbers', '1 '.repeat(20_000)], ['days', 'by 3 of '.repeat(5000)], ['greetings', 'hi '.repeat(20_000)], ['one word without an end', `please ${'a'.repeat(200_000)}`], ['wishes', 'we still only also just really then '.repeat(2000)],
  ];
  test.for(HOSTILE)('%s', ([, text]) => {
    const from = performance.now();
    said(text);
    expect(performance.now() - from).toBeLessThan(400);
  });
});

test('a question that machines ask is none, a question of a person is one', () => {
  for (const text of ['Do you have any questions?', 'Any more questions?', 'Questions?', 'Do you need help?', 'Noch Fragen?']) expect([text, said(text).signs.asks]).toEqual([text, null]);
  for (const text of ['Do you have the plan?', 'Do you want the blue one?']) expect([text, said(text).signs.asks]).toEqual([text, 'question']);
});

test('a line that only offers to leave marks a list, also between other lines and with signs around it', () => {
  for (const text of ['The news.\n\nUnsubscribe\n', 'The news.\r\n\r\n  [ Unsubscribe ]\r\nHill Street 4', '» unsubscribe «']) expect([text, said(text).robot]).toEqual([text, true]);
  expect(said('The word unsubscribe is hard to spell.').robot).toBe(false);
});

test('the name of the person is heard at the start of a line, after a greeting and after a comma', () => {
  for (const text of ['Maya,\nthe plan is here.', 'Good morning.\n\n   Maya, the plan is here.', 'Hi Maya!', 'Thank you, Maya.']) expect([text, said(text).signs.called]).toEqual([text, true]);
  expect(said('We met Maya yesterday.').signs.called).toBe(false);
});

test('a mail that was only passed on is not what the person wrote', () => {
  expect(spoken('See below.\n\n  ---------- Forwarded message ----------\nCan you come?')).toBe('See below.\n\n');
});
