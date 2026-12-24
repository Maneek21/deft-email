import { expect, test } from 'vitest';
import { isAddress, newOnes, readList } from './address.ts';

const says = (text: string) => readList(text).map((one) => (one.name ? `${one.name} <${one.email}>` : one.email));

test('one address, however it is written', () => {
  expect(says('amara@brightwell.example')).toEqual(['amara@brightwell.example']);
  expect(says(' <amara@brightwell.example> ')).toEqual(['amara@brightwell.example']);
  expect(says('mailto:amara@brightwell.example')).toEqual(['amara@brightwell.example']);
  expect(says('Amara Oduya <amara@brightwell.example>')).toEqual(['Amara Oduya <amara@brightwell.example>']);
  expect(says('Amara Oduya amara@brightwell.example')).toEqual(['Amara Oduya <amara@brightwell.example>']);
  expect(says('"Oduya, Amara" <amara@brightwell.example>')).toEqual(['Oduya, Amara <amara@brightwell.example>']);
  expect(says('Oduya, Amara <amara@brightwell.example>')).toEqual(['Oduya, Amara <amara@brightwell.example>']);
  expect(says('amara@brightwell.example <amara@brightwell.example>')).toEqual(['amara@brightwell.example']);
});
test('a pasted list: commas, semicolons, lines, a column of a table, or only spaces', () => {
  const three = ['a@x.example', 'b@x.example', 'c@x.example'];
  for (const between of [', ', ';', '\n', '\r\n', '\t', ' ', ',\n']) expect(says(three.join(between)), JSON.stringify(between)).toEqual(three);
  expect(says('Ann Lee <a@x.example>; "Bo; the second" <b@x.example>\nCy <c@x.example>,')).toEqual(['Ann Lee <a@x.example>', 'Bo; the second <b@x.example>', 'Cy <c@x.example>']);
  expect(says('Ann Lee\ta@x.example\nBo Ray\tb@x.example')).toEqual(['Ann Lee <a@x.example>', 'Bo Ray <b@x.example>']);
});
test('what is no address stays, so that nothing disappears without a word', () => {
  expect(says('felix, amara@brightwell.example')).toEqual(['felix', 'amara@brightwell.example']);
  expect(says('amara@brightwell')).toEqual(['amara@brightwell']);
  expect(says(' ,; \n')).toEqual([]);
});
test('a wrong address is known', () => {
  for (const good of ['a@b.example', 'first.last+tag@sub.x.example', 'jörg@bücher.example', "o'neil@x.example", '用户@例子.example']) expect(isAddress(good), good).toBe(true);
  for (const bad of ['', 'felix', 'a@b', '@x.example', 'a@', 'a b@x.example', 'a@@x.example', 'a@x..example', 'a@.example', 'a@x.example.', 'a,b@x.example', '.a@x.example', 'a.@x.example', 'a@x_.example', 'a@-x.example', 'a@x.example>']) expect(isAddress(bad), bad).toBe(false);
});
test('who is there already is not added again', () => {
  const one = (email: string) => ({ name: '', email });
  expect(newOnes([one('A@x.example'), one('b@x.example'), one('B@x.example')], [one('a@x.example')])).toEqual([one('b@x.example')]);
});
