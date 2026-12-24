/** What came out of mail, as it is kept: the tables `links` and `link_state`, and how the page gets them. */
import type { DeftLink } from '../../shared/types.ts';
import type { Person } from '../auth/access.ts';
import type { Deps } from '../http.ts';
import { tellPages } from '../sync/changes.ts';
import { linkIn } from './words.ts';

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
`];

export type Kind = DeftLink['kind'];
export type LinkRow = {
  id: string; mailbox: string; thread: string; person: string; key: string; state: 'asked' | 'made'; kind: Kind; ref: string | null; title: string; url: string | null; status: string | null; seen_by: string;
  who: string | null; due: number | null; at: number; /** The Deft id of its maker. */ maker: string; private: number; asked: string; checked_at: number | null; gone: number;
};
/** Shown in place of a state. The page knows these words too (web/src/deft/links.tsx). */
export const GONE = 'Gone from Deft';

/** `where` is SQL over `links l`, `link_state x` and `people p`, written here in the server. */
export const linksWhere = ({ store }: Pick<Deps, 'store'>, where: string, ...values: unknown[]): LinkRow[] =>
  store.db.prepare(`SELECT l.*, p.person AS maker, x.private, x.asked, x.checked_at, x.gone FROM links l JOIN link_state x ON x.link = l.id JOIN people p ON p.id = l.person WHERE ${where}`).all(...values) as LinkRow[];
/** What this person may know of. */
export const SHOWN = "l.state = 'made' AND (x.private = 0 OR l.person = ?)";

export const linkOf = (row: LinkRow): DeftLink => ({
  id: row.id, kind: row.kind, ref: row.ref!, title: row.title, url: row.url!, status: row.gone ? GONE : row.status, seenBy: row.seen_by, who: row.who, due: row.due, thread: row.thread, by: row.maker, at: row.at,
});

/** How a thing stands in Deft. What is left out stays as it is. */
export type Stands = { ref: string; title?: string; status?: string | null; who?: string | null; due?: number | null };
/** Writes down what Deft said and tells the pages, but only when something is new. */
export function settle(deps: Pick<Deps, 'store' | 'events' | 'config'>, id: string, now: Stands | 'gone'): LinkRow | null {
  const { db, now: clock } = deps.store, [before] = linksWhere(deps, 'l.id = ?', id);
  // Its mailbox was removed while Deft was asked.
  if (!before) return null;
  db.prepare('UPDATE link_state SET checked_at = ?, gone = ? WHERE link = ?').run(clock(), Number(now === 'gone'), id);
  if (now !== 'gone') db.prepare("UPDATE links SET state = 'made', ref = ?, url = ?, title = ?, status = ?, who = ?, due = ? WHERE id = ?").run(now.ref, linkIn(deps.config, before.kind, now.ref), now.title ?? before.title, now.status === undefined ? before.status : now.status, now.who === undefined ? before.who : now.who, now.due === undefined ? before.due : now.due, id);
  const row = linksWhere(deps, 'l.id = ?', id)[0]!, file = deps.store.mail(row.mailbox);
  // The row of the thread counts what was made.
  if (before.state === 'asked' && row.state === 'made' && file.hasThread(row.thread)) tellPages(deps, row.mailbox, file.refresh([row.thread]));
  if (row.state === 'made' && (before.state === 'asked' || JSON.stringify(linkOf(row)) !== JSON.stringify(linkOf(before)))) deps.events.say({ is: 'link', link: linkOf(row) }, { mailbox: row.mailbox, ...(row.private ? { person: row.person } : {}) });
  return row;
}
export const workspaceName = ({ store }: Pick<Deps, 'store'>, person: Person) => store.db.prepare('SELECT workspace_name FROM people WHERE id = ?').pluck().get(person.id) as string;
