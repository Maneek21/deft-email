/**
 * Threads that leave the inbox without a press at that moment: a muted one, whose new mail skips it, and one that somebody has answered with "Send and archive".
 * Both are kept here, for every kind of mailbox, and in a shared one they count for everybody, as archiving does. The provider hears of them as of what a rule does (`byRules` in actions.ts).
 */
import { randomUUID } from 'node:crypto';
import type { Deps } from '../http.ts';
import type { OutgoingRow } from '../send/outgoing.ts';
import type { Changed, StoredMessage } from '../store/mailbox.ts';
import { tellNumbers, tellPages, together } from '../sync/changes.ts';
import { isFilling, whole } from '../sync/file.ts';
import { byRules, type Deed } from './actions.ts';

type Has = Pick<Deps, 'store'>;
const NOTHING: Changed = { threads: [], gone: [], arrived: [] };

// ── Muted ───────────────────────────────────────────────────────
export const isMuted = ({ store }: Has, thread: string): boolean => store.db.prepare('SELECT 1 FROM mutes WHERE thread = ?').get(thread) !== undefined;
/** Somebody has something to do with this thread again: they wrote in it at this time, are named in a note, or have put it back into the inbox. True when it was muted until now, and then its row is another one. */
export const unmute = ({ store }: Has, thread: string, at = Number.MAX_SAFE_INTEGER): boolean => store.db.prepare('DELETE FROM mutes WHERE thread = ? AND at < ?').run(thread, at).changes > 0;
const out = (id: string, message: StoredMessage, as: NonNullable<Deed['as']>): Deed => ({ id, message, presses: [{ do: 'move', to: 'archive' }], rules: [], as });
/** Mail that has just come into the inbox of a muted thread goes on into the archive, before anybody hears of it. What a rule has filed by then stays where that put it. Call it inside `whole`. */
export function hush(deps: Has, mailbox: string, mails: StoredMessage[]): Changed {
  const deeds = mails.flatMap((mail) => { const by = deps.store.db.prepare('SELECT person FROM mutes WHERE thread = ?').pluck().get(mail.thread) as string | null | undefined; return by === undefined ? [] : [{ by, deed: out(randomUUID(), mail, { do: 'muted' }) }]; });
  return together(deeds.map(({ by, deed }) => byRules(deps, mailbox, by ?? deps.store.mailbox(mailbox)!.person, [deed])));
}

// ── Answered, and archived with it ──────────────────────────────
/** Has gone out, and nobody has to do anything about it any more. A mail that somebody did not get asks for a word first. */
const WENT = "archive IS NOT NULL AND kind = 'mail' AND (state = 'accepted' OR (state = 'partly' AND closed_at IS NOT NULL))";
/**
 * The mail has gone: now its thread is archived, and only as much of it as somebody saw when they pressed Send. What has come since stays in the inbox. Until then the rows show it as archived (`leaves` in store/mailbox.ts), and the provider knows nothing.
 * The wish goes in the step that does it, so it is done once. Safe to call again, and for a mail that has not gone.
 */
export function archiveAnswered(deps: Deps, id: string): void {
  const { store } = deps, { db } = store, row = db.prepare(`SELECT id, person, mailbox, thread, archive FROM outgoing WHERE id = ? AND ${WENT}`).get(id) as (Pick<OutgoingRow, 'id' | 'person' | 'mailbox'> & { thread: string | null; archive: number }) | undefined;
  if (!row) return;
  const { thread, mailbox, person, archive } = row, over = () => db.prepare('UPDATE outgoing SET archive = NULL WHERE id = ?').run(id);
  if (thread === null || !['sort', 'reply', 'manage'].includes(deps.access.right(person, mailbox) ?? '')) { over(); return; }
  const file = store.mail(mailbox);
  // While the mailbox is filled again its mail is not here yet. It has its turn a few minutes later.
  if (isFilling(store, mailbox)) return;
  whole(deps, [mailbox], () => {
    over();
    if (!file.hasThread(thread)) return;
    // It stands where the provider has it again, and leaves from there.
    const shown = file.refresh([thread]), id = randomUUID(), mails = file.messages(thread).filter((one) => one.since <= archive && (one.place === 'inbox' || one.place === 'snoozed'));
    const sleeps = db.prepare('DELETE FROM snoozes WHERE message = ?');
    for (const one of mails) sleeps.run(one.id);
    tellPages(deps, mailbox, together([shown, mails.length ? byRules(deps, mailbox, person, mails.map((mail) => out(id, mail, { do: 'answered' }))) : NOTHING]));
    tellNumbers(deps, mailbox);
  });
  deps.inside.emit('wishes', mailbox);
}
/** What was still to be done when the server stopped, or while a mailbox was filled. */
export function archiveAllAnswered(deps: Deps): void { for (const id of deps.store.db.prepare(`SELECT id FROM outgoing WHERE ${WENT}`).pluck().all() as string[]) archiveAnswered(deps, id); }
/** Somebody puts these threads somewhere by hand while an answer is on its way. That is what counts, so the answer takes nothing along any more. */
export function byHandNow(deps: Deps, mailbox: string, threads: string[]): void {
  const { store } = deps, some = threads.filter((thread) => store.db.prepare("UPDATE outgoing SET archive = NULL WHERE thread = ? AND archive IS NOT NULL AND closed_at IS NULL AND state <> 'accepted'").run(thread).changes);
  if (some.length) whole(deps, [mailbox], () => tellPages(deps, mailbox, store.mail(mailbox).refresh(some.filter((thread) => store.mail(mailbox).hasThread(thread)))));
}
