/** Words that a program has written for a person: an assistant with a key, or Defty. They are plain text, and nothing stays in them that a person would not see before they send. */
import { withoutTurns } from '../content/ends.ts';
import { withoutSigns } from '../content/index.ts';
import { escapeHtml } from '../content/tree.ts';

/**
 * What an assistant writes for a person to send, without what they would not see before they do: signs without a shape (`withoutSigns`, as for mail), and marks that turn letters around. `left`: what was taken out, in words for the assistant. `where`: "the text".
 */
export function plainly(raw: string, where: string, left: string[]): string {
  const text = withoutTurns(withoutSigns(raw)).replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, ''), n = [...raw].length - [...text].length;
  if (n) left.push(`${n} ${n === 1 ? 'sign' : 'signs'} in ${where} that nobody sees.`);
  return text;
}
/** So many empty lines stand in a row, and so many blanks in one line. What comes far below or behind them a person can miss. */
const EMPTY = 5, BLANKS = 100;
export function textFrom(raw: string, left: string[]): string {
  let empty = 0, n = 0, blanks = 0;
  const lines = plainly(raw.replace(/\r\n?|[\u2028\u2029]/g, '\n'), 'the text', left).trimEnd().replace(/(?:[^\S\n]|\u2800)+/g, (run) => { if (run.length <= BLANKS) return run; blanks += run.length - 1; return ' '; }).split('\n').filter((line) => { empty = /[^\s\u2800]/.test(line) ? 0 : empty + 1; if (empty <= EMPTY) return true; n++; return false; });
  if (n) left.push(`${n} empty ${n === 1 ? 'line' : 'lines'}: more than ${EMPTY} in a row push the rest out of sight.`);
  if (blanks) left.push(`${blanks} blanks inside a line: more than ${BLANKS} in a row push the rest out of sight.`);
  return lines.join('\n');
}
/** As the editor of the page writes it: each line stands by itself. */
export const htmlOf = (text: string): string => text.split('\n').map((line) => `<div>${escapeHtml(line) || '<br>'}</div>`).join('').toWellFormed();
