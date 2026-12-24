/** How things that came out of mail stand in Deft. Asked in the background, after the page has its answer, and at most once a minute for each thing. */
import { DeftSaysNo } from '../auth/deft.ts';
import type { Who } from '../auth/access.ts';
import { Refusal, type Deps } from '../http.ts';
import { eventStands, isRunning, lookAgain, taskStands } from './make.ts';
import { settle, type LinkRow, type Stands } from './rows.ts';

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
/** How many things one opened thread asks about. */
const MOST = 30;

/** Work nobody waits for. Deft being away is no fault, and neither is a server that stops. */
export function later(deps: Deps, work: () => Promise<void>): void {
  setImmediate(() => { if (!deps.stopping.aborted) work().catch((error: unknown) => { if (!(error instanceof Refusal) && !deps.stopping.aborted) deps.log(`deft: work in the background failed: ${(error as Error)?.name} ${((error as Error)?.stack ?? '').split('\n').filter((line) => line.startsWith('    at ')).slice(0, 3).map((line) => line.trim()).join(' | ')}`); }); });
}

export function refresh(deps: Deps, { person }: Who, rows: LinkRow[]): void {
  const { db, now } = deps.store, at = now();
  // An answer from the future comes from a clock that was set back.
  const due = rows.filter((row) => (row.checked_at === null || row.checked_at > at || at - row.checked_at >= MINUTE) && (row.state === 'made' ? row.kind !== 'file' || deps.auth.has(person.id, 'files') : row.person === person.id && at - row.at < DAY && !isRunning(deps, row))).slice(0, MOST);
  if (!due.length) return;
  // Written down before Deft is asked: two pages that open the same thread ask once.
  const mark = db.prepare('UPDATE link_state SET checked_at = ? WHERE link = ?');
  for (const row of due) mark.run(at, row.id);
  later(deps, async () => {
    for (const row of due) {
      if (deps.stopping.aborted) return;
      if (row.state === 'asked') { await lookAgain(deps, person, row); continue; }
      const stands = await ask(deps, person.id, row);
      // To somebody else "not found" can mean "not for you". Only its maker learns that it is gone.
      if (stands !== 'gone' || row.person === person.id) settle(deps, row.id, stands);
    }
  });
}

async function ask({ auth }: Deps, person: string, { kind, ref }: LinkRow): Promise<Stands | 'gone'> {
  try {
    switch (kind) {
      case 'task': return taskStands((await auth.call(person, 'task_get', { task_id: ref }) as { task: Parameters<typeof taskStands>[0] }).task);
      case 'page': return { ref: ref!, title: (await auth.call(person, 'fetch', { id: `wiki:${ref}` }) as { title: string }).title };
      case 'event': return eventStands(await auth.call(person, 'fetch', { id: `event:${ref}` }) as Parameters<typeof eventStands>[0]);
      // No tool shows a file. This one says whether it is there before it would take a new version, and what it prepares runs out unused.
      case 'file': await auth.call(person, 'drive_upload_prepare', { mode: 'new_version', file_id: ref, mime_type: 'application/octet-stream', size_bytes: 1 }); return { ref: ref! };
    }
  } catch (error) {
    if (error instanceof DeftSaysNo && error.answered === 200) { if (/not found/i.test(error.said)) return 'gone'; if (kind === 'file') return { ref: ref! }; }
    throw error;
  }
}
