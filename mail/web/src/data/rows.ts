/** What a press does to a row before the server has answered, and which lists a row stands in. No state here. */
import type { z } from 'zod';
import type { Action, Group, Label, Place, ThreadRow, Where } from '../../../shared/types.ts';

type Whole = z.input<typeof Action>;
type Strip<T> = T extends unknown ? Omit<T, 'id' | 'threads'> : never;
/** The part of an action that says what to do. */
export type Do = Strip<Whole>;
/** A thread as the person saw it: the version the server is told, and the newest mail that was there. */
export type Seen = { id: string; seen: number; at: number };
export type Query = { where: Where; mailbox?: string; label?: string; group?: Group };

/** Whoever is done with a thread that came back because nobody has answered is done with that too, and with what an agent asks about a draft in it. `until`: not yet, it comes once more. */
const seen = ({ waits, asks: _, ...row }: ThreadRow, until?: number): ThreadRow => (!waits?.back ? { ...row, ...(waits ? { waits } : {}) } : until === undefined ? row : { ...row, waits: { ...waits, until, back: null } });
const unasked = ({ asks: _, ...row }: ThreadRow): ThreadRow => row;
const over = ({ waits: _, ...row }: ThreadRow): ThreadRow => row;
const heard = ({ muted: _, ...row }: ThreadRow): ThreadRow => row;
const withSent = (row: ThreadRow, place: Place): Place[] => (row.places.includes('sent') ? [place, 'sent'] : [place]);

/** The row as it will look. Mail that came after the press stays where it is, so a move then changes nothing here. */
export function pressed(row: ThreadRow, one: Do, sawAt: number, labels: ReadonlyMap<string, Label>): ThreadRow {
  const newer = row.at > sawAt;
  switch (one.do) {
    case 'move': return newer ? row : { ...(one.to === 'inbox' ? heard(row) : one.to === 'archive' ? seen(row) : unasked(over(row))), places: one.to === 'bin' ? ['bin'] : withSent(row, one.to), snoozedUntil: null };
    case 'remind': return one.at === null ? over(row) : { ...row, waits: { since: row.waits?.since ?? sawAt, until: one.at, back: null, automatic: false } };
    case 'snooze': return newer ? row : { ...seen(heard(row), one.until), places: withSent(row, 'snoozed'), snoozedUntil: one.until };
    case 'read': return !one.read || !newer ? { ...row, unread: !one.read } : row;
    case 'star': return { ...row, starred: one.star };
    case 'group': return { ...(one.group === 'needs' ? row : unasked(row)), group: one.group, why: one.group === 'rest' ? null : one.group === row.group ? row.why : one.group === 'needs' ? 'You moved it here' : 'You are waiting for an answer' };
    case 'own': return { ...(one.person === null ? row : heard(row)), owner: one.person };
    // New mail in it goes along too: it is what skips the inbox from now on.
    case 'mute': return one.on ? { ...seen(row), muted: true, places: [...new Set(row.places.map((place) => (place === 'inbox' || place === 'snoozed' ? 'archive' : place)))], snoozedUntil: null } : heard(row);
    case 'label': {
      if (labels.get(one.label)?.kind !== 'folder') return { ...row, labels: one.on ? [...row.labels.filter((id) => id !== one.label), one.label] : row.labels.filter((id) => id !== one.label) };
      if (newer) return row;
      // A thread is in one folder at a time, and not in the inbox with it.
      const others = row.labels.filter((id) => labels.get(id)?.kind !== 'folder');
      return { ...(one.on ? seen(row) : heard(row)), labels: one.on ? [...others, one.label] : others, places: withSent(row, one.on ? 'archive' : 'inbox'), snoozedUntil: null };
    }
  }
}

const HIDDEN = new Set<Place>(['spam', 'bin']);
/** Who looks, and which mailboxes are shared: only there a thread is somebody's or nobody's. */
export type Whose = { me: string; shared: ReadonlySet<string> };
export function belongs(row: ThreadRow, q: Query, { me, shared }: Whose): boolean {
  if (q.mailbox && row.mailbox !== q.mailbox) return false;
  if (q.label && !row.labels.includes(q.label)) return false;
  if (q.group && row.group !== q.group) return false;
  switch (q.where) {
    case 'starred': return row.starred && row.places.some((one) => !HIDDEN.has(one));
    case 'all': return row.places.some((one) => !HIDDEN.has(one));
    case 'drafts': return row.draft !== null;
    case 'scheduled': return row.sending === 'scheduled';
    case 'waiting': return row.waits?.back === null;
    case 'mine': case 'nobody': return shared.has(row.mailbox) && row.owner === (q.where === 'mine' ? me : null) && row.places.includes('inbox');
    case 'mine-elsewhere': return shared.has(row.mailbox) && row.owner === me && !row.places.includes('inbox') && row.places.some((one) => !HIDDEN.has(one));
    default: return row.places.includes(q.where);
  }
}
export const keyOf = (q: Query) => [q.where, q.mailbox ?? '', q.label ?? '', q.group ?? ''].join('|');
/** Where a row stands in a list. What came back because nobody has answered stands in the inbox at the time it came, what an agent asks about at the time it asked, and both in every other list at that of its last mail. What one has and what nobody has are parts of the inbox. */
export const standsAt = (row: ThreadRow, { where }: Pick<Query, 'where'>): number => (/^(inbox|mine|nobody)$/.test(where) ? Math.max(row.at, row.waits?.back ?? 0, row.asks?.at ?? 0) : row.at);
/** Newest first. The id settles a tie, so that two rows never swap places. */
export const newest = (q: Pick<Query, 'where'>) => (a: ThreadRow, b: ThreadRow): number => standsAt(b, q) - standsAt(a, q) || (a.id < b.id ? 1 : -1);

/** What an undo puts back: only what an action can change. */
export type Before = Pick<ThreadRow, 'places' | 'group' | 'why' | 'unread' | 'starred' | 'labels' | 'owner' | 'snoozedUntil'> & { muted: true | undefined; waits: ThreadRow['waits'] | undefined; asks: ThreadRow['asks'] | undefined };
export const before = ({ places, group, why, unread, starred, labels, owner, snoozedUntil, muted, waits, asks }: ThreadRow): Before => ({ places, group, why, unread, starred, labels, owner, snoozedUntil, muted, waits, asks });
