/** What is done from a menu, a window or an open thread. The first list needs none of it, so it comes with them. The rest is in actions.ts. */
import type { Group, ThreadRow } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { change, markRead, placeIn, stillHere, targets, visible } from './actions.ts';
import { GROUPS } from './lists.ts';
import { named } from '../team/give.ts';
import { get, mail, maySort, toast } from './store.ts';
import { whatToDo } from './why.ts';
import { whenIn } from './time.ts';

/** The thread after the open one in the list, or the one before it. */
export function stepTo(by: number): string | undefined {
  const ids = visible(), { current } = get(), there = new Set(ids), all = current ? placeIn(ids, current) : ids, here = current ? all.indexOf(current) : -1;
  return here === -1 ? undefined : by > 0 ? all.slice(here + 1).find((id) => there.has(id)) : all.slice(0, here).findLast((id) => there.has(id));
}
export const hasStep = (by: number): boolean => stepTo(by) !== undefined;
export const hasUnread = (ids: string[]) => ids.some((id) => maySort(id) && mail.book.row(id)?.unread);
export const toggleUnread = (ids = targets()) => markRead(ids, hasUnread(ids));
export const snooze = (ids: string[], until: number) => change(ids, { do: 'snooze', until }, `Snoozed until ${whenIn(until)}.`, !stillHere('snooze'));
/** Says so when nobody has answered by then, or not any more. */
export const remind = (ids: string[], until: number | null) => change(ids, { do: 'remind', at: until }, until === null ? 'You are not reminded any more.' : `If nobody answers, you are reminded ${whenIn(until)}.`, until === null && get().where === 'waiting' && get().search === null);
export const regroup = (ids: string[], group: Group) => change(ids, { do: 'group', group }, `Moved to ${GROUPS.find((one) => one.id === group)!.name}.`);
/** Moves them into a folder. */
export function putLabel(ids: string[], label: string, stays = get().label === label) {
  const one = mail.book.labels.get(label);
  if (one) change(ids, { do: 'label', label, on: true }, `Moved to ${one.name}.`, !stays);
}
/** Puts a label on or takes it off. The window with the labels stays, for the next one. */
export function toggleLabel(ids: string[], label: string, on: boolean) {
  const one = mail.book.labels.get(label), done = one && mail.act(ids.filter((id) => maySort(id)), { do: 'label', label, on });
  if (done) toast(`Label ${one.name} ${on ? 'added' : 'removed'}.`, { ...done, ms: 5000 });
}
/** Waits for an answer. What goes wrong is said, and gives nothing. */
export async function ask<T>(what: Promise<T>): Promise<T | null> {
  try { return await what; } catch (error) { if (error instanceof Trouble) toast(error.text, { fix: whatToDo(error.fix) }); else throw error; return null; }
}
export function block(row: ThreadRow, email: string) {
  const turn = (on: boolean) => mail.later({ name: 'block', at: { id: row.mailbox }, in: { email, on } });
  // A name can be anybody's: the address says who it is.
  void turn(true).then((done) => { if (done) toast(`${email} is blocked. New mail from there goes to the bin.`, { undo: () => void turn(false) }); });
}
/** Saves something behind a signed address. */
export function download(url: string, name = '') { const link = document.createElement('a'); link.href = url; link.download = name; link.rel = 'noopener'; document.body.append(link); link.click(); link.remove(); }
export async function original(message: string) { const one = await ask(mail.call('source', { at: { id: message } })); if (one) download(one.save, 'message.eml'); }
/** `shared`: whether others could read the mailbox when it was written, as the page said it beside the field. */
export const addNote = (thread: string, text: string, shared: boolean) => mail.later({ name: 'addNote', at: { id: thread }, in: { key: crypto.randomUUID(), text, mentions: shared ? named(thread, text) : [], shared } }, thread);
