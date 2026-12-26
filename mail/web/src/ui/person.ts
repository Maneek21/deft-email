/** What stands in the menu behind one's own picture. It comes with the menus, not with the first list. */
import { CalendarClock, Keyboard, LogOut, Moon, Settings, Sun } from 'lucide-react';
import { setTheme } from '../lib/actions.ts';
import { runCommand } from '../lib/commands.ts';
import { framed, set } from '../lib/store.ts';
import type { MenuItem } from './bits.tsx';

export const personItems = (dark: boolean): MenuItem[] => [
  { label: dark ? 'Light mode' : 'Dark mode', icon: dark ? Sun : Moon, run: setTheme }, { label: 'Keyboard shortcuts', icon: Keyboard, keys: ['?'], run: () => runCommand('help') }, { label: 'Out of office', icon: CalendarClock, run: () => set({ overlay: { kind: 'away' } }) }, { label: 'Settings', icon: Settings, run: () => set({ setup: 'settings', overlay: null }) },
  // In Deft's page the session goes with the one of Deft.
  ...(framed ? [] : [{ label: 'Sign out', icon: LogOut, run: () => set({ overlay: { kind: 'sign-out' } }) }]),
];
