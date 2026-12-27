/** Tells the person about new mail while they look at something else. Only when this browser was allowed to, and only as much as they chose. */
import type { ThreadRow } from '../../../shared/types.ts';
import { kept } from '../hand/early.ts';
import { toNew } from './actions.ts';
import { framed, mail } from './store.ts';
import { many, names } from './text.ts';

/** Inside of Deft, and on most phones, a page may not do it. */
export const canNotify = (): boolean => 'Notification' in window && !framed;
export const allowed = (): NotificationPermission => (canNotify() ? Notification.permission : 'denied');
export const askToNotify = async (): Promise<NotificationPermission> => (canNotify() ? Notification.requestPermission() : 'denied');

let timer: ReturnType<typeof setTimeout> | undefined, waiting = new Map<string, string>();
mail.onForget(() => { clearTimeout(timer); waiting.clear(); });
/** New mail has come. `say`: to a screen reader, once for all that comes in the same moment. */
export function arrived(rows: ThreadRow[], say: (text: string) => void): void {
  notify(rows);
  for (const row of rows) waiting.set(row.id, `${names(row)}: ${row.subject}`);
  clearTimeout(timer);
  timer = setTimeout(() => { const all = [...waiting.values()]; waiting = new Map(); say(all.length === 1 ? `New mail from ${all[0]}` : `${many(all.length, 'new thread')}. The newest from ${all.at(-1)}`); }, 600);
}
function notify(rows: ThreadRow[]): void {
  const how = mail.me?.settings.notify, mine = rows.filter((row) => row.unread && row.places.includes('inbox') && /* What a colleague has is theirs to hear of. */ (row.owner === null || row.owner === mail.me?.person.id) && (how === 'all' || (how === 'needs' && row.group === 'needs'))), [first] = mine;
  if (first) notice(mine.length === 1 ? names(first) : `${many(mine.length, 'new thread')}`, mine.length === 1 ? first.subject : mine.slice(0, 3).map(names).join(', '), () => toNew(mine.length === 1 ? first.id : null), 'deft-email');
}
/** Without a `tag` it is a quiet one, beside those of new mail. */
export function notice(title: string, body: string, open: () => void, tag?: string): void {
  // Where the device is told by the server, that one notice is enough.
  if (kept.on() || allowed() !== 'granted' || (document.visibilityState === 'visible' && document.hasFocus())) return;
  try {
    const one = new Notification(title, { body, tag: tag ?? 'deft-email-given', silent: tag === undefined });
    one.onclick = () => { window.focus(); one.close(); open(); };
  } catch { /* some phones have the word but not the thing */ }
}
