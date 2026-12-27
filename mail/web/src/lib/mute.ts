/** A muted thread: new mail in it skips the inbox and says nothing. It comes with the thread and the menus, and brings its command and its key along. */
import { change, sortable } from './actions.ts';
import { COMMANDS, KEYS, type Command } from './commands.ts';
import { get, mail } from './store.ts';

const isMuted = (ids: string[]) => ids.length > 0 && ids.every((id) => mail.book.row(id)?.muted);
export const muteWord = (ids = sortable()) => (isMuted(ids) ? 'Unmute' : 'Mute');
/** Out of the inbox with it. The other way it only ends: what has skipped the inbox stays where it is. */
export function mute(ids = sortable()) {
  const on = !isMuted(ids), { where, label, search } = get();
  change(ids, { do: 'mute', on }, (n) => (on ? (n === 1 ? 'Muted. New mail in this thread skips the inbox.' : `${n} threads muted. New mail in them skips the inbox.`) : `Not muted any more. New mail in ${n === 1 ? 'this thread' : 'them'} comes to the inbox.`), on && !label && search === null && (where === 'inbox' || where === 'snoozed'));
}
const command: Command = { id: 'mute', name: 'Mute, or not any more', says: muteWord, keys: ['m'], group: 'Sort', run: () => mute(), ready: () => sortable().length > 0 };
COMMANDS.splice(COMMANDS.findIndex((one) => one.id === 'star'), 0, command);
KEYS.set('m', command);
