/**
 * "Tell me if nobody answers." It hangs on a mail of the person that went: a row waits beside the mail on its way (`outgoing`) and begins to run when that has gone. It is theirs alone, also in a shared mailbox.
 * It has no clock of its own: the one that wakes what sleeps (snooze.ts) rings for it too. But only a look at the provider can say that nobody has answered, so it is settled at the end of one (sync/keep.ts).
 * That way it comes once, and never too early, also when the server was off or the mailbox is filled anew.
 */
import type { Remind } from '../../shared/types.ts';
import type { View } from '../content/index.ts';
import { momentIn } from '../content/zones.ts';
import type { Deps } from '../http.ts';
import { cameBack, type Back } from '../push/index.ts';
import { copyInSent } from '../send/ours.ts';
import type { OutgoingRow } from '../send/outgoing.ts';
import type { Db } from '../store/file.ts';
import type { Changed, MailFile, StoredMessage } from '../store/mailbox.ts';
import { NOT_GONE } from '../store/outgoing.ts';
import { tellPages } from '../sync/changes.ts';
import { sql, whole } from '../sync/file.ts';

/** What an action changes about it. `since`: when the mail went. `back_at`: when the person was told. */
export type Running = { outgoing: string | null; since: number; until: number; back_at: number | null; automatic: number };
type Row = Running & { id: number; person: string; mailbox: string; thread: string | null };
const COLUMNS = 'id, person, mailbox, outgoing, thread, since, until, back_at, automatic', NOTHING: Changed = { threads: [], gone: [], arrived: [] };
/** In the morning of a day it comes at the same hour as what was snoozed. */
const MORNING = 8;

/** When it comes, for a mail that went at `since`. A time that has passed by then counts from the going too: as long after it as it was after the press. One that lay before the press already says nothing about this mail, and then it is the next morning. */
export function untilOf(wish: Remind & { zone?: string; pressed: number }, since: number): number {
  if ('at' in wish && wish.at > wish.pressed) return wish.at > since ? wish.at : since + wish.at - wish.pressed;
  const say = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(since);
  let zone = wish.zone ?? 'UTC', date: string;
  try { date = say(zone); } catch { date = say(zone = 'UTC'); }
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number), then = new Date(Date.UTC(year, month - 1, day + ('at' in wish ? 1 : wish.days)));
  return momentIn({ year: then.getUTCFullYear(), month: then.getUTCMonth() + 1, day: then.getUTCDate(), hour: MORNING, minute: 0, second: 0 }, zone);
}

// ── While the mail is on its way ────────────────────────────────
/** In the step that writes the mail down. Nothing runs yet. */
export function wishFor(db: Db, mail: { outgoing: string; person: string; mailbox: string; thread: string | null }, wish: Remind, zone: string | undefined, pressed: number): void {
  db.prepare('INSERT INTO reminders (person, mailbox, outgoing, thread, wish) VALUES (?, ?, ?, ?, ?)').run(mail.person, mail.mailbox, mail.outgoing, mail.thread, JSON.stringify({ ...wish, ...(zone ? { zone } : {}), pressed }));
}
/** After every change to a mail on its way: it runs from when the mail has gone, and ends with one that did not go. Of a mail nobody is sure about it knows nothing. Safe to call again. Gives back the thread in which it runs or somebody waited: the row there is another one now. */
export function follow(deps: Pick<Deps, 'store'>, outgoing: string): string | null {
  const { db, now } = deps.store, one = db.prepare('SELECT id, wish FROM reminders WHERE outgoing = ? AND since IS NULL').get(outgoing) as { id: number; wish: string } | undefined;
  const mail = db.prepare(`SELECT *, ${NOT_GONE} AS no FROM outgoing WHERE id = ? AND kind = 'mail'`).get(outgoing) as (OutgoingRow & { no: number }) | undefined, went = mail && (mail.state === 'accepted' || mail.state === 'partly');
  if (one && mail?.no) db.prepare('DELETE FROM reminders WHERE id = ?').run(one.id);
  if (!went) return null;
  // After a stop, or set back to a copy, the server learns late that it went, and there can be an answer since. So it counts from when it began to go, or was to go.
  const since = Math.min(mail.settled_at ?? now(), mail.started_at ?? mail.goes_at), thread = mail.thread ?? copyInSent(deps, mail)?.thread ?? null;
  // Whoever writes once more has seen to what came back. A new wish takes the place of the one before.
  if (thread) db.prepare('DELETE FROM reminders WHERE thread = ? AND person = ? AND since IS NOT NULL AND since < ? AND (? OR back_at <= ?)').run(thread, mail.person, since, Number(one !== undefined), since);
  // Whoever waited here for an answer to an older mail has a colleague who sees to it now. A second try for those who did not get a mail is no new word.
  if (thread && mail.again_of === null) db.prepare('DELETE FROM reminders WHERE thread = ? AND person <> ? AND since < ?').run(thread, mail.person, since);
  if (one && newerIn(db, thread, mail.person, since)) db.prepare('DELETE FROM reminders WHERE id = ?').run(one.id);
  else if (one) db.prepare('UPDATE OR REPLACE reminders SET thread = ?, since = ?, until = ? WHERE id = ?').run(thread, since, untilOf(JSON.parse(one.wish) as Parameters<typeof untilOf>[0], since), one.id);
  return thread;
}
/** Of two in one thread the one that hangs on the later mail counts. */
const newerIn = (db: Db, thread: string | null, person: string, since: number): boolean => db.prepare('SELECT 1 FROM reminders WHERE thread = ? AND person = ? AND since > ?').get(thread, person, since) !== undefined;
/** The mails on which one hangs that does not run yet. At the start each is told once more (`tellOutgoing`): the server may have stopped between what became of a mail and this. */
export const hanging = ({ store }: Pick<Deps, 'store'>): string[] => store.db.prepare('SELECT outgoing FROM reminders WHERE since IS NULL').pluck().all() as string[];

// ── Who has answered ────────────────────────────────────────────
/** Written by nobody: out of office, a bounce, a receipt. The words are how some servers begin the subject of one without saying so in its head. */
const AWAY = /^(?:automatic reply|auto[- ]?reply|autoreply|out of (?:the )?office|automatische antwort|abwesenheits\w*|réponse automatique|respuesta automática|risposta automatica|resposta automática|autosvar|automatisch antwoord)\b/i, MACHINE = /^(?:mailer-daemon|postmaster|(?:do-?)?no(?:t-?)?-?reply)(?=[@+._-])/i;
export const isAutomatic = ({ from, subject }: Pick<StoredMessage, 'from' | 'subject'>, view: Pick<View, 'automatic'> | null): boolean => (view?.automatic ?? false) || !from.email.trim() || MACHINE.test(from.email.trim()) || AWAY.test(subject.trim());

/** A colleague who has written on out of the same mailbox is somebody else too. Their mail counts from the same moment as one's own (`follow`): that it went can have become known much later. */
const BY_OTHERS = "SELECT 1 FROM outgoing WHERE thread = ? AND person <> ? AND kind = 'mail' AND again_of IS NULL AND state IN ('accepted', 'partly') AND min(settled_at, coalesce(started_at, goes_at)) > ? LIMIT 1";
/** What came in this thread since that mail went. A mail that lies in spam answers nothing. What lay there before our mail went answers nothing either, also when that had an earlier hour in its head. The mail server can have another clock than we, so one that names our mail is an answer, whatever its time says. */
function cameSince(deps: Pick<Deps, 'store'>, file: MailFile, { thread, since, outgoing, person }: Pick<Row, 'thread' | 'since' | 'outgoing' | 'person'>, came: Came[] = []): 'answer' | 'automatic' | null {
  if (deps.store.db.prepare(BY_OTHERS).get(thread, person, since)) return 'answer';
  const own = outgoing === null ? '' : (deps.store.db.prepare('SELECT message_id FROM outgoing WHERE id = ?').pluck().get(outgoing) as string | undefined ?? '').replace(/[<>]/g, '');
  const some = sql(file, "SELECT name FROM messages m WHERE thread = ? AND mine = 0 AND remote_place <> 'spam' AND (at > ? OR name IN (SELECT value FROM json_each(?)) OR EXISTS (SELECT 1 FROM names n WHERE n.message = m.id AND n.id = ?)) ORDER BY at DESC LIMIT 200").pluck().all(thread, since, JSON.stringify(came.filter((one) => one.names.includes(own)).map((one) => one.name)), own) as string[];
  return !some.length ? null : some.every((name) => isAutomatic(file.message(name)!, file.part<View>(name, 'view'))) ? 'automatic' : 'answer';
}
/** Whether anybody but this person has written in this thread since then. */
export const answeredSince = (deps: Pick<Deps, 'store'>, mailbox: string, thread: string, person: string, one: Pick<Running, 'since' | 'outgoing'>): boolean => cameSince(deps, deps.store.mail(mailbox), { ...one, thread, person }) === 'answer';

/** A mail that has just come in, and the Message-IDs that it names. Not every kind of mailbox keeps those. */
type Came = { thread: string; name: string; names: string[] };
/** Mail has come in: whoever waited for an answer in these threads has one, and is not told. Call it inside `whole`. Gives back the threads whose rows are others now. */
export function answered(deps: Pick<Deps, 'store'>, mailbox: string, came: Came[]): string[] {
  const { db } = deps.store, file = deps.store.mail(mailbox), all = db.prepare(`SELECT ${COLUMNS} FROM reminders WHERE thread = ? AND since IS NOT NULL`), over: string[] = [];
  for (const thread of new Set(came.map((one) => one.thread))) for (const one of all.all(thread) as Row[]) {
    const what = cameSince(deps, file, one, came);
    if (what === 'answer') { db.prepare('DELETE FROM reminders WHERE id = ?').run(one.id); over.push(thread); }
    // Kept, because later nobody may know any more that it named our mail.
    else if (what === 'automatic' && !one.automatic) { db.prepare('UPDATE reminders SET automatic = 1 WHERE id = ?').run(one.id); over.push(thread); }
  }
  return over;
}
/** The copy of a new mail has come into Sent, so what hangs on it knows its thread now. Call it inside `whole`. */
export function found(deps: Pick<Deps, 'store'>, mailbox: string): string[] {
  const { db } = deps.store, loose = db.prepare('SELECT id, outgoing, person, since FROM reminders WHERE mailbox = ? AND thread IS NULL AND since IS NOT NULL').all(mailbox) as { id: number; outgoing: string; person: string; since: number }[], threads: string[] = [];
  for (const { id, outgoing, person, since } of loose) {
    const mail = db.prepare('SELECT * FROM outgoing WHERE id = ?').get(outgoing) as OutgoingRow | undefined, thread = mail && copyInSent(deps, mail)?.thread;
    if (!thread) continue;
    if (newerIn(db, thread, person, since)) db.prepare('DELETE FROM reminders WHERE id = ?').run(id); else db.prepare('UPDATE OR REPLACE reminders SET thread = ? WHERE id = ?').run(thread, id);
    threads.push(thread);
  }
  return threads;
}

// ── When the time has come ──────────────────────────────────────
/** The next one that is due after this moment. Those that were due before wait for a look at the provider, which comes by itself. */
export const nextToRemind = ({ store }: Pick<Deps, 'store'>, mailbox: string, after: number): number | null => store.db.prepare('SELECT min(until) FROM reminders WHERE mailbox = ? AND back_at IS NULL AND until > ?').pluck().get(mailbox, after) as number | null;

/** After a look at the provider that began at `looked` and found all there is: whoever had no answer by then is told, and what was answered is over. A computer can sleep in the middle of it, so what is due since is for the next look. */
export function remindDue(deps: Pick<Deps, 'store' | 'events' | 'access'>, mailbox: string, looked: number): void {
  const { store } = deps, { db } = store, at = store.now(), due = db.prepare(`SELECT ${COLUMNS} FROM reminders WHERE mailbox = ? AND back_at IS NULL AND until <= ? AND thread IS NOT NULL`);
  if (!due.get(mailbox, looked)) return;
  whole(deps, [mailbox], () => {
    const file = store.mail(mailbox), drop = db.prepare('DELETE FROM reminders WHERE id = ?'), threads = new Set<string>(), told: Back[] = [], last = sql(file, "SELECT name FROM messages WHERE thread = ? AND remote_place NOT IN ('spam', 'bin') ORDER BY at DESC, name DESC LIMIT 1").pluck();
    for (const one of due.all(mailbox, looked) as Row[]) {
      const thread = one.thread!, came = cameSince(deps, file, one), message = last.get(thread) as string | undefined;
      // Its mail was deleted, or whoever waited may not read it any more: then there is nobody and nothing to come back to.
      if (came === 'answer' || message === undefined || deps.access.right(one.person, mailbox) === null) drop.run(one.id);
      else { db.prepare('UPDATE reminders SET back_at = ?, automatic = ? WHERE id = ?').run(at, Number(came === 'automatic' || one.automatic), one.id); told.push({ thread, message, until: one.until, person: one.person }); }
      if (file.hasThread(thread)) threads.add(thread);
    }
    cameBack(deps, mailbox, 'nobody', told);
    tellPages(deps, mailbox, threads.size ? file.refresh([...threads]) : NOTHING);
  });
}

// ── What a person does about it ─────────────────────────────────
export const rowsOf = (db: Db) => ({
  of: (thread: string, person: string) => (db.prepare('SELECT outgoing, since, until, back_at, automatic FROM reminders WHERE thread = ? AND person = ? AND since IS NOT NULL').get(thread, person) as Running | undefined) ?? null,
  put(mailbox: string, thread: string, person: string, row: Running | null) {
    db.prepare('DELETE FROM reminders WHERE thread = ? AND person = ? AND since IS NOT NULL').run(thread, person);
    // The mail it hung on can have been thrown away with what is old.
    if (row) db.prepare('INSERT INTO reminders (person, mailbox, thread, outgoing, since, until, back_at, automatic) VALUES (?, ?, ?, (SELECT id FROM outgoing WHERE id = ?), ?, ?, ?, ?)').run(person, mailbox, thread, row.outgoing, row.since, row.until, row.back_at, row.automatic);
  },
});
/** The last mail of ours in this thread, when nobody has answered it yet: when it went, and which one it is. Null when there is none, or when it is not known yet that it went. */
export function lastOfOurs(deps: Pick<Deps, 'store'>, mailbox: string, thread: string, person: string): Pick<Running, 'since' | 'outgoing'> | null {
  const file = deps.store.mail(mailbox), at = sql(file, 'SELECT max(at) FROM messages WHERE thread = ? AND mine = 1').pluck().get(thread) as number | null;
  // Its copy may not lie in Sent yet.
  const mail = deps.store.db.prepare("SELECT id, settled_at FROM outgoing WHERE thread = ? AND kind = 'mail' AND state IN ('accepted', 'partly') ORDER BY settled_at DESC LIMIT 1").get(thread) as { id: string; settled_at: number | null } | undefined;
  const one = mail && (at === null || (mail.settled_at ?? 0) > at) ? { since: mail.settled_at ?? 0, outgoing: mail.id } : at === null ? null : { since: at, outgoing: null };
  return one && !answeredSince(deps, mailbox, thread, person, one) ? one : null;
}
