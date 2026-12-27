/**
 * What a person does to threads. It is written down first, with how each mail stood before and with what the provider must be told. The mailbox file shows it in the same step, the pages
 * hear of it, and the sync tells the provider.
 * A new thing to do needs a line in `plan`: which mails it touches and what changes about each. The rest is the same for all of them.
 */
import type { z } from 'zod';
import type { Action, Group, Place } from '../../shared/types.ts';
import type { Api } from '../../shared/api.ts';
import type { Who } from '../auth/access.ts';
import { notFound, Refusal, type Answer, type Deps } from '../http.ts';
import type { Change } from '../providers/provider.ts';
import { given } from '../push/index.ts';
import { tellDraft } from '../send/drafts.ts';
import { STANDS } from '../rules/kept.ts';
import { offerFor } from '../rules/offer.ts';
import { rowFor, teamOf } from '../store/lists.ts';
import type { Changed, MailFile, StoredMessage } from '../store/mailbox.ts';
import { mailboxOf } from '../store/names.ts';
import { mayHave, ownerOf, putOwner, takerOf, type Owner } from '../store/owners.ts';
import { tellNumbers, tellPages, together } from '../sync/changes.ts';
import { isFilling, whole } from '../sync/file.ts';
import { wish } from '../sync/index.ts';
import { after, labelRefs } from '../sync/wishes.ts';
import { byHandNow } from './mute.ts';
import { answered, answeredSince, lastOfOurs, rowsOf, type Running } from './remind.ts';
import { sort } from './sort.ts';

type Done = Answer<Extract<keyof Api, 'act'>>;
type Kept = Pick<Done, 'threads' | 'undoUntil'>;
/** How long something can be taken back. The page may have been away for a while. */
export const UNDO_MS = 60 * 60_000;

/** One mail and what changes about it. `sleep`: until when it sleeps, or null when it does not sleep any more. `by`: the action it belongs to, where several are shown together. */
type Step = { message: StoredMessage; change: Change; sleep?: number | null; by?: string };
type Plan = { steps: Step[]; group?: Group; owner?: string | null; /** Muted from now on, or not any more. */ mute?: boolean; /** What becomes of the wait of whoever does it: `over` when they are done with the thread. `seen`: they have dealt with what came back. */ wait?: { at: number } | 'over' | 'seen' };
/** What a plan may need to know: the label that is meant, and the person who takes a thread. */
type Known = { label: { ref: string; mailbox: string } | null; labels: boolean; own: { person: string; can: (mailbox: string) => boolean; reads: (mailbox: string) => boolean } | null };

/** What changes about each mail of a thread. A mail that is not named stays as it is. Throws a refusal for a thread it cannot do; the others go on. */
function plan(action: Action, mailbox: string, messages: StoredMessage[], known: Known): Plan {
  const of = (...places: Place[]) => messages.filter((one) => places.includes(one.place));
  /** Its place at the provider may be the right one already: then only its sleep ends. */
  const to = (some: StoredMessage[], place: Exclude<Place, 'snoozed'>): Step[] => some.map((message) => ({ message, change: message.remotePlace === place ? {} : { place }, ...(message.place === 'snoozed' ? { sleep: null } : {}) }));
  switch (action.do) {
    case 'move': {
      // Our own mail stays in Sent, except when the whole thread goes to the bin. Archiving takes from the inbox and from nowhere else.
      const from: Record<typeof action.to, Place[]> = { archive: ['inbox', 'snoozed'], inbox: ['archive', 'snoozed', 'spam', 'bin'], spam: ['inbox', 'snoozed', 'archive'], bin: ['inbox', 'snoozed', 'archive', 'spam', 'sent'] };
      return { steps: to(of(...from[action.to]), action.to), ...(action.to === 'inbox' ? { mute: false } : { wait: action.to === 'archive' ? 'seen' : 'over' }) };
    }
    case 'snooze': {
      const here = of('inbox', 'snoozed'), some = here.length ? here : of('archive');
      // What came back because nobody has answered comes once more, if there still is no answer by then.
      return { steps: some.map((message) => ({ message, change: {}, sleep: action.until })), wait: 'seen', mute: false };
    }
    case 'read': {
      if (action.read) return { steps: messages.filter((one) => one.unread).map((message) => ({ message, change: { unread: false } })) };
      const last = messages.findLast((one) => !one.mine) ?? messages.at(-1);
      return { steps: last && !last.unread ? [{ message: last, change: { unread: true } }] : [] };
    }
    case 'star': {
      const last = messages.at(-1);
      return { steps: action.star ? (last && !messages.some((one) => one.starred) ? [{ message: last, change: { starred: true } }] : []) : messages.filter((one) => one.starred).map((message) => ({ message, change: { starred: false } })) };
    }
    case 'label': {
      if (known.label?.mailbox !== mailbox) throw new Refusal(409, 'other-mailbox', 'This label belongs to another mailbox.');
      const { ref } = known.label, has = (one: StoredMessage) => one.labels.includes(action.label);
      // A label lies on every mail of the thread. A folder holds the mail in place of the inbox, and our own stays in Sent.
      if (known.labels) return { steps: messages.filter((one) => has(one) !== action.on && one.place !== 'spam' && one.place !== 'bin').map((message) => ({ message, change: action.on ? { addLabels: [ref] } : { removeLabels: [ref] } })) };
      const here = of('inbox', 'snoozed', 'archive'), some = action.on ? (here.length ? here : of('spam', 'bin')).filter((one) => !has(one)) : messages.filter(has);
      return { steps: some.map((message) => ({ message, change: action.on ? { addLabels: [ref] } : { removeLabels: [ref] }, ...(message.place === 'snoozed' ? { sleep: null } : {}) })), ...(action.on ? { wait: 'seen' } : { mute: false }) };
    }
    case 'group': return { steps: [], group: action.group };
    case 'own':
      if (known.own && !known.own.can(mailbox)) throw known.own.reads(mailbox) ? new Refusal(409, 'not-allowed', 'This person may not answer in this mailbox.', 'Choose somebody else.') : new Refusal(409, 'not-allowed', 'This person can not open this mailbox.', 'Share it with them first.');
      // Whoever is given one hears of it again.
      return { steps: [], owner: known.own?.person ?? null, ...(known.own ? { mute: false } : {}) };
    case 'remind': return { steps: [], wait: action.at === null ? 'over' : { at: action.at } };
    case 'mute': return action.on ? { steps: to(of('inbox', 'snoozed'), 'archive'), wait: 'seen', mute: true } : { steps: [], mute: false };
  }
}

// ── What an undo needs ──────────────────────────────────────────
type SnoozeRow = { person: string; until: number; back_at: number | null };
type GroupRow = { grp: Group; why: string | null; due: number | null; person: string | null; at: number; /** It is over since then, by this mail. */ ended_at?: number | null; ended_by?: string | null };
type MuteRow = { person: string | null; at: number };
/** How something stood before. Only what the action changed is in it. `left`: how the action left the same. An undo turns around only what still stands like that. */
type Stood = Change & { labels?: string[]; sleep?: SnoozeRow | null; group?: GroupRow | null; owner?: Owner | null; mute?: MuteRow | null; wait?: Running | null; /** What an agent asked about a draft in it, and which revision of it. */ asks?: string; asksOf?: number };
type Before = Stood & { left?: Stood };
/** How somebody waits for an answer after what they did now. `seen`: the version of the row they were looking at. A version is never less than the time it is from, so with a lower one they had not been told yet that nobody has answered, and that stays to be seen. */
function waitAfter(deps: Deps, mailbox: string, thread: string, person: string, was: Running | null, wait: NonNullable<Plan['wait']>, action: Action, seen: number): Running | null {
  if (wait === 'over') return null;
  if (wait === 'seen') return !was || was.back_at === null || seen < was.back_at ? was : action.do === 'snooze' ? { ...was, until: action.until, back_at: null, automatic: 0 } : null;
  const mail = was ?? lastOfOurs(deps, mailbox, thread, person);
  if (!mail) throw new Refusal(409, 'not-waiting', 'There is no mail of yours in this thread that still waits for an answer.', 'Write one first.');
  return { outgoing: mail.outgoing, since: mail.since, until: wait.at, back_at: null, automatic: 0 };
}
/** Whether two of them say the same. */
const sameWait = (a: Running | null, b: Running | null) => a?.since === b?.since && a?.until === b?.until && (a?.back_at ?? null) === (b?.back_at ?? null);
/** The same words as on the page, where the person sees it before the server has answered. */
const WHY: Record<Group, string | null> = { needs: 'You moved it here', waiting: 'You are waiting for an answer', rest: null };
/** Where an agent did it, it says so, and in a shared mailbox also for whom: everybody there reads this. */
const whyFor = (who: Who, group: Group, shared: boolean): string | null => (who.is === 'agent' && group === 'needs' ? `${who.name}${shared ? `, for ${who.person.name},` : ''} moved it here` : WHY[group]);
/** Whoever puts a thread away is done with what an agent asks them to send in it, as after "Not now". The draft stays. */
const answersAgent = (action: Action, wait: Plan['wait']): boolean => (action.do === 'group' ? action.group !== 'needs' : action.do !== 'remind' && wait !== undefined);

const rows = ({ store }: Pick<Deps, 'store'>) => {
  const { db } = store;
  return {
    sleep: (message: string) => (db.prepare('SELECT person, until, back_at FROM snoozes WHERE message = ?').get(message) as SnoozeRow | undefined) ?? null,
    putSleep(mailbox: string, message: string, thread: string, row: SnoozeRow | null) {
      if (row) db.prepare('INSERT INTO snoozes (message, mailbox, thread, person, until, back_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET thread = excluded.thread, person = excluded.person, until = excluded.until, back_at = excluded.back_at, restored = 0').run(message, mailbox, thread, row.person, row.until, row.back_at);
      else db.prepare('DELETE FROM snoozes WHERE message = ?').run(message);
    },
    group: (thread: string) => (db.prepare('SELECT grp, why, due, person, at, ended_at, ended_by FROM groups WHERE thread = ?').get(thread) as GroupRow | undefined) ?? null,
    putGroup(mailbox: string, thread: string, row: GroupRow | null) {
      if (row) db.prepare('INSERT INTO groups (thread, mailbox, grp, why, due, person, at, ended_at, ended_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET grp = excluded.grp, why = excluded.why, due = excluded.due, person = excluded.person, at = excluded.at, ended_at = excluded.ended_at, ended_by = excluded.ended_by').run(thread, mailbox, row.grp, row.why, row.due, row.person, row.at, row.ended_at ?? null, row.ended_by ?? null);
      else db.prepare('DELETE FROM groups WHERE thread = ?').run(thread);
    },
    owner: (thread: string) => ownerOf(db, thread),
    putOwner: (mailbox: string, thread: string, row: Owner | null) => putOwner(db, mailbox, thread, row),
    mute: (thread: string) => (db.prepare('SELECT person, at FROM mutes WHERE thread = ?').get(thread) as MuteRow | undefined) ?? null,
    putMute(mailbox: string, thread: string, row: MuteRow | null) {
      if (row) db.prepare('INSERT INTO mutes (thread, mailbox, person, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET person = excluded.person, at = excluded.at').run(thread, mailbox, row.person, row.at);
      else db.prepare('DELETE FROM mutes WHERE thread = ?').run(thread);
    },
  };
};
const before = (file: MailFile, step: Step, style: boolean): Before => {
  const { message, change } = step, now = { place: message.remotePlace, labels: labelRefs(file, message), unread: message.unread, starred: message.starred }, next = after(now, change, style), was = stood(file, step, style);
  return { ...was, left: { ...(change.unread !== undefined ? { unread: next.unread } : {}), ...(change.starred !== undefined ? { starred: next.starred } : {}), ...(was.place !== undefined || step.sleep !== undefined ? { place: next.place as Exclude<Place, 'snoozed'>, ...(style ? {} : { labels: next.labels }) } : {}) } };
};
const stood = (file: MailFile, { message, change }: Step, style: boolean): Stood => {
  const was: Before = { ...(change.unread !== undefined ? { unread: message.unread } : {}), ...(change.starred !== undefined ? { starred: message.starred } : {}) }, now = labelRefs(file, message);
  // Where labels lie on a mail, its place and each label are things of their own: only what this action put on or took off is turned around.
  if (style) {
    const on = change.addLabels?.filter((one) => !now.includes(one)) ?? [], off = change.removeLabels?.filter((one) => now.includes(one)) ?? [];
    return { ...was, ...(change.place !== undefined ? { place: message.remotePlace as Exclude<Place, 'snoozed'> } : {}), ...(on.length ? { removeLabels: on } : {}), ...(off.length ? { addLabels: off } : {}) };
  }
  // A folder is a place too, so the two belong together.
  return change.place !== undefined || change.addLabels || change.removeLabels ? { ...was, place: message.remotePlace as Exclude<Place, 'snoozed'>, labels: now } : was;
};
/** What the provider must be told so that a mail stands as it did. `mail` is null while it is not here: then all of it is told, and it counts when the mail comes. */
function backTo(file: MailFile, mail: StoredMessage | null, { place, labels, unread, starred, addLabels = [], removeLabels = [] }: Stood, style: boolean): Change {
  const change: Change = { ...(unread !== undefined ? { unread } : {}), ...(starred !== undefined ? { starred } : {}) }, there = (ref: string) => file.db.prepare('SELECT 1 FROM labels WHERE ref = ?').get(ref) !== undefined, now = mail ? labelRefs(file, mail) : null;
  if (style) {
    const on = addLabels.filter((one) => !mail || (!now?.includes(one) && there(one))), off = removeLabels.filter((one) => now?.includes(one) ?? true);
    return { ...change, ...(place !== undefined && place !== mail?.remotePlace ? { place } : {}), ...(on.length ? { addLabels: on } : {}), ...(off.length ? { removeLabels: off } : {}) };
  }
  if (place === undefined || !labels) return change;
  // Going back into a folder is the same as being put there. When the folder is gone, the mail goes to the place it had with it.
  const folder = labels.find((one) => !mail || there(one)), off = now ?? [];
  if (folder !== undefined) return off.includes(folder) ? change : { ...change, addLabels: [folder] };
  return place === mail?.remotePlace && !off.length ? change : { ...change, place, ...(off.length ? { removeLabels: off } : {}) };
}
const isNothing = (change: Change): boolean => Object.keys(change).length === 0;
/** What can still be turned around about this mail: what stands as the action left it. The rest somebody has changed since, here or in another program. While the mail is not here nobody can say, and it counts as untouched. */
function untouched(file: MailFile, mail: StoredMessage | null, { left, ...was }: Before, style: boolean): { was: Stood; stays: boolean } {
  if (!left || !mail) return { was, stays: false };
  // Our own mail that was archived out of the inbox lies in Sent at Google.
  const kept: Stood = { ...was }, now = labelRefs(file, mail), stands = ({ place, labels = [] }: Stood) => (mail.remotePlace === place || (style && place === 'archive' && mail.remotePlace === 'sent')) && (style || labels.toSorted().join() === now.toSorted().join());
  if (left.unread !== undefined && mail.unread !== left.unread) delete kept.unread;
  if (left.starred !== undefined && mail.starred !== left.starred) delete kept.starred;
  // A folder is a place too, so there the two belong together.
  if (left.place === undefined || stands(left)) return { was: kept, stays: false };
  delete kept.place; delete kept.labels;
  // What stands as it did before needs nothing: the provider may have refused the move.
  if (was.place !== undefined && stands(was)) return { was: kept, stays: false };
  // Whoever put it somewhere else is done with it. It does not sleep there, and does not come back from there.
  delete kept.sleep;
  return { was: kept, stays: true };
}

// ── Doing it ────────────────────────────────────────────────────
/** Whom somebody gave a thread to last stands first in their list from now on, on all their pages. */
const tellOrder = ({ store, events }: Pick<Deps, 'store' | 'events'>, { person }: Who, mailbox: string): void => events.say({ is: 'mailbox', mailbox: store.mailboxFor(person.id, mailbox)! }, { mailbox, person: person.id });
type Shown = { mailbox: string; steps: Step[]; threads: Set<string>; /** Those that somebody else has now. */ given: string[] };
/** Shows it here at once and leaves word for the provider. Called inside `whole`, after the rows of the workspace were written. */
function show(deps: Deps, action: string, shown: Shown): void {
  tellPages(deps, shown.mailbox, lying(deps, action, shown));
  tellNumbers(deps, shown.mailbox);
}
/** The same, and whoever calls tells the pages. */
function lying(deps: Pick<Deps, 'store'>, action: string | null, { mailbox, steps, threads }: Shown): Changed {
  const file = deps.store.mail(mailbox), { labels } = deps.store.mailbox(mailbox)!.can, told = steps.filter((one) => !isNothing(one.change));
  wish(deps, mailbox, told.map(({ message, change, by }) => ({ message: message.id, change, action: by ?? action })));
  const all = [file.change(told.map(({ message, change }) => {
    const now = { place: message.remotePlace, labels: labelRefs(file, message), unread: message.unread, starred: message.starred }, next = after(now, change, labels);
    return { ref: message.ref, place: next.place, unread: next.unread, starred: next.starred, ...(JSON.stringify(next.labels) === JSON.stringify(now.labels) ? {} : { labels: next.labels }) };
  }))];
  // `change` brings up to date only the threads whose mail is different now. Sleep, group and owner lie beside the mail.
  const rest = [...threads].filter((thread) => !all[0]!.threads.includes(thread));
  if (rest.length) all.push(file.refresh(rest));
  // Mail in the bin or in spam asks for nothing any more, and does again when it is taken out.
  const hidden = told.filter(({ message, change }) => [message.remotePlace, after({ place: message.remotePlace, labels: [], unread: false, starred: false }, change, labels).place].some((place) => place === 'spam' || place === 'bin')).map((one) => file.message(one.message.id)?.thread ?? one.message.thread);
  if (hidden.length) {
    // An answer can have lain in spam until now.
    const over = answered(deps, mailbox, hidden.map((thread) => ({ thread, name: '', names: [] })));
    if (over.length) all.push(file.refresh(over));
    all.push(sort(deps, mailbox, hidden));
  }
  return together(all);
}

export function act(deps: Deps, who: Who, action: z.output<typeof Action>, missing: string[]): Done {
  const { store } = deps, { db } = store, known = db.prepare('SELECT person, answer FROM actions WHERE id = ?').get(action.id) as { person: string; answer: string } | undefined;
  // The same press once more, because the answer to the first was lost.
  if (known) { if (known.person !== who.person.id) throw new Refusal(409, 'not-allowed', 'This was done by somebody else.'); return answer(deps, who, action.id, JSON.parse(known.answer) as Kept); }
  const { id, threads, ...what } = action, at = store.now(), all = new Map<string, Shown>(), kept = new Map<string, Kept['threads'][number]>(), plans: { thread: string; mailbox: string; plan: Plan; wait?: { was: Running | null; left: Running | null }; asks: { id: string; asked: string; revision: number }[] }[] = [], waits = rowsOf(db), told: string[] = [];
  const asked = db.prepare("SELECT id, asked_to_send AS asked, revision FROM drafts WHERE thread = ? AND person = ? AND sent_at IS NULL AND asked_to_send ->> 'at' <= ?");
  const need = what.do === 'label' ? { label: labelOf(deps, what.label), own: null } : { label: null, own: what.do === 'own' && what.person !== null ? taker(deps, who, what.person) : null };
  // Whoever puts a thread somewhere now has decided for it, whatever an answer that is on its way was to do.
  for (const [mailbox, some] of Map.groupBy(threads, (one) => mailboxOf(one.id))) if (what.do === 'move' || what.do === 'snooze' || what.do === 'mute' || (what.do === 'label' && !store.mailbox(mailbox)!.can.labels)) byHandNow(deps, mailbox, some.map((one) => one.id));
  for (const { id: thread, seen } of threads) {
    if (kept.has(thread)) continue;
    const mailbox = mailboxOf(thread);
    try {
      // Mail that came after the person looked stays where it is. A group is one for the whole thread, so there it stops all that an agent does.
      // What is muted takes the mail along that came a moment ago: that is new mail in it already.
      const mails = store.mail(mailbox).messages(thread), here = what.do === 'mute' ? mails : mails.filter((one) => one.since <= seen);
      if (what.do === 'group' && who.is === 'agent' && mails.some((one) => one.since > seen && !one.mine)) throw new Refusal(409, 'newer-mail', 'New mail has come in this thread since.', 'Look at it first, then choose the group.');
      const planned = plan(action, mailbox, here, { ...need, labels: store.mailbox(mailbox)!.can.labels });
      // What a person waits for is theirs to end: an agent that files the thread leaves it.
      const wait = who.is === 'person' ? planned.wait : undefined, was = wait ? waits.of(thread, who.person.id) : null, left = wait ? waitAfter(deps, mailbox, thread, who.person.id, was, wait, action, seen) : null;
      const asks = who.is === 'person' && answersAgent(action, planned.wait) ? asked.all(thread, who.person.id, seen) as { id: string; asked: string; revision: number }[] : [];
      plans.push({ thread, mailbox, plan: planned, asks, ...(sameWait(was, left) ? {} : { wait: { was, left } }) });
      kept.set(thread, { id: thread, ok: true, text: null });
    } catch (error) { if (!(error instanceof Refusal)) throw error; kept.set(thread, { id: thread, ok: false, text: [error.text, error.fix].filter(Boolean).join(' ') }); }
  }
  // While a mailbox is filled again, a thread that is not here is still on its way. Whoever may not read the mailbox is told nothing about it.
  const gone = (thread: string) => (deps.access.may(who, 'read', { mailbox: mailboxOf(thread) }) && isFilling(store, mailboxOf(thread)) ? 'It is still being fetched. Do it again in a few minutes.' : 'It is not here any more.');
  const done: Kept = { threads: [...kept.values(), ...missing.map((one) => ({ id: one, ok: false, text: gone(one) }))], undoUntil: at + UNDO_MS }, row = rows(deps);
  whole(deps, plans.map((one) => one.mailbox), () => {
    db.prepare('INSERT INTO actions (id, person, agent, what, answer, at, undo_until) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, who.person.id, who.is === 'agent' ? who.agent : null, JSON.stringify(what), JSON.stringify(done), at, done.undoUntil);
    const note = db.prepare('INSERT OR IGNORE INTO action_messages (action, message, mailbox, thread, before) VALUES (?, ?, ?, ?, ?)');
    for (const { thread, mailbox, plan: { steps, group, owner, mute }, wait, asks } of plans) {
      const file = store.mail(mailbox), { can: { labels }, shared } = store.mailbox(mailbox)!, shown = all.get(mailbox) ?? all.set(mailbox, { mailbox, steps: [], threads: new Set(), given: [] }).get(mailbox)!;
      for (const step of steps) {
        const was: Before = before(file, step, labels);
        if (step.sleep !== undefined) { was.sleep = row.sleep(step.message.id); was.left!.sleep = step.sleep === null ? null : { person: who.person.id, until: step.sleep, back_at: null }; row.putSleep(mailbox, step.message.id, thread, was.left!.sleep); shown.threads.add(thread); }
        note.run(id, step.message.id, mailbox, thread, JSON.stringify(was));
        shown.steps.push(step);
      }
      // What is about the thread itself stands under the name of the thread.
      if (group !== undefined) {
        const was = row.group(thread), now = file.row(thread), left = { grp: group, why: now?.group === group ? now.why : whyFor(who, group, shared), due: now?.group === group ? now.due : null, person: who.person.id, at };
        note.run(id, thread, mailbox, thread, JSON.stringify({ group: was, left: { group: left } } satisfies Before));
        row.putGroup(mailbox, thread, left);
        shown.threads.add(thread);
      }
      if (wait) { note.run(id, thread, mailbox, thread, JSON.stringify({ wait: wait.was, left: { wait: wait.left } } satisfies Before)); waits.put(mailbox, thread, who.person.id, wait.left); shown.threads.add(thread); }
      // Whoever has it already has it from before, and hears nothing.
      if (owner !== undefined && (row.owner(thread)?.person ?? null) !== owner) {
        const left = owner === null ? null : { person: owner, at };
        note.run(id, thread, mailbox, thread, JSON.stringify({ owner: row.owner(thread), left: { owner: left } } satisfies Before)); row.putOwner(mailbox, thread, left); shown.threads.add(thread); shown.given.push(thread);
      }
      // As with what a person waits for: an agent that files the thread leaves that to them.
      const hushed = row.mute(thread);
      if (who.is === 'person' && mute !== undefined && mute !== (hushed !== null)) { const left = mute ? { person: who.person.id, at } : null; note.run(id, `${thread} mute`, mailbox, thread, JSON.stringify({ mute: hushed, left: { mute: left } } satisfies Before)); row.putMute(mailbox, thread, left); shown.threads.add(thread); }
      for (const one of asks) { note.run(id, one.id, mailbox, thread, JSON.stringify({ asks: one.asked, asksOf: one.revision } satisfies Before)); db.prepare('UPDATE drafts SET asked_to_send = NULL WHERE id = ?').run(one.id); shown.threads.add(thread); told.push(one.id); }
    }
    for (const one of all.values()) { show(deps, id, one); if (need.own) { given(deps, one.mailbox, need.own.person, who.person, one.given); tellOrder(deps, who, one.mailbox); } }
  });
  for (const draft of told) tellDraft(deps, draft);
  for (const mailbox of all.keys()) deps.inside.emit('wishes', mailbox);
  const offer = offerFor(deps, who, id, what as Pressed);
  return { ...answer(deps, who, id, done), ...(offer ? { offer } : {}) };
}

/** Turns around what an action did, where it still stands as the action left it. What somebody changed since stays, and the answer says so for its thread. */
export function undo(deps: Deps, who: Who, id: string): Done {
  const { store } = deps, { db } = store, row = db.prepare('SELECT answer, undo_until, undone_at FROM actions WHERE id = ?').get(id) as { answer: string; undo_until: number | null; undone_at: number | null };
  let kept: Kept = { ...JSON.parse(row.answer) as Kept, undoUntil: null };
  if (row.undone_at !== null) return answer(deps, who, id, kept);
  if (row.undo_until === null || row.undo_until < store.now()) throw new Refusal(409, 'too-late', 'This can not be undone any more.', 'Move the mail back by hand.');
  // What somebody has put back since stands as it did already.
  const noted = db.prepare(`SELECT n.message, n.mailbox, n.thread, n.before FROM action_messages n JOIN actions a ON a.id = n.action WHERE a.id = ? AND ${STANDS}`).all(id) as { message: string; mailbox: string; thread: string; before: string }[], put = rows(deps), waits = rowsOf(db), stays = new Set<string>(), told: string[] = [];
  whole(deps, noted.map((one) => one.mailbox), () => {
    db.prepare('UPDATE actions SET undone_at = ? WHERE id = ?').run(store.now(), id);
    for (const [mailbox, some] of Map.groupBy(noted, (one) => one.mailbox)) {
      const file = store.mail(mailbox), { labels } = store.mailbox(mailbox)!.can, shown: Shown = { mailbox, steps: [], threads: new Set(), given: [] };
      for (const { message, thread, before: json } of some) {
        const noted_ = JSON.parse(json) as Before, { left } = noted_, mail = file.message(message), { was, stays: some } = untouched(file, mail, noted_, labels), other = (now: object | null, then: object | null | undefined, ...names: string[]) => then !== undefined && names.some((name) => (now as Record<string, unknown> | null)?.[name] !== (then as Record<string, unknown> | null)?.[name]);
        if (some) stays.add(thread);
        if (was.group !== undefined) { const now = put.group(thread); if (other(now, left?.group, 'grp', 'at') || (left && now?.ended_at)) stays.add(thread); else put.putGroup(mailbox, thread, was.group); if (file.hasThread(thread)) shown.threads.add(thread); }
        if (was.mute !== undefined) { const now = put.mute(thread); if (now && other(now, left?.mute, 'at')) stays.add(thread); else put.putMute(mailbox, thread, was.mute); if (file.hasThread(thread)) shown.threads.add(thread); }
        if (was.owner !== undefined) { if (other(put.owner(thread), left?.owner, 'person', 'at')) stays.add(thread); else put.putOwner(mailbox, thread, was.owner && mayHave(db, mailbox, was.owner.person) ? was.owner : null); if (file.hasThread(thread)) shown.threads.add(thread); }
        // An answer that came meanwhile ends it all the same.
        if (was.wait !== undefined) {
          const now = waits.of(thread, who.person.id), back = was.wait && answeredSince(deps, mailbox, thread, who.person.id, was.wait) ? null : was.wait;
          if (sameWait(now, left?.wait ?? null)) waits.put(mailbox, thread, who.person.id, back); else if (!sameWait(now, back)) stays.add(thread);
          if (file.hasThread(thread)) shown.threads.add(thread);
        }
        if (was.sleep !== undefined) { if (other(put.sleep(message), left?.sleep, 'person', 'until')) stays.add(thread); else put.putSleep(mailbox, message, mail?.thread ?? thread, was.sleep); if (mail) shown.threads.add(mail.thread); }
        // Not when the draft has gone or was changed meanwhile, or the agent has asked once more. An action from before this server wrote it down does not say which revision it was.
        if (was.asks !== undefined && db.prepare('UPDATE drafts SET asked_to_send = ? WHERE id = ? AND sent_at IS NULL AND asked_to_send IS NULL AND revision = coalesce(?, revision)').run(was.asks, message, was.asksOf ?? null).changes) { told.push(message); if (file.hasThread(thread)) shown.threads.add(thread); }
        const change = backTo(file, mail, was, labels);
        // Back in the inbox it is muted no more, however it left.
        if (change.place === 'inbox' && who.is === 'person') put.putMute(mailbox, thread, null);
        if (mail) shown.steps.push({ message: mail, change });
        // The mailbox is being filled again and this mail is not here yet. The word waits for it.
        else if (!isNothing(change)) wish(deps, mailbox, [{ message, change, action: id }]);
      }
      show(deps, id, shown);
    }
    if (stays.size) {
      // What a rule did names no threads in its answer. When some stay all are named, those first.
      const text = 'Somebody has changed this since, so that stays as it is now.', named = new Set(kept.threads.map((one) => one.id)), others = [...new Set([...stays, ...noted.map((one) => one.thread)])].filter((one) => !named.has(one)).slice(0, 100);
      kept = { ...kept, threads: [...kept.threads, ...others.map((one) => ({ id: one, ok: true, text: null }))].map((one) => (stays.has(one.id) ? { ...one, ok: false, text } : one)) };
      db.prepare('UPDATE actions SET answer = ? WHERE id = ?').run(JSON.stringify(kept), id);
    }
  });
  for (const draft of told) tellDraft(deps, draft);
  for (const mailbox of new Set(noted.map((one) => one.mailbox))) deps.inside.emit('wishes', mailbox);
  return answer(deps, who, id, kept);
}

// ── What rules do ───────────────────────────────────────────────
export type Pressed<A = Action> = A extends unknown ? Omit<A, 'id' | 'threads'> : never;
/** What rules want of one mail: things that a person could press, and whose rules they are. Nothing at all is written down too: this mail had its turn. `id`: the action. Several mails can have the same one. */
export type Deed = { id: string; message: StoredMessage; presses: Pressed[]; rules: string[]; /** What stands in `actions.what` where no rule wants it (mute.ts). */ as?: { do: 'muted' | 'answered' } };
/** What stands in `actions.what` for it, and for putting it back. */
type ByRule = { do: 'rule'; rules: string[]; /** A press that has come to its end. */ ended?: 1 } | { do: 'put-back'; of: string[] };
const BY_RULE = 'A rule moved it here';
/** The changes to one mail as one, so that the provider hears of them once. */
const joined = (all: Change[]): Change => { const add = all.flatMap((one) => one.addLabels ?? []); return { ...Object.assign({}, ...all) as Change, ...(add.length ? { addLabels: add } : {}) }; };
/** Writes down what rules do and shows it, with the same steps as the press of a person. For these mails alone, not for their threads. Call it inside `whole`, and tell the pages what comes back. `undoUntil`: null where nobody has pressed. */
export function byRules(deps: Pick<Deps, 'store'>, mailbox: string, person: string, deeds: Deed[], undoUntil: number | null = null): Changed {
  const { db, now } = deps.store, file = deps.store.mail(mailbox), { labels } = deps.store.mailbox(mailbox)!.can, at = now(), row = rows(deps), shown: Shown = { mailbox, steps: [], threads: new Set(), given: [] };
  const begin = db.prepare('INSERT OR IGNORE INTO actions (id, person, what, answer, at, undo_until) VALUES (?, ?, ?, ?, ?, ?)'), note = db.prepare('INSERT OR IGNORE INTO action_messages (action, message, mailbox, thread, before) VALUES (?, ?, ?, ?, ?)');
  for (const { id, message, presses, rules, as } of deeds) {
    begin.run(id, person, JSON.stringify(as ?? { do: 'rule', rules } satisfies ByRule), JSON.stringify({ threads: [], undoUntil } satisfies Kept), at, undoUntil);
    const plans = presses.map((press) => plan({ ...press, id, threads: [] } as Action, mailbox, [message], { label: press.do === 'label' ? labelOf(deps, press.label) : null, labels, own: null })), changes = plans.flatMap((one) => one.steps.map((step) => step.change)), { thread } = message;
    if (changes.length) { const step: Step = { message, change: joined(changes), by: id }; note.run(id, message.id, mailbox, thread, JSON.stringify(before(file, step, labels))); shown.steps.push(step); } else note.run(id, message.id, mailbox, thread, '{}');
    const group = plans.find((one) => one.group)?.group, was = group ? row.group(thread) : null;
    // What a person chose for the thread holds until it is over. And what a rule has put there already stands under the action that did it, so that it can be put back from there.
    const heads = group && !(was && !was.ended_at && (was.person || (was.why === BY_RULE && was.grp === group))) ? { grp: group, why: BY_RULE, due: null, person: null, at } : undefined;
    // It gives away only what nobody has.
    const to = presses.find((press) => press.do === 'own')?.person, taker = to && !row.owner(thread) ? takerOf(db, mailbox, to).person : null, has = taker ? { person: taker, at } : undefined;
    if (!heads && !has) continue;
    note.run(id, thread, mailbox, thread, JSON.stringify({ ...(heads ? { group: was } : {}), ...(has ? { owner: null } : {}), left: { ...(heads ? { group: heads } : {}), ...(has ? { owner: has } : {}) } } satisfies Before));
    if (heads) row.putGroup(mailbox, thread, heads);
    if (has) row.putOwner(mailbox, thread, has);
    shown.threads.add(thread);
  }
  return shown.steps.length || shown.threads.size ? lying(deps, null, shown) : { threads: [], gone: [], arrived: [] };
}

type Left = { action: string; rules: string[]; message: string; /** Null: this is about the thread, or its mail is not here. */ mail: StoredMessage | null; /** How it stood before, where it still stands as the rule left it. */ was: Stood };
/** What rules did in a thread, as far as it still stands like that and nobody has done something else with it since. The newest first. */
export function leftByRules({ store }: Pick<Deps, 'store'>, mailbox: string, thread: string): Left[] {
  const { db } = store, file = store.mail(mailbox), { labels } = store.mailbox(mailbox)!.can;
  /** How the thread stands, and then how it stood before the rule that has put it there: that can be the work of another rule. */
  let group = rows({ store }).group(thread);
  const owner = ownerOf(db, thread);
  const all = db.prepare(`SELECT a.id, a.what, a.at, n.message, n.before FROM action_messages n JOIN actions a ON a.id = n.action WHERE n.thread = ? AND n.before <> '{}' AND a.what ->> 'do' = 'rule' AND a.undone_at IS NULL AND ${STANDS} ORDER BY a.at DESC, a.rowid DESC`).all(thread) as { id: string; what: string; at: number; message: string; before: string }[];
  const since = db.prepare("SELECT n.before FROM action_messages n JOIN actions a ON a.id = n.action WHERE n.message = ? AND a.at >= ? AND a.id <> ? AND a.undone_at IS NULL AND a.what ->> 'do' <> 'rule'").pluck();
  return all.flatMap(({ id, what, at, message, before: json }): Left[] => {
    const noted = JSON.parse(json) as Before, mail = message === thread ? null : file.message(message), { rules } = JSON.parse(what) as Extract<ByRule, { do: 'rule' }>, left: Left = { action: id, rules, message, mail, was: {} };
    if (noted.group !== undefined && group && !group.ended_at && group.grp === noted.left?.group?.grp && group.at === noted.left.group.at) { group = noted.group; left.was.group = noted.group; }
    if (noted.owner !== undefined && owner && owner.person === noted.left?.owner?.person && owner.at === noted.left.owner.at) left.was.owner = noted.owner;
    if (!mail) return Object.keys(left.was).length ? [left] : [];
    const { was } = untouched(file, mail, noted, labels), here = labelRefs(file, mail), after = (since.all(message, at, id) as string[]).map((text) => JSON.parse(text) as Before), touched = new Set(after.flatMap((one) => [...one.addLabels ?? [], ...one.removeLabels ?? []])), on = was.removeLabels?.filter((ref) => here.includes(ref) && !touched.has(ref)) ?? [];
    // Whoever pressed something about it since has it from then on.
    if (after.some((one) => one.place !== undefined || one.sleep !== undefined)) { delete was.place; delete was.labels; }
    if (after.some((one) => one.starred !== undefined)) delete was.starred;
    if (after.some((one) => one.unread !== undefined)) delete was.unread;
    const { removeLabels: _, ...rest } = was, stands: Stood = { ...rest, ...(on.length ? { removeLabels: on } : {}) };
    return Object.keys(stands).length ? [{ ...left, was: stands }] : [];
  });
}

/** Turns around what rules did in a thread. It is the press of this person, so it can be undone like any other, and then the thread stands there because of a rule again. That a rule had its turn with this mail stays written down, and so does what the same action did in other threads. */
export function putBack(deps: Deps, who: Who, id: string, thread: string): Done {
  const { store } = deps, { db } = store, known = db.prepare('SELECT person, answer FROM actions WHERE id = ?').get(id) as { person: string; answer: string } | undefined, mailbox = mailboxOf(thread);
  if (known) { if (known.person !== who.person.id) throw new Refusal(409, 'not-allowed', 'This was done by somebody else.'); return answer(deps, who, id, JSON.parse(known.answer) as Kept); }
  const at = store.now(), done: Kept = { threads: [{ id: thread, ok: true, text: null }], undoUntil: at + UNDO_MS };
  whole(deps, [mailbox], () => {
    const file = store.mail(mailbox), { labels } = store.mailbox(mailbox)!.can, all = leftByRules(deps, mailbox, thread), row = rows(deps), shown: Shown = { mailbox, steps: [], threads: new Set(), given: [] }, note = db.prepare('INSERT OR IGNORE INTO action_messages (action, message, mailbox, thread, before) VALUES (?, ?, ?, ?, ?)');
    if (!all.length) throw new Refusal(409, 'nothing-left', 'Somebody has changed this since, so there is nothing to put back.', 'Move it by hand.');
    // Of several mails in one thread only one has put it under its heading, or given it to somebody, as it stands. The others of this rule go with it, and so do those that another rule wanted there since. What that did before, under a heading that was over by then, stays.
    const headed = all.filter((one) => one.was.group !== undefined || one.was.owner !== undefined), same = db.prepare("SELECT a.id FROM action_messages n JOIN actions a ON a.id = n.action WHERE n.thread = ? AND n.before = '{}' AND a.what ->> 'do' = 'rule' AND a.undone_at IS NULL AND (a.at >= (SELECT min(at) FROM actions WHERE id IN (SELECT value FROM json_each(?))) OR EXISTS (SELECT 1 FROM json_each(a.what, '$.rules') WHERE value IN (SELECT value FROM json_each(?))))").pluck().all(thread, JSON.stringify(headed.map((one) => one.action)), JSON.stringify(headed.flatMap((one) => one.rules))) as string[];
    const of = [...new Set([...all.map((one) => one.action), ...same])];
    db.prepare('INSERT INTO actions (id, person, what, answer, at, undo_until) VALUES (?, ?, ?, ?, ?, ?)').run(id, who.person.id, JSON.stringify({ do: 'put-back', of } satisfies ByRule), JSON.stringify(done), at, done.undoUntil);
    // What is about the thread itself is one thing, also when it had other names before.
    if (headed.length) {
      const was = Object.assign({}, ...headed.map((one) => one.was)) as Stood;
      note.run(id, thread, mailbox, thread, JSON.stringify({ ...(was.group !== undefined ? { group: row.group(thread) } : {}), ...(was.owner !== undefined ? { owner: row.owner(thread) } : {}), left: was } satisfies Before));
      if (was.group !== undefined) row.putGroup(mailbox, thread, was.group);
      if (was.owner !== undefined) row.putOwner(mailbox, thread, was.owner);
      shown.threads.add(thread);
    }
    for (const [, some] of Map.groupBy(all, (one) => one.message)) {
      const { message, mail } = some[0]!, was = Object.assign({}, ...some.map((one) => one.was)) as Stood;
      if (!mail) continue;
      // Of several rules one after the other each has put its own label on.
      const step: Step = { message: mail, change: backTo(file, mail, { ...was, ...(some.some((one) => one.was.removeLabels) ? { removeLabels: some.flatMap((one) => one.was.removeLabels ?? []) } : {}) }, labels) };
      note.run(id, message, mailbox, thread, JSON.stringify(before(file, step, labels)));
      if (step.change.place === 'inbox') row.putMute(mailbox, thread, null);
      shown.steps.push(step);
    }
    show(deps, id, shown);
  });
  deps.inside.emit('wishes', mailbox);
  return answer(deps, who, id, done);
}

const labelOf = ({ store }: Pick<Deps, 'store'>, label: string): Known['label'] => { const mailbox = mailboxOf(label), ref = store.mail(mailbox).labelRef(label); if (!ref) throw notFound(); return { ref, mailbox }; };
/** Whoever is given a thread must be a colleague, and must be able to answer in its mailbox right now. */
function taker({ auth, access, store }: Deps, who: Who, deftPerson: string): Known['own'] {
  const person = auth.colleague(who.person, deftPerson);
  if (!person) throw new Refusal(404, 'not-found', 'This person is not in your workspace.', 'Choose somebody else.');
  return { person: person.id, can: (mailbox) => mayHave(store.db, mailbox, person.id), reads: (mailbox) => access.right(person.id, mailbox) !== null };
}

/** The answer is kept, the rows in it are always as they are now. */
export function answer({ store, access }: Deps, who: Who, id: string, kept: Kept): Done {
  const team = teamOf(store, who.person);
  // Asked for each one, also when this is an old answer once more: somebody may not open the mailbox any more.
  return { id, ...kept, rows: kept.threads.flatMap((one) => { const row = access.may(who, 'read', { thread: one.id }) ? store.mail(mailboxOf(one.id)).row(one.id) : null; return row ? [rowFor(row, who.person.id, team)] : []; }) };
}
