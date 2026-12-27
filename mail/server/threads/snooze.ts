/** Mail that sleeps. It sleeps only here: the provider keeps it where it is, and is told only when the mail must be brought back to its inbox. */
import type { Deps } from '../http.ts';
import { cameBack, type Back } from '../push/index.ts';
import type { Changed } from '../store/mailbox.ts';
import { tellPages, together } from '../sync/changes.ts';
import { fileOf, whole } from '../sync/file.ts';
import { lay, wish } from '../sync/wishes.ts';
import { hush, isMuted } from './mute.ts';
import { nextToRemind } from './remind.ts';

const NOTHING: Changed = { threads: [], gone: [], arrived: [] };

/**
 * When the next mail of this mailbox wakes up, or the next person is told that nobody has answered (remind.ts), or null. A mail that is not here, because the mailbox is being filled, wakes when it comes.
 * `rung`: until then whoever waits for an answer is seen to already. The look at the provider that has to come first can take a while.
 */
export function nextToWake({ store }: Pick<Deps, 'store'>, mailbox: string, rung = 0): number | null {
  const file = store.mail(mailbox), told = nextToRemind({ store }, mailbox, rung);
  for (const { message, until } of store.db.prepare('SELECT message, until FROM snoozes WHERE mailbox = ? AND back_at IS NULL ORDER BY until').all(mailbox) as { message: string; until: number }[]) if (file.hasMessage(message)) return Math.min(until, told ?? until);
  return told;
}

/** Brings back what is due, or with `threads` everything that sleeps in them, because an answer came. The first is told to the devices of people, and of the other they hear by that answer. Call it inside `whole`. */
export function wake(deps: Pick<Deps, 'store' | 'events' | 'access'>, mailbox: string, threads?: string[]): Changed {
  const { db, now } = deps.store, file = fileOf(deps, mailbox), at = now(), back = db.prepare('UPDATE snoozes SET back_at = ? WHERE message = ?'), drop = db.prepare('DELETE FROM snoozes WHERE message = ?');
  // One that is not here yet wakes as soon as it comes.
  for (const thread of threads ?? []) db.prepare('UPDATE snoozes SET until = min(until, ?) WHERE mailbox = ? AND thread = ? AND back_at IS NULL').run(at, mailbox, thread);
  const all = (threads ? threads.flatMap((thread) => db.prepare('SELECT message, thread, person, until, restored FROM snoozes WHERE mailbox = ? AND thread = ? AND back_at IS NULL').all(mailbox, thread))
    : db.prepare('SELECT message, thread, person, until, restored FROM snoozes WHERE mailbox = ? AND back_at IS NULL AND until <= ?').all(mailbox, at)) as (Back & { restored: number })[], due = all.filter(({ message }) => file.hasMessage(message)), told: Back[] = [], quiet: string[] = [];
  if (threads) cameBack(deps, mailbox, 'snooze', all, true);
  if (!due.length) return NOTHING;
  for (const one of due) {
    const { message, restored } = one, place = file.message(message)!.remotePlace;
    // Whoever put it into the bin or into spam in another program is done with it. While the mailbox is filled anew nobody sees that happen, so it is known only from where it lies now.
    if (place === 'bin' || place === 'spam') { drop.run(message); continue; }
    // What an agent puts to sleep in a muted thread ends in the archive.
    if (isMuted(deps, one.thread)) { drop.run(message); quiet.push(message); continue; }
    back.run(at, message);
    told.push(one);
    // It was asleep outside of the inbox: then its place is made sure of. What slept before a restore stands where the provider has it: nobody knows what was done with it since.
    if (!restored && place !== 'inbox') wish(deps, mailbox, [{ message, change: { place: 'inbox' }, action: null }]);
  }
  // The newest of its mails speaks for a thread.
  if (!threads) cameBack(deps, mailbox, 'snooze', told.sort((a, b) => file.message(b.message)!.at - file.message(a.message)!.at));
  const awake = file.refresh([...new Set(due.map((one) => one.thread))].filter((thread) => file.hasThread(thread)));
  return together([awake, hush(deps, mailbox, quiet.flatMap((name) => { const mail = file.message(name); return mail?.place === 'inbox' ? [mail] : []; })), lay(deps, mailbox)]);
}

/** The same with its own transaction, and told to the pages. */
export function wakeDue(deps: Pick<Deps, 'store' | 'events' | 'inside' | 'access'>, mailbox: string): void {
  whole(deps, [mailbox], () => tellPages(deps, mailbox, wake(deps, mailbox)));
}
