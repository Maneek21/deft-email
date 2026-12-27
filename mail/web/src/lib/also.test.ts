import { expect, test, vi } from 'vitest';

vi.mock('./store.ts', () => ({ mail: { me: null }, set: () => {} }));
const { fits } = await import('./also.ts');

test.each([
  ['trash', 'delete', 'Delete'], ['assistants', 'set-agents', 'Agents'], ['junk', 'spam', 'Mark as spam'], ['compose', 'new', 'New message'], ['filter', 'set-rules', 'Rules'], ['vacation', 'away', 'Out of office'], ['log out', 'sign-out', 'Sign out'], ['todo', 'task', 'Make a task'], ['templates', 'set-replies', 'Saved replies'], ['refresh', 'check', 'Check for new mail'],
])('%s finds %s', (typed, id, name) => { expect(fits(typed, name, '', id)).toBe(2); });
test('a name that begins like what was typed comes first, then one that has the word, and letters in the middle of a word are no answer', () => {
  expect([fits('mark', 'Mark read', '', 'read'), fits('read', 'Mark read', '', 'read'), fits('ai', 'Show or hide details', '', 'details'), fits('ail', 'Search mail', '', 'search'), fits('gmail', 'Mailbox: ines@gmail.example', '', 'box-1')]).toEqual([0, 1, null, null, 1]);
  expect([fits('', 'Delete', '', 'delete'), fits('mark sp', 'Mark as spam', '', 'spam')]).toEqual([null, 1]);
});
