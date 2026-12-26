/** Thirty days after Deft has refused somebody, what Email keeps for them is thrown away. What others use too stays. */
import type { Deps } from '../http.ts';
import { sweepFiles } from '../store/files.ts';
import { mailboxOf } from '../store/names.ts';
import { tellPages } from '../sync/changes.ts';

const DAY = 24 * 60 * 60_000;
export const KEPT = 30 * DAY;
const NEVER_WENT = "('held', 'scheduled', 'queued', 'on-hold', 'refused')";

/** Links nobody but the person knew of. */
const UNSEEN = "person = @person AND (state = 'asked' OR id IN (SELECT link FROM link_state WHERE private = 1))";

/** `due` gives the people whose time has come, after a colleague was asked about each once more. */
export function tidying(deps: Deps, due: () => Promise<string[]>): () => void {
  const { db, now: clock } = deps.store, refused = db.prepare("SELECT id, refused_at AS since FROM people WHERE standing = 'refused' AND refused_at <= ?"), still = db.prepare("SELECT 1 FROM people WHERE id = ? AND standing = 'refused' AND refused_at = ?");
  const tidy = async () => {
    const since = new Map((refused.all(clock() - KEPT) as { id: string; since: number }[]).map((one) => [one.id, one.since]));
    // Asking about each of them takes a while. Whoever has come back meanwhile keeps everything, also when they were refused once more after that.
    for (const person of await due()) if (!deps.stopping.aborted && still.get(person, since.get(person))) throwAway(deps, person);
  };
  const now = () => void tidy().catch((error: unknown) => { if (!deps.stopping.aborted) deps.log(`auth: the daily tidy failed: ${(error as Error)?.name}`); });
  const timer = setInterval(now, DAY);
  now();
  return () => clearInterval(timer);
}

/** Safe to do again: a shared mailbox stays as long as somebody else uses it, or was refused less than thirty days ago, and goes with the last of them. */
function throwAway(deps: Deps, person: string): void {
  const { store, inside, providers } = deps, { db } = store;
  const others = db.prepare("SELECT 1 FROM mailboxes m JOIN access a ON a.mailbox = m.id AND a.person <> m.person JOIN people p ON p.id = a.person WHERE m.id = ? AND m.shared = 1 AND (p.standing <> 'refused' OR p.refused_at > ?)");
  for (const { id } of store.mailboxesOf(person)) {
    if (others.get(id, store.now() - KEPT)) continue;
    store.removeMailbox(id);
    db.prepare('DELETE FROM events WHERE mailbox = ?').run(id);
    inside.emit('mailbox-gone', id);
    void providers.close(id).catch(() => {});
  }
  // In a mailbox of somebody else their writing goes, notes that only they could read, and mail of theirs that never went. What went, and their notes for all, belong to the others too.
  // Of what they made in Deft the others keep what they could see (`SHOWN` in deft/rows.ts). What only the one who is gone could see goes, and what was asked for and never made.
  const threads = db.transaction(() => {
    const named = db.prepare(`SELECT DISTINCT thread FROM (SELECT thread FROM drafts WHERE person = @person UNION ALL SELECT thread FROM outgoing WHERE person = @person AND state IN ${NEVER_WENT}
      UNION ALL SELECT thread FROM notes WHERE person = @person AND own = 1 UNION ALL SELECT thread FROM reminders WHERE person = @person UNION ALL SELECT thread FROM links WHERE ${UNSEEN}) WHERE thread IS NOT NULL`).pluck().all({ person }) as string[];
    db.prepare(`DELETE FROM outgoing WHERE person = ? AND state IN ${NEVER_WENT}`).run(person);
    db.prepare(`DELETE FROM links WHERE ${UNSEEN}`).run({ person });
    db.prepare('DELETE FROM notes WHERE person = ? AND own = 1').run(person);
    db.prepare('DELETE FROM replies WHERE person = ? AND mailbox IS NULL').run(person);
    for (const table of ['drafts', 'actions', 'agents', 'access', 'sessions', 'begun', 'events', 'deft_drives', 'deft_projects', 'deft_shown', 'link_seen', 'reminders', 'push_ended']) db.prepare(`DELETE FROM ${table} WHERE person = ?`).run(person);
    // The row stays, because others may point at it, and so does the name as long as something of theirs is shown to them. Then the next tidy looks again.
    const shown = ['mailboxes', 'notes', 'links', 'outgoing'].some((table) => db.prepare(`SELECT 1 FROM ${table} WHERE person = ? LIMIT 1`).get(person));
    db.prepare(`UPDATE people SET email = '', picture = NULL, settings = '{}' ${shown ? '' : ", name = 'Somebody', refused_at = NULL"} WHERE id = ?`).run(person);
    db.prepare('DELETE FROM faces WHERE name NOT IN (SELECT picture FROM people WHERE picture IS NOT NULL)').run();
    return named;
  }).immediate();
  for (const [mailbox, some] of Map.groupBy(threads, mailboxOf)) if (store.mailbox(mailbox)) tellPages(deps, mailbox, store.mail(mailbox).refresh(some));
  // The files of drafts, and the finished bytes of mail that never went, lie beside the workspace file. No row names them any more.
  sweepFiles(deps);
  deps.log('What was kept for a person Deft refused thirty days ago was thrown away.');
}
