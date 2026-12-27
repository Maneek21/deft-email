/** What stands in the menu behind one's own picture. It comes with the menus, not with the first list. */
import { CalendarClock, Keyboard, LogOut, Moon, Settings, Sun } from 'lucide-react';
import { setTheme } from '../lib/actions.ts';
import { runCommand } from '../lib/commands.ts';
import { framed, isPhone, set } from '../lib/store.ts';
import type { MenuItem } from './bits.tsx';

export const personItems = (dark: boolean): MenuItem[] => [
  // Inside of Deft the page has the colours of Deft.
  ...(framed ? [] : [{ label: dark ? 'Light mode' : 'Dark mode', icon: dark ? Sun : Moon, run: setTheme }]), ...(isPhone() ? [] : [{ label: 'Keyboard shortcuts', icon: Keyboard, keys: ['?'], run: () => runCommand('help') }]), { label: 'Out of office', icon: CalendarClock, run: () => set({ overlay: { kind: 'away' } }) }, { label: 'Settings', icon: Settings, run: () => set({ setup: 'settings', overlay: null }) },
  { label: 'Sign out', icon: LogOut, run: () => set({ overlay: { kind: 'sign-out' } }) },
];
