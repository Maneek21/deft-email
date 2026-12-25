/** What the provider tells, put into the mailbox file and told to the pages. */
import { FORM, readForStoreApart, readOptionsFor } from '../content/index.ts';
import type { Deps } from '../http.ts';
import type { MailProvider, Ref, RemoteChange, RemoteMessage } from '../providers/provider.ts';
import { total, type Changed, type MailFile, type NewMail, type RemoteState } from '../store/mailbox.ts';
import { isHeadless, marksOf, messageName, type Marks } from '../store/names.ts';
import { wake } from '../threads/snooze.ts';
import { calledOf, note, ownOf, saidBy, sort } from '../threads/sort.ts';
import { door, type Which } from './gate.ts';
import { fileOf, isNoFaultOfMail, keepNames, sql, whole } from './file.ts';
import { lay, wish } from './wishes.ts';

export type Here = {
  deps: Deps; mailbox: string; provider: MailProvider; signal: AbortSignal;
  /** The file at the beginning of the round. When it was thrown away in between, the round ends there and the next one begins with the new file. */
  file: MailFile;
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
};

const DAY = 86_400_000;
/** The server does nothing else while mail is read and stored, so it is done in small pieces: about this long, then others have their turn. How many mails that are is learned on the way. */
const PIECE_MS = 20, PIECE = 40, FEW = 5;
let size = 20;
/** How many mails go together after so many took so long. A part of the time is the same for one mail and for ten: the disk, and what people did that still waits. So a few go together, also when that takes somewhat longer, unless they are slow themselves. */
export const nextSize = (size: number, ms: number): number => (ms <= PIECE_MS ? Math.min(PIECE, size + 1 + (size >> 2))
  : ms <= 3 * PIECE_MS ? (size < FEW ? size + 1 : Math.max(FEW, Math.floor((size * PIECE_MS) / ms))) : Math.max(1, size >> 1, Math.floor((size * PIECE_MS) / ms)));
const breathe = () => new Promise<void>((done) => { setImmediate(done); });
const NOTHING: Changed = { threads: [], gone: [], arrived: [] };
const samePlace = (here: Here): void => { if (here.deps.store.mail(here.mailbox) !== here.file) throw new Error('the file of this mailbox was thrown away meanwhile'); };

// ── Mail comes in ───────────────────────────────────────────────
type Come = { remote: RemoteMessage; marks: Marks; plain: string };
type Ready = Come & { /** Null: it is here already and only how it stands is news. */ read: NewMail['read'] | null; /** The same mail under the ref it had before. */ was: Ref | null };
export type Coming = { /** Mail that is not new to the person. */ old?: boolean; /** Refs that are not there any more. A mail that comes under a new one takes the place of its old self. */ gone?: Set<Ref> };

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
    const began = performance.now(), ready = now.map(({ kept, ...one }): Ready => { if (one.was) coming.gone!.delete(one.was); return { ...one, read: kept ? null : reads.get(one.remote)! }; });
    all.push(...storeAll(here, ready, coming.old ?? false));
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
  const { deps, mailbox, file } = here, keep = (some: Ready[]) => whole(deps, [mailbox], () => store(here, some, old)), sick = (error: unknown) => { if (isNoFaultOfMail(deps, mailbox, error)) throw error; };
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
  if (lost.length) all.push(whole(deps, [mailbox], () => told(here, [file.drop(lost)])));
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
  const began = deps.store.now();
  await fetchAll(here, due.filter((ref) => file.byRef(ref) === null), { old: true });
  // What was left out once more has a new time.
  const drop = sql(file, 'DELETE FROM core_left WHERE ref = ? AND at < ?');
  for (const ref of due) drop.run(ref, began);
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
  const same = sql(file, 'SELECT 1 FROM messages WHERE plain = ?'), sameId = sql(file, 'SELECT 1 FROM messages WHERE message_id = ?'), row = sql(file, 'SELECT id, name, thread, mine FROM messages WHERE ref = ?');

  const moved = some.flatMap(({ was, remote }) => (was ? [{ ref: was, newRef: remote.ref }] : []));
  leftElsewhere(here, some.flatMap(({ was, remote }) => (was ? [{ ...remote, ref: was }] : [])));
  if (moved.length) keepNames(deps, file, moved.flatMap((one) => [one.ref, one.newRef]), () => file.moved(moved));
  const states = some.filter((one) => !one.read).map(({ remote: { ref, place, labels, unread, starred } }) => ({ ref, place, labels, unread, starred }));
  if (states.length) all.push(file.change(states));

  const seen = new Set<string>(), fresh = some.flatMap(({ remote, marks, plain, read, was }) => {
    if (!read) return [];
    const sender = read.from.email.trim().toLowerCase(), mine = remote.place === 'sent' || own.has(sender), id = marks.messageId === null ? plain : `<${marks.messageId}>`;
    const here = was !== null || seen.has(plain) || same.get(plain) !== undefined, known = here || seen.has(id) || sameId.get(marks.messageId) !== undefined;
    seen.add(plain).add(id);
    // The same mail once more, or one that lay somewhere for long, did not arrive just now. A blocked sender is known by the mail itself: a Message-ID is easily written once more.
    const news = !old && !known, just = news && remote.at > now() - DAY, shut = !old && !here && !mine && remote.place === 'inbox' && blocked.has(sender);
    return [{ remote, read, mine, news, just, shut, ends: news && remote.place !== 'spam' && remote.place !== 'bin' && (mine || !blocked.has(sender)) }];
  });
  if (fresh.length) all.push(file.put(fresh.map(({ remote, read, news, just, shut }): NewMail => ({ remote, read, filling: !news, quiet: !just || shut }))));
  const answers = new Set<string>(), ended = new Set<string>(), over = db.prepare("UPDATE groups SET ended_at = ?, ended_by = ? WHERE thread = ? AND ended_at IS NULL AND (grp = 'needs') = ?");
  for (const { remote, read, mine, news, shut, ends } of fresh) {
    const at = row.get(remote.ref) as { id: number; name: string; thread: string; mine: number }, said = saidBy({ from: read.from, at: remote.at, mine: at.mine === 1, whole: remote.raw !== null }, read.parts.view as Parameters<typeof saidBy>[1], called);
    note(file, at.id, said);
    if (shut) wish(deps, mailbox, [{ message: at.name, change: { place: 'bin' }, action: null }]);
    else if (news && !mine && remote.place === 'inbox') answers.add(at.thread);
    // What a person chose holds until the other side has moved: "needs you" until we write, the others until a person writes to us. It ends once, and the rules go on from this mail.
    if (ends && (mine || !said.robot) && over.run(now(), at.name, at.thread, Number(mine)).changes) ended.add(at.thread);
  }
  // Somebody answered: what sleeps in that thread wakes up. And a mail that should have woken while the mailbox was filled wakes now that it is here.
  if (ended.size) all.push(file.refresh([...ended]));
  if (answers.size) all.push(wake(deps, mailbox, [...answers]));
  if (old) all.push(wake(deps, mailbox));
  all.push(lay(deps, mailbox));
  return told(here, all);
}

/** Groups what was touched, and tells the pages. */
function told({ deps, mailbox }: Here, all: Changed[]): Changed {
  const changed = together(all), file = deps.store.mail(mailbox), done = together([changed, sort(deps, mailbox, changed.threads.filter((thread) => file.hasThread(thread)))]);
  tellPages(deps, mailbox, done);
  return done;
}

/**
 * A mail that sleeps here was put somewhere else in another program: whoever did that is done with it, so it does not come back. One that was put into the inbox there is awake.
 * While the provider has not heard what a person did here, its answer is older than that and says nothing about the sleep.
 */
function leftElsewhere({ deps, file }: Here, states: ({ ref: Ref } & Pick<RemoteState, 'place'>)[]): string[] {
  const { db, now } = deps.store, still = 'WHERE message = @id AND back_at IS NULL AND NOT EXISTS (SELECT 1 FROM wishes WHERE message = @id)', drop = db.prepare(`DELETE FROM snoozes ${still}`), awake = db.prepare(`UPDATE snoozes SET back_at = @now ${still}`), threads: string[] = [];
  for (const { ref, place } of states) {
    const mail = file.byRef(ref);
    if (mail && mail.place === 'snoozed' && mail.remotePlace !== place && (place === 'inbox' ? awake.run({ id: mail.id, now: now() }) : drop.run({ id: mail.id })).changes) threads.push(mail.thread);
  }
  return threads;
}

/** How mails stand now, as the provider says it. What people did meanwhile lies over it. */
async function change(here: Here, states: ({ ref: Ref } & RemoteState)[]): Promise<Changed> {
  const { deps, mailbox, file } = here, all: Changed[] = [];
  for (let at = 0; at < states.length; at += 200) {
    samePlace(here);
    all.push(whole(deps, [mailbox], () => {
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
    samePlace(here);
    const some = refs.slice(at, at + 200);
    all.push(whole(deps, [mailbox], () => told(here, [keepNames(deps, file, some, () => file.drop(some)), lay(deps, mailbox)])));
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
  const { provider, signal, file, deps, mailbox } = here, all: Changed[] = [];
  for (;;) {
    await here.may();
    const end = await door(deps.store, 'look').turn(signal);
    let next: Awaited<ReturnType<MailProvider['changes']>>;
    try { next = await provider.changes(file.state<string>('changes'), signal); if (!next.lost) all.push(...await take(here, next.changes)); } finally { end(); }
    samePlace(here);
    // Written down last: when the server stops before this, the same is read once more and changes nothing.
    whole(deps, [mailbox], () => { if (next.lost) file.setState('compare', (file.state<number>('compare') ?? 0) + 1); file.setState('changes', next.state); });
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
  const refOf = (one: RemoteChange) => (one.is === 'new' ? one.message.ref : one.ref), begins = new Map(changes.flatMap((one, at) => (one.is === 'changed' ? [] : [[refOf(one), at] as const])));
  const counts = changes.filter((one, at) => at >= (begins.get(refOf(one)) ?? 0)), news = counts.flatMap((one) => (one.is === 'new' ? [one.message] : [])), states = counts.flatMap((one) => (one.is === 'changed' ? [one] : []));
  const left = counts.flatMap((one) => (one.is === 'gone' ? [one.ref] : [])), gone = here.gone ?? new Set<Ref>();
  // What is said to be there now came back while everything was compared.
  for (const one of [...news, ...states]) here.gone?.delete(one.ref);
  for (const ref of left) gone.add(ref);
  watchLabels(here, [...news, ...states]);
  return [...(news.length ? [await put(here, news, { gone })] : []), ...(states.length ? [await change(here, states)] : []), ...(gone.size && !here.gone ? [await drop(here, [...gone])] : [])];
}

/** How much mail is fetched by name in one go. The sizes are not known before, so it feels its way. */
const ROOM = 12 * 1024 * 1024;
/** `between`: what else has its turn after each piece. */
export async function fetchAll(here: Here, refs: Ref[], coming: Coming, which: Which = 'rest', between: () => Promise<void> = async () => {}): Promise<Changed> {
  const { provider, signal, deps } = here, all: Changed[] = [];
  for (let at = 0, count = 8; at < refs.length;) {
    await here.may();
    const end = await door(deps.store, which).turn(signal);
    try {
      const some = await provider.get(refs.slice(at, at + count), signal), bytes = some.reduce((sum, one) => sum + (one.raw?.length ?? 0), 0);
      watchLabels(here, some);
      all.push(await put(here, some, coming));
      at += count;
      count = Math.max(1, Math.min(100, count * 2, Math.floor((count * ROOM) / Math.max(bytes, 1))));
    } finally { end(); }
    await between();
  }
  return together(all);
}

/**
 * The provider lost the thread of the changes. Everything it has is compared with everything here, and nothing is dropped before that is done. What was brought stays when this breaks off,
 * so the next try has less to do. It can take long, so what people do and what is new has its turn meanwhile: the point from which changes count is a new one already.
 */
export async function compare(here: Here, filled: boolean, between: () => Promise<void>): Promise<boolean> {
  const { provider, signal, file } = here, number = file.state<number>('compare')!, known = new Set(file.refs()), there = new Set<Ref>(), missing: Ref[] = [], all: Changed[] = [];
  for await (const some of provider.all(signal)) {
    for (const { ref } of some) { there.add(ref); if (!known.has(ref)) missing.push(ref); }
    all.push(await change(here, some.filter((one) => known.has(one.ref))));
    await here.may();
  }
  const gone = here.gone = new Set([...known].filter((ref) => !there.has(ref)));
  // The newest come last in most mailboxes, and people want them first.
  try { all.push(await fetchAll(here, missing.reverse(), { old: !filled, gone }, 'rest', between)); } finally { delete here.gone; }
  all.push(await drop(here, [...gone]));
  samePlace(here);
  // Now everything is here, also what the filling had not reached yet.
  whole(here.deps, [here.mailbox], () => { if (!filled) file.setState('fill', { cursor: null, done: there.size, over: true }); file.setState('compared', number); });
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
