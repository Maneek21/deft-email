/** Words and addresses: who sees a thing in Deft, how it stands, where it opens, and Deft's refusals for a person. */
import { DeftSaysNo } from '../auth/deft.ts';
import type { Config } from '../config.ts';
import { Refusal } from '../http.ts';
import type { Kind } from './rows.ts';

/**
 * Who sees it, as Deft's own rules have it. Every member sees every project and its tasks, a guest only the projects of their rooms.
 * A page for the whole workspace is not shown to guests. A page or an event of one person is seen by that person alone. A person can let others into their own drive.
 */
export const seenBy = { project: (workspace: string) => `Everyone in ${workspace}, and guests of the project`, team: (workspace: string) => `Everyone in ${workspace}, but no guests`, me: 'Only you', drive: 'You, and people you share your drive with' };

const STATUS: Record<string, string> = { backlog: 'Backlog', todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done', cancelled: 'Cancelled' };
export const statusOf = (said: unknown): string => STATUS[String(said)] ?? String(said ?? '');
export const isOpen = (status: string | null) => status !== STATUS.done && status !== STATUS.cancelled;

/** Where Deft opens it. Made here from its id, never taken from an answer. */
export function linkIn(config: Pick<Config, 'deft'>, kind: Kind, ref: string): string {
  const id = encodeURIComponent(ref);
  return new URL({ task: `/tasks?task=${id}`, page: `/knowledge?slug=${id}`, file: `/f/${id}`, event: `/calendar?event=${id}` }[kind], config.deft.url).href;
}
/** Where a thread opens here. */
export const linkBack = (config: Pick<Config, 'url'>, thread: string) => `${config.url}/t/${encodeURIComponent(thread)}`;

/**
 * The text of a task, so that it reads in Deft exactly as it was shown. Deft takes a text with tags in it for rich text, and a mail can hold any tag:
 * so every sign goes as itself. Only our own way back to the thread is a link that can be pressed.
 */
export function asRichText(text: string, own: string): string {
  const safe = (part: string) => part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), link = safe(own);
  return text.trim().split(/\n[^\S\n]*(?:\n[^\S\n]*)+/).map((one) => `<p>${safe(one).replace(/\n/g, '<br>').split(link).join(`<a href="${link}">${link}</a>`)}</p>`).join('');
}
/** Two texts that differ only in their empty space are the same. */
export const squeezed = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A day in Deft has no hour. Here it is noon, so that it is the same day nearly everywhere. */
export const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
export const noonOf = (due: unknown): number | null => { const at = typeof due === 'string' ? Date.parse(`${due.slice(0, 10)}T12:00:00Z`) : NaN; return Number.isNaN(at) ? null : at; };

/** Deft gives some times without their zone, "2026-12-24 21:50:27.123". They are UTC, wherever this server stands. NaN when it is no time. */
export const momentOf = (said: string) => Date.parse(/(z|[+-]\d\d(:?\d\d)?)$/i.test(said) || said.length <= 10 ? said : `${said.replace(' ', 'T')}Z`);

const KNOWN: [RegExp, string, string][] = [
  [/project not found|deleted project|project is (archived|deleted)/i, 'This project is not in Deft any more.', 'Choose another one.'],
  [/assignee|member not found/i, 'Deft can not give this person the task.', 'Choose somebody else.'],
  [/drive files are disabled/i, 'This Deft does not keep files.', 'Ask the owner of your workspace.'],
  [/at most .* MB/i, 'This file is too large for Deft.', 'Download it and keep it somewhere else.'],
];
/** Deft's no, without the names of its tools. */
export function inWords(error: unknown): unknown {
  if (!(error instanceof DeftSaysNo)) return error;
  const known = KNOWN.find(([pattern]) => pattern.test(error.said));
  if (known) return new Refusal(409, 'deft-said-no', known[1], known[2]);
  const said = error.said.replace(/^[a-z]+_[a-z_]+:?\s+/, '').slice(0, 300);
  return new Refusal(409, 'deft-said-no', said ? `Deft did not do it: ${said}` : 'Deft did not do it.', 'Change it and try again.');
}
