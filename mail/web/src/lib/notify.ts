/** Tells the person about new mail while they look at something else. Only when this browser was allowed to, and only as much as they chose. */
import type { ThreadRow } from '../../../shared/types.ts';
import { kept } from '../hand/early.ts';
import { show } from './actions.ts';
import { framed, mail } from './store.ts';
import { many, names } from './text.ts';

/** Inside of Deft, and on most phones, a page may not do it. */
export const canNotify = (): boolean => 'Notification' in window && !framed;
export const allowed = (): NotificationPermission => (canNotify() ? Notification.permission : 'denied');
export const askToNotify = async (): Promise<NotificationPermission> => (canNotify() ? Notification.requestPermission() : 'denied');

export function notify(rows: ThreadRow[]): void {
  const how = mail.me?.settings.notify, mine = rows.filter((row) => row.unread && row.places.includes('inbox') && (how === 'all' || (how === 'needs' && row.group === 'needs'))), [first] = mine;
  // Where the device is told by the server, that one notice is enough.
  if (!first || kept.on() || allowed() !== 'granted' || (document.visibilityState === 'visible' && document.hasFocus())) return;
  try {
    const one = new Notification(mine.length === 1 ? names(first) : `${many(mine.length, 'new thread')}`, { body: mine.length === 1 ? first.subject : mine.slice(0, 3).map(names).join(', '), tag: 'deft-email' });
    one.onclick = () => { window.focus(); one.close(); if (mine.length === 1) show(first.id, true); };
  } catch { /* some phones have the word but not the thing */ }
}
