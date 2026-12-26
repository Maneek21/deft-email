/** Lists over several mailboxes at once, and rows as one person sees them. */
import type { Group, ThreadRow, Where } from '../../shared/types.ts';
import type { Person } from '../auth/access.ts';
import type { Store } from './index.ts';
import { isBack, isHere, total, type StoredRow } from './mailbox.ts';

/** The name of a list in the mailbox files. Drafts are each person's own. */
export const listName = (where: Where, person: string) => (where === 'drafts' ? `drafts:${person}` : where === 'waiting' ? `waits:${person}` : where);
/** What lies over the inbox for one person alone: threads that came back because nobody has answered them, and those with a draft that an agent asks them to send. */
export const overInbox = (person: string) => `back:${person}`;
export const labelList = (label: string) => `label:${label}`;

export type Page = { rows: StoredRow[]; cursor: string | null; total: number; groups: Record<Group, { count: number; unread: number }> };
/** One page of a list over all these mailboxes, the newest first. `mailboxes` must come from `access.mailboxes(who)`. */
export function listPage(store: Store, asked: { mailboxes: string[]; list: string; /** A list that lies over the other one: a thread in both stands as it does in this one. */ over?: string; group?: Group; cursor?: string; limit: number }): Page {
  const after = asked.cursor ? readCursor(asked.cursor) : null;
  const groups = { needs: { count: 0, unread: 0 }, waiting: { count: 0, unread: 0 }, rest: { count: 0, unread: 0 } };
  /** `at`: where it stands in this list. */
  const rows: { row: StoredRow; at: number }[] = [];
  for (const mailbox of asked.mailboxes) {
    const file = store.mail(mailbox);
    // One more than asked shows whether there is a next page.
    const over = asked.over !== undefined && total(file.counts(asked.over)).count > 0 ? asked.over : undefined, query = { group: asked.group, after, limit: asked.limit + 1 };
    const add = (counts: ReturnType<typeof file.counts>, sign = 1) => { for (const [group, one] of Object.entries(counts) as [Group, { count: number; unread: number }][]) { groups[group].count += sign * one.count; groups[group].unread += sign * one.unread; } };
    rows.push(...file.list({ ...query, list: asked.list, ...(over ? { not: over } : {}) }).map((row) => ({ row, at: row.at })));
    add(file.counts(asked.list));
    if (!over) continue;
    const person = over.slice(over.indexOf(':') + 1);
    rows.push(...file.list({ ...query, list: over }).map((row) => ({ row, at: Math.max(row.at, row.waits?.[person]?.back ?? 0, row.asks?.[person]?.at ?? 0) })));
    add(file.counts(over)); add(file.counts(asked.list, over), -1);
  }
  rows.sort((a, b) => b.at - a.at || (a.row.id < b.row.id ? -1 : 1));
  const page = rows.slice(0, asked.limit), last = page.at(-1);
  return {
    rows: page.map((one) => one.row), cursor: rows.length > asked.limit && last ? Buffer.from(JSON.stringify([last.at, last.row.id])).toString('base64url') : null,
    total: asked.group ? groups[asked.group].count : groups.needs.count + groups.waiting.count + groups.rest.count, groups,
  };
}
/** A cursor that makes no sense begins at the top. */
function readCursor(cursor: string): { at: number; id: string } | null {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [unknown, unknown];
    return Number.isSafeInteger(at) && typeof id === 'string' ? { at: at as number, id } : null;
  } catch { return null; }
}

/** The addresses of everybody in the workspace, small. A guest is told of nobody but themselves: Deft shows them only some people, and this server cannot tell which. */
export const teamOf = (store: Store, person: Pick<Person, 'deft' | 'workspace' | 'role' | 'email'>): Set<string> =>
  new Set(person.role === 'guest' ? [person.email.toLowerCase()].filter(Boolean) : (store.db.prepare("SELECT lower(email) AS email FROM people WHERE deft = ? AND workspace = ? AND listed_at IS NOT NULL AND email <> ''").all(person.deft, person.workspace) as { email: string }[]).map((row) => row.email));

/** A row for one person: with their own draft and nobody else's, with the things and notes that are for them, with the answer that they alone wait for, and with what their own agents ask them. */
export function rowFor(row: StoredRow, person: string, team: Set<string>): ThreadRow {
  const { drafts, people, links, notes, waits, asks, ...rest } = row, mine = waits?.[person], back = isBack(mine, row.places), asked = isHere(row.places) ? asks?.[person] : undefined;
  return { ...rest, ...(mine && (back || mine.back === null) ? { waits: mine } : {}), ...(asked ? { asks: asked } : {}), ...(back || asked ? { group: 'needs' as const, why: null, due: null, places: row.places.includes('inbox') ? row.places : ['inbox' as const, ...row.places] } : {}), links: links[person] ?? 0, notes: (notes[''] ?? 0) + (notes[person] ?? 0), draft: drafts.find((draft) => draft.person === person)?.id ?? null, people: people.map((one) => ({ ...one, team: team.has(one.email.toLowerCase()) })) };
}
