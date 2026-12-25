/** Words and addresses: who sees a thing in Deft, how it stands, where it opens, and Deft's refusals for a person. */
import { DeftSaysNo } from '../auth/deft.ts';
import type { Config } from '../config.ts';
import { Refusal } from '../http.ts';
import type { Kind } from './rows.ts';

/**
 * Who sees it, as Deft's own rules have it. Every member sees every project and its tasks, a guest only the projects of their rooms and the tasks they have.
 * A page for the whole workspace is not shown to guests. A page or an event of one person is seen by that person alone. A person can let others into their own drive.
 */
export const seenBy = {
  project: (workspace: string) => `Everyone in ${workspace}, and guests of the project`, task: (workspace: string, who: string | null) => (who ? `Everyone in ${workspace}, guests of the project, and ${who}` : seenBy.project(workspace)),
  team: (workspace: string) => `Everyone in ${workspace}, but no guests`, me: 'Only you', drive: 'You, and people you share your drive with',
};

const STATUS: Record<string, string> = { backlog: 'Backlog', todo: 'To do', in_progress: 'In progress', in_review: 'In review', done: 'Done', cancelled: 'Cancelled' };
export const statusOf = (said: unknown): string => STATUS[String(said)] ?? String(said ?? '');
/** SQL that is true for a thing that is not done. Only a task has a status. */
export const open = (status: string) => `coalesce(${status}, '') NOT IN ('${STATUS.done}', '${STATUS.cancelled}')`;

/** Where Deft opens it. Made here from its id, never taken from an answer. */
export function linkIn(config: Pick<Config, 'deft'>, kind: Kind, ref: string): string {
  const id = encodeURIComponent(ref);
  return new URL({ task: `/tasks?task=${id}`, page: `/knowledge?slug=${id}`, file: `/f/${id}`, event: `/calendar?event=${id}` }[kind], config.deft.url).href;
}

/** What goes to Deft always ends with the way back to the mail. The page has put it there, and where it is missing it is added. */
export const withBack = (text: string, back: string): string => (text.includes(back) ? text.trim() : `${text.trim()}\n\nMail: ${back}`.trim());

/**
 * The text of a task, so that it reads in Deft exactly as it was shown. Deft takes a text with tags in it for rich text, and a mail can hold any tag:
 * so every sign goes as itself. Only our own way back to the thread is a link that can be pressed.
 */
export function asRichText(text: string, own: string): string {
  const safe = (part: string) => part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), link = safe(own);
  return text.trim().split(/\n[^\S\n]*(?:\n[^\S\n]*)+/).map((one) => `<p>${safe(one).replace(/\n/g, '<br>').split(link).join(`<a href="${link}">${link}</a>`)}</p>`).join('');
}

/** A place for our own link while the rest is made harmless. Mail does not have this sign, and where it has, it goes. */
const OWN = '\uE000';
/** An address of a page or of a person. Deft makes a link of it wherever it stands in a text, but not in a piece of code. It ends before `[[`, so that no name of something in Deft stands in it. */
const ADDRESS = /((?:https?:\/\/|www\.)(?:(?!\[\[)\S)+|[^\s@<>()[]+@[^\s@[]+\.[^\s@[]+)/i;
/** The text of a page. Deft reads it as Markdown, so every sign that means something there is written as the plain sign. Only our own way back is a link. */
export function asPlainMarkdown(text: string, own: string): string {
  const code = (one: string) => { const fence = '`'.repeat(Math.max(0, ...[...one.matchAll(/`+/g)].map(([run]) => run.length)) + 1), gap = /^`|`$/.test(one) ? ' ' : ''; return `${fence}${gap}${one}${gap}${fence}`; };
  const words = (part: string) => part.replace(/[\\`*_[\]~|]/g, '\\$&').replace(/&(?=#?\w+;)/g, '&amp;').replace(/</g, '&lt;');
  const line = (one: string) => {
    const rest = one.trimStart(), first = words((rest.split(ADDRESS)[0] ?? '')).replace(/^(\d{1,9})(?=[.)])/, '$1\\').replace(/^[-+>=:#]/, '\\$&');
    // Room at the beginning of a line would make it a piece of code.
    return '\u00a0'.repeat(Math.min(one.length - rest.length, 40)) + rest.split(ADDRESS).map((part, i) => (i === 0 ? first : i % 2 ? code(part) : words(part))).join('');
  };
  return text.replaceAll(OWN, '').split(own).join(OWN).replace(/\r\n?/g, '\n').trim().split(/\n(?:[^\S\n]*\n)+/)
    .map((block) => block.split('\n').map(line).join('\\\n')).join('\n\n').split(OWN).join(`<${own}>`);
}
/** A title is shown as it is. Only a name of something in Deft is taken for that thing. */
export const plainTitle = (title: string): string => title.replace(/\[\[(?=deft:)/gi, '[ [');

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
