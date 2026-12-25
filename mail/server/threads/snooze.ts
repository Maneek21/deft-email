/** Mail that sleeps. It sleeps only here: the provider keeps it where it is, and is told only when the mail must be brought back to its inbox. */
import type { Deps } from '../http.ts';
import type { Changed } from '../store/mailbox.ts';
import { tellPages, together } from '../sync/changes.ts';
import { fileOf, whole } from '../sync/file.ts';
import { lay, wish } from '../sync/wishes.ts';

const NOTHING: Changed = { threads: [], gone: [], arrived: [] };

/** When the next mail of this mailbox wakes up, or null. */
export const nextToWake = ({ store }: Pick<Deps, 'store'>, mailbox: string): number | null =>
  store.db.prepare('SELECT min(until) FROM snoozes WHERE mailbox = ? AND back_at IS NULL').pluck().get(mailbox) as number | null;

/** Brings back what is due, or with `threads` everything that sleeps in them, because an answer came. Call it inside `whole`. */
export function wake(deps: Pick<Deps, 'store' | 'events'>, mailbox: string, threads?: string[]): Changed {
  const { db, now } = deps.store, file = fileOf(deps, mailbox), at = now(), back = db.prepare('UPDATE snoozes SET back_at = ? WHERE message = ?');
  const due = (threads ? threads.flatMap((thread) => db.prepare('SELECT message, thread, restored FROM snoozes WHERE mailbox = ? AND thread = ? AND back_at IS NULL').all(mailbox, thread))
    : db.prepare('SELECT message, thread, restored FROM snoozes WHERE mailbox = ? AND back_at IS NULL AND until <= ?').all(mailbox, at)) as { message: string; thread: string; restored: number }[];
  if (!due.length) return NOTHING;
  for (const { message, restored } of due) {
    back.run(at, message);
    // It was asleep outside of the inbox, or it is not here yet: then its place is made sure of. What slept before a restore stands where the provider has it: nobody knows what was done with it since.
    if (!restored && file.message(message)?.remotePlace !== 'inbox') wish(deps, mailbox, [{ message, change: { place: 'inbox' }, action: null }]);
  }
  return together([file.refresh([...new Set(due.map((one) => one.thread))].filter((thread) => file.hasThread(thread))), lay(deps, mailbox)]);
}

/** The same with its own transaction, and told to the pages. True when something woke up. */
export function wakeDue(deps: Pick<Deps, 'store' | 'events' | 'inside'>, mailbox: string): boolean {
  const { db, now } = deps.store;
  if (!db.prepare('SELECT 1 FROM snoozes WHERE mailbox = ? AND back_at IS NULL AND until <= ?').get(mailbox, now())) return false;
  whole(deps, [mailbox], () => tellPages(deps, mailbox, wake(deps, mailbox)));
  return true;
}
