/** Rules at work: on mail that has just come, in the step that stores it, and on what lies in the inbox, when somebody wants that. What they do goes the way of a person's press (`byRules` in threads/actions.ts). */
import { randomUUID } from 'node:crypto';
import type { Label } from '../../shared/types.ts';
import type { View } from '../content/index.ts';
import type { Deps } from '../http.ts';
import type { MailFile, StoredMessage } from '../store/mailbox.ts';
import { mailboxOf, plainName } from '../store/names.ts';
import { lastAnswerTo } from '../store/outgoing.ts';
import { ownerOf } from '../store/owners.ts';
import { LARGE, sql } from '../sync/file.ts';
import { isWriting } from '../team/index.ts';
import type { Deed } from '../threads/actions.ts';
import { isAutomatic } from '../threads/remind.ts';
import { decide, fits, type Decided } from './fit.ts';
import { beginsAt, doable, isGone, labelFor, rulesOf, type Kept } from './kept.ts';

type Has = Pick<Deps, 'store'>;
/** The rules that can do something now, each with the label it means. */
const ready = (deps: Has, mailbox: string, labels: Label[], rules = rulesOf(deps, mailbox)) => rules.filter((one) => one.on && !isGone(labels, one)).map((rule) => ({ rule, label: labelFor(labels, rule) }));

/**
 * Whether a mail has to wait for its text before a rule can say anything of it. A large one can come with its head alone, and its text soon after that. What files it knows nobody can say until then, nor that it is an invitation, and that one must not leave the inbox.
 * A label, a star and "needs you" hide nothing, so they need no more than the head.
 */
const waits = (mail: StoredMessage, { when, then }: Pick<Kept, 'when' | 'then'>, label: Label | null): boolean =>
  !mail.whole && mail.size <= LARGE && Boolean(when.file || when.list || then.read || then.place === 'out' || then.place === 'rest' || label?.kind === 'folder');
const WAITING = 'rules-wait', MOST_WAITING = 2000;
/** The mails that wait for their text, by their names without a number, each with whether somebody had to do with it when it came: the mail itself ends what says so, such as a reminder. Whoever stores their text gives them their turn. */
export type Waiting = Map<string, boolean>;
export const waiting = (file: MailFile): Waiting => new Map(file.state<[string, boolean][]>(WAITING) ?? []);
export const keepWaiting = (file: MailFile, names: Waiting): void => file.setState(WAITING, [...names].slice(-MOST_WAITING));

/** Who still has something to do with this mail: then it stays in the inbox, whatever a rule says. `names`: the mails that it answers. */
export function isHeld({ store }: Has, mail: StoredMessage, view: Pick<View, 'automatic' | 'invite'> | null, names: string[] = []): boolean {
  const { db } = store, { thread } = mail, there = (query: string) => db.prepare(`SELECT 1 FROM ${query} LIMIT 1`).get(thread) !== undefined;
  // Somebody waits for an answer here. Out of office is none.
  // Where our own mail has not been found in Sent yet, its reminder knows no thread. The answer names it.
  if ((there('reminders WHERE thread = ? AND since IS NOT NULL') || (names.length > 0 && db.prepare("SELECT 1 FROM reminders r JOIN outgoing o ON o.id = r.outgoing WHERE r.mailbox = ? AND r.thread IS NULL AND r.since IS NOT NULL AND trim(o.message_id, '<>') IN (SELECT value FROM json_each(?)) LIMIT 1").get(mailboxOf(thread), JSON.stringify(names)) !== undefined)) && !isAutomatic(mail, view)) return true;
  if (view?.invite?.method === 'request' && view.invite.answer === null && lastAnswerTo(store, mail.id) === null) return true;
  // Somebody has taken it over, or is writing in it. An answer that waits for its hour can still be changed.
  return there('owners WHERE thread = ?') || there('drafts WHERE thread = ? AND sent_at IS NULL') || there("outgoing WHERE thread = ? AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'on-hold')") || isWriting({ store }, thread);
}
const viewOf = (file: MailFile, mail: StoredMessage) => file.part<View>(mail.id, 'view');

/** The decision as things that a person could press. */
function presses({ place, labels, star, read, give }: Decided): Deed['presses'] {
  const folder = labels.some((one) => one.kind === 'folder');
  return [
    ...(place === 'out' && !folder ? [{ do: 'move' as const, to: 'archive' as const }] : []), ...labels.map((one) => ({ do: 'label' as const, label: one.id, on: true })),
    ...(star ? [{ do: 'star' as const, star }] : []), ...(read ? [{ do: 'read' as const, read }] : []), ...(place === 'needs' || place === 'rest' ? [{ do: 'group' as const, group: place }] : []), ...(give ? [{ do: 'own' as const, person: give }] : []),
  ];
}

/** A rule had its turn with this mail, by whatever name it goes: it is here once more after a stop, or because a mailbox told of it twice. */
const hadItsTurn = ({ store }: Has, name: string): boolean => {
  const plain = plainName(name);
  return store.db.prepare("SELECT 1 FROM action_messages n JOIN actions a ON a.id = n.action WHERE n.message >= ? AND n.message < ? AND a.what ->> 'do' = 'rule' LIMIT 1").get(plain, `${plain}\u007f`) !== undefined;
};
/**
 * What the rules of a mailbox do with mail that has just come into its inbox. Each mail has one turn, also when nothing comes of it because somebody waits for it. `now`: true copies that come in one look are one mail, and each of them has the turn of the first.
 * One that waits for its text goes on the list of those (`later`) and has its turn when it is here. Read before anybody hears of the mail; call it inside `whole`, and `byRules` after it.
 */
export function onArrival(deps: Has, mailbox: string, mails: { mail: StoredMessage; names: string[] }[], now: Set<string>, later: Waiting): Deed[] {
  if (!mails.length || !rulesOf(deps, mailbox).length) return [];
  const { store } = deps, file = store.mail(mailbox), all = ready(deps, mailbox, file.labels()), at = store.now();
  return mails.flatMap(({ mail, names }): Deed[] => {
    let view: View | null | undefined;
    const look = () => (view === undefined ? view = viewOf(file, mail) : view), its = all.filter(({ rule }) => mail.at >= beginsAt(rule, at));
    // All that its head can say fits, and the rest is not here yet.
    if (its.some(({ rule, label }) => { const { file: _, list: _list, ...head } = rule.when; return waits(mail, rule, label) && fits(head, mail, () => false); })) { const plain = plainName(mail.id); later.set(plain, later.get(plain) === true || isHeld(deps, mail, look(), names)); return []; }
    const fit = its.filter(({ rule }) => fits(rule.when, mail, () => look()?.list ?? false));
    if (!fit.length || (!now.has(plainName(mail.id)) && hadItsTurn(deps, mail.id))) return [];
    now.add(plainName(mail.id));
    const done = decide(fit.map(({ rule, label }) => ({ id: rule.id, then: doable(deps, mailbox, rule.then), label })), later.get(plainName(mail.id)) === true || isHeld(deps, mail, look(), names), ownerOf(store.db, mail.thread) !== null);
    return [{ id: randomUUID(), message: mail, presses: presses(done), rules: done.rules }];
  });
}
/** The turn of a mail that waits for its text, where whoever opened it was first to bring that. Null: it waits for nothing. Call it inside `whole`, and `byRules` after it. */
export function lateTurn(deps: Has, mailbox: string, mail: StoredMessage): Deed[] | null {
  const file = deps.store.mail(mailbox), later = waiting(file), plain = plainName(mail.id);
  if (!later.has(plain)) return null;
  const deeds = mail.place === 'inbox' ? onArrival(deps, mailbox, [{ mail, names: [] }], new Set(), later) : [];
  later.delete(plain); keepWaiting(file, later);
  return deeds;
}
/** What one rule would do with a mail that lies here already. Null: nothing. One whose text is still on its way stays where it is. */
export function byHand(deps: Has, file: MailFile, mail: StoredMessage, { rule, label }: { rule: Pick<Kept, 'id' | 'when' | 'then'>; label: Label | null }, id: string): Deed | null {
  if (waits(mail, rule, label)) return null;
  const done = decide([{ id: rule.id, then: doable(deps, file.mailbox, rule.then), label }], isHeld(deps, mail, viewOf(file, mail)), ownerOf(deps.store.db, mail.thread) !== null), its = label?.kind === 'folder' ? done.place === 'out' : (done.labels.some((one) => !mail.labels.includes(one.id)) || (done.place === 'out' && mail.place === 'inbox')), group = done.place === 'needs' || done.place === 'rest' ? file.row(mail.thread)?.group !== done.place : false;
  return its || group || done.give !== null || (done.star && !mail.starred) || (done.read && mail.unread) ? { id, message: mail, presses: presses(done), rules: done.rules } : null;
}
/** Whether a mail that has come is one that people see: with its head, and in the inbox. */
export const isNew = (file: MailFile, ref: string): StoredMessage | null => { const row = sql(file, "SELECT name FROM messages WHERE ref = ? AND place = 'inbox'").get(ref) as { name: string } | undefined; return row ? file.message(row.name) : null; };
