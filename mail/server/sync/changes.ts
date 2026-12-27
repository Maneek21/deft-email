/** What the provider tells, put into the mailbox file and told to the pages. */
import { FORM, readForStoreApart, readOptionsFor } from '../content/index.ts';
import type { Deps } from '../http.ts';
import { wayOf } from '../mailboxes/way.ts';
import { arrived } from '../push/index.ts';
import { NotNow, type MailProvider, type Ref, type RemoteChange, type RemoteMessage } from '../providers/provider.ts';
import { total, type Changed, type MailFile, type NewMail, type RemoteState } from '../store/mailbox.ts';
import { isHeadless, marksOf, messageName, plainName, type Marks } from '../store/names.ts';
import { hush, isMuted, unmute } from '../threads/mute.ts';
import { answered, found } from '../threads/remind.ts';
import { wake } from '../threads/snooze.ts';
import { isNew, keepWaiting, onArrival, waiting } from '../rules/run.ts';
import { byRules } from '../threads/actions.ts';
import { calledOf, note, ownOf, saidBy, sort, wentAt } from '../threads/sort.ts';
import { door, type Which } from './gate.ts';
import { fileOf, isNoFaultOfMail, keepNames, sql, whole } from './file.ts';
import { lay, PAUSE, wish } from './wishes.ts';

export type Here = {
  deps: Deps; mailbox: string; provider: MailProvider; signal: AbortSignal;
  /** The file at the beginning of the round. When it was thrown away in between, the round ends there and the next one begins with the new file. */
  file: MailFile;
  /** The way in that `provider` belongs to. When the mailbox has changed it meanwhile, nothing that still comes by the old one is written. */
  way: number;
  /** Asked before each thing the provider is asked: Deft must still let the person in, and somebody may have ended the work. */
  may(): Promise<void>;
  /** A mail has a label nobody told us about, or a folder went away: the labels are asked for again. */
  relabel: boolean;
  /** Labels that were asked for once and that nobody knows: some providers hide a label from us and still name it on a mail. */
  strangers: Set<string>;
  /** Mail that could not be stored in the round before. When it fails once more it is left out. */
  failed?: Set<Ref>;
  /** How many looks have come to their end, to know whether one has happened since something else. */
  looks: number;
  /** While everything is compared: places that were empty when the provider listed them. They are cleared at the end, so that a mail that moves meanwhile finds its old self. */
  gone?: Set<Ref>;
  /** The mails that had their turn with the rules of this mailbox in this look, by their names without a number. */
  ruled?: Set<string>;
  /** Tells the provider what waits. A pile of mail that rules file does not wait for the end of the look: each step goes through all that waits. */
  hear?: () => Promise<void>;
};

const MINUTE = 60_000, DAY = 86_400_000;
/** The server does nothing else while mail is read and stored, so it is done in small pieces: about this long, then others have their turn. How many mails that are is learned on the way. */
const PIECE_MS = 20, PIECE = 40, FEW = 5;
/** So many mails are filed by rules before the provider is told in between. */
const PILE = 100;
let size = 20;
/** How many mails go together after so many took so long. A part of the time is the same for one mail and for ten: the disk, and what people did that still waits. So a few go together, also when that takes somewhat longer, unless they are slow themselves. */
export const nextSize = (size: number, ms: number): number => (ms <= PIECE_MS ? Math.min(PIECE, size + 1 + (size >> 2))
  : ms <= 3 * PIECE_MS ? (size < FEW ? size + 1 : Math.max(FEW, Math.floor((size * PIECE_MS) / ms))) : Math.max(1, size >> 1, Math.floor((size * PIECE_MS) / ms)));
const breathe = () => new Promise<void>((done) => { setImmediate(done); });
const NOTHING: Changed = { threads: [], gone: [], arrived: [] };
export const samePlace = ({ deps: { store }, mailbox, file, way }: Pick<Here, 'deps' | 'mailbox' | 'file'> & { way?: number }): void => {
  if (store.mail(mailbox) !== file) throw new Error('the file of this mailbox was thrown away meanwhile');
  if (way !== undefined && wayOf(store, mailbox) !== way) throw new Error('this mailbox has another way in by now');
};

/** One step of the sync: whole or not at all, and only into the file and for the way in it began with. */
export const step = <T>(here: Here, work: () => T): T => whole(here.deps, [here.mailbox], () => { samePlace(here); return work(); });

// ── Mail comes in ───────────────────────────────────────────────
type Come = { remote: RemoteMessage; marks: Marks; plain: string };
type Ready = Come & { /** Null: it is here already and only how it stands is news. */ read: NewMail['read'] | null; /** The same mail under the ref it had before. */ was: Ref | null };
export type Coming = { /** Mail that is not new to the person. */ old?: boolean; /** Refs that are not there any more. A mail that comes under a new one takes the place of its old self. */ gone?: Set<Ref>; /** Takes the mail of which only the text does not come now, and not because of the mail. */ withheld?: Set<Ref> };

/**
 * Puts mail in and tells the pages. Each piece is one change: the mail, its thread and group, what people did with it, and the event.
 * Mail is read in a thread of its own first. What is here can change meanwhile, so only after that it is looked at what each mail is.
 */
export async function put(here: Here, messages: RemoteMessage[], coming: Coming = {}): Promise<Changed> {
  const { file, mailbox, deps } = here, options = readOptionsFor(deps, mailbox), all: Changed[] = [], known = sql(file, 'SELECT whole, plain FROM messages WHERE ref = ?');
  /** What each mail is. One that comes under a new ref takes the place of one old self, and the next copy of it finds the others. */
  const standing = (some: Come[]) => {
    const free = new Set(coming.gone);
    return some.map((one) => {
      const { remote, marks, plain } = one, was = free.size ? twin(file, plain, marks.body, free) : null, there = known.get(was ?? remote.ref) as { whole: number; plain: string } | undefined;
      if (was) free.delete(was);
      return { ...one, was, kept: there !== undefined && (there.whole === 1 || (!remote.raw && (marks.headless || !isHeadless(there.plain)))) };
    });
  };
  for (let at = 0; at < messages.length;) {
    samePlace(here);
    const most = size, some = messages.slice(at, at + most).flatMap((remote): Come[] => {
      try { const marks = marksOf(remote); return [{ remote, marks, plain: messageName(mailbox, marks) }]; } catch (error) { leaveOut(here, remote.ref, error); return []; }
    });
    at += most;
    if (!some.length) continue;
    const reads = new Map<RemoteMessage, NewMail['read']>();
    let now = standing(some);
    // While one is read, another mail can go and leave its name. Then this one has to be read after all.
    for (let missing = now; (missing = now.filter((one) => !one.kept && !reads.has(one.remote))).length; now = standing(some)) {
      await Promise.all(missing.map(async ({ remote }) => { reads.set(remote, await readForStoreApart(remote, options)); }));
      samePlace(here);
    }
    const began = performance.now(), ready = now.map(({ kept, ...one }): Ready => { if (one.was) coming.gone!.delete(one.was); return { ...one, read: kept ? null : reads.get(one.remote)! }; }), ruled = here.ruled?.size ?? 0;
    all.push(...storeAll(here, ready, coming.old ?? false));
    // The provider hears of it at once, as of the press of a person.
    const done = here.ruled?.size ?? 0;
    if (done > ruled) deps.inside.emit('wishes', mailbox);
    if (Math.floor(done / PILE) > Math.floor(ruled / PILE)) await here.hear?.();
    const took = performance.now() - began;
    // Fewer than were asked for say something only when they were slow.
    if (some.length === most || took > 3 * PIECE_MS) size = nextSize(some.length, took);
    await breathe();
  }
  return together(all);
}

/**
 * Stores a piece in one step. When that fails and neither a file nor the disk is at fault, each mail has a step of its own. The one that fails there too has a second try in the next round, because some faults pass.
 * After that it is left out. So one mail never stops a mailbox.
 */
function storeAll(here: Here, ready: Ready[], old: boolean): Changed[] {
  const { deps, mailbox, file } = here, keep = (some: Ready[]) => step(here, () => store(here, some, old)), sick = (error: unknown) => { if (isNoFaultOfMail(deps, mailbox, error)) throw error; };
  try { return [keep(ready)]; } catch (error) { sick(error); }
  const all: Changed[] = [], failed: { one: Ready; error: unknown }[] = [];
  for (const one of ready) try { all.push(keep([one])); } catch (error) { sick(error); failed.push({ one, error }); }
  const first = failed.find(({ one }) => !here.failed?.has(one.remote.ref));
  // Many in a row and none that can be stored: that is no fault of theirs.
  if (first && here.failed) { for (const { one } of failed) here.failed.add(one.remote.ref); throw first.error; }
  if (failed.length >= 10 && failed.length === ready.length) throw failed[0]!.error;
  for (const { one, error } of failed) { here.failed?.delete(one.remote.ref); leaveOut(here, one.remote.ref, error); }
  // What moved away from a place that is empty now is not there any more, also when its new self could not be stored.
  const lost = failed.flatMap(({ one }) => (one.was && file.byRef(one.was) ? [one.was] : []));
  if (lost.length) all.push(step(here, () => told(here, [file.drop(lost)])));
  return all;
}

const AGAIN = DAY;
/** The log names it, and it is tried again later. */
function leaveOut({ deps, mailbox }: Here, ref: Ref, error: unknown): void {
  const { code, name, stack } = error as { code?: string; name?: string; stack?: string };
  deps.log(`sync: one mail could not be taken in, and is left out: ${name ?? ''} ${code ?? ''} ${(stack ?? '').split('\n').find((line) => line.startsWith('    at '))?.trim() ?? ''}`);
  sql(fileOf(deps, mailbox), 'INSERT INTO core_left VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at, form = excluded.form').run(ref, deps.store.now(), FORM);
}
/** Mail that could not be taken in, once a day and after every new version of the reader. Whatever came by itself meanwhile, or is gone, is not asked for any more. */
export async function tryLeft(here: Here): Promise<void> {
  const { deps, file } = here, due = (sql(file, 'SELECT ref FROM core_left WHERE at < ? OR form <> ? LIMIT 200').all(deps.store.now() - AGAIN, FORM) as { ref: Ref }[]).map((one) => one.ref);
  if (!due.length) return;
  const began = deps.store.now(), later = new Set<Ref>();
  await fetchAll(here, due.filter((ref) => file.byRef(ref) === null), { old: true }, 'rest', undefined, later);
  // What was left out once more has a new time.
  const drop = sql(file, 'DELETE FROM core_left WHERE ref = ? AND at < ?');
  step(here, () => { noteLater(here, later, true); for (const ref of due) drop.run(ref, began); });
}

// ── Mail the provider says nothing about now ────────────────────
/** So often it is asked for before the rest goes on without it. After that a minute later, then two, four, and once a day at the most. */
const ROUNDS = 3;
const waitFor = (tries: number): number => Math.min(DAY, MINUTE * 2 ** Math.min(tries, 11));
/** The provider has mail that it can not give now. One that was asked for all day long is not waited for. */
export const waitsForNamed = (file: MailFile): boolean => sql(file, 'SELECT 1 FROM core_later WHERE tries < 10 AND ref NOT IN (SELECT ref FROM messages) LIMIT 1').get() !== undefined;
const isNoted = (file: MailFile, ref: Ref): boolean => sql(file, 'SELECT 1 FROM core_later WHERE ref = ?').get(ref) !== undefined;
/** Asks some more times for what did not come. What is still missing then is given back: write it down (`noteLater`) in the same step that goes on without it. Until that step everything stands where it was, and all of it is asked for again after a stop. */
export async function insist(here: Here, refs: Iterable<Ref>, coming: Coming, all: Changed[] = []): Promise<Ref[]> {
  let left = [...refs].filter((ref) => !isNoted(here.file, ref));
  for (let round = 1; left.length && round < ROUNDS; round++) {
    await new Promise<void>((done) => { const end = () => { clearTimeout(timer); here.signal.removeEventListener('abort', end); done(); }, timer = setTimeout(end, PAUSE.ms * 2 ** (round - 1)); here.signal.addEventListener('abort', end, { once: true }); });
    const later = new Set<Ref>();
    all.push(await fetchAll(here, left, coming, 'look', undefined, later));
    left = [...later];
  }
  return left;
}
export function noteLater({ deps, file }: Here, refs: Iterable<Ref>, old: boolean): void {
  const put = sql(file, 'INSERT INTO core_later VALUES (?, 0, ?, ?) ON CONFLICT DO NOTHING');
  for (const ref of refs) put.run(ref, deps.store.now() + waitFor(0), Number(old));
}
/** Asks once more for what was written down, when its time has come. */
export async function askLater(here: Here): Promise<void> {
  const { deps, file } = here, { now } = deps.store, due = sql(file, `SELECT ref, tries, old FROM core_later WHERE next_at <= @now OR next_at > @now + ${DAY} ORDER BY next_at LIMIT 200`).all({ now: now() }) as { ref: Ref; tries: number; old: number }[];
  for (const [old, some] of Map.groupBy(due, (one) => one.old)) {
    const later = new Set<Ref>(), gone = new Set(file.state<Ref[]>('doubt') ?? []);
    await fetchAll(here, some.map((one) => one.ref), { old: old === 1, gone }, 'rest', undefined, later);
    step(here, () => {
      for (const { ref, tries } of some) if (later.has(ref)) sql(file, 'UPDATE core_later SET tries = ?, next_at = ? WHERE ref = ?').run(tries + 1, now() + waitFor(tries + 1), ref); else sql(file, 'DELETE FROM core_later WHERE ref = ?').run(ref);
      file.setState('doubt', [...gone]);
    });
  }
  await settleDoubt(here);
}
/**
 * After a change of the way in every mail has another ref. When one of the new ones can not be fetched yet, its old self is among those that nobody named, and nobody knows which one it is. So all of these stay
 * until everything that is there is here.
 */
async function settleDoubt(here: Here): Promise<void> {
  const { file } = here, doubt = file.state<Ref[]>('doubt') ?? [];
  // With nobody left in doubt it is over too, once everything was compared.
  if (!doubt.length && (file.state<number>('renamed') !== 1 || mustCompare(file))) return;
  if (sql(file, 'SELECT 1 FROM core_later WHERE ref NOT IN (SELECT ref FROM messages) LIMIT 1').get()) return;
  if (doubt.length) await drop(here, doubt);
  step(here, () => { file.setState('doubt', []); file.setState('renamed', 0); });
}

/** The mail that has this very content and whose place is empty now. */
function twin(file: MailFile, plain: string, body: string | null, gone: ReadonlySet<Ref>): Ref | null {
  const same = (sql(file, 'SELECT ref, body_mark AS body FROM messages WHERE plain = ? ORDER BY length(name), name').all(plain) as { ref: Ref; body: string | null }[]).filter((one) => gone.has(one.ref) && (one.body === body || one.body === null || body === null));
  return (same.find((one) => one.body === body) ?? same[0])?.ref ?? null;
}

function store(here: Here, some: Ready[], old: boolean): Changed {
  const { deps, mailbox, file } = here, { db, now } = deps.store, own = ownOf(deps, mailbox), called = calledOf(deps, mailbox), all: Changed[] = [];
  // Only for mail that is new. When a file is filled again, somebody may have taken a mail of theirs out of the bin before.
  const blocked = new Set(db.prepare('SELECT email FROM blocked WHERE mailbox = ?').pluck().all(mailbox) as string[]);
  const same = sql(file, 'SELECT 1 FROM messages WHERE plain = ?'), sameId = sql(file, 'SELECT 1 FROM messages WHERE message_id = ?'), row = sql(file, "SELECT id, name, thread, mine, place = 'inbox' AS stays, unread FROM messages WHERE ref = ?");

  const moved = some.flatMap(({ was, remote }) => (was ? [{ ref: was, newRef: remote.ref }] : []));
  // Also what is known by this very place: its new state can come with the mail, when the provider had none to give at first.
  const awake = leftElsewhere(here, some.map(({ was, remote }) => ({ ...remote, ref: was ?? remote.ref })));
  if (moved.length) all.push(keepNames(deps, file, moved.flatMap((one) => [one.ref, one.newRef]), () => file.moved(moved)));
  const states = some.filter((one) => !one.read).map(({ remote: { ref, place, labels, unread, starred } }) => ({ ref, place, labels, unread, starred }));
  if (states.length) all.push(file.change(states));

  // Mail that rules could not judge without its text.
  const later = waiting(file), waits = JSON.stringify([...later]);
  const seen = new Set<string>(), fresh = some.flatMap(({ remote, marks, plain, read, was }) => {
    if (!read) return [];
    const sender = read.from.email.trim().toLowerCase(), mine = remote.place === 'sent' || own.has(sender), id = marks.messageId === null ? plain : `<${marks.messageId}>`;
    const here = was !== null || seen.has(plain) || same.get(plain) !== undefined, known = here || seen.has(id) || sameId.get(marks.messageId) !== undefined;
    seen.add(plain).add(id);
    // The same mail once more, or one that lay somewhere for long, did not arrive just now. A blocked sender is known by the mail itself: a Message-ID is easily written once more.
    const news = !old && !known, just = news && remote.at > now() - DAY, shut = !old && !here && !mine && remote.place === 'inbox' && blocked.has(sender);
    // Without its head there is nothing to say of it, and that comes when somebody opens the thread.
    // It was told of nobody while it waited, so that is made up for now.
    const late = remote.raw !== null && later.has(plain), tells = (just || (late && remote.at > now() - DAY)) && !shut && !mine && remote.unread && remote.place === 'inbox' && !marks.headless;
    return [{ remote, read, plain, names: marks.names, mine, news, just, shut, late, first: !old && !here && !mine && !shut, ruled: ((!old && was === null) || later.has(plain)) && !mine && !shut && remote.place === 'inbox' && !marks.headless, told: tells ? marks : null, ends: news && remote.place !== 'spam' && remote.place !== 'bin' && (mine || !blocked.has(sender)) }];
  });
  if (fresh.length) all.push(file.put(fresh.map(({ remote, read, news, just, shut }): NewMail => ({ remote, read, filling: !news, quiet: !just || shut }))));
  if (awake.length) all.push(file.refresh(awake.filter((thread) => file.hasThread(thread))));
  const ended = new Set<string>(), over = db.prepare("UPDATE groups SET ended_at = ?, ended_by = ? WHERE thread = ? AND ended_at IS NULL AND (grp = 'needs') = ? AND at < ?"), named = db.prepare('UPDATE groups SET ended_by = ? WHERE thread = ? AND ended_at IS NOT NULL AND ended_by IS NULL');
  type At = { id: number; name: string; thread: string; mine: number; stays: number; unread: number };
  for (const { remote, read, mine, shut, ends } of fresh) {
    const at = row.get(remote.ref) as At, said = saidBy({ from: read.from, at: remote.at, mine: at.mine === 1, whole: remote.raw !== null }, read.parts.view as Parameters<typeof saidBy>[1], called);
    note(file, at.id, said);
    if (shut) wish(deps, mailbox, [{ message: at.name, change: { place: 'bin' }, action: null }]);
    // What a person chose holds until the other side has moved: "needs you" until we write, the others until a person writes to us. It ends once, and the rules go on from this mail.
    // One that went from here has ended it in that moment (`gone`), and what a person chose since then stays.
    if (ends && (mine || !said.robot) && over.run(now(), at.name, at.thread, Number(mine), (mine ? wentAt(deps, at.thread, at.name) : null) ?? Number.MAX_SAFE_INTEGER).changes) ended.add(at.thread);
    if (ends && mine) named.run(at.name, at.thread);
    // Somebody has written in it after it was muted, here or in another program. The copy of what went before says nothing new.
    if (remote.place === 'sent' && isMuted(deps, at.thread) && unmute(deps, at.thread, wentAt(deps, at.thread, at.name) ?? remote.at)) ended.add(at.thread);
  }
  // Our own mail may be the one that somebody waits for an answer to.
  const sent = fresh.length ? found(deps, mailbox) : [];
  // What the rules of the mailbox do, before anybody hears of the mail.
  const turns = fresh.flatMap(({ ruled, remote, names }) => { const mail = ruled ? isNew(file, remote.ref) : null; return mail ? [{ mail, names }] : []; });
  const deeds = onArrival(deps, mailbox, turns, here.ruled ??= new Set(), later);
  for (const { late, plain } of fresh) if (late) later.delete(plain);
  if (JSON.stringify([...later]) !== waits) keepWaiting(file, later);
  if (deeds.length) all.push(byRules(deps, mailbox, deps.store.mailbox(mailbox)!.person, deeds));
  const quieted = fresh.flatMap(({ first, remote }) => (first ? isNew(file, remote.ref) ?? [] : [])), hushed = hush(deps, mailbox, quieted);
  if (hushed.threads.length) { all.push(hushed); for (const one of quieted) if (hushed.threads.includes(one.thread)) here.ruled.add(plainName(one.id)); }
  all.push(lay(deps, mailbox));
  // What has left the inbox by then wakes nobody and is told to nobody, and neither is what counts as read. One that a rule may still take away is told when its text is here.
  const come = fresh.map((one) => ({ ...one, at: row.get(one.remote.ref) as At })), loud = come.filter(({ at, plain }) => at.stays && at.unread && !later.has(plain)), quiet = new Set(come.filter((one) => !loud.includes(one)).map(({ at }) => at.thread));
  for (const { at } of loud) quiet.delete(at.thread);
  if (quiet.size) for (const [i, one] of all.entries()) if (one.arrived.some((thread) => quiet.has(thread))) all[i] = { ...one, arrived: one.arrived.filter((thread) => !quiet.has(thread)) };
  const made = loud.filter((one) => one.late && one.told).map(({ at }) => at.thread);
  if (made.length) all.push({ threads: made, gone: [], arrived: made });
  arrived(deps, mailbox, loud.flatMap((one) => one.told ?? []));
  const answers = new Set(come.flatMap(({ news, late, plain, mine, shut, remote, at }) => ((news || late) && !later.has(plain) && !mine && !shut && remote.place === 'inbox' && at.stays ? [at.thread] : [])));
  // Somebody answered: what sleeps in that thread wakes up. And a mail that should have woken while the mailbox was filled wakes now that it is here.
  if (ended.size) all.push(file.refresh([...ended]));
  if (answers.size) all.push(wake(deps, mailbox, [...answers]));
  // And theirs may be the answer. Where the mailbox fills nothing is said of who has not answered.
  const waited = fresh.length ? [...sent, ...answered(deps, mailbox, fresh.flatMap(({ remote, names, mine }) => (mine ? [] : [{ ...row.get(remote.ref) as At, names }])))] : [];
  if (waited.length) all.push(file.refresh(waited));
  if (old) all.push(wake(deps, mailbox));
  return told(here, all);
}

/** The same for a mail that waited for its text, when whoever opened it has brought that and no rule took it away: now it is told, and wakes what sleeps in its thread. */
export function lateStays(deps: Pick<Deps, 'store' | 'events' | 'access'>, mailbox: string, ref: Ref, marks: Marks): Changed {
  const mail = deps.store.mail(mailbox).byRef(ref);
  if (mail?.place !== 'inbox') return NOTHING;
  const tells = mail.unread && mail.at > deps.store.now() - DAY;
  if (tells) arrived(deps, mailbox, [marks]);
  return together([{ threads: [mail.thread], gone: [], arrived: tells ? [mail.thread] : [] }, wake(deps, mailbox, [mail.thread])]);
}

/** Groups what was touched, and tells the pages. */
export function told({ deps, mailbox }: Here, all: Changed[]): Changed {
  const file = deps.store.mail(mailbox), some = together(all);
  // An answer can have lain in spam until now.
  const over = answered(deps, mailbox, some.threads.map((thread) => ({ thread, name: '', names: [] }))), changed = over.length ? together([some, file.refresh(over.filter((thread) => file.hasThread(thread)))]) : some;
  const done = together([changed, sort(deps, mailbox, changed.threads.filter((thread) => file.hasThread(thread)))]);
  tellPages(deps, mailbox, done);
  return done;
}

/**
 * A mail that sleeps here was put somewhere else in another program: whoever did that is done with it, so it does not come back. One that was put into the inbox there is awake.
 * While the provider has not heard what a person did here, its answer is older than that and says nothing about the sleep.
 */
function leftElsewhere({ deps, file }: Here, states: ({ ref: Ref } & Pick<RemoteState, 'place'>)[]): string[] {
  const { db, now } = deps.store, still = 'WHERE message = @id AND back_at IS NULL AND NOT EXISTS (SELECT 1 FROM wishes WHERE message = @id)', drop = db.prepare(`DELETE FROM snoozes ${still}`), awake = db.prepare(`UPDATE snoozes SET back_at = @now ${still}`), waits = db.prepare('SELECT 1 FROM wishes WHERE message = ?'), threads: string[] = [];
  for (const { ref, place } of states) {
    const mail = file.byRef(ref);
    // And whoever puts mail of a muted thread back into the inbox there wants to see that thread again.
    if (mail && place === 'inbox' && mail.remotePlace !== 'inbox' && !waits.get(mail.id) && unmute(deps, mail.thread)) threads.push(mail.thread);
    if (mail && mail.place === 'snoozed' && mail.remotePlace !== place && (place === 'inbox' ? awake.run({ id: mail.id, now: now() }) : drop.run({ id: mail.id })).changes) threads.push(mail.thread);
  }
  return threads;
}

/** How mails stand now, as the provider says it. What people did meanwhile lies over it. */
async function change(here: Here, states: ({ ref: Ref } & RemoteState)[]): Promise<Changed> {
  const { deps, mailbox, file } = here, all: Changed[] = [];
  for (let at = 0; at < states.length; at += 200) {
    all.push(step(here, () => {
      const some = states.slice(at, at + 200), awake = leftElsewhere(here, some);
      return told(here, [file.change(some), file.refresh(awake), lay(deps, mailbox)]);
    }));
    await breathe();
  }
  return together(all);
}
async function drop(here: Here, refs: Ref[]): Promise<Changed> {
  const { deps, mailbox, file } = here, all: Changed[] = [];
  for (let at = 0; at < refs.length; at += 200) {
    const some = refs.slice(at, at + 200);
    all.push(step(here, () => told(here, [keepNames(deps, file, some, () => file.drop(some)), lay(deps, mailbox)])));
    await breathe();
  }
  return together(all);
}
const watchLabels = (here: Here, some: { labels: string[] }[]): void => {
  if (here.relabel) return;
  const known = sql(here.file, 'SELECT 1 FROM labels WHERE ref = ?');
  for (const ref of new Set(some.flatMap((one) => one.labels))) if (!here.strangers.has(ref) && known.get(ref) === undefined) { here.strangers.add(ref); here.relabel = true; }
};

// ── What has changed ────────────────────────────────────────────
/** Everything that happened since the last look. False when nothing did. When the provider has lost the thread, that is written down, and `compare` has work. */
export async function look(here: Here): Promise<boolean> {
  const { provider, signal, file, deps } = here, all: Changed[] = [];
  here.ruled = new Set();
  for (;;) {
    await here.may();
    const end = await door(deps.store, 'look').turn(signal);
    let next: Awaited<ReturnType<MailProvider['changes']>>;
    try { next = await provider.changes(file.state<string>('changes'), signal); if (!next.lost) all.push(...await take(here, next.changes)); } finally { end(); }
    const later = await insist(here, next.later ?? [], here.gone ? { gone: here.gone } : {}, all);
    // Written down last: when the server stops before this, the same is read once more and changes nothing.
    step(here, () => { noteLater(here, later, false); if (next.lost) file.setState('compare', (file.state<number>('compare') ?? 0) + 1); file.setState('changes', next.state); });
    if (next.labels) here.relabel = true;
    if (!next.more) break;
  }
  here.looks++;
  const changed = together(all);
  return changed.threads.length + changed.gone.length > 0;
}
/** Whether everything must still be compared. */
export const mustCompare = (file: MailFile): boolean => (file.state<number>('compare') ?? 0) > (file.state<number>('compared') ?? 0);

/** New mail first and what is gone last: a mail that was moved is there again before it goes, and stays the same mail. */
async function take(here: Here, changes: RemoteChange[]): Promise<Changed[]> {
  // A mail can go away and be back at the same place in one answer. What was said about a place before that is over.
  const refOf = (one: RemoteChange): Ref => (one.is === 'new' ? one.message.ref : one.ref), begins = new Map(changes.flatMap((one, at) => (one.is === 'changed' ? [] : [[refOf(one), at] as const])));
  const counts = changes.filter((one, at) => at >= (begins.get(refOf(one)) ?? 0)), news = counts.flatMap((one) => (one.is === 'new' ? [one.message] : [])), states = counts.flatMap((one) => (one.is === 'changed' ? [one] : []));
  const left = counts.flatMap((one) => (one.is === 'gone' ? [one.ref] : [])), gone = here.gone ?? new Set<Ref>();
  // What is said to be there now came back while everything was compared.
  for (const one of [...news, ...states]) here.gone?.delete(one.ref);
  for (const ref of left) gone.add(ref);
  // Whoever is gone is not waited for any more.
  const over = left.filter((ref) => isNoted(here.file, ref));
  if (over.length) step(here, () => { for (const ref of over) sql(here.file, 'DELETE FROM core_later WHERE ref = ?').run(ref); });
  watchLabels(here, [...news, ...states]);
  return [...(news.length ? [await put(here, news, { gone })] : []), ...(states.length ? [await change(here, states)] : []), ...(gone.size && !here.gone ? [await drop(here, [...gone])] : [])];
}

/** How much mail is fetched by name in one go. The sizes are not known before, so it feels its way. */
const ROOM = 12 * 1024 * 1024;
/**
 * `between`: what else has its turn after each piece. `later`: takes what the provider says nothing about now. Whoever gives it wants to know of each mail what became of it, so one that is here and gone there goes.
 * Without it a mail that does not come is left as it is, and at the end it throws `NotNow` when the provider said nothing about one: so nobody thinks that all of it is here.
 */
export async function fetchAll(here: Here, refs: Ref[], coming: Coming, which: Which = 'rest', between: () => Promise<void> = async () => {}, later?: Set<Ref>): Promise<Changed> {
  const { provider, signal, deps, file } = here, all: Changed[] = [];
  let unsaid = false;
  for (let at = 0, count = 8; at < refs.length;) {
    await here.may();
    const end = await door(deps.store, which).turn(signal);
    try {
      const asked = refs.slice(at, at + count), not = new Set<Ref>(), some = await provider.get(asked, signal, not), bytes = some.reduce((sum, one) => sum + (one.raw?.length ?? 0), 0);
      watchLabels(here, some);
      all.push(await put(here, some, coming));
      unsaid ||= not.size > 0;
      for (const one of some) if (one.notNow) coming.withheld?.add(one.ref);
      if (later) {
        for (const ref of not) later.add(ref);
        const came = new Set(some.map((one) => one.ref)), gone = asked.filter((ref) => !came.has(ref) && !not.has(ref) && file.byRef(ref) !== null);
        if (gone.length) all.push(await drop(here, gone));
      }
      at += count;
      count = Math.max(1, Math.min(100, count * 2, Math.floor((count * ROOM) / Math.max(bytes, 1))));
    } finally { end(); }
    await between();
  }
  if (unsaid && !later) throw new NotNow('Your mail provider has trouble with some of this mail right now.', 'Try again in a few minutes.');
  return together(all);
}

/**
 * The provider lost the thread of the changes. Everything it has is compared with everything here, and nothing is dropped before that is done. What was brought stays when this breaks off,
 * so the next try has less to do. It can take long, so what people do and what is new has its turn meanwhile: the point from which changes count is a new one already.
 * The provider names the newest first (`all`), and what is missing is fetched in that order: people want the new mail first.
 */
export async function compare(here: Here, filled: boolean, between: () => Promise<void>): Promise<boolean> {
  const { provider, signal, file } = here, number = file.state<number>('compare')!, known = new Set(file.refs()), there = new Set<Ref>(), missing: Ref[] = [], later = new Set<Ref>(), all: Changed[] = [], noted = sql(file, 'SELECT ref FROM core_later').pluck().all() as Ref[];
  for await (const some of provider.all(signal)) {
    for (const { ref } of some) { there.add(ref); if (!known.has(ref) && !isNoted(file, ref)) missing.push(ref); }
    all.push(await change(here, some.filter((one) => known.has(one.ref))));
    await here.may();
  }
  const gone = here.gone = new Set([...known].filter((ref) => !there.has(ref)));
  let left: Ref[];
  try {
    all.push(await fetchAll(here, missing, { old: !filled, gone }, 'rest', between, later));
    left = await insist(here, later, { old: !filled, gone }, all);
    // A mail can have moved while everything was listed, from a place that was not listed yet to one that was. Its new place is among the changes since then, and there it takes the place of its old self.
    await look(here);
  } finally { delete here.gone; }
  // Noted from before, and still without a copy here.
  const waits = left.length > 0 || (sql(file, 'SELECT ref FROM core_later WHERE ref NOT IN (SELECT ref FROM messages)').pluck().all() as Ref[]).some((ref) => there.has(ref)), doubt = waits && file.state<number>('renamed') === 1;
  if (!doubt) all.push(await drop(here, [...gone]));
  // Now everything is here, also what the filling had not reached yet, or it is written down.
  step(here, () => {
    noteLater(here, left, !filled);
    for (const ref of noted) if (!there.has(ref)) sql(file, 'DELETE FROM core_later WHERE ref = ?').run(ref);
    file.setState('doubt', doubt ? [...gone] : []);
    if (!doubt) file.setState('renamed', 0);
    if (!filled) file.setState('fill', { cursor: null, done: there.size, over: true });
    file.setState('compared', number);
  });
  const changed = together(all);
  return changed.threads.length + changed.gone.length > 0;
}

export function together(all: Changed[]): Changed {
  if (all.length === 1) return all[0]!;
  const set = (name: keyof Changed) => [...new Set(all.flatMap((one) => one[name]))];
  return all.length ? { threads: set('threads'), gone: set('gone'), arrived: set('arrived') } : NOTHING;
}
/** Tells every open page about rows that are new or changed, as they are now. */
export function tellPages(deps: Pick<Deps, 'store' | 'events'>, mailbox: string, changed: Changed): void {
  const file = deps.store.mail(mailbox), ids = [...new Set([...changed.threads, ...changed.gone])], rows = ids.flatMap((id) => file.row(id) ?? []), here = new Set(rows.map((row) => row.id));
  if (ids.length) deps.events.say({ is: 'threads', rows, gone: ids.filter((id) => !here.has(id)), arrived: changed.arrived.filter((id) => here.has(id)) }, { mailbox });
}

const lastSaid = new WeakMap<MailFile, string>();
/** The numbers of the labels and of the inbox, when they are others than the last time. Call it after a step that may have changed them. */
export function tellNumbers(deps: Pick<Deps, 'store' | 'events'>, mailbox: string, withInbox = true): void {
  const { store, events } = deps, file = store.mail(mailbox), labels = file.labels(), unread = withInbox ? total(file.counts('inbox')).unread : -1, before = JSON.parse(lastSaid.get(file) ?? '["",-1]') as [string, number], now = JSON.stringify(labels);
  if (before[0] !== now && labels.length) events.say({ is: 'labels', mailbox, labels }, { mailbox });
  if (withInbox && before[1] !== unread) events.say({ is: 'mailbox', mailbox: store.mailboxFor(store.mailbox(mailbox)!.person, mailbox)! }, { mailbox });
  lastSaid.set(file, JSON.stringify([now, withInbox ? unread : before[1]]));
}
