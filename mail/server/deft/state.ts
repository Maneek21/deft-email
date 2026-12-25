/**
 * How things that came out of mail stand in Deft, and what of them Deft shows to whom. Asked in the background with the person's own sign-in, after the page has its answer.
 * Each thing at most once a minute, a few at a time, and never so many that a mail that is about to go has to wait for Deft.
 */
import { DeftAway, type Tool } from '../auth/deft.ts';
import type { Who } from '../auth/access.ts';
import { Refusal, type Deps } from '../http.ts';
import { eventStands, isGone, taskStands, type EventRow, type Task } from './find.ts';
import { isRunning, lookAgain } from './make.ts';
import { lookAt, recount, settle, type LinkRow, type Stands } from './rows.ts';

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
/** How many things one look asks about, and how many questions one person has in a minute. */
export const MOST = 10, A_MINUTE = 30;

/** The questions of this minute are used up. The next look goes on. */
class Enough extends Error {}
const asked = new WeakMap<object, Map<string, number[]>>();
/** Asks Deft for work that nobody waits for. */
function askFor(deps: Deps, person: string) {
  return async <T>(tool: Tool, args: Record<string, unknown>): Promise<T> => {
    let all = asked.get(deps.store);
    if (!all) asked.set(deps.store, all = new Map());
    const now = deps.store.now(), lately = (all.get(person) ?? []).filter((at) => at <= now && now - at < MINUTE);
    all.set(person, lately);
    if (lately.length >= A_MINUTE) throw new Enough();
    lately.push(now);
    return await deps.auth.call(person, tool, args) as T;
  };
}

/** Work nobody waits for. Deft being away is no fault, and neither is a server that stops. */
export function later(deps: Deps, person: string, work: (ask: ReturnType<typeof askFor>) => Promise<unknown>): void {
  setImmediate(() => { if (!deps.stopping.aborted) work(askFor(deps, person)).catch((error: unknown) => fault(deps, error)); });
}
function fault(deps: Deps, error: unknown): void {
  if (error instanceof Refusal || error instanceof Enough || deps.stopping.aborted) return;
  deps.log(`deft: work in the background failed: ${(error as Error)?.name} ${((error as Error)?.stack ?? '').split('\n').filter((line) => line.startsWith('    at ')).slice(0, 3).map((line) => line.trim()).join(' | ')}`);
}

/** `rows` are for this person: what they made, and what others made in a mailbox they may read. */
export function refresh(deps: Deps, { person }: Who, rows: LinkRow[]): void {
  const { db, now } = deps.store, at = now();
  // An answer from the future comes from a clock that was set back.
  const old = (then: number | null) => then === null || then > at || at - then >= MINUTE, mine = (row: LinkRow) => row.person === person.id;
  const due = rows.filter((row) => {
    // There is no question for a file: the only one that would tell opens an upload in Deft.
    if (row.kind === 'file') return false;
    if (!mine(row)) return row.state === 'made' && row.private === 0 && old(row.seen_at);
    return old(row.checked_at) && (row.state === 'made' || (at - row.at < DAY && !isRunning(deps, row)));
  }).slice(0, MOST);
  if (!due.length) return;
  // Written down before Deft is asked: two pages that open the same thread ask once.
  const mark = db.prepare('UPDATE link_state SET checked_at = ? WHERE link = ?'), look = db.prepare('INSERT INTO link_seen (link, person, may, at) VALUES (?, ?, 0, ?) ON CONFLICT DO UPDATE SET at = excluded.at');
  for (const row of due) if (mine(row)) mark.run(at, row.id); else look.run(row.id, person.id, at);
  later(deps, person.id, async (ask) => {
    for (const row of due) {
      if (deps.stopping.aborted) return;
      try {
        if (row.state === 'asked') { await lookAgain(deps, row, ask); continue; }
        const stands = await how(ask, row);
        if (mine(row)) { settle(deps, row.id, stands); continue; }
        // To somebody else "not found" can mean "not for you". Only its maker learns that it is gone.
        if (stands !== 'gone') settle(deps, row.id, stands);
        shown(deps, row, person.id, stands !== 'gone');
      } catch (error) {
        // One that fails does not stop the others. But when Deft is away, all of them would wait for it.
        if (error instanceof DeftAway || error instanceof Enough) return;
        fault(deps, error);
      }
    }
  });
}
/** What Deft says about one person and one thing. When that is news, the row of the thread counts it, and their pages ask for it. */
function shown(deps: Deps, row: LinkRow, person: string, may: boolean): void {
  if (deps.store.db.prepare('UPDATE link_seen SET may = ? WHERE link = ? AND person = ? AND may <> ?').run(Number(may), row.id, person, Number(may)).changes === 0) return;
  recount(deps, row.thread);
  lookAt(deps, row, person);
}

async function how(ask: <T>(tool: Tool, args: Record<string, unknown>) => Promise<T>, { kind, ref }: LinkRow): Promise<Stands | 'gone'> {
  try {
    if (kind === 'task') return taskStands((await ask<{ task: Task }>('task_get', { task_id: ref })).task);
    if (kind === 'event') return eventStands(await ask<EventRow>('fetch', { id: `event:${ref}` }));
    return { ref: ref!, title: (await ask<{ title: string }>('fetch', { id: `wiki:${ref}` })).title };
  } catch (error) { if (isGone(error)) return 'gone'; throw error; }
}
