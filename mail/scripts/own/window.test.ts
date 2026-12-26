import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { expect, test } from 'vitest';
import { mailFolder, typedPath, Window, wrap } from './window.ts';

const make = () => { const input = new PassThrough(), out = new PassThrough(); let said = ''; out.on('data', (text) => { said += text; }); return { window: new Window(input, out), type: (line: string) => input.write(`${line}\n`), end: () => input.end(), said: () => said }; };

test('long lines are broken between words, and a path stays whole', () => {
  const text = wrap(`${'words '.repeat(30)}\n  /a path/with spaces/${'x'.repeat(100)}/and more`);
  expect(text.split('\n').slice(0, -1).every((line) => line.length <= 88 && line.startsWith('  words'))).toBe(true);
  expect(text.split('\n').at(-1)).toBe(`    /a path/with spaces/${'x'.repeat(100)}/and more`);
});
test('the next line answers a question. All others are commands', async () => {
  const { window, type } = make(), heard: string[] = [];
  window.onLine = (line) => heard.push(line);
  type('k');
  await new Promise(setImmediate);
  const answer = window.yes('Really?');
  type(' Yes ');
  expect(await answer).toBe(true);
  type('b');
  await new Promise(setImmediate);
  expect(heard).toEqual(['k', 'b']);
});
test('q ends Email also in the middle of a question', async () => {
  const { window, type } = make(), heard: string[] = [];
  window.onLine = (line) => heard.push(line);
  const answer = window.yes('Really?');
  type('q');
  expect([await answer, heard]).toEqual([null, ['q']]);
});
test('no answer is neither a yes nor a no', async () => {
  const { window, type, end } = make();
  for (const [typed, is] of [['y', true], ['YES', true], ['n', false], ['No', false], ['', null], ['maybe', null], ['q', null]] as const) { const answer = window.yes('Really?'); type(typed); expect([typed, await answer]).toEqual([typed, is]); }
  const open = window.ask('Who?');
  end();
  expect([await open, window.over, await window.yes('Really?')]).toEqual([null, true, null]);
});
test('when Email ends, the question that stands and every later one are answered with nothing', async () => {
  const { window, type } = make(), open = window.ask('Who?');
  window.end();
  expect([await open, await window.ask('And who?')]).toEqual([null, null]);
  // One more thing may be asked after the end.
  window.again();
  const last = window.ask('Sure?');
  type('yes');
  expect(await last).toBe('yes');
});
test('what is said while a question stands does not take the place for the answer away', async () => {
  const { window, type, said } = make(), answer = window.ask('Where?');
  window.say('Putting it together.');
  await new Promise(setImmediate);
  expect(said()).toBe('  Where?\n  > \n  Putting it together.\n  > ');
  type('here');
  expect(await answer).toBe('here');
});
test('a path is taken as people bring it', () => {
  const here = join(process.cwd(), 'a disk');
  for (const typed of [`"${here}"`, `'${here}'`, `& '${here}'`, ` ${here} `]) expect(typedPath(typed)).toBe(here);
  if (process.platform !== 'win32') expect(typedPath('/Volumes/My\\ disk\\ \\(2\\)')).toBe('/Volumes/My disk (2)');
  expect(typedPath('~/x')).toBe(resolve(homedir(), 'x'));
});
test('the folder on a disk has a name people know again', () => { expect([mailFolder(join('d', 'x')), mailFolder(join('d', 'Email backup')), mailFolder(join('d', 'Email backup', 'team.example abc123'))]).toEqual([join('d', 'x', 'Email backup'), join('d', 'Email backup'), join('d', 'Email backup')]); });
