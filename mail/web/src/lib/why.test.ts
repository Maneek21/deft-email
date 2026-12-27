import { expect, test } from 'vitest';
import { Trouble } from '../data/client.ts';
import { whatToDo, why } from './why.ts';

test('a press in a window that did not work asks for another one, and does not say that it goes on by itself', () => {
  expect(why(new Trouble('offline', 'Email could not be reached.', 'Check your connection. It tries again by itself.'))).toBe('Email could not be reached. Check your connection. Then try again.');
  expect(why(new Trouble('later', 'Email cannot answer right now.', 'It tries again by itself.', 503))).toBe('Email cannot answer right now. Try again in a moment.');
  expect([whatToDo(null), whatToDo('Choose another name.')]).toEqual(['', 'Choose another name.']);
  expect(() => why(new TypeError('no'))).toThrow('no');
});
