/** What came out of mail, as it is kept: the tables `links`, `link_state` and `link_seen`, who is told of what, and how the page gets it. */
import type { DeftLink } from '../../shared/types.ts';
import type { Person } from '../auth/access.ts';
import type { Deps } from '../http.ts';
import { mailboxOf } from '../store/names.ts';
import { tellPages } from '../sync/changes.ts';
import { linkIn, seenBy } from './words.ts';

export const migrations = [`
CREATE TABLE link_state (
  link TEXT PRIMARY KEY REFERENCES links ON DELETE CASCADE,
  -- Only its maker can open it in Deft. So nobody else is told of it here either.
  private INTEGER NOT NULL CHECK (private IN (0, 1)),
  -- What was asked for, so that it is found again when the answer was lost.
  asked TEXT NOT NULL,
  -- When Deft was last asked how it stands, and whether it was gone.
  checked_at INTEGER, gone INTEGER NOT NULL DEFAULT 0 CHECK (gone IN (0, 1))
) STRICT;
-- Which drive in Deft is the person's own. Deft lists a colleague's drive that was shared with them in the same words.
CREATE TABLE deft_drives (person TEXT PRIMARY KEY REFERENCES people ON DELETE CASCADE, drive TEXT NOT NULL) STRICT;
-- The projects a person can choose from, as Deft last listed them.
CREATE TABLE deft_projects (person TEXT PRIMARY KEY REFERENCES people ON DELETE CASCADE, projects TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
`, `
-- For a file: the message and the file in it that it came from.
ALTER TABLE link_state ADD from_message TEXT;
ALTER TABLE link_state ADD from_file TEXT;
-- What was asked for is written down in another form now. A page that still waits asks with the same key, and Deft knows what it made for it.
DELETE FROM links WHERE state = 'asked';
CREATE INDEX links_by_key ON links (key);
-- Deft shows a guest only some people. These are they, as Deft last listed them.
CREATE TABLE deft_shown (person TEXT PRIMARY KEY REFERENCES people ON DELETE CASCADE, people TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
`, `
-- What Deft said to each reader about a thing that somebody else made. \`links\` has what it said to the maker. Nobody is shown the words that another one got.
-- Whose words are kept so far, nobody can say. So everybody is asked anew, the rows of threads are brought up to date, and pages read their lists again.
DELETE FROM link_seen;
DELETE FROM events;
DELETE FROM meta WHERE key = 'closed well';
ALTER TABLE link_seen ADD title TEXT;
ALTER TABLE link_seen ADD status TEXT;
ALTER TABLE link_seen ADD who TEXT;
ALTER TABLE link_seen ADD due INTEGER;
ALTER TABLE link_seen ADD seen_by TEXT;
-- What came out of the mail of one mailbox, by its threads.
CREATE INDEX links_of ON links (mailbox, thread);
-- Presses that were taken along by one for the same file that was still open. They have the same answer for good.
CREATE TABLE link_presses (key TEXT PRIMARY KEY, link TEXT NOT NULL REFERENCES links ON DELETE CASCADE) WITHOUT ROWID, STRICT;
CREATE INDEX link_presses_of ON link_presses (link);
`];

export type Kind = DeftLink['kind'];
/** What is remembered of a wish, to find the thing again and to ask for the same once more. No text of a mail: only a mark of it. */
export type Asked = {
  /** A mark of everything the person wanted, and of what they wanted first with this press. */
  wish: string; first: string;
  /** The key Deft gets with it. */
  key: string;
  /** When Deft was asked to make it and no clear answer is known. Null: it is certain that nothing was made. */
  sent: number | null;
  project?: string; slug?: string; upload?: string;
};
export type LinkRow = {
  id: string; mailbox: string; thread: string; person: string; key: string; state: 'asked' | 'made'; kind: Kind; ref: string | null; title: string; url: string | null; status: string | null; seen_by: string;
  who: string | null; due: number | null; at: number; /** The Deft id of its maker. */ maker: string; private: number; asked: string; checked_at: number | null; gone: number; from_message: string | null; from_file: string | null;
  /** For somebody else than its maker: whether Deft has shown it to them, and when it was asked. Null: nobody has asked yet. */
  may: number | null; seen_at: number | null;
};
/** What Deft says of a thing, and it can say something else to each person. */
type Words = Pick<LinkRow, 'title' | 'status' | 'who' | 'due' | 'seen_by'>;

/**
 * `where` is SQL over `links l`, `link_state x`, `people p` and, for the person who looks, `link_seen s`. It is written here in the server.
 * The words are those that Deft gave to this person. Where it gave them none there are none, and whether it is gone only its maker is told.
 */
export const linksFor = ({ store }: Pick<Deps, 'store'>, me: string, where: string, ...values: unknown[]): LinkRow[] =>
  (store.db.prepare(`SELECT l.*, p.person AS maker, x.private, x.asked, x.checked_at, x.gone, x.from_message, x.from_file, s.may, s.at AS seen_at, json_object('title', s.title, 'status', s.status, 'who', s.who, 'due', s.due, 'seen_by', s.seen_by) AS said
    FROM links l JOIN link_state x ON x.link = l.id JOIN people p ON p.id = l.person LEFT JOIN link_seen s ON s.link = l.id AND s.person = ? WHERE ${where}`).all(me, ...values) as (LinkRow & { said: string })[])
    .map(({ said, ...row }) => { if (!me || row.person === me) return row; const words = JSON.parse(said) as Words; return { ...row, ...words, title: words.title ?? '', seen_by: row.kind === 'task' ? words.seen_by ?? '' : row.seen_by, gone: 0 }; });
/** The things as their makers know them, for the server itself. */
export const linksWhere = (deps: Pick<Deps, 'store'>, where: string, ...values: unknown[]): LinkRow[] => linksFor(deps, '', where, ...values);
/** What a press stands for: the thing it asked for, or the one it was taken along by. */
export const pressed = (deps: Pick<Deps, 'store'>, key: string): LinkRow | undefined => linksWhere(deps, 'l.key = ? OR l.id = (SELECT link FROM link_presses WHERE key = ?)', key, key)[0];
/** What this person may be told of: what they made, and what Deft has shown them of what others made. */
export const isFor = (row: LinkRow, me: string): boolean => row.state === 'made' && (row.person === me || (row.private === 0 && row.may === 1));
/** What this person sees of it now, to compare it. Null: nothing. */
export const seesOf = (row: LinkRow | undefined, me: string): string | null => (row && isFor(row, me) && !row.gone ? JSON.stringify([row.title, row.status, row.who, row.due]) : null);

export const linkOf = (row: LinkRow, me: string): DeftLink => ({
  id: row.id, kind: row.kind, ref: row.ref!, title: row.title, url: row.url!, status: row.status, seenBy: row.seen_by, who: row.who, due: row.due, thread: row.thread, by: row.maker, at: row.at,
  gone: row.gone === 1, from: row.from_message && row.from_file ? { message: row.from_message, file: row.from_file } : null, key: row.person === me ? row.key : null,
});

/** How a thing stands in Deft. What is left out stays as it is. */
export type Stands = { ref: string; title?: string; status?: string | null; who?: string | null; due?: number | null };
/** Writes down what Deft said to the maker, and tells their pages when something is new. Everybody else hears of a new thing only that there is something to look at: what they may see of it, Deft says to each of them. */
export function settle(deps: Pick<Deps, 'store' | 'events' | 'config'>, id: string, now: Stands | 'gone'): LinkRow | null {
  const { db, now: clock } = deps.store, [before] = linksWhere(deps, 'l.id = ?', id);
  // Its mailbox was removed while Deft was asked.
  if (!before) return null;
  db.prepare('UPDATE link_state SET checked_at = ?, gone = ? WHERE link = ?').run(clock(), Number(now === 'gone'), id);
  if (now !== 'gone') {
    const { title, status, who, due, seen_by } = wordsOf(deps, before, now);
    db.prepare("UPDATE links SET state = 'made', ref = ?, url = ?, title = ?, status = ?, who = ?, due = ?, seen_by = ? WHERE id = ?").run(now.ref, linkIn(deps.config, before.kind, now.ref), title, status, who, due, seen_by, id);
  }
  const row = linksWhere(deps, 'l.id = ?', id)[0]!, fresh = before.state === 'asked' && row.state === 'made';
  if (fresh) recount(deps, row.thread);
  if (row.state === 'made' && (fresh || JSON.stringify(linkOf(row, '')) !== JSON.stringify(linkOf(before, '')))) deps.events.say({ is: 'link', link: linkOf(row, row.person) }, { mailbox: row.mailbox, person: row.person });
  if (fresh && !row.private) lookAt(deps, row);
  return row;
}
/** The words of an answer. What it leaves out stays as it is. */
export const wordsOf = (deps: Pick<Deps, 'store'>, row: LinkRow, now: Stands): Words => {
  const who = now.who === undefined ? row.who : now.who;
  // Whoever has a task sees it, so the words name them.
  return { title: now.title ?? row.title, status: now.status === undefined ? row.status : now.status, who, due: now.due === undefined ? row.due : now.due, seen_by: row.kind === 'task' ? seenBy.task(workspaceOf(deps, row.person), who) : row.seen_by };
};
/** Tells everybody who reads the mailbox, or one of them, that something in Deft is to be asked for again. It has no word of what that is. */
export function lookAt(deps: Pick<Deps, 'store' | 'events'>, row: Pick<LinkRow, 'mailbox' | 'thread'>, person?: string): void {
  if (person || deps.store.mailbox(row.mailbox)?.shared) deps.events.say({ is: 'look-again', thread: row.thread }, { mailbox: row.mailbox, ...(person ? { person } : {}) });
}
/** The row of a thread has a number for each person. */
export function recount(deps: Pick<Deps, 'store' | 'events'>, thread: string): void {
  const mailbox = mailboxOf(thread), file = deps.store.mail(mailbox);
  if (file.hasThread(thread)) tellPages(deps, mailbox, file.refresh([thread]));
}
const workspaceOf = ({ store }: Pick<Deps, 'store'>, person: string) => store.db.prepare('SELECT workspace_name FROM people WHERE id = ?').pluck().get(person) as string;
export const workspaceName = (deps: Pick<Deps, 'store'>, person: Person) => workspaceOf(deps, person.id);
