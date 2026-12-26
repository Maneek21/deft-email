/** What this folder gives out. */
import { expect, test } from 'vitest';
import * as given from './index.ts';

test('nobody outside of this folder opens a mail in the thread of the server', () => {
  for (const name of ['readFile', 'readMail', 'readForQuote', 'readForStore', 'buildMail', 'mailInvite', 'mailWayOut', 'originalFiles', 'filesOf']) expect([name, name in given]).toEqual([name, false]);
});
