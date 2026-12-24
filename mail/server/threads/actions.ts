/**
 * What a person does to threads. It is written down first, with how each mail stood before and with what the provider must be told. Then the mailbox file shows it, and the sync tells the provider.
 * A new thing to do needs a line in `plan`: which mails it touches and what changes about each. The rest is the same for all of them.
 */
import type { z } from 'zod';
import type { Action, Place } from '../../shared/types.ts';
import type { Api } from '../../shared/api.ts';
import type { Who } from '../auth/access.ts';
import { Refusal, type Answer, type Deps } from '../http.ts';
import type { Change } from '../providers/provider.ts';
import { rowFor, teamOf } from '../store/lists.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import { mailboxOf } from '../store/names.ts';
import { tellPages, together } from '../sync/changes.ts';
import { wish } from '../sync/index.ts';

type Done = Answer<Extract<keyof Api, 'act'>>;
type Kept = Pick<Done, 'threads' | 'undoUntil'>;
/** How long something can be taken back. The page may have been away for a while. */
export const UNDO_MS = 60 * 60_000;

/** What changes about each mail of a thread. A mail that is not named stays as it is. */
function plan(action: Action, messages: StoredMessage[]): { message: StoredMessage; change: Change }[] {
  switch (action.do) {
    case 'move': {
      // Our own mail stays in Sent, except when the whole thread goes to the bin. Archiving takes from the inbox and from nowhere else.
      const from: Record<typeof action.to, Place[]> = { archive: ['inbox', 'snoozed'], inbox: ['archive', 'snoozed', 'spam', 'bin'], spam: ['inbox', 'snoozed', 'archive'], bin: ['inbox', 'snoozed', 'archive', 'spam', 'sent'] };
      return messages.filter((one) => from[action.to].includes(one.place)).map((message) => ({ message, change: { place: action.to } }));
    }
    case 'read': {
      if (action.read) return messages.filter((one) => one.unread).map((message) => ({ message, change: { unread: false } }));
      const last = messages.findLast((one) => !one.mine) ?? messages.at(-1);
      return last && !last.unread ? [{ message: last, change: { unread: true } }] : [];
    }
    case 'star': {
      const last = messages.at(-1);
      return action.star ? (last && !messages.some((one) => one.starred) ? [{ message: last, change: { starred: true } }] : []) : messages.filter((one) => one.starred).map((message) => ({ message, change: { starred: false } }));
    }
    default: throw new Refusal(501, 'not-built', 'This is not built yet.');
  }
}
/** Only what an undo has to put back. */
const before = ({ remotePlace, unread, starred }: StoredMessage, change: Change): Change => ({
  ...(change.place !== undefined ? { place: remotePlace as Exclude<Place, 'snoozed'> } : {}), ...(change.unread !== undefined ? { unread } : {}), ...(change.starred !== undefined ? { starred } : {}),
});

export function act(deps: Deps, who: Who, action: z.output<typeof Action>, missing: string[]): Done {
  const { store } = deps, { db } = store, known = db.prepare('SELECT person, answer FROM actions WHERE id = ?').get(action.id) as { person: string; answer: string } | undefined;
  // The same press once more, because the answer to the first was lost.
  if (known) { if (known.person !== who.person.id) throw new Refusal(409, 'not-allowed', 'This was done by somebody else.'); return answer(deps, who, action.id, JSON.parse(known.answer) as Kept); }
  const { id, threads, ...what } = action, plans = threads.flatMap(({ id: thread, seen }) => {
    // Mail that came after the person looked stays where it is.
    const messages = store.mail(mailboxOf(thread)).messages(thread).filter((one) => one.since <= seen);
    return plan(action, messages).map((one) => ({ ...one, thread, mailbox: mailboxOf(thread) }));
  });
  const kept: Kept = { threads: [...threads.map((one) => ({ id: one.id, ok: true, text: null })), ...missing.map((one) => ({ id: one, ok: false, text: 'It is not here any more.' }))], undoUntil: store.now() + UNDO_MS };
  db.transaction(() => {
    db.prepare('INSERT INTO actions (id, person, agent, what, answer, at, undo_until) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, who.person.id, who.is === 'agent' ? who.agent : null, JSON.stringify(what), JSON.stringify(kept), store.now(), kept.undoUntil);
    const note = db.prepare('INSERT INTO action_messages (action, message, mailbox, thread, before) VALUES (?, ?, ?, ?, ?)');
    for (const { message, change, thread, mailbox } of plans) note.run(id, message.id, mailbox, thread, JSON.stringify(before(message, change)));
    for (const [mailbox, some] of Map.groupBy(plans, (one) => one.mailbox)) wish(deps, mailbox, some.map(({ message, change }) => ({ message: message.id, change, action: id })));
  })();
  show(deps, plans);
  return answer(deps, who, id, kept);
}

export function undo(deps: Deps, who: Who, id: string): Done {
  const { store } = deps, { db } = store, row = db.prepare('SELECT answer, undo_until, undone_at FROM actions WHERE id = ?').get(id) as { answer: string; undo_until: number | null; undone_at: number | null };
  const kept = { ...JSON.parse(row.answer) as Kept, undoUntil: null };
  if (row.undone_at !== null) return answer(deps, who, id, kept);
  if (row.undo_until === null || row.undo_until < store.now()) throw new Refusal(409, 'too-late', 'This can not be undone any more.', 'Move the mail back by hand.');
  const all = (db.prepare('SELECT message, mailbox, before FROM action_messages WHERE action = ?').all(id) as { message: string; mailbox: string; before: string }[])
    .flatMap(({ message, mailbox, before: was }) => { const mail = store.mail(mailbox).message(message); return mail ? [{ message: mail, mailbox, thread: mail.thread, change: JSON.parse(was) as Change }] : []; });
  db.transaction(() => {
    db.prepare('UPDATE actions SET undone_at = ? WHERE id = ?').run(store.now(), id);
    for (const [mailbox, some] of Map.groupBy(all, (one) => one.mailbox)) wish(deps, mailbox, some.map(({ message, change }) => ({ message: message.id, change, action: id })));
  })();
  show(deps, all);
  return answer(deps, who, id, kept);
}

/** Shows it here at once, and lets the sync tell the provider. */
function show(deps: Deps, all: { message: StoredMessage; change: Change; mailbox: string }[]): void {
  for (const [mailbox, some] of Map.groupBy(all, (one) => one.mailbox)) {
    tellPages(deps, mailbox, together([deps.store.mail(mailbox).change(some.map(({ message, change: { place, unread, starred } }) => ({ ref: message.ref, ...(place !== undefined ? { place } : {}), ...(unread !== undefined ? { unread } : {}), ...(starred !== undefined ? { starred } : {}) })))]));
    deps.inside.emit('wishes', mailbox);
  }
}
/** The answer is kept, the rows in it are always as they are now. */
function answer({ store }: Deps, who: Who, id: string, kept: Kept): Done {
  const team = teamOf(store, who.person);
  return { id, ...kept, rows: kept.threads.flatMap((one) => { const row = one.ok ? store.mail(mailboxOf(one.id)).row(one.id) : null; return row ? [rowFor(row, who.person.id, team)] : []; }) };
}
