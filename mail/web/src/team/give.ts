/** Whose a thread is: who can be given one, the press, and what a colleague has given. It comes with the windows. */
import type { Mailbox } from '../../../shared/types.ts';
import { change, goTo, show, toNew } from '../lib/actions.ts';
import { writeNote } from '../lib/commands.ts';
import { forTeam } from '../lib/lists.ts';
import { notice } from '../lib/notify.ts';
import { callName, dismiss, get, isPhone, mail, maySort, toast } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { noting } from '../deft/notes.ts';

export type Taker = { id: string; name: string; email: string };
const boxOf = (id: string) => mail.mailbox(mail.book.row(id)?.mailbox ?? '');
/** Those of these threads that somebody can be given. In a mailbox of one person there are none. */
export const givable = (ids: string[]): string[] => ids.filter((id) => boxOf(id)?.shared && maySort(id));
const isMe = (one: Taker) => one.id === mail.me?.person.id;
/** Who may answer in a mailbox that is shared: oneself first, then as the server has put them. */
export const answering = (box: Mailbox | undefined): Taker[] => (box?.people ?? []).filter((one) => one.may === 'reply' || one.may === 'manage').sort((a, b) => Number(isMe(b)) - Number(isMe(a)));
/** Who may do so in the mailboxes of all of these threads. */
export function takers(ids: string[]): Taker[] {
  const [first = [], ...others] = [...new Set(givable(ids).map(boxOf))].map(answering);
  return first.filter((one) => others.every((all) => all.some((x) => x.id === one.id)));
}
/** How a rule speaks of whom it gives to. */
export const takerName = (id: string | undefined, m = mail): string | undefined => (id === undefined ? undefined : id === m.me?.person.id ? 'you' : m.person(id)?.name);
/** One press: they are somebody's now, or nobody's. */
export function give(all: string[], who: string | null): void {
  const me = mail.me?.person.id, some = givable(all), ids = some.filter((id) => mail.book.row(id)?.owner !== who), n = ids.length, { where, search } = get(), name = who === null ? 'Nobody' : who === me ? 'You' : callName(who) ?? 'A colleague', has = who === me ? 'have' : 'has';
  if (!some.length) return;
  if (!n) { toast(`${name} ${has} ${some.length === 1 ? 'it' : 'them'} already.`, { ms: 3000 }); return; }
  // What one gives away leaves these two places, and the next one opens. What one takes stays open: it is there to be answered.
  change(ids, { do: 'own', person: who }, `${name} ${has} ${n === 1 ? 'it' : who === null ? 'them' : many(n, 'thread')} now.`, search === null && who !== me && forTeam(where), 'next',
    n === 1 && who !== null && who !== me ? { action: { label: 'Add a note', run: () => noteTo(ids[0]!, who) } } : {});
}
/** Those that one can take: whoever may only sort gives them to others. */
export const takeable = (ids: string[]): string[] => ids.filter((id) => takers([id]).some(isMe));
export const take = (ids: string[]): void => { if (mail.me) give(takeable(ids), mail.me.person.id); };
/** The private note of this thread, with a name in it. Whoever is named hears of it. */
function noteTo(id: string, who: string): void {
  if (get().current !== id || (isPhone() && !get().opened)) show(id, true);
  const had = mail.begun().get(id)?.trimEnd() ?? '', name = `@${callName(who) ?? ''}`;
  if (!had.includes(name)) noting(mail, id, `${had}${had && ' '}${name} `);
  mail.changed(); writeNote();
  // The words are there with the next drawing.
  setTimeout(() => { const field = document.querySelector<HTMLTextAreaElement>('#team-note'); field?.focus(); field?.setSelectionRange(field.value.length, field.value.length); }, 80);
}

/** The colleagues whose names stand in these words with an @, but not in an address. They hear of the note. */
export function named(thread: string, text: string): string[] {
  const has = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}._-])@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text);
  return (boxOf(thread)?.people ?? []).filter((one) => !isMe(one) && (has(one.name) || has(callName(one.id)!))).map((one) => one.id);
}

/** What was said last of that. What comes while it still stands there is said together with it. */
let said: { toast: number; by: string[]; threads: string[] } | null = null;
mail.onForget(() => { said = null; });
/** A colleague has given these threads to this person. */
export function given(who: string, which: string[]): void {
  const old = said && get().toasts.some((one) => one.id === said!.toast) ? said : null, by = [...new Set([...old?.by ?? [], who])], threads = [...new Set([...old?.threads ?? [], ...which])];
  if (old) dismiss(old.toast);
  const name = by.length > 1 ? 'Your colleagues' : callName(who) ?? 'A colleague', [first] = threads, only = threads.length === 1 ? mail.book.row(first!) : undefined, text = only ? `${name} gave you: ${only.subject || '(no subject)'}` : `${name} gave you ${many(threads.length, 'thread')}.`;
  const open = () => { if (threads.length === 1) toNew(first!); else if (get().unsaved) toast('They stand in “Given to me”.'); else goTo('mine'); };
  said = { by, threads, toast: toast(text, get().current === first && only ? {} : { action: { label: 'Open', run: open } }) };
  if (mail.me?.settings.notify !== 'none') notice(text.replace(/\.$/, only ? '.' : ''), '', open);
}
