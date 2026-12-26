/**
 * Making a thing in Deft out of a thread: a task, a page, a file, an event. All four go the same way, and one press makes one thing.
 * It is written down before Deft is asked. When Deft's answer was lost, nobody knows whether it was done. Then Deft is looked through first (find.ts):
 * what is there is the answer. What is not there is asked for again, with the same key for the same wish, because Deft answers a key it knows with what it made then,
 * and with another key for another wish. When the look can not say that it is not there, it ends here and is said so.
 */
import { DeftAway, DeftSaysNo, type Tool } from '../auth/deft.ts';
import type { Who } from '../auth/access.ts';
import { CannotBuild, rawOf, readFileApart } from '../content/index.ts';
import { notAllowed, notFound, Refusal, type Deps } from '../http.ts';
import { digest, newId, sha256 } from '../store/cipher.ts';
import { mailboxOf } from '../store/names.ts';
import { backTo } from '../../shared/back.ts';
import type { DeftLink } from '../../shared/types.ts';
import { CannotSay, eventStands, fileStands, look, taskStands, type EventRow, type Finished, type Task } from './find.ts';
import { linkOf, linksWhere, pressed, settle, workspaceName, type Asked, type Kind, type LinkRow, type Stands } from './rows.ts';
import { asPlainMarkdown, asRichText, dayOf, inWords, noonOf, plainTitle, seenBy, withBack } from './words.ts';

/** How long a page waits for an answer. The work goes on after that, and the same key asked again finds it. */
export const PATIENCE = { ms: 20_000 };
/** Deft takes a request for dead after this time (mcp-tools/human/idempotency.ts). Before that it may still be at work, although nothing can be seen of it. */
const AT_WORK = 2 * 60_000;

type Person = Who['person'];
/** Asks Deft for something that changes it. */
type Write = <T>(tool: Tool, args: Record<string, unknown>) => Promise<T>;
type Plan = {
  kind: Kind; title: string; private: boolean; seenBy: string; who: string | null; due: number | null; from: { message: string; file: string } | null;
  /** Everything the person wants, to know whether a second wish is the same as the first. */
  wish: string; more: Pick<Asked, 'project'>;
  /** Another press for the same thing, which has joined the one that is open. */
  joined?: string;
  /** Asks Deft to make it. `done`: Deft says it was made before and does not say what it is. */
  ask(asked: Asked, it: Making): Promise<Stands | 'done'>;
};
type Making = {
  /** For what comes before the thing itself, and for the one call that makes it: from there on it may be there. */
  write: Write; making: Write;
  /** Who may still read the mail and is still signed in, for what does not go through these two. It throws when they may not. */
  before(): void; keep(more: Partial<Asked>): void;
};

/** Nobody can say whether the thing is there. 503: asking again by itself can help. 409: only the person can. */
export const notKnown = (status: 409 | 503, why: string, fix: string) => new Refusal(status, 'not-known', why, fix);
/** The same, and asking again never helps: only the person can look, and make it anew when it is missing. */
const cannotFind = (why: string) => new Refusal(409, 'cannot-find', why, 'Look there. If it is missing, make it anew.');
const lost = () => notKnown(503, 'Deft did not answer, so nobody knows yet whether this was saved.', 'Look in Deft, or try the same once more. It is not made twice.');
const isNotKnown = (error: unknown) => error instanceof Refusal && (error.code === 'not-known' || error.code === 'cannot-find');
/** Only the tool itself can say no. What was said at the door, and a tool that broke, leave it open whether it was done. */
const isAtWork = (error: unknown) => error instanceof DeftSaysNo && error.why === 'in_progress';
const isClearNo = (error: unknown) => error instanceof DeftSaysNo && error.answered === 200 && !isAtWork(error) && !/^Tool "[^"]*" threw/.test(error.said);
const isReceipt = (answer: unknown) => (answer as { status?: unknown }).status === 'already_completed';
/** What the person must do first, whatever became of the wish. */
const comesFirst = (error: unknown) => error instanceof Refusal && (error.status === 401 || error.code.startsWith('needs-'));

const wishOf = (...parts: unknown[]) => digest(JSON.stringify(parts));
/** The first wish goes with the key of the press, every other one with a key made of both. */
const keyFor = (key: string, asked: Pick<Asked, 'wish' | 'first'>) => (asked.wish === asked.first ? key : `${key} ${asked.wish}`);
/** Deft writes over a page that has the same address. Nothing that is there already can have this one. */
const slugFor = (person: Person, thread: string, key: string) => `mail-${sha256(JSON.stringify([person.id, thread, key])).toString('hex').slice(0, 32)}`;

const running = new WeakMap<object, Map<string, Promise<DeftLink>>>();
const runningIn = (deps: Deps) => { let all = running.get(deps.store); if (!all) running.set(deps.store, all = new Map()); return all; };
export const isRunning = (deps: Deps, row: LinkRow) => runningIn(deps).has(row.key);

async function make(deps: Deps, who: Who, thread: string, key: string, plan: Plan): Promise<DeftLink> {
  const all = runningIn(deps), known = pressed(deps, key);
  if (known && (known.person !== who.person.id || known.thread !== thread || known.kind !== plan.kind)) throw new Refusal(409, 'other-press', 'This press belongs to something else.', 'Load the page again, then save it.');
  // One that comes again and had joined another press stays written down with that one (see `writeDown`).
  if (known) { if (known.key !== key) plan = { ...plan, joined: key }; ({ key } = known); }
  const work = (async () => {
    // The same press at the same moment waits for the one that is under way, and then looks what became of it.
    for (let one; (one = all.get(key));) await one.catch(() => {});
    const mine = go(deps, who, thread, key, plan).finally(() => all.delete(key));
    all.set(key, mine);
    return mine;
  })();
  work.catch(() => {});
  let clock: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<never>((_, fail) => { clock = setTimeout(() => fail(lost()), PATIENCE.ms); });
  try { return await Promise.race([work, over]); } finally { clearTimeout(clock); }
}

async function go(deps: Deps, who: Who, thread: string, key: string, plan: Plan): Promise<DeftLink> {
  const { db, now } = deps.store, me = who.person.id, [first] = linksWhere(deps, 'l.key = ?', key), id = first?.id ?? newId('k'), since = first?.at ?? now();
  /** For the one who pressed. */
  const answer = (row: LinkRow | null, wish: string): DeftLink => { if (!row) throw notFound(); return { ...linkOf(row, me), ...(wish === plan.wish ? {} : { earlier: true }) }; };
  let asked = first ? JSON.parse(first.asked) as Asked : { wish: plan.wish, first: plan.wish, key: '', sent: null };
  /** The row that another press had joined can have gone with a clear no to the first one. */
  const join = () => { if (plan.joined) db.prepare('INSERT OR IGNORE INTO link_presses VALUES (?, ?)').run(plan.joined, id); };
  if (first?.state === 'made') { join(); return answer(first, asked.wish); }

  const keep = (more: Partial<Asked>) => { asked = { ...asked, ...more }; db.prepare('UPDATE link_state SET asked = ? WHERE link = ?').run(JSON.stringify(asked), id); };
  /** Written down before Deft is asked, and anew for another wish: who sees the thing is always what Deft is told with it. */
  const writeDown = () => db.transaction(() => {
    asked = { ...asked, ...plan.more, wish: plan.wish, sent: null };
    asked.key = keyFor(key, asked);
    if (plan.kind === 'page') asked.slug = slugFor(who.person, thread, asked.key);
    db.prepare(`INSERT INTO links (id, mailbox, thread, person, key, state, kind, title, seen_by, who, due, at) VALUES (@id, @mailbox, @thread, @me, @key, 'asked', @kind, @title, @seenBy, @name, @due, @since)
      ON CONFLICT (id) DO UPDATE SET title = excluded.title, seen_by = excluded.seen_by, who = excluded.who, due = excluded.due`).run({ id, mailbox: mailboxOf(thread), thread, me, key, kind: plan.kind, title: plan.title, seenBy: plan.seenBy, name: plan.who, due: plan.due, since });
    db.prepare(`INSERT INTO link_state (link, private, asked, from_message, from_file) VALUES (@id, @private, @asked, @message, @file) ON CONFLICT (link) DO UPDATE SET private = excluded.private, asked = excluded.asked`)
      .run({ id, private: Number(plan.private), asked: JSON.stringify(asked), message: plan.from?.message ?? null, file: plan.from?.file ?? null });
    join();
  })();

  // Asked in the last moment, because everything before it takes time.
  const before = () => { who = deps.auth.still(who); deps.access.must(who, 'read', plan.from ? { message: plan.from.message } : { thread }); };
  const write: Write = (tool, args) => deps.auth.call(me, tool, args, before) as Promise<never>;
  const making: Write = (tool, args) => deps.auth.call(me, tool, args, () => { before(); keep({ sent: now() }); }) as Promise<never>;
  const ask = async (): Promise<Stands | 'done'> => {
    const { sent } = asked;
    try { return await plan.ask(asked, { write, making, before, keep }); }
    catch (error) {
      // A clear no is about this key, so an earlier try with it did nothing either.
      if (isClearNo(error)) keep({ sent: null }); else if (error instanceof DeftAway && !error.sent) keep({ sent });
      throw error;
    }
  };
  /** Null: it is not there. It is certain that it will not come any more either when `sent` is null after that. */
  const seek = async (): Promise<Stands | null> => {
    const { sent } = asked, there = await look({ kind: plan.kind, asked, key, since, ask: (tool, args) => deps.auth.call(me, tool, args) as Promise<never>, making });
    if (!there && (plan.kind === 'file' || now() - sent! >= AT_WORK)) keep({ sent: null });
    return there;
  };
  let there: Stands, wish = plan.wish;
  try {
    let found = asked.sent === null ? null : await seek();
    if (found) ({ wish } = asked);
    else {
      if (asked.wish !== plan.wish && asked.sent !== null) throw notKnown(409, 'Deft may still be at work on what you wanted first.', 'Wait two minutes, then try again.');
      if (!first || asked.wish !== plan.wish) writeDown();
      const made = await ask().catch(async (error: unknown) => {
        // What comes before the last step of a file changes nothing in the drive, so it is simply done once more.
        if (asked.sent === null && plan.kind === 'file' && error instanceof DeftAway && error.sent) return ask();
        if (asked.sent === null || comesFirst(error)) throw error;
        return await seek() ?? ask();
      });
      found = made === 'done' ? await seek() : made;
      if (!found) throw plan.kind === 'file' ? notKnown(409, 'Deft says that this is done, but does not show it.', 'Look in your drive before you do it again.') : cannotFind('Deft says that this is done, but does not show it.');
    }
    there = found;
  } catch (error) {
    // It is certain that nothing was made, so nothing is kept of it.
    if (asked.sent === null) { db.prepare("DELETE FROM links WHERE id = ? AND state = 'asked'").run(id); throw inWords(error); }
    if (comesFirst(error) || isNotKnown(error)) throw error;
    if (error instanceof CannotSay) throw plan.kind === 'file' ? notKnown(409, 'Nobody can say whether this is in Deft already.', 'Look in your drive. If it is missing, save it once more.')
      // Deft's search can fail for a moment. The same press is as good as before then.
      : error.newer ? cannotFind('So much was made in Deft since that nobody can say whether this is there.') : notKnown(409, 'Nobody can say whether this is in Deft already.', 'Look in Deft, or try the same once more. It is not made twice.');
    // The person may not read this mail any more, or something here broke. What Deft did is as open as before.
    throw error instanceof DeftAway || isAtWork(error) || !(error instanceof Refusal) ? lost() : notKnown(409, 'Deft gave no clear answer, so nobody knows whether this was saved.', 'Look in Deft, or try the same once more. It is not made twice.');
  }
  return answer(settle(deps, id, there), wish);
}

/** Looks for a thing whose answer never came. Asks for nothing, and never for a file: there is no way to look for one without finishing it. */
export async function lookAgain(deps: Deps, row: LinkRow, ask: Write): Promise<void> {
  const asked = JSON.parse(row.asked) as Asked;
  if (asked.sent === null || row.kind === 'file') return;
  const found = await look({ kind: row.kind, asked, key: row.key, since: row.at, ask, making: ask });
  // Another try may have found it, or given it up, while Deft was asked.
  const [now] = linksWhere(deps, "l.id = ? AND l.state = 'asked'", row.id);
  if (found && now && !isRunning(deps, row)) settle(deps, row.id, found);
}

// ── The four things ─────────────────────────────────────────────
type Given<K extends 'makeTask' | 'makePage' | 'keepFile' | 'makeEvent'> = import('../http.ts').Asked<K>['in'];

export function makeTask(deps: Deps, who: Who, thread: string, { key, project, ...one }: Given<'makeTask'>): Promise<DeftLink> {
  const { person } = who, title = one.title.trim(), back = backTo(deps.config.url, thread, key), due = one.due === null ? null : dayOf(one.due);
  if (!title) throw new Refusal(400, 'no-title', 'This task has no title.', 'Write one.');
  const name = one.who && (deps.auth.colleague(person, one.who)?.name ?? null);
  return make(deps, who, thread, key, {
    kind: 'task', title, private: false, seenBy: seenBy.task(workspaceName(deps, person), name), who: name, due: noonOf(due), from: null, wish: wishOf('task', title, one.text.trim(), project, one.who, due), more: { project },
    async ask(asked, { making }) {
      const made = await making<Task>('task_create', { title, project_id: project, description: asRichText(withBack(one.text, back), back), ...(one.who ? { assignee_id: one.who } : {}), ...(due ? { due_date: due } : {}), idempotency_key: asked.key });
      return isReceipt(made) ? 'done' : taskStands(made);
    },
  });
}

/**
 * Deft's tool writes over a page with the same address, or with the same title when it gets no address, and takes the whole workspace when it gets no audience.
 * So both are always given: the audience by its name, and an address that only this one wish has.
 */
export function makePage(deps: Deps, who: Who, thread: string, { key, title: said, text, audience }: Given<'makePage'>): Promise<DeftLink> {
  const { person } = who, title = plainTitle(said.trim()), back = backTo(deps.config.url, thread, key), mine = audience === 'me';
  if (!title || !text.trim()) throw new Refusal(400, 'no-text', 'There is nothing to save.', 'Write a title and a text.');
  if (!mine && person.role === 'guest') throw notAllowed('Guests can not save pages for the whole team in Deft.', 'Save it for yourself.');
  return make(deps, who, thread, key, {
    kind: 'page', title, private: mine, seenBy: mine ? seenBy.me : seenBy.team(workspaceName(deps, person)), who: null, due: null, from: null, wish: wishOf('page', title, text.trim(), audience), more: {},
    async ask({ slug, ...asked }, { making }) {
      if (!slug) throw new Error('a page without an address of its own');
      const made = await making<{ slug: string; title: string }>('wiki_upsert', { title, content: asPlainMarkdown(withBack(text, back), back), slug, scope: mine ? 'user' : 'org', idempotency_key: asked.key });
      return isReceipt(made) ? 'done' : { ref: made.slug, title: made.title };
    },
  });
}

/** Said before anything is fetched or written down. The page explains it and asks for the permission. */
function need({ auth }: Deps, person: Person, kind: 'files' | 'events'): void {
  if (!auth.has(person.id, kind)) throw new Refusal(403, `needs-${kind}`, kind === 'files' ? 'Deft must first allow Email to save files.' : 'Deft must first allow Email to make events.', 'Give the permission in Deft, then try again.');
}

const noFile = () => new Refusal(404, 'no-file', 'This file is not in the mail.', 'Open the mail again.');
export async function keepFile(deps: Deps, who: Who, thread: string, { key, message: id, file: fileId, sure }: Given<'keepFile'>): Promise<DeftLink> {
  const { person } = who, message = deps.store.mail(mailboxOf(id)).message(id), name = message?.files.find((one) => one.id === fileId)?.name;
  if (!message || message.thread !== thread) throw notFound();
  if (!name) throw noFile();
  need(deps, person, 'files');
  const plan: Plan = {
    kind: 'file', title: name, private: true, seenBy: seenBy.drive, who: null, due: null, from: { message: id, file: fileId }, wish: wishOf('file', id, fileId), more: {},
    async ask(_, it) {
      const drive = await ownDrive(deps, person, it.write), raw = await rawOf(deps, message);
      const file = await readFileApart(raw, fileId).catch((error: unknown) => { throw error instanceof CannotBuild ? new Refusal(409, error.code, error.text, error.fix) : error; });
      if (!file) throw noFile();
      if (file.bytes.length === 0) throw new Refusal(409, 'file-empty', 'This file is empty.', 'There is nothing to save.');
      const ticket = await it.write<{ upload_id: string; upload_url: string; headers: Record<string, string> }>('drive_upload_prepare', {
        mode: 'create', drive_id: drive, name, mime_type: file.type, size_bytes: file.bytes.length, expected_sha256: sha256(file.bytes).toString('hex'),
      });
      it.keep({ upload: ticket.upload_id });
      it.before();
      // Whether the bytes came through is what the next question answers.
      await deps.auth.upload(ticket, new Uint8Array(file.bytes)).catch((error: unknown) => { if (!(error instanceof DeftAway && error.sent)) throw error; });
      try { return fileStands(await it.making<Finished>('drive_upload_finalize', { upload_id: ticket.upload_id })); }
      catch (error) { if (error instanceof DeftSaysNo && /not been uploaded|retry shortly/i.test(error.said)) throw new DeftAway(!/not been uploaded/i.test(error.said)); throw error; }
    },
  };
  // A wish for the same file that is still open is taken up again, whoever pressed for it: another tab, or this page before it was loaded again.
  const { db } = deps.store, [open] = pressed(deps, key) ? [] : linksWhere(deps, "l.person = ? AND l.kind = 'file' AND l.state = 'asked' AND x.from_message = ? AND x.from_file = ? ORDER BY l.at DESC LIMIT 1", person.id, id, fileId);
  if (open) {
    // Written down before anything is answered: when that answer is lost, the same press finds the file that is there.
    db.prepare('INSERT INTO link_presses VALUES (?, ?)').run(key, open.id);
    try { return await make(deps, who, thread, open.key, { ...plan, joined: key }); }
    // The person was told that nobody knows, has looked, and presses anew.
    catch (error) { if (!sure || !isNotKnown(error) || (error as Refusal).status !== 409) throw error; db.prepare("DELETE FROM links WHERE id = ? AND state = 'asked'").run(open.id); }
  }
  return make(deps, who, thread, key, plan);
}
type Drive = { id: string; kind: string; role: string };
export const firstFile = ({ store }: Pick<Deps, 'store'>, person: Person) => store.db.prepare('SELECT 1 FROM deft_drives WHERE person = ?').get(person.id) === undefined;
/** After so many pages that are gone or lie elsewhere it is given up. */
const PAGES = 8;
/**
 * The person's own drive, and no other. Deft's list does not say whose a drive is: one that a colleague shared looks the same. But a page that is made without
 * naming a drive always goes to the person's own, and makes that drive when there is none yet. So one page is made, once, that says why it is there, and where it lies is remembered.
 */
async function ownDrive(deps: Deps, person: Person, write: Write): Promise<string> {
  const { db } = deps.store, known = db.prepare('SELECT drive FROM deft_drives WHERE person = ?').pluck().get(person.id) as string | undefined;
  // It may have been handed on since.
  const isMine = async (id: string) => (await deps.auth.call(person.id, 'drive_list', {}) as { drives: Drive[] }).drives.some((one) => one.id === id && one.kind === 'personal' && one.role === 'full');
  if (known && await isMine(known)) return known;
  /** The drive a page lies in. Undefined: that page was deleted since, or Deft says only that the key was used before. */
  const page = async (key: string) => {
    const { document_id: id } = await write<{ document_id?: string }>('document_create', { title: 'Files from mail', markdown: 'Files that you save from Email are in this drive. You can delete this page.', idempotency_key: key });
    return id ? (await deps.auth.call(person.id, 'document_get', { document_id: id }) as { drive: { id: string } | null }).drive?.id : undefined;
  };
  // A page can have been moved to a drive that is not theirs. That drive is passed over, and another page is made. Its key says what was passed over, so that however often this comes to it again, it is one page.
  for (const passed: string[] = []; passed.length < PAGES;) {
    const drive = await page(passed.length ? `email: my drive ${digest(...passed)}` : 'email: my drive').catch((error: unknown) => { if (error instanceof DeftSaysNo && error.why === 'DOCUMENT_NOT_FOUND') return undefined; throw error; });
    if (drive && await isMine(drive)) { db.prepare('INSERT INTO deft_drives VALUES (?, ?) ON CONFLICT DO UPDATE SET drive = excluded.drive').run(person.id, drive); return drive; }
    // The next page would lie there too.
    if (drive && passed.includes(drive)) break;
    passed.push(drive ?? 'gone');
  }
  throw new Refusal(409, 'no-drive', 'Deft names no drive that is yours alone to fill.', 'Open Drive in Deft once, then try again.');
}

export function makeEvent(deps: Deps, who: Who, thread: string, { key, start, end, ...one }: Given<'makeEvent'>): Promise<DeftLink> {
  const title = one.title.trim(), place = one.place.trim(), back = backTo(deps.config.url, thread, key);
  if (!title) throw new Refusal(400, 'no-title', 'This event has no title.', 'Write one.');
  if (end <= start) throw new Refusal(400, 'no-time', 'This event ends before it begins.', 'Change its times.');
  need(deps, who.person, 'events');
  return make(deps, who, thread, key, {
    kind: 'event', title, private: true, seenBy: seenBy.me, who: null, due: start, from: null, wish: wishOf('event', title, start, end, place), more: {},
    async ask(asked, { making }) {
      const made = await making<{ event: EventRow }>('calendar_event_create', { title, start: new Date(start).toISOString(), end: new Date(end).toISOString(), description: withBack('', back), ...(place ? { location: place } : {}), idempotency_key: asked.key });
      return isReceipt(made) ? 'done' : eventStands(made.event);
    },
  });
}
