/**
 * What is said to a device, and when. Mail that comes is written down for each device in the step that stores it (`arrived`), and so is a thread that comes back by itself (`cameBack`). A moment later, when no more comes, all of it goes out as one notice.
 * One mail makes one notice for each device, or none, and so does each time a thread comes back: that it goes is written down before it leaves, and what nobody knows the end of is not sent again.
 */
import type { Notices } from '../../shared/api.ts';
import type { Address, Draft } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { Refusal, type Deps } from '../http.ts';
import { digest, newId } from '../store/cipher.ts';
import { calledTo, listPage, overInbox, rowFor, shownTo } from '../store/lists.ts';
import { isBack } from '../store/mailbox.ts';
import { messageName, plainName, type Marks } from '../store/names.ts';
import { ownerOf, SOMEBODY } from '../store/owners.ts';
import { isFilling, sql } from '../sync/file.ts';
import { deviceBy, devicesOf, drop, ownKeys, personOf, sweep, wayTo, type DeviceRow } from './devices.ts';
import { push } from './door.ts';
import { MOST, seal, signed } from './seal.ts';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** So long nothing more must have come before it is said, and so long it waits at the most. */
export const GATHER = { ms: 2 * SECOND, most: 15 * SECOND };
/** What was told is remembered for longer than mail counts as new (sync/changes.ts). */
const KEPT = 3 * DAY;
/** So long a push service may hold a notice back for a device that is off. By then the person may not read this mail any more. */
const HOLDS = 4 * HOUR;
/** After so many clear noes in a row nobody is behind an address any more. */
const REFUSALS = 3;
/** A browser lets only a few pushes a day end without showing anything, and speaks for itself after that. */
const CLEARS = 4;
/** What a notice names at the most. The whole of it has to fit into one push. */
const THREADS = 40, TITLE = 120, BODY = 240;
/** For whoever runs a push service, when this server has no address of its own on the internet. */
const HOME = 'https://github.com/Maneek21/deft-email';

/** What goes to the browser. `needs`: how many threads need the person now, for the icon. `back`: those of the threads that came back by themselves, or that somebody has given to this person. They can have been read long ago. `quiet`: it makes no sound. `where`: there is nothing but new mails that an agent asks the person to send. They stand in no thread, but on top of the drafts. `drafts`: those of them that stand in no thread, by their ids. */
export type Notice = { tag: string; title: string; body: string; threads: string[]; back?: string[]; where?: 'drafts'; drafts?: string[]; quiet?: true; needs: number } | { clear: string[]; needs: number };
type Row = { device: string; same: string; mail: string; /** Null: its mailbox is not here any more. */ mailbox: string | null; at: number; state: 'waits' | 'going' | 'told'; notice: string | null; back: 'snooze' | 'nobody' | null; /** Who has given it to them. */ given: string | null };

/** Mail that has just come into an inbox. Call it in the step that stores it. */
export function arrived({ store, access }: Pick<Deps, 'store' | 'access'>, mailbox: string, mails: Marks[]): void {
  if (!mails.length) return;
  const put = store.db.prepare('INSERT OR IGNORE INTO push_mail (device, same, mail, mailbox, at) VALUES (?, ?, ?, ?, ?)');
  for (const { id, person } of devicesOf({ store })) if (access.right(person, mailbox)) for (const marks of mails) put.run(id, digest(marks.messageId ?? '', marks.mark), messageName(mailbox, marks), mailbox, store.now());
}

/** A thread that came back: its mail that slept, or that nobody has answered, and when it was to come. `person`: the one who asked for it. */
export type Back = { thread: string; message: string; until: number; person: string };
/**
 * Threads that have just come back by themselves. Call it in the step that brings them back. A snooze is told to whoever may read the mailbox, as mail is, and a reminder to the one who waited.
 * `silent`: an answer has woken them, and that is what is told. After a restore nothing is said of what was over before: it was said then.
 */
export function cameBack({ store, access }: Pick<Deps, 'store' | 'access'>, mailbox: string, why: 'snooze' | 'nobody', all: Back[], silent = false): void {
  // One step is one moment, however long the list is: then the newest mail of it is named first.
  const since = Number(store.meta('restored at') ?? 0), some = all.filter((one) => one.until > since), at = store.now();
  if (!some.length) return;
  const put = store.db.prepare('INSERT OR IGNORE INTO push_mail (device, same, mail, mailbox, at, state, back) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const { id, person } of devicesOf({ store })) if (access.right(person, mailbox)) for (const one of some) if (why === 'snooze' || one.person === person) put.run(id, digest('back', why, one.thread, String(one.until)), `${plainName(one.message)} ${one.until}`, mailbox, at, silent ? 'over' : 'waits', why);
}

/** Somebody has given these threads to this person. Call it in the step that writes that down. Whoever takes something hears nothing of it. The open pages of this person are told at once, and their devices a moment later, with whatever else has come. */
export function given({ store, events }: Pick<Deps, 'store' | 'events'>, mailbox: string, to: string, by: Pick<Who['person'], 'id'>, threads: string[]): void {
  if (to === by.id || !threads.length) return;
  const { db } = store, at = store.now(), file = store.mail(mailbox), last = sql(file, 'SELECT plain FROM messages WHERE thread = ? ORDER BY at DESC, name DESC LIMIT 1').pluck(), put = db.prepare('INSERT OR IGNORE INTO push_mail (device, same, mail, mailbox, at, given) VALUES (?, ?, ?, ?, ?, ?)');
  for (const { id } of devicesOf({ store }, to)) for (const thread of threads) { const mail = last.get(thread) as string | undefined; if (mail !== undefined) put.run(id, digest('given', thread, String(at)), `${mail} given ${at}`, mailbox, at, by.id); }
  events.say({ is: 'given', by: db.prepare('SELECT person FROM people WHERE id = ?').pluck().get(by.id) as string, threads }, { mailbox, person: to });
}

/** An agent asks this person to send a draft. It is told once for each draft, however often it asks. The row names the draft in place of a mail. When the question was taken back before anybody was told of it, the next one is told. */
export function asked({ store, inside }: Pick<Deps, 'store' | 'inside'>, mailbox: string, person: string, draft: string): void {
  const put = store.db.prepare("INSERT INTO push_mail (device, same, mail, mailbox, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (device, mail) DO UPDATE SET state = 'waits', at = excluded.at WHERE state = 'over' AND notice IS NULL");
  let some = 0;
  for (const one of devicesOf({ store }, person)) some += put.run(one.id, digest('asked', draft), `${DRAFT}${draft}`, mailbox, store.now()).changes;
  if (some) inside.emit('said');
}
const DRAFT = 'draft:';

const clockIn = new Map<string, Intl.DateTimeFormat>();
/** The time on the clock of a zone, as 07:30. Throws for a zone that does not exist. */
export function timeIn(zone: string, at: number): string {
  let clock = clockIn.get(zone);
  if (!clock) clockIn.set(zone, clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  return clock.format(at);
}
/** From ten in the evening to seven in the morning goes over midnight. */
export function isQuiet(quiet: Notices['quiet'], at: number): boolean {
  if (!quiet) return false;
  let now: string;
  // A zone that was known when it was chosen, and is not in this version of Node.
  try { now = timeIn(quiet.zone, at); } catch { return false; }
  const { from, to } = quiet;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** As much of it as one push holds. What is named the longest goes first: from `threads` at the end, from `drafts` at the beginning. */
function fitting<T extends Extract<Notice, { tag: string }>>(notice: T): T {
  const { threads, back = [], drafts = [] } = notice;
  while (Buffer.byteLength(JSON.stringify(notice)) > MOST && threads.length + drafts.length) {
    if (threads.length < drafts.length) { drafts.shift(); continue; }
    const gone = threads.pop()!, at = back.indexOf(gone);
    if (at !== -1) back.splice(at, 1);
  }
  return notice;
}
const line = (text: string, most: number): string => { const all = [...text.replace(/\s+/g, ' ').trim()]; return all.length > most ? `${all.slice(0, most - 1).join('')}…` : all.join(''); };
const nameOf = ({ name, email }: Address): string => name || email;

type Stands = { open: boolean; thread: string; /** When it came, or came back. `own`: the time of the mail itself. */ at: number; own: number; from: Address; subject: string; /** They asked for it themselves, or somebody who works for them asks them. */ asked: boolean; /** The draft that waits for them. */ draft?: string };
const NOWHERE: Stands = { open: false, thread: '', at: 0, own: 0, from: { name: '', email: '' }, subject: '', asked: false }, NOBODY = 'Nobody has answered yet';
/** How it stands for this person: a mail is still unread in the inbox, and what came back is still back. Null: it is not here now, because its mailbox is being filled. */
function stands({ store }: Pick<Deps, 'store'>, mailbox: string, { mail, back, given, at: told }: Row, person: string): Stands | null {
  if (mail.startsWith(DRAFT)) {
    const row = store.db.prepare('SELECT thread, body, asked_to_send AS says FROM drafts WHERE id = ? AND person = ? AND sent_at IS NULL AND asked_to_send IS NOT NULL').get(mail.slice(DRAFT.length), person) as { thread: string | null; body: string; says: string } | undefined, { by } = JSON.parse(row?.says ?? '{}') as NonNullable<Draft['askedToSend']>;
    return row ? { open: true, thread: row.thread ?? '', at: told, own: told, from: { name: `${by} asks you to send a mail`, email: '' }, subject: (JSON.parse(row.body) as { subject?: string }).subject ?? '', asked: true, draft: mail } : NOWHERE;
  }
  const file = store.mail(mailbox), one = sql(file, "SELECT name, thread, at, (? OR (place = 'inbox' AND (unread = 1 OR ?))) AS open, head FROM messages WHERE plain = ? ORDER BY open DESC, id LIMIT 1").get(Number(given !== null), Number(back !== null), mail.split(' ', 1)[0]) as { name: string; thread: string; at: number; open: number; head: string } | undefined;
  if (!one) return isFilling(store, mailbox) ? null : NOWHERE;
  const { from, subject } = JSON.parse(one.head) as { from: Address; subject: string }, mine = { thread: one.thread, own: one.at, from, subject };
  const has = ownerOf(store.db, one.thread)?.person;
  // As long as it is theirs, wherever it lies.
  if (given !== null) return { ...mine, open: has === person, at: told, asked: true };
  // New mail in a thread that somebody has is for them alone.
  if (back === null) return { ...mine, open: one.open === 1 && (has === undefined || has === person), at: one.at, asked: false };
  const row = file.row(one.thread);
  if (back === 'nobody') return { ...mine, open: row !== null && isBack(row.waits?.[person], row.places), at: told, asked: true };
  return { ...mine, open: one.open === 1, at: told, asked: store.db.prepare('SELECT person FROM snoozes WHERE message = ?').pluck().get(one.name) === person };
}
const needsNow = ({ store, access }: Pick<Deps, 'store' | 'access'>, who: Who): number => listPage(store, { mailboxes: access.mailboxes(who), list: 'inbox', over: overInbox(who.person.id), group: 'needs', limit: 1 }).total;

export function startNotices(deps: Deps): () => Promise<void> {
  const { store, auth, access, events, inside, config, stopping } = deps, { db, now } = store;
  /** As it stands for this person. In a mailbox they may not read any more there is nothing for them. */
  const standsFor = (who: Who, row: Row) => (row.mailbox !== null && access.may(who, 'read', { mailbox: row.mailbox }) ? stands(deps, row.mailbox, row, who.person.id) : NOWHERE);
  const rowsOf = db.prepare<[string, string], Row>('SELECT * FROM push_mail WHERE state = ? AND device = ? ORDER BY at, mail'), mark = db.prepare('UPDATE push_mail SET state = ?, notice = ? WHERE device = ? AND mail = ?'), wasTold = db.prepare('SELECT 1 FROM push_mail WHERE device = ? AND same = ? AND notice IS NOT NULL');
  const turn = (rows: Row[], state: Row['state'] | 'over', notice?: string | null) => db.transaction(() => { for (const row of rows) mark.run(state, notice === undefined ? row.notice : notice, row.device, row.mail); })();
  let timer: NodeJS.Timeout | undefined, running: Promise<void> | null = null, rings = 0, again = false, over = false, wrong = 0;

  /** Its push service has asked for time. A moment far ahead comes from a clock that was set back. */
  const notBefore = ({ next_at }: DeviceRow): number => (next_at !== null && next_at - now() < 2 * DAY ? next_at : 0);
  /** Sends one, with a last look right before it leaves. False when it did not go because of that look, or could not. */
  const send = async (one: DeviceRow, notice: Notice, mailboxes: string[]): Promise<'told' | 'waits' | 'over'> => {
    const keys = ownKeys(deps), way = wayTo(deps, one), topic = digest('clear' in notice ? notice.clear[0]! : notice.tag);
    class Stopped extends Error {}
    let said: Awaited<ReturnType<typeof push>>;
    try {
      said = await push(config, way.endpoint, seal(JSON.stringify(notice), way.keys), () => ({
        Authorization: signed(keys, way.endpoint, config.url.startsWith('https:') ? config.url : HOME, now()), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
        // While the device is off, a newer notice with the same name takes the place of the one that waits for it.
        TTL: String(HOLDS / SECOND), Urgency: 'normal', Topic: topic,
      }), () => {
        const still = deviceBy(deps, one.id), who = still && still.sealed.equals(one.sealed) ? personOf(deps, still) : null;
        if (!who || !mailboxes.every((mailbox) => access.may(who, 'read', { mailbox }))) throw new Stopped();
      }, stopping);
    } catch (error) { if (error instanceof Stopped) return 'waits'; throw error; }
    const set = (what: string, ...values: unknown[]) => db.prepare(`UPDATE push_devices SET ${what} WHERE id = ?`).run(...values, one.id);
    if (said.is === 'taken' || said.is === 'unsure') { set('said_at = ?, next_at = NULL, tries = 0, refusals = 0', now()); return 'told'; }
    if (said.is === 'gone') { drop(deps, one.id); return 'over'; }
    if (said.is === 'later') { set('next_at = ?, tries = tries + 1', now() + Math.max(said.ms, Math.min(HOUR, 30 * SECOND * 2 ** Math.min(one.tries, 10)))); return 'waits'; }
    if (one.refusals + 1 >= REFUSALS) { drop(deps, one.id); deps.log('A push service refused a device again and again. The device is told nothing more until it is switched on anew.'); } else set('refusals = refusals + 1');
    return 'over';
  };

  /** Asks Deft when the last yes is older than five minutes. Without an answer it waits. */
  const letIn = async ({ person }: DeviceRow): Promise<boolean> => { try { await auth.check(person, 'work'); return true; } catch (error) { if (error instanceof Refusal) sweep(deps); return false; } };
  /** The name of whoever gave it, as this person is told of them. */
  const nameFor = ({ person }: Who, id: string | null): string | null => { const one = id === null ? null : auth.person(id); return one && calledTo(shownTo(deps, person), one.deftPerson) !== SOMEBODY ? one.name : null; };
  /** Everything that waits for this device, as one notice. */
  const tell = async (one: DeviceRow): Promise<void> => {
    if (!await letIn(one)) return;
    const who = personOf(deps, one), waits = rowsOf.all('waits', one.id);
    if (!who || !waits.length) return;
    const found = new Map<string, { row: Row; needed: boolean } & Stands>(), not: Row[] = [], needsThem = (mailbox: string, thread: string) => { const row = store.mail(mailbox).row(thread); return row !== null && rowFor(row, one.person, new Set()).group === 'needs'; };
    for (const row of waits) {
      const it = standsFor(who, row);
      // It comes with the rest of its mailbox, or its time is over.
      if (!it) { if (now() - row.at > DAY) not.push(row); continue; }
      const needed = it.open && (it.asked || needsThem(row.mailbox!, it.thread)), other = found.get(row.same);
      // Of several copies of one mail one is told: the one that needs the person, if there is such a one.
      if (!it.open || (one.which === 'needs' && !needed) || wasTold.get(one.id, row.same) || (other && (other.needed || !needed))) { not.push(row); continue; }
      if (other) not.push(other.row);
      found.set(row.same, { row, needed, ...it });
    }
    turn(not, 'over', null);
    const open = [...found.values()];
    if (!open.length) return;
    // The newest last, by its own time, and what came back at that of its coming.
    open.sort((a, b) => a.at - b.at || Number(a.row.back === 'nobody') - Number(b.row.back === 'nobody') || a.own - b.own);
    const rows = open.map((it) => it.row), newest = open.at(-1)!, needs = needsNow(deps, who), name = ({ row, from }: { row: Row; from: Address }) => (row.back === 'nobody' ? NOBODY : nameOf(from));
    const of = (all: (Stands & { row: Row })[]) => { const threads = [...new Set(all.map((it) => it.thread).reverse())].filter(Boolean).slice(0, THREADS), back = threads.filter((thread) => all.every((it) => it.thread !== thread || it.row.back !== null || it.row.given !== null || it.draft)), drafts = all.flatMap((it) => (it.draft && !it.thread ? it.draft.slice(DRAFT.length) : [])).slice(-THREADS); return { threads, ...(back.length ? { back } : {}), ...(all.every((it) => it.draft && !it.thread) ? { where: 'drafts' as const } : {}), ...(drafts.length ? { drafts } : {}), needs }; };
    const { threads, ...more } = of(open), only = open.every((it) => it.row.back !== null), drafts = open.every((it) => it.draft), gave = open.every((it) => it.row.given !== null), giver = gave && open.every((it) => it.row.given === newest.row.given) ? nameFor(who, newest.row.given) ?? 'A colleague' : null, places = new Set(open.map((it) => it.thread || it.draft)).size;
    let notice: Extract<Notice, { tag: string }>;
    if (one.says === 'that') {
      // One notice stands for all of them, and the next takes its place.
      const before = rowsOf.all('told', one.id).filter((row) => row.notice === 'mail').flatMap((row) => { const it = standsFor(who, row); return it?.open ? [{ row, ...it }] : []; }), all = [...before, ...open];
      notice = { tag: 'mail', title: all.every((it) => it.draft) ? 'A draft waits for you' : all.every((it) => it.row.given !== null) ? 'A colleague gave you something' : all.every((it) => it.row.back !== null) ? 'Mail is back' : 'New mail', body: 'Open Email to read it.', ...of(all) };
    } else if (gave) notice = { tag: places === 1 ? threads[0]! : newId('n'), title: places === 1 ? line(`${giver} gave you: ${newest.subject || '(no subject)'}`, TITLE) : `${giver ?? 'Colleagues'} gave you ${places.toLocaleString('en-US')} threads`, body: line(places === 1 ? nameOf(newest.from) : [...new Set(open.map((it) => it.subject || '(no subject)').reverse())].slice(0, 3).join(', '), BODY), threads, ...more };
    else if (places === 1) notice = { tag: threads[0] ?? newId('n'), title: line(name(newest), TITLE), body: line(newest.subject, BODY) || '(no subject)', threads, ...more };
    else {
      const count = places.toLocaleString('en-US'), names = [...new Set(open.map(name).reverse())].slice(0, 3);
      notice = { tag: newId('n'), title: `${count} ${drafts ? 'drafts wait for you to send them' : only ? 'threads are back' : more.back || open.some((it) => it.draft) ? 'threads in your inbox' : 'new threads'}`, body: line(names.join(', '), BODY), threads, ...more };
    }
    if (gave) notice.quiet = true;
    // Written down before it leaves. When the server stops in between, nobody knows, and it is not said again.
    turn(rows, 'going', notice.tag);
    let state: 'told' | 'waits' | 'over' = 'waits';
    try { state = await send(one, fitting(notice), [...new Set(rows.map((row) => row.mailbox!))]); } finally { turn(rows, state, state === 'waits' ? null : notice.tag); if (state === 'waits') ring(); }
  };

  /** Notices whose mail was read or moved since, on any device, go from this one too, where its browser lets a push do that. */
  const takeAway = async (one: DeviceRow): Promise<void> => {
    const who = personOf(deps, one);
    if (!one.clears || !who || notBefore(one) > now()) return;
    const all = Map.groupBy(rowsOf.all('told', one.id), (row) => row.notice), done = [...all].slice(-200).filter(([, rows]) => rows.every((row) => standsFor(who, row)?.open === false)).slice(0, THREADS), rows = done.flatMap(([, its]) => its);
    if (!done.length) return;
    // While another notice stands there, the browser has something to show. Without one it lets this happen only now and then.
    const lately = (JSON.parse(one.cleared) as number[]).filter((at) => at <= now() && now() - at < DAY), last = all.size === done.length;
    // A page that is open there hears it too, and does it itself.
    if ((last && lately.length >= CLEARS) || events.hears(db.prepare('SELECT id FROM sessions WHERE coalesce(root, id) = ?').pluck().all(one.root) as string[])) return turn(rows, 'over');
    if (!await letIn(one)) return;
    turn(rows, 'over');
    let state: 'told' | 'waits' | 'over' = 'waits';
    // What could not go now goes with one of the next rounds.
    try { state = await send(one, { clear: done.map(([notice]) => notice!), needs: needsNow(deps, who) }, []); } finally { if (state === 'waits') turn(rows, 'told'); }
    if (last && state === 'told') db.prepare('UPDATE push_devices SET cleared = ? WHERE id = ?').run(JSON.stringify([...lately, now()]), one.id);
  };

  const round = async (): Promise<void> => {
    sweep(deps);
    // A draft can be asked about again for as long as it is there, also when its mail was taken back after days. So its row stays that long.
    db.prepare(`DELETE FROM push_mail WHERE at < ? AND NOT (mail LIKE '${DRAFT}%' AND EXISTS (SELECT 1 FROM drafts WHERE id = substr(mail, ${DRAFT.length + 1})))`).run(now() - KEPT);
    let next = Infinity;
    const all = devicesOf(deps), due = all.filter((one) => {
      const at = db.prepare("SELECT min(at) AS first, max(at) AS last FROM push_mail WHERE state = 'waits' AND device = ?").get(one.id) as { first: number | null; last: number };
      if (at.first === null) return false;
      const from = Math.max(Math.min(at.last + GATHER.ms, at.first + GATHER.most, now() + GATHER.most), notBefore(one));
      if (from > now()) { next = Math.min(next, from - now()); return false; }
      return !isQuiet(one.quiet === null ? null : JSON.parse(one.quiet) as Notices['quiet'], now());
    });
    // Some at a time: a slow one does not hold up the others. For one device it is one thing after the other: otherwise a word that the last notice goes can take the new one with it.
    const away = async ({ id }: DeviceRow) => { const still = deviceBy(deps, id); if (still) await takeAway(still); };
    const line = [...due.map((one) => async () => { await tell(one); await away(one); }), ...all.filter((one) => !due.includes(one)).map((one) => () => away(one))];
    await Promise.all(Array.from({ length: 20 }, async () => {
      for (let work = line.shift(); work && !over; work = line.shift()) try { await work(); wrong = 0; } catch (error) { if (!over && wrong++ % 20 === 0) deps.log(`push: one device could not be told: ${(error as { code?: string })?.code ?? (error as Error)?.name}`); }
    }));
    if (next < Infinity) ring(Math.min(MINUTE, next));
  };
  const run = (): Promise<void> => {
    if (over) return Promise.resolve();
    if (running) { again = true; return running; }
    return running = round().catch((error: unknown) => { if (!over) deps.log(`push: ${(error as { code?: string })?.code ?? (error as Error)?.name}`); }).finally(() => { running = null; if (again) { again = false; ring(); } });
  };
  /** The next round, after so long at the most. */
  const ring = (ms = GATHER.ms) => {
    const at = performance.now() + ms;
    if (over || (timer && at >= rings)) return;
    clearTimeout(timer); rings = at;
    timer = setTimeout(() => { timer = undefined; void run(); }, ms);
  };

  // What was on its way when the server stopped: nobody knows whether it came.
  db.prepare("UPDATE push_mail SET state = 'told' WHERE state = 'going'").run();
  sweep(deps);
  const said = () => ring(), ended = () => sweep(deps), clock = setInterval(() => void run(), MINUTE);
  inside.on('said', said).on('session-ended', ended).on('stopped', ended).on('mailbox-gone', ended);
  ring();
  return async () => {
    over = true;
    clearTimeout(timer); clearInterval(clock);
    inside.off('said', said).off('session-ended', ended).off('stopped', ended).off('mailbox-gone', ended);
    await running;
  };
}
