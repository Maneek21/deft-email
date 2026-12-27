/** Lists over several mailboxes at once, and rows as one person sees them. */
import type { Group, ThreadRow, Where } from '../../shared/types.ts';
import type { Person } from '../auth/access.ts';
import type { Store } from './index.ts';
import { HAD, isBack, isHere, total, type StoredRow } from './mailbox.ts';
import { SOMEBODY } from './owners.ts';

const OWN: Partial<Record<Where, string>> = { drafts: 'drafts', waiting: 'waits', mine: 'with', 'mine-elsewhere': 'kept' };
/** The name of a list in the mailbox files. Drafts, what one waits for and what one has are each person's own. What nobody has is the inbox without what somebody has (`but`). */
export const listName = (where: Where, person: string) => (OWN[where] ? `${OWN[where]}:${person}` : where === 'nobody' ? 'inbox' : where);
/** The places that are there for shared mailboxes alone. */
export const isWhose = (where: Where): boolean => where === 'mine' || where === 'mine-elsewhere' || where === 'nobody';
export const butHad = (where: Where): { but?: string } => (where === 'nobody' ? { but: HAD } : {});
/** What lies over the inbox for one person alone: threads that came back because nobody has answered them, and those with a draft that an agent asks them to send. */
export const overInbox = (person: string) => `back:${person}`;
export const labelList = (label: string) => `label:${label}`;

export type Page = { rows: StoredRow[]; cursor: string | null; total: number; groups: Record<Group, { count: number; unread: number }> };
/** One page of a list over all these mailboxes, the newest first. `mailboxes` must come from `access.mailboxes(who)`. */
export function listPage(store: Store, asked: { mailboxes: string[]; list: string; /** A list that lies over the other one: a thread in both stands as it does in this one. */ over?: string; /** Without the threads in this list. */ but?: string; group?: Group; cursor?: string; limit: number }): Page {
  const after = asked.cursor ? readCursor(asked.cursor) : null;
  const groups = { needs: { count: 0, unread: 0 }, waiting: { count: 0, unread: 0 }, rest: { count: 0, unread: 0 } };
  /** `at`: where it stands in this list. */
  const rows: { row: StoredRow; at: number }[] = [], [kind, mine] = asked.list.split(':'), { but } = asked, less = but === undefined ? [] : [but];
  for (const mailbox of asked.mailboxes) {
    const file = store.mail(mailbox);
    // One more than asked shows whether there is a next page.
    const over = asked.over !== undefined && total(file.counts(asked.over)).count > 0 ? asked.over : undefined, query = { group: asked.group, after, limit: asked.limit + 1 };
    const add = (counts: ReturnType<typeof file.counts>, sign = 1) => { for (const [group, one] of Object.entries(counts) as [Group, { count: number; unread: number }][]) { groups[group].count += sign * one.count; groups[group].unread += sign * one.unread; } };
    /** What came back for one person stands at that time in their inbox, and in the list of what they have there. */
    const cameBack = (person: string) => (row: StoredRow) => ({ row, at: Math.max(row.at, row.waits?.[person]?.back ?? 0, row.asks?.[person]?.at ?? 0) });
    rows.push(...file.list({ ...query, list: asked.list, not: [...(over ? [over] : []), ...less] }).map(kind === 'with' ? cameBack(mine!) : (row) => ({ row, at: row.at })));
    add(file.counts(asked.list));
    if (but) add(file.counts(asked.list, but), -1);
    if (!over) continue;
    rows.push(...file.list({ ...query, list: over, not: less }).map(cameBack(over.slice(over.indexOf(':') + 1))));
    add(file.counts(over)); add(file.counts(asked.list, over), -1);
    // What stands in both lists and is left out was taken away twice.
    if (but) { add(file.counts(over, but), -1); add(file.counts(asked.list, over, but)); }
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

/** Deft shows a guest only some people. Null for everybody else: they see the whole workspace. */
export function shownTo({ store }: { store: Store }, person: Pick<Person, 'id' | 'role'>): Set<string> | null {
  if (person.role !== 'guest') return null;
  const kept = store.db.prepare('SELECT people FROM deft_shown WHERE person = ?').pluck().get(person.id) as string | undefined, me = store.db.prepare('SELECT person FROM people WHERE id = ?').pluck().get(person.id) as string;
  return new Set([me, ...(kept ? JSON.parse(kept) as string[] : [])]);
}
/** A colleague by the id Deft has for them, as this person is told of them. */
export const calledTo = (shown: Set<string> | null | undefined, who: string): string => (!shown || shown.has(who) ? who : SOMEBODY);
/** `shown`: for a guest, the colleagues whom Deft shows them. */
export type Team = Set<string> & { shown?: Set<string> | null };
/** The addresses of everybody in the workspace, small. A guest is told of nobody but themselves: Deft shows them only some people, and this server cannot tell which. */
export const teamOf = (store: Store, person: Pick<Person, 'id' | 'deft' | 'workspace' | 'role' | 'email'>): Team =>
  Object.assign(new Set(person.role === 'guest' ? [person.email.toLowerCase()].filter(Boolean) : (store.db.prepare("SELECT lower(email) AS email FROM people WHERE deft = ? AND workspace = ? AND listed_at IS NOT NULL AND email <> ''").all(person.deft, person.workspace) as { email: string }[]).map((row) => row.email)), { shown: shownTo({ store }, person) });

/** A row for one person: with their own draft and nobody else's, with the things and notes that are for them, with the answer that they alone wait for, and with what their own agents ask them. Who has it is told to a guest only when Deft shows them who that is. */
export function rowFor(row: StoredRow, person: string, team: Team): ThreadRow {
  const { drafts, people, links, notes, waits, asks, ...rest } = row, mine = waits?.[person], back = isBack(mine, row.places), asked = isHere(row.places) ? asks?.[person] : undefined;
  return { ...rest, owner: row.owner && calledTo(team.shown, row.owner), ...(mine && (back || mine.back === null) ? { waits: mine } : {}), ...(asked ? { asks: asked } : {}), ...(back || asked ? { group: 'needs' as const, why: null, due: null, places: row.places.includes('inbox') ? row.places : ['inbox' as const, ...row.places] } : {}), links: links[person] ?? 0, notes: (notes[''] ?? 0) + (notes[person] ?? 0), draft: drafts.find((draft) => draft.person === person)?.id ?? null, people: people.map((one) => ({ ...one, team: team.has(one.email.toLowerCase()) })) };
}
