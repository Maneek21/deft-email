/**
 * What people did here and the provider has not been told yet. The list and the thread show it at once; the provider hears it in the order it was done.
 * A wish names a mail by our own name for it, so it finds the mail also after it was moved, and after the mailbox file was filled again.
 */
import type { Deps } from '../http.ts';
import { SignedOut, SlowDown, type Change, type ChangeResult, type Ref } from '../providers/provider.ts';
import type { Changed, MailFile, RemoteState, StoredMessage } from '../store/mailbox.ts';
import { plainName } from '../store/names.ts';
import { fetchAll, samePlace, step, tellPages, together, told as shown, waitsForNamed, type Here } from './changes.ts';
import { sort } from '../threads/sort.ts';
import { carry, keepNames, sql, whole } from './file.ts';

export type Wish = { message: string; change: Change; action: string | null };
export type Row = { id: number; message: string; change: string; action: string | null; tries: number };

/** Writes wishes down. Call it in the transaction that writes down what the person did, and `inside.emit('wishes', mailbox)` after it. */
export function wish({ store }: Pick<Deps, 'store'>, mailbox: string, wishes: Wish[]): void {
  const insert = store.db.prepare('INSERT INTO wishes (mailbox, message, change, action, at, next_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const one of wishes) insert.run(mailbox, one.message, JSON.stringify(one.change), one.action, store.now(), store.now());
}

// ── How a mail stands after a change ────────────────────────────
/** The labels of a mail by the names the provider has for them. */
export const labelRefs = (file: MailFile, mail: Pick<StoredMessage, 'labels'>): string[] => mail.labels.flatMap((id) => file.labelRef(id) ?? []);
/** `labels`: like Gmail, where a mail can have many. Otherwise a folder holds the mail in place of the inbox. */
export function after(now: RemoteState, { place, unread, starred, addLabels = [], removeLabels = [] }: Change, labels: boolean): RemoteState {
  const next = { ...now, unread: unread ?? now.unread, starred: starred ?? now.starred };
  if (labels) return { ...next, place: place ?? now.place, labels: [...new Set([...now.labels.filter((one) => !removeLabels.includes(one)), ...addLabels])] };
  if (removeLabels.some((one) => now.labels.includes(one))) { next.labels = []; next.place = 'inbox'; }
  if (addLabels.length) { next.labels = [addLabels.at(-1)!]; next.place = 'archive'; }
  if (place) { next.place = place; next.labels = []; }
  return next;
}

/** Lays the wishes that still wait over what the provider said, so that nothing jumps back while it has not heard them. Labels change only when a wish names a place or a label: a folder that just got another name can miss in our list for a moment. */
export function lay({ store }: Pick<Deps, 'store'>, mailbox: string): Changed {
  const waiting = store.db.prepare('SELECT message, change FROM wishes WHERE mailbox = ? ORDER BY id').all(mailbox) as Pick<Row, 'message' | 'change'>[];
  if (!waiting.length) return { threads: [], gone: [], arrived: [] };
  const file = store.mail(mailbox), states = new Map<string, { ref: Ref; state: RemoteState; labels?: boolean } | null>(), { labels } = store.mailbox(mailbox)!.can;
  for (const { message, change: text } of waiting) {
    const change = JSON.parse(text) as Change;
    let one = states.get(message);
    if (one === undefined) { const mail = file.message(message); one = mail && { ref: mail.ref, state: { place: mail.remotePlace, labels: labelRefs(file, mail), unread: mail.unread, starred: mail.starred } }; }
    if (one) { one.state = after(one.state, change, labels); if (change.place || change.addLabels || change.removeLabels) one.labels = true; }
    states.set(message, one);
  }
  return file.change([...states.values()].flatMap((one) => (one ? [{ ref: one.ref, ...one.state, labels: one.labels ? one.state.labels : undefined }] : [])));
}

// ── Telling the provider ────────────────────────────────────────
const AT_ONCE = 200, LOOK_AT = 1000;
/** After something went wrong the sync waits this long, and twice as long each time after. Tests make it shorter. */
export const PAUSE = { ms: 1000 };
/** So often the provider is asked for one thing while it answers everything else. After that it counts as a no. */
const PATIENCE = 6;
/** So long a wish waits whose mail may be one that the provider can not give now. */
const MISSED = 60_000;
export type Told = {
  /** A mail was not where we thought. After the next look it is asked for once more. */
  again: boolean;
  /** Something could not be asked. Only when the provider answers other questions is that a reason to give up one day. */
  broke: { error: unknown; wishes: number[] } | null;
};

/**
 * Tells the provider, the oldest first. Several mails that get the same change go in one call; what was done to one mail always stays in its order.
 * `complete`: all of the mailbox is here, and the last look was not broken off. Before that, a mail that is not here may still come (a move takes it away first and brings it a moment later),
 * and its wishes wait for it. Another mail can have its name for a while then, so the provider is told only about mail that is surely the one that was meant.
 * `asked`: wishes for mail that was not at its place, with that place and the number of looks there had been then. It is given up only when a whole look has begun after that, with everything here, and the mail has not moved again.
 * With everything here two mails can still have the same headers and no text yet, and nobody knows which of them has which name. Then those texts are fetched first. When they do not come, nothing is done to either, and the person hears it.
 * What people do meanwhile is told in the next round, so that somebody who does a lot does not hold up new mail.
 */
export type Asked = Map<number, { ref: Ref | null; looks: number }>;
export async function tell(here: Here, complete: boolean, asked: Asked): Promise<Told> {
  const { deps, mailbox, provider, signal, file } = here, { db, now } = deps.store, told: Told = { again: false, broke: null }, passed = new Set<number>(), last = (db.prepare('SELECT max(id) FROM wishes').pluck().get() as number | null) ?? 0;
  const due = db.prepare(`SELECT id, message, change, action, tries, at FROM wishes AS w WHERE mailbox = ? AND id <= ? AND next_at <= ? AND NOT EXISTS (SELECT 1 FROM wishes WHERE mailbox = w.mailbox AND message = w.message AND id < w.id) ORDER BY id LIMIT ${LOOK_AT}`);
  const drop = db.prepare('DELETE FROM wishes WHERE id = ?');
  /** Looked for long enough: a look that began after it was missed at this place has ended. Otherwise it is noted, and looked for once more. */
  const enough = (id: number, ref: Ref | null): boolean => { const before = asked.get(id); if (complete && before?.ref === ref && before.looks < here.looks) return true; if (!complete || before?.ref !== ref) asked.set(id, { ref, looks: here.looks }); return false; };
  // A mail that stood here twice can go by its other name now (see `keepNames`), also after the file was filled again. What was done to the self that is gone is meant for the one that is left, in the order it was done. Its text says that it is the same mail and not another one with the same headers.
  const text = db.prepare('SELECT body FROM pins WHERE message = ?').pluck();
  if (complete) for (const message of db.prepare('SELECT DISTINCT message FROM wishes WHERE mailbox = ?').pluck().all(mailbox) as string[]) {
    const self = file.hasMessage(message) ? undefined : sql(file, 'SELECT name FROM messages WHERE plain = ? AND body_mark = ? ORDER BY length(name), name').get(plainName(message), text.get(message) ?? null) as { name: string } | undefined;
    if (self) db.transaction(() => carry(db, message, self.name))();
  }
  const wait = ({ id }: { id: number }) => { passed.add(id); db.prepare('UPDATE wishes SET tries = tries + 1, next_at = ? + ? * (1 << min(tries, 8)) WHERE id = ?').run(now(), PAUSE.ms, id); };
  /** The provider has mail that it can not give now. Nobody knows whether it is the one that is missed, or the one that is meant by a name that another mail has now. */
  const hidden = waitsForNamed(file);
  const doubtful = () => (complete ? due.all(mailbox, last, now()) as (Row & { at: number })[] : []).flatMap((row) => { const refs = file.unproved(row.message, row.at, hidden); return refs.length ? [{ row, refs }] : []; });
  const before = doubtful(), texts = new Set(before.flatMap((one) => one.refs)), known = new Set(before.map((one) => one.row.id));
  if (texts.size) {
    const later = new Set<Ref>();
    // One alone comes whole, however large it is.
    for (const ref of texts) await fetchAll(here, [ref], { old: true, withheld: later }, 'first', undefined, later);
    // One whose time has come only meanwhile was not asked for. It has its turn in the next round.
    const [waits, never] = [true, false].map((yes) => doubtful().filter((one) => known.has(one.row.id) && one.refs.some((ref) => later.has(ref)) === yes));
    for (const { row } of waits!) wait(row);
    const no = never!.map(({ row }) => ({ ...row, mail: file.message(row.message)!, text: 'There is another mail with the same head, and nobody can say which of the two you meant.' }));
    const still = new Set<Ref>(), there = new Map((no.length ? await provider.get(no.map((one) => one.mail.ref), signal, still) : []).map((one) => [one.ref, one]));
    // Nobody can say now how it stands there, so nobody can put it back here either.
    for (const row of no) if (still.has(row.mail.ref)) wait(row);
    const said = no.filter((row) => !still.has(row.mail.ref));
    if (said.length) refuse(here, said, there);
  }
  const defer = db.prepare('UPDATE wishes SET next_at = ? WHERE id = ?');
  for (;;) {
    const some: (Row & { mail: StoredMessage })[] = [], gone: number[] = [], rests: number[] = [];
    for (const row of due.all(mailbox, last, now()) as (Row & { at: number })[]) {
      if (passed.has(row.id) || (some[0] && some[0].change !== row.change)) continue;
      const mail = file.message(row.message);
      if (!mail && hidden) { rests.push(row.id); continue; }
      if (!mail) { if (enough(row.id, null)) gone.push(row.id); else { passed.add(row.id); told.again ||= complete; } continue; }
      if (!complete && !file.surely(row.message)) { passed.add(row.id); continue; }
      // One that has just become the first for its mail: it was not among those that were looked at above. The next round begins with it.
      if (complete && file.unproved(row.message, row.at, hidden).length) { passed.add(row.id); told.again = true; continue; }
      some.push({ ...row, mail });
      // What went wrong before goes alone, so that one bad mail does not hold up the others.
      if (some.length === (some[0]!.tries > 1 ? 1 : AT_ONCE)) break;
    }
    // Whoever is not here any more cannot be told about.
    if (gone.length) db.transaction(() => { for (const id of gone) { drop.run(id); asked.delete(id); } })();
    // Not at every round, and whoever comes after them has its turn.
    if (rests.length) db.transaction(() => { for (const id of rests) defer.run(now() + MISSED, id); })();
    if (!some.length) { if (gone.length || rests.length) continue; return told; }

    await here.may();
    let answers: ChangeResult[];
    try { answers = await provider.apply(some.map((one) => one.mail.ref), JSON.parse(some[0]!.change) as Change, signal); }
    catch (error) {
      if (signal.aborted || error instanceof SignedOut || error instanceof SlowDown) throw error;
      told.broke = { error, wishes: some.map((one) => one.id) };
      return told;
    }
    const byRef = new Map(answers.map((one) => [one.ref, one])), not = some.filter((one) => byRef.get(one.mail.ref)?.ok !== true);
    // The new places first. If the server stops right here, the same wish is told once more and changes nothing.
    step(here, () => {
      const moved = answers.flatMap(({ ref, newRef, ok }) => (ok && newRef ? [{ ref, newRef }] : []));
      for (const one of some) if (!not.includes(one)) drop.run(one.id);
      if (moved.length) shown(here, [keepNames(deps, file, moved.flatMap((one) => [one.ref, one.newRef]), () => file.moved(moved))]);
      // Nothing may be told of it any more: what this mail went through can have been told while the wish still lay over it.
      const other = answers.flatMap(({ ref, newRef, ok, place, labels }) => (ok && place ? [{ ref: newRef ?? ref, place, ...(labels ? { labels } : {}) }] : []));
      if (other.length) shown(here, [file.change(other), lay(deps, mailbox)]);
    });
    if (!not.length) continue;
    const later = new Set<Ref>(), there = new Map((await provider.get(not.map((one) => one.mail.ref), signal, later)).map((one) => [one.ref, one]));
    // Nobody says now how it stands. So the wish waits.
    const waits = not.filter((one) => later.has(one.mail.ref)), rest = not.filter((one) => !waits.includes(one));
    for (const one of waits) wait(one);
    const over = rest.filter((one) => !there.has(one.mail.ref) && enough(one.id, one.mail.ref)), no = rest.filter((one) => there.has(one.mail.ref) || (!hidden && over.includes(one))), elsewhere = rest.filter((one) => !no.includes(one) && !over.includes(one));
    // After a change of the way in it can be the very one that can not be given now.
    if (hidden) for (const { id } of over) defer.run(now() + MISSED, id);
    // Somebody moved it a moment ago. The next look finds it at its new place, and what the person did here comes last. Only when a whole look has found nothing it is gone. While not all of the mailbox is here, that look comes in its own time.
    for (const { id } of elsewhere) { passed.add(id); told.again ||= complete; }
    for (const { id } of no) asked.delete(id);
    refuse(here, no.map((one) => ({ ...one, text: byRef.get(one.mail.ref)?.text ?? 'The mail server did not do it.' })), there);
  }
}

/** Puts back what the provider does not do, and says so: to whoever did it, and in the answer that is kept for this press. The groups are worked out anew: what is back asks for something again. */
export function refuse(here: Pick<Here, 'deps' | 'mailbox' | 'file'> & { way?: number }, no: (Row & { mail: StoredMessage; text: string })[], there: Map<Ref, RemoteState>): void {
  const { deps, mailbox, file } = here, { db } = deps.store, doer = db.prepare("SELECT person, what ->> 'do' = 'rule' AND undo_until IS NULL AS ruled FROM actions WHERE id = ?");
  if (!no.length) return;
  whole(deps, [mailbox], () => {
    samePlace(here);
    const drop = db.prepare('DELETE FROM wishes WHERE id = ?'), read = db.prepare('SELECT answer FROM actions WHERE id = ?').pluck(), write = db.prepare('UPDATE actions SET answer = ? WHERE id = ?'), noted = db.prepare('SELECT thread FROM action_messages WHERE action = ? AND message = ?').pluck();
    const first = file.change(no.flatMap(({ mail, id }) => {
      drop.run(id);
      const now = there.get(mail.ref);
      return now ? [{ ref: mail.ref, place: now.place, labels: now.labels, unread: now.unread, starred: now.starred }] : [];
    }));
    for (const [action, some] of Map.groupBy(no, (one) => one.action)) {
      // That a mail was deleted elsewhere is no news for the screen: it goes from there by itself.
      const told = some.filter((one) => there.has(one.mail.ref)), [first] = told, by = action === null ? undefined : doer.get(action) as { person: string; ruled: number } | undefined, person = by?.person ?? deps.store.mailbox(mailbox)!.person;
      if (first) deps.events.say({
        is: 'refused', mailbox, action, threads: [...new Set(told.map((one) => one.mail.thread))], fix: 'It is shown as it is there. Try it again, or do it on the site of your mail provider.',
        text: `Your mail provider did not do ${by?.ruled ? `what a rule did with “${first.mail.subject || '(no subject)'}”` : told.length === 1 ? `what you did with “${first.mail.subject || '(no subject)'}”` : `${told.length} of your changes`}. ${first.text}`,
      }, { mailbox, person });
      const kept = action && read.get(action) as string | undefined;
      if (!kept) continue;
      const answer = JSON.parse(kept) as { threads: { id: string; ok: boolean; text: string | null }[] }, texts = new Map(some.map((one) => [(noted.get(action, one.message) as string | undefined) ?? one.mail.thread, one.text]));
      write.run(JSON.stringify({ ...answer, threads: answer.threads.map((one) => (texts.has(one.id) ? { ...one, ok: false, text: texts.get(one.id)! } : one)) }), action);
      // What was not put back stands there because of a rule as before, and can be put back once more.
      for (const one of some) db.prepare("DELETE FROM action_messages WHERE action = ? AND message = ? AND EXISTS (SELECT 1 FROM actions WHERE id = action AND what ->> 'do' = 'put-back')").run(action, one.message);
    }
    const threads = no.map((one) => one.mail.thread).filter((thread) => file.hasThread(thread));
    const now = together([first, lay(deps, mailbox)]);
    tellPages(deps, mailbox, together([now, sort(deps, mailbox, [...now.threads, ...threads].filter((thread) => file.hasThread(thread))), { threads, gone: [], arrived: [] }]));
  });
}

/** The provider answered other questions and not this one. It is asked again later and later, and one day it counts as a no. Not while the provider says nothing about the mail itself: then the wish waits for that. */
export async function struck(here: Here, { error, wishes }: NonNullable<Told['broke']>): Promise<void> {
  const { deps, file, provider, signal } = here, { db, now } = deps.store, given: (Row & { mail: StoredMessage; text: string })[] = [], text = (error as { text?: unknown }).text;
  for (const id of wishes) {
    const row = db.prepare('UPDATE wishes SET tries = tries + 1, next_at = ? + ? * (1 << min(tries, 8)) WHERE id = ? RETURNING id, message, change, action, tries').get(now(), PAUSE.ms, id) as Row | undefined, mail = row && file.message(row.message);
    if (row && mail && row.tries >= PATIENCE) given.push({ ...row, mail, text: typeof text === 'string' ? text : 'The mail server did not do it.' });
  }
  if (!given.length) return;
  const later = new Set<Ref>(), there = new Map((await provider.get(given.map((one) => one.mail.ref), signal, later)).map((one) => [one.ref, one]));
  refuse(here, given.filter((one) => !later.has(one.mail.ref)), there);
}
