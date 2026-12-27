import type { Group, Outgoing, ThreadRow } from '../../../shared/types.ts';
import type { Mail } from '../data/mail.ts';
import type { Writing } from '../data/drafts.ts';
import type { Query } from '../data/rows.ts';
import type { Place, State } from './store.ts';

export type Item =
  | { kind: 'head'; id: string; group: Group; count: number; unread: number } | { kind: 'thread'; id: string; row: ThreadRow; /** The words a search found, marked. */ found?: string } | { kind: 'draft'; id: string; draft: Writing } | { kind: 'out'; id: string; out: Outgoing }
  | { kind: 'none'; id: string; /** There is some, and it is not on this device. */ away?: true; /** What stands below it lies somewhere else. */ below?: true } | { kind: 'more'; id: string; q: Query; rows: number; /** How more is read, when it is not a list of the server. */ run?: () => void };
export const GROUPS: { id: Group; name: string }[] = [{ id: 'needs', name: 'Needs you' }, { id: 'waiting', name: 'Waiting on others' }, { id: 'rest', name: 'Everything else' }];
/** Those that are there for a team alone, and always over all mailboxes. */
export const forTeam = (where: Place) => where === 'mine' || where === 'nobody';
export const WHERE: { id: Place; name: string }[] = [
  { id: 'inbox', name: 'Inbox' }, { id: 'mine', name: 'Given to me' }, { id: 'nobody', name: 'Nobody has it' }, { id: 'starred', name: 'Starred' }, { id: 'snoozed', name: 'Snoozed' }, { id: 'waiting', name: 'Waiting' }, { id: 'drafts', name: 'Drafts' }, { id: 'scheduled', name: 'Scheduled' }, { id: 'sent', name: 'Sent' }, { id: 'archive', name: 'Archive' }, { id: 'all', name: 'All mail' }, { id: 'spam', name: 'Spam' }, { id: 'bin', name: 'Bin' },
];
export const placeOf = (where: Place) => WHERE.find((one) => one.id === where)!;

type View = Pick<State, 'where' | 'box' | 'label'>;
/** The lists of the server that make up what is on the screen. */
export function queries({ where, box, label }: View): Query[] {
  if (where === 'drafts' || where === 'scheduled') return [];
  const q: Query = { where, ...(box ? { mailbox: box } : {}), ...(label ? { label } : {}) };
  return where === 'inbox' ? GROUPS.map(({ id }) => ({ ...q, group: id })) : where === 'mine' ? [q, { where: 'mine-elsewhere' }] : [q];
}
/** Sent mail that has arrived is not here. What needs the person comes first. */
const ORDER: Record<Outgoing['state'], number> = { 'on-hold': 0, unsure: 0, partly: 0, refused: 0, queued: 1, held: 1, sending: 1, scheduled: 2, accepted: 9 };
export const outgoing = (mail: Mail, box: string | null) => [...mail.outgoing.values()].filter((one) => one.state !== 'accepted' && (!box || one.mailbox === box)).sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.goesAt - b.goesAt);

/** What is written, and what of it was sent already but still waits on this device. */
export const draftsOf = (mail: Mail, box: string | null) => mail.drafts.list().filter((one) => !mail.sending(one.id) && (!box || one.body.mailbox === box)).sort((a, b) => Number(asksToSend(b)) - Number(asksToSend(a)));
/** An agent asks the person to send it. Those stand on top, and are counted by themselves. */
export const asksToSend = (one: Writing) => Boolean(one.draft?.askedToSend);
export const waitingOf = (mail: Mail, box: string | null) => mail.drafts.list().filter((one) => mail.sending(one.id) && (!box || one.body.mailbox === box));

/** Room for rows that are not read yet. Not for all of them: a list of 100,000 would have a scroll bar that says nothing. */
const AHEAD = 200;
export function itemsOf(mail: Mail, view: View, collapsed: State['collapsed']): Item[] {
  const written = (draft: Writing): Item => ({ kind: 'draft', id: draft.id, draft });
  if (view.where === 'drafts') return draftsOf(mail, view.box).map(written);
  if (view.where === 'scheduled') return [...waitingOf(mail, view.box).map(written), ...outgoing(mail, view.box).map((out): Item => ({ kind: 'out', id: out.id, out }))];
  const items: Item[] = [];
  let all = 0;
  for (const q of queries(view)) {
    const rows = mail.book.rows(q), { count, unread } = mail.book.total(q), list = mail.book.list(q), { group } = q;
    all += count;
    // The numbers of all groups come with the first one that is read. While the mail of this one is still on its way nobody says that there is none, and nothing stands below that would move, and be pressed by mistake, when it comes.
    const waits = group && count && !rows.length && !list.read;
    if (waits && !collapsed[group] && mail.line.up) break;
    // An empty group is not worth its room, but for the first one: that nothing needs the person is good to know.
    if (group && group !== 'needs' && !count && !rows.length) continue;
    // What one has and has put away stands below what lies in the inbox, and comes after it.
    if (q.where === 'mine-elsewhere') { if (!mail.book.list({ where: 'mine' }).read && mail.line.up) break; if (rows.length) items.push({ kind: 'none', id: 'none-below', below: true }); }
    if (group) { items.push({ kind: 'head', id: `head-${group}`, group, count, unread }); if (collapsed[group]) continue; }
    for (const row of rows) items.push({ kind: 'thread', id: row.id, row });
    if (list.cursor) items.push({ kind: 'more', id: `more-${group ?? ''}`, q, rows: Math.max(1, Math.min(AHEAD, count - rows.length)) });
    // Without a line it does not come, and nobody waits for it.
    else if (group && !rows.length) items.push({ kind: 'none', id: `none-${group}`, ...(waits ? { away: true } : {}) });
  }
  return all || items.some((one) => one.kind === 'thread') ? items : [];
}
export const isRead = (mail: Mail, view: View) => queries(view).every((q) => mail.book.list(q).read);
export const threadIds = (items: Item[]) => items.flatMap((one) => (one.kind === 'thread' ? [one.id] : []));

let last: { key: string; items: Item[] } | null = null;
/** The list on the screen, worked out once for each change. */
export function onScreen(mail: Mail, s: State): Item[] {
  const key = [mail.rev, s.where, s.box, s.label, JSON.stringify(s.collapsed)].join('|');
  if (last?.key !== key) last = { key, items: itemsOf(mail, s, s.collapsed) };
  return last.items;
}
