import type { Draft, Group, Thread } from './types';
import type { State, Where } from './store';
import { person } from '../data/people';
import { parse, matches, type Query } from './search';

export type Item = { kind: 'head'; group: Group; count: number; unread: number } | { kind: 'thread'; id: string } | { kind: 'draft'; id: string } | { kind: 'none'; group: Group };
export const GROUPS: { id: Group; name: string; none: string }[] = [
  { id: 'needs', name: 'Needs you', none: 'Nothing needs you right now.' },
  { id: 'waiting', name: 'Waiting on others', none: 'You are not waiting for anyone.' },
  { id: 'rest', name: 'Everything else', none: 'Nothing here.' },
];
export const WHERE: { id: Where; name: string; empty: string }[] = [
  { id: 'inbox', name: 'Inbox', empty: '' },
  { id: 'snoozed', name: 'Snoozed', empty: 'Mail you snooze waits here and comes back to the inbox on its day.' },
  { id: 'drafts', name: 'Drafts', empty: 'No drafts. What you write is saved here until you send it.' },
  { id: 'scheduled', name: 'Scheduled', empty: 'Nothing is waiting to be sent.' },
  { id: 'sent', name: 'Sent', empty: 'Nothing sent yet.' },
  { id: 'archive', name: 'Archive', empty: 'Archived mail is kept here.' },
  { id: 'spam', name: 'Spam', empty: 'No spam.' },
  { id: 'bin', name: 'Bin', empty: 'The bin is empty.' },
];
export const lastAt = (thread: Thread) => thread.msgs[thread.msgs.length - 1].at;
const newest = (a: Thread, b: Thread) => lastAt(b) - lastAt(a);
export const isScheduled = (thread: Thread) => thread.msgs.some((one) => one.delivery?.state === 'scheduled');
const mine = (thread: Thread) => thread.place !== 'bin' && thread.place !== 'spam' && !isScheduled(thread) && thread.msgs.some((one) => person(one.from).team);

export function inPlace(thread: Thread, where: Where): boolean {
  if (where === 'sent') return mine(thread);
  if (where === 'scheduled') return isScheduled(thread);
  if (where === 'drafts') return false;
  return thread.place === where && !isScheduled(thread);
}

type Args = Pick<State, 'threads' | 'where' | 'box' | 'collapsed' | 'drafts'> & { search: string };
let last: { args: Args; items: Item[] } | null = null;
/** What the list shows, in order. Worked out again only when something it depends on has changed. */
export function itemsOf(s: Pick<State, 'threads' | 'where' | 'box' | 'collapsed' | 'drafts' | 'search'>): Item[] {
  const args: Args = { threads: s.threads, where: s.where, box: s.box, collapsed: s.collapsed, drafts: s.drafts, search: s.search?.trim() ?? '' };
  if (last && (Object.keys(args) as (keyof Args)[]).every((key) => last!.args[key] === args[key])) return last.items;
  const items = work(args);
  last = { args, items };
  return items;
}
function work({ threads, where, box, collapsed, drafts, search }: Args): Item[] {
  const all = Object.values(threads);
  if (search) {
    const query: Query = parse(search);
    return all.filter((one) => matches(one, query)).sort(newest).map((one) => ({ kind: 'thread', id: one.id }));
  }
  const here = (one: { box: string }) => box === 'all' || one.box === box;
  if (where === 'drafts') return Object.values(drafts).filter((one: Draft) => here(one)).sort((a, b) => b.savedAt - a.savedAt).map((one) => ({ kind: 'draft', id: one.id }));
  const list = all.filter((one) => here(one) && inPlace(one, where)).sort(newest);
  if (where !== 'inbox') return list.map((one) => ({ kind: 'thread', id: one.id }));
  if (!list.length) return [];
  const items: Item[] = [];
  for (const { id: group } of GROUPS) {
    const rows = list.filter((one) => one.group === group);
    items.push({ kind: 'head', group, count: rows.length, unread: rows.filter((one) => one.unread).length });
    if (collapsed[group]) continue;
    if (rows.length) for (const one of rows) items.push({ kind: 'thread', id: one.id });
    else items.push({ kind: 'none', group });
  }
  return items;
}
export const rowIds = (items: Item[]) => items.filter((one): one is { kind: 'thread'; id: string } => one.kind === 'thread').map((one) => one.id);
