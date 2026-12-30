// @vitest-environment jsdom
/** Every alias key in ALSO resolves to an existing command id for an admin who manages a mailbox. */
import { describe, expect, test, vi } from 'vitest';

vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }));

const { ALSO, seldom } = await import('./also.ts');
const { boxCommands, COMMANDS } = await import('./commands.ts');
const { mail } = await import('./store.ts');

describe('ALSO command aliases', () => {
  test('every ALSO key matches a command in COMMANDS, boxCommands, or seldom', () => {
    const prevMe = mail.me;
    mail.me = {
      person: { id: 'p1', name: 'Owner', email: 'owner@example.com', picture: null },
      workspace: { id: 'w1', name: 'Studio', url: 'https://deft.example' },
      role: 'owner',
      server: 's1',
      event: 1,
      settings: { theme: 'light', undoSeconds: 10, pictures: 'ask', notices: 'off' },
      labels: [],
      mailboxes: [
        {
          id: 'm1',
          name: 'Work',
          email: 'owner@example.com',
          kind: 'imap',
          mine: true,
          shared: false,
          may: 'manage',
          sendAs: [{ name: 'Owner', email: 'owner@example.com', from: 'provider' }],
          signature: '',
          largest: null,
          away: false,
          cannotSend: false,
          unread: 0,
          names: 'both',
          can: { search: true },
          health: { state: 'live', checkedAt: 1 },
        },
      ],
    } as unknown as typeof mail.me;
    try {
      const ids = new Set([
        ...COMMANDS.map((one) => one.id),
        ...boxCommands().map((one) => one.id),
        ...seldom().map((one) => one.id),
      ]);
      const missing = Object.keys(ALSO).filter((key) => !ids.has(key));
      expect(missing).toEqual([]);
    } finally {
      mail.me = prevMe;
    }
  });
});
