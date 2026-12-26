/**
 * How things that came out of mail stand in Deft, and what of them Deft shows to whom. Asked in the background with the person's own sign-in, after the page has its answer.
 * Each thing at most once a minute, a few at a time, and never so many that a mail that is about to go has to wait for Deft.
 * What Deft says to one person is kept for that person alone. When it is news, everybody else who knows of the thing is asked at once, and until they have their own answer they see what Deft last showed them.
 */
import { DeftAway, type Tool } from '../auth/deft.ts';
import type { Who } from '../auth/access.ts';
import { Refusal, type Deps } from '../http.ts';
import { eventStands, isGone, taskStands, type EventRow, type Task } from './find.ts';
import { isRunning, lookAgain } from './make.ts';
import { linksFor, lookAt, recount, seesOf, settle, wordsOf, type LinkRow, type Stands } from './rows.ts';

export const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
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

/** The newest question to Deft for one person about one thing. An answer to an older one comes too late and counts for nothing. */
type Turn = { /** What somebody else was shown, when it is asked for that. */ after?: string | null };
const turns = new WeakMap<object, Map<string, Turn>>();
const turnsIn = (deps: Deps) => { let all = turns.get(deps.store); if (!all) turns.set(deps.store, all = new Map()); return all; };
const nameOf = (row: LinkRow, person: string) => `${row.id} ${person}`;
/** Begins the newest question about each of these things, and ends them whatever happens. */
function inTurn(deps: Deps, person: string, rows: LinkRow[], turn: Turn, work: (row: LinkRow, ask: ReturnType<typeof askFor>, isNewest: () => boolean) => Promise<void>): void {
  const all = turnsIn(deps), isNewest = (row: LinkRow) => all.get(nameOf(row, person)) === turn;
  for (const row of rows) all.set(nameOf(row, person), turn);
  later(deps, person, async (ask) => {
    try {
      for (const row of rows) {
        if (deps.stopping.aborted) return;
        try { if (isNewest(row)) await work(row, ask, () => isNewest(row)); }
        catch (error) {
          // One that fails does not stop the others. But when Deft is away, all of them would wait for it.
          if (error instanceof DeftAway || error instanceof Enough) return;
          fault(deps, error);
        }
      }
    } finally { for (const row of rows) if (isNewest(row)) all.delete(nameOf(row, person)); }
  });
}

/** `rows` are for this person: what they made, and what others made in a mailbox they may read. */
export function refresh(deps: Deps, { person }: Who, rows: LinkRow[]): void {
  const { db, now } = deps.store, at = now(), all = turnsIn(deps);
  // An answer from the future comes from a clock that was set back.
  const old = (then: number | null) => then === null || then > at || at - then >= MINUTE, mine = (row: LinkRow) => row.person === person.id;
  const due = rows.filter((row) => {
    // There is no question for a file: the only one that would tell opens an upload in Deft.
    if (row.kind === 'file' || all.has(nameOf(row, person.id))) return false;
    if (!mine(row)) return row.state === 'made' && row.private === 0 && old(row.seen_at);
    return old(row.checked_at) && (row.state === 'made' || (at - row.at < DAY && !isRunning(deps, row)));
  }).slice(0, MOST);
  if (!due.length) return;
  // Written down before Deft is asked: two pages that open the same thread ask once.
  const mark = db.prepare('UPDATE link_state SET checked_at = ? WHERE link = ?'), look = db.prepare('INSERT INTO link_seen (link, person, may, at) VALUES (?, ?, 0, ?) ON CONFLICT DO UPDATE SET at = excluded.at');
  for (const row of due) if (mine(row)) mark.run(at, row.id); else look.run(row.id, person.id, at);
  inTurn(deps, person.id, due, {}, async (row, ask, isNewest) => {
    if (row.state === 'asked') return lookAgain(deps, row, ask);
    const stands = await how(ask, row);
    if (isNewest()) shown(deps, row.id, person.id, stands);
  });
}
/** What Deft says to one person about one thing: to somebody who did not make it, "not found" can mean "not for you". When it is news, their pages ask for it, and everybody else is asked too. */
function shown(deps: Deps, link: string, person: string, stands: Stands | 'gone'): void {
  const { db, now } = deps.store, look = () => linksFor(deps, person, 'l.id = ?', link)[0], before = look(), saw = seesOf(before, person);
  // Its mailbox was removed while Deft was asked.
  if (!before) return;
  if (before.person === person) settle(deps, link, stands);
  else {
    const words = stands === 'gone' ? { title: null, status: null, who: null, due: null, seen_by: null } : wordsOf(deps, before, stands);
    // Without a row they were taken out of the mailbox meanwhile.
    db.prepare('UPDATE link_seen SET may = @may, at = @at, title = @title, status = @status, who = @who, due = @due, seen_by = @seen_by WHERE link = @link AND person = @person').run({ link, person, may: Number(stands !== 'gone'), at: now(), ...words });
  }
  const row = look()!, sees = seesOf(row, person);
  if (sees === saw) return;
  if (row.person !== person) { if (sees === null || saw === null) recount(deps, row.thread); lookAt(deps, row, person); }
  askOthers(deps, row, person, sees);
}
/** Somebody was just shown something else than before. Whoever knows of the thing and sees it otherwise is asked now, each with their own sign-in. When that fails, the next look asks. */
function askOthers(deps: Deps, { id, person: maker, mailbox }: LinkRow, person: string, sees: string | null): void {
  const { db } = deps.store;
  for (const one of new Set([maker, ...db.prepare('SELECT person FROM link_seen WHERE link = ?').pluck().all(id) as string[]])) {
    const [row] = linksFor(deps, one, 'l.id = ?', id);
    // One question for one piece of news, however many are told of it.
    if (one === person || !row || seesOf(row, one) === sees || turnsIn(deps).get(nameOf(row, one))?.after === sees) continue;
    if (one === maker) db.prepare('UPDATE link_state SET checked_at = NULL WHERE link = ?').run(id); else db.prepare('UPDATE link_seen SET at = 0 WHERE link = ? AND person = ?').run(id, one);
    if (deps.access.right(one, mailbox) && deps.auth.standing(one) === 'in') inTurn(deps, one, [row], { after: sees }, async (row, ask, isNewest) => { const stands = await how(ask, row); if (isNewest()) shown(deps, id, one, stands); });
  }
}

async function how(ask: <T>(tool: Tool, args: Record<string, unknown>) => Promise<T>, { kind, ref }: LinkRow): Promise<Stands | 'gone'> {
  try {
    if (kind === 'task') return taskStands((await ask<{ task: Task }>('task_get', { task_id: ref })).task);
    if (kind === 'event') return eventStands(await ask<EventRow>('fetch', { id: `event:${ref}` }));
    return { ref: ref!, title: (await ask<{ title: string }>('fetch', { id: `wiki:${ref}` })).title };
  } catch (error) { if (isGone(error)) return 'gone'; throw error; }
}
