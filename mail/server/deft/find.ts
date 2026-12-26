/**
 * Looking for a thing whose answer never came. It is found by the mark of its press, which stands in its way back to the mail, and by nothing else: a title can be anybody's.
 * Which question can truly say "it is not there" is read in Deft's own code:
 * - an event: `search` looks through the words of all events of the person, and says so when it fails.
 * - a task: `search` stays silent when its part for tasks fails, so an empty answer means nothing. But a task never leaves its project, and its number goes up with the time it was made.
 *   So the newest numbers of the project are opened one by one, until one is older than the press. Deft lists 100: when none of them is, nobody can say.
 * - a page: it has an address that only this wish has.
 * - a file: no question finds it. To finish an upload again gives the same answer, for ten minutes and as long as Deft is not started anew.
 */
import { DeftAway, DeftSaysNo, type Tool } from '../auth/deft.ts';
import { hasMark, markOf } from '../../shared/back.ts';
import type { Asked, Kind, Stands } from './rows.ts';
import { momentOf, noonOf, statusOf } from './words.ts';

/** Deft can not say that the thing is not there. `newer`: so much was made there since that the look does not come back to it, today or later. */
export class CannotSay extends Error {
  readonly newer: boolean;
  constructor(newer = false) { super(); this.newer = newer; }
}

type Ask = <T>(tool: Tool, args: Record<string, unknown>) => Promise<T>;
export type Sought = { kind: Kind; asked: Asked; /** The key of the press. */ key: string; /** When it was pressed. */ since: number; ask: Ask; /** Asks for something that may make the thing. */ making: Ask };

/** Deft's clock and ours are never quite the same. */
const CLOCKS = 10 * 60_000;
const LISTED = 100;
/** Each one is a question. When more tasks were made since, it is not found out this way. */
const OPENED = 20;

export type Task = { id: string; title: string; description: string | null; status: string; created_at: string; due_date: string | null; assignee_name: string | null };
export const taskStands = (task: Task): Stands => ({ ref: task.id, title: task.title, status: statusOf(task.status), who: task.assignee_name ?? null, due: noonOf(task.due_date) });
export type EventRow = { id: string; title: string; body?: string | null; timestamp: string; metadata: { start?: string; end?: string; status?: string } | null };
export const eventStands = (event: EventRow): Stands => ({ ref: event.id, title: event.title, due: momentOf(event.metadata?.start ?? event.timestamp) || null });
export type Finished = { file: { id: string; name: string } };
export const fileStands = ({ file }: Finished): Stands => ({ ref: file.id, title: file.name });

export const isGone = (error: unknown) => error instanceof DeftSaysNo && error.answered === 200 && /not found/i.test(error.said);
/** What is not there any more is no fault. */
const orNull = <T>(work: Promise<T>): Promise<T | null> => work.catch((error: unknown) => { if (isGone(error)) return null; throw error; });

const LOOK: Record<Kind, (it: Sought) => Promise<Stands | null>> = {
  async task({ asked, key, since, ask }) {
    const mark = markOf(key), rows = await ask<{ id: string }[]>('task_query', { project_id: asked.project, sort: { field: 'number', direction: 'desc' }, limit: LISTED });
    for (const { id } of rows.slice(0, OPENED)) {
      const task = (await orNull(ask<{ task: Task }>('task_get', { task_id: id })))?.task;
      if (task && hasMark(task.description, mark)) return taskStands(task);
      if (task && momentOf(task.created_at) < since - CLOCKS) return null;
    }
    if (rows.length > OPENED || rows.length >= LISTED) throw new CannotSay(true);
    return null;
  },
  async page({ asked, ask }) {
    const page = await orNull(ask<{ slug: string; title: string }>('fetch', { id: `wiki:${asked.slug}` }));
    return page && { ref: page.slug, title: page.title };
  },
  async event({ key, ask }) {
    const mark = markOf(key);
    for (const { id, type } of await ask<{ id: string; type: string }[]>('search', { query: mark, limit: 20 })) {
      const event = type === 'event' ? await orNull(ask<EventRow>('fetch', { id })) : null;
      if (event && hasMark(event.body, mark)) return eventStands(event);
    }
    return null;
  },
  async file({ asked, making }) {
    try { return fileStands(await making<Finished>('drive_upload_finalize', { upload_id: asked.upload })); }
    catch (error) {
      if (error instanceof DeftSaysNo && /not been uploaded/i.test(error.said)) return null;
      if (error instanceof DeftSaysNo && /retry shortly/i.test(error.said)) throw new DeftAway(true);
      throw error;
    }
  },
};
/** The thing, or null when it is certain that it is not there. */
export async function look(it: Sought): Promise<Stands | null> {
  try { return await LOOK[it.kind](it); }
  catch (error) { throw error instanceof DeftSaysNo ? new CannotSay() : error; }
}
