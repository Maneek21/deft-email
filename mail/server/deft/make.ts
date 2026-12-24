/**
 * Making a thing in Deft out of a thread: a task, a page, a file, an event. All four go the same way.
 * It is written down before Deft is asked, and one key makes one thing. When Deft's answer was lost, nobody knows whether it was done:
 * then Deft is looked through first, and asked again only when nothing is there, with the same key.
 */
import { DeftAway, DeftSaysNo, type Tool } from '../auth/deft.ts';
import type { Who } from '../auth/access.ts';
import { readFile, rawOf } from '../content/index.ts';
import { notAllowed, notFound, Refusal, type Deps } from '../http.ts';
import { newId, sha256 } from '../store/cipher.ts';
import { mailboxOf } from '../store/names.ts';
import { linkOf, linksWhere, settle, workspaceName, type Kind, type LinkRow, type Stands } from './rows.ts';
import { asRichText, dayOf, inWords, linkBack, momentOf, noonOf, seenBy, squeezed, statusOf } from './words.ts';
import type { DeftLink } from '../../shared/types.ts';

/** How long a page waits for an answer. The work goes on after that, and the same key asked again finds it. */
export const PATIENCE = { ms: 20_000 };
/** Deft's clock and ours are never quite the same. */
const CLOCKS = 10 * 60_000;

/** What is remembered of a wish, to find the thing again. No text of a mail: only a mark of it. */
type Asked = { title: string; project?: string; mark?: string; slug?: string; start?: number; end?: number; back?: string; upload?: string; finishing?: boolean };
type Plan = {
  kind: Kind; title: string; private: boolean; seenBy: string; due: number | null; asked: Asked;
  /** Asks Deft to make it. `keep` writes down what is needed to look for it. `done`: Deft says it was made before and does not say what it is. */
  ask(asked: Asked, keep: (more: Partial<Asked>) => void): Promise<Stands | 'done'>;
};
type Person = Who['person'];
type Lookup = (deps: Deps, person: Person, asked: Asked, since: number) => Promise<Stands | null>;

const mark = (text: string) => sha256(squeezed(text)).toString('base64url');
const given = <T>(deps: Deps, person: Person, tool: Tool, args: Record<string, unknown>) => deps.auth.call(person.id, tool, args) as Promise<T>;
/** Nobody knows whether Deft did it. */
const isOpen = (error: unknown) => (error instanceof DeftAway && error.sent) || (error instanceof DeftSaysNo && error.why === 'in_progress');
const isReceipt = (answer: unknown) => (answer as { status?: unknown }).status === 'already_completed';

const running = new WeakMap<object, Map<string, Promise<LinkRow>>>();
const runningIn = (deps: Deps) => { let all = running.get(deps.store); if (!all) running.set(deps.store, all = new Map()); return all; };
export const isRunning = (deps: Deps, row: LinkRow) => runningIn(deps).has(`${row.person} ${row.key}`);

async function make(deps: Deps, person: Person, thread: string, key: string, plan: Plan): Promise<DeftLink> {
  const all = runningIn(deps), at = `${person.id} ${key}`, known = linksWhere(deps, 'l.person = ? AND l.key = ?', person.id, key)[0];
  if (known?.state === 'made') return linkOf(known);
  let work = all.get(at);
  if (!work) {
    work = go(deps, person, thread, key, plan, known).finally(() => all.delete(at));
    work.catch(() => {});
    all.set(at, work);
  }
  let clock: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<never>((_, fail) => { clock = setTimeout(() => fail(new DeftAway(true)), PATIENCE.ms); });
  try { return linkOf(await Promise.race([work, over])); } catch (error) { throw inWords(error); } finally { clearTimeout(clock); }
}

async function go(deps: Deps, person: Person, thread: string, key: string, plan: Plan, before: LinkRow | undefined): Promise<LinkRow> {
  const { db, now } = deps.store, id = before?.id ?? newId('k'), since = before?.at ?? now();
  let asked = before ? JSON.parse(before.asked) as Asked : plan.asked;
  if (!before) db.transaction(() => {
    db.prepare("INSERT INTO links (id, mailbox, thread, person, key, state, kind, title, seen_by, due, at) VALUES (?, ?, ?, ?, ?, 'asked', ?, ?, ?, ?, ?)").run(id, mailboxOf(thread), thread, person.id, key, plan.kind, plan.title, plan.seenBy, plan.due, since);
    db.prepare('INSERT INTO link_state (link, private, asked) VALUES (?, ?, ?)').run(id, Number(plan.private), JSON.stringify(asked));
  })();
  const keep = (more: { [K in keyof Asked]?: Asked[K] | undefined }) => { asked = { ...asked, ...more } as Asked; db.prepare('UPDATE link_state SET asked = ? WHERE link = ?').run(JSON.stringify(asked), id); };
  const look = () => LOOK[plan.kind](deps, person, asked, since);
  /** A try whose answer never came. */
  let open = before !== undefined;
  const ask = async () => {
    try { return await plan.ask(asked, keep); }
    // A clear no is about this key, so an earlier try did nothing either.
    catch (error) { open = isOpen(error) || (open && !(error instanceof DeftSaysNo)); throw error; }
  };
  try {
    let found = before ? await look() ?? await ask() : await ask().catch(async (error: unknown) => { if (!isOpen(error)) throw error; return await look() ?? ask(); });
    if (found === 'done') {
      const there = await look();
      if (!there) { open = true; throw new Refusal(409, 'made-not-shown', 'Deft says that this is done, but does not show it.', 'Look in Deft before you do it again.'); }
      found = there;
    }
    const row = settle(deps, id, found);
    if (!row) throw notFound();
    return row;
  } catch (error) {
    // Said once. Whoever presses again after that has looked, and means it.
    if (error instanceof Refusal && error.code === 'may-be-there') keep({ upload: undefined, finishing: false });
    if (!open) db.prepare("DELETE FROM links WHERE id = ? AND state = 'asked'").run(id);
    throw error;
  }
}

/** Looks for a thing whose answer never came. Asks for nothing. */
export async function lookAgain(deps: Deps, person: Person, row: LinkRow): Promise<void> {
  const found = await LOOK[row.kind](deps, person, JSON.parse(row.asked) as Asked, row.at);
  if (found) settle(deps, row.id, found);
}
/** Another press made this one. */
const isKnown = (deps: Deps, kind: Kind, ref: string) => linksWhere(deps, 'l.kind = ? AND l.ref = ? LIMIT 1', kind, ref).length > 0;

type Task = { id: string; title: string; description: string | null; status: string; created_by?: string; created_at: string; due_date: string | null; assignee_name: string | null };
export const taskStands = (task: Task): Stands => ({ ref: task.id, title: task.title, status: statusOf(task.status), who: task.assignee_name ?? null, due: noonOf(task.due_date) });
type EventRow = { id: string; title: string; timestamp: string; metadata: { start?: string; end?: string; status?: string } | null };
export const eventStands = (event: EventRow): Stands => ({ ref: event.id, title: event.title, due: momentOf(event.metadata?.start ?? event.timestamp) || null });

const LOOK: Record<Kind, Lookup> = {
  // The list has no texts, so what has the same title is opened: it must have the same text, and this person must have made it since.
  async task(deps, person, asked, since) {
    const me = deps.auth.person(person.id)!.deftPerson, rows = await given<{ id: string; title: string }[]>(deps, person, 'task_query', { project_id: asked.project, sort: { field: 'updated_at', direction: 'desc' }, limit: 100 });
    for (const { id } of rows.filter((row) => row.title === asked.title && !isKnown(deps, 'task', row.id)).slice(0, 5)) {
      const { task } = await given<{ task: Task }>(deps, person, 'task_get', { task_id: id });
      if (task.created_by === me && momentOf(task.created_at) > since - CLOCKS && mark(task.description ?? '') === asked.mark) return taskStands(task);
    }
    return null;
  },
  async page(deps, person, asked) {
    try { const page = await given<{ slug: string; title: string }>(deps, person, 'fetch', { id: `wiki:${asked.slug}` }); return { ref: page.slug, title: page.title }; }
    catch (error) { if (error instanceof DeftSaysNo && /not found/i.test(error.said)) return null; throw error; }
  },
  // No tool lists files. But to finish an upload that was finished gives the same answer once more, for ten minutes.
  async file(deps, person, asked) {
    if (!asked.upload || !asked.finishing) return null;
    try { return fileStands(await given<Finished>(deps, person, 'drive_upload_finalize', { upload_id: asked.upload })); }
    catch (error) {
      if (!(error instanceof DeftSaysNo) || error.answered !== 200) throw error;
      if (/not been uploaded/i.test(error.said)) return null;
      if (/retry shortly/i.test(error.said)) throw new DeftAway(true);
      throw new Refusal(409, 'may-be-there', 'Nobody can say whether this file is in your drive.', 'Look there. If it is missing, save it once more.');
    }
  },
  async event(deps, person, asked) {
    const found = await given<{ id: string; type: string; title: string }[]>(deps, person, 'search', { query: asked.back, limit: 20 });
    for (const { id } of found.filter((one) => one.type === 'event' && one.title === asked.title)) {
      const event = await given<EventRow>(deps, person, 'fetch', { id });
      if (momentOf(event.metadata?.start ?? '') === asked.start && momentOf(event.metadata?.end ?? '') === asked.end && !isKnown(deps, 'event', event.id)) return eventStands(event);
    }
    return null;
  },
};

// ── The four things ─────────────────────────────────────────────
type Given<K extends 'makeTask' | 'makePage' | 'keepFile' | 'makeEvent'> = import('../http.ts').Asked<K>['in'];

export function makeTask(deps: Deps, who: Who, thread: string, { key, project, ...one }: Given<'makeTask'>): Promise<DeftLink> {
  const { person } = who, title = one.title.trim();
  // Deft would put it into the project that was changed last, and nobody would have been told who sees it there.
  if (!project) throw new Refusal(400, 'no-project', 'This task has no project.', 'Choose one: in Deft every task is in a project.');
  if (!title) throw new Refusal(400, 'no-title', 'This task has no title.', 'Write one.');
  return make(deps, person, thread, key, {
    kind: 'task', title, private: false, seenBy: seenBy.project(workspaceName(deps, person)), due: one.due === null ? null : noonOf(dayOf(one.due)), asked: { title, project, mark: mark(one.text) },
    async ask() {
      const made = await given<Task>(deps, person, 'task_create', {
        title, project_id: project, ...(one.text.trim() ? { description: asRichText(one.text, linkBack(deps.config, thread)) } : {}), ...(one.who ? { assignee_id: one.who } : {}), ...(one.due === null ? {} : { due_date: dayOf(one.due) }), idempotency_key: key,
      });
      return isReceipt(made) ? 'done' : taskStands(made);
    },
  });
}

/**
 * Deft's tool writes over a page with the same address, or with the same title when it gets no address, and takes the whole workspace when it gets no audience.
 * So both are always given: the audience by its name, and an address that only this one press has. Nothing that is there already can have it.
 */
export function makePage(deps: Deps, who: Who, thread: string, { key, title: said, text, audience }: Given<'makePage'>): Promise<DeftLink> {
  const { person } = who, title = said.trim(), content = text.trim();
  if (!title || !content) throw new Refusal(400, 'no-text', 'There is nothing to save.', 'Write a title and a text.');
  if (audience === 'team' && person.role === 'guest') throw notAllowed('Guests can not save pages for the whole team in Deft.', 'Save it for yourself.');
  const slug = `mail-${sha256(JSON.stringify([person.id, thread, key, audience])).toString('hex').slice(0, 32)}`;
  return make(deps, person, thread, key, {
    kind: 'page', title, private: audience === 'me', seenBy: audience === 'me' ? seenBy.me : seenBy.team(workspaceName(deps, person)), due: null, asked: { title, slug },
    async ask(asked) {
      const made = await given<{ slug: string; title: string }>(deps, person, 'wiki_upsert', { title, content, slug: asked.slug, scope: audience === 'me' ? 'user' : 'org', idempotency_key: key });
      return isReceipt(made) ? 'done' : { ref: made.slug, title: made.title };
    },
  });
}

/** Said before anything is fetched or written down. The page explains it and asks for the permission. */
function need({ auth }: Deps, person: Person, kind: 'files' | 'events'): void {
  if (!auth.has(person.id, kind)) throw new Refusal(403, `needs-${kind}`, kind === 'files' ? 'Deft must first allow Email to save files.' : 'Deft must first allow Email to make events.', 'Give the permission in Deft, then try again.');
}

const noFile = () => new Refusal(404, 'no-file', 'This file is not in the mail.', 'Open the mail again.');
type Finished = { file: { id: string; name: string } };
const fileStands = ({ file }: Finished): Stands => ({ ref: file.id, title: file.name });
export async function keepFile(deps: Deps, who: Who, thread: string, { key, message: id, file: fileId }: Given<'keepFile'>): Promise<DeftLink> {
  const { person } = who, message = deps.store.mail(mailboxOf(id)).message(id), name = message?.files.find((one) => one.id === fileId)?.name;
  if (!message || message.thread !== thread) throw notFound();
  if (!name) throw noFile();
  need(deps, person, 'files');
  return make(deps, person, thread, key, {
    kind: 'file', title: name, private: true, seenBy: seenBy.drive, due: null, asked: { title: name },
    async ask(_, keep) {
      const drive = await ownDrive(deps, person), file = readFile(await rawOf(deps, message), fileId);
      if (!file) throw noFile();
      if (file.bytes.length === 0) throw new Refusal(409, 'file-empty', 'This file is empty.', 'There is nothing to save.');
      const ticket = await given<{ upload_id: string; upload_url: string; headers: Record<string, string> }>(deps, person, 'drive_upload_prepare', {
        mode: 'create', drive_id: drive, name, mime_type: file.type, size_bytes: file.bytes.length, expected_sha256: sha256(file.bytes).toString('hex'),
      });
      keep({ upload: ticket.upload_id, finishing: false });
      // Whether the bytes came through is what the next question answers.
      await deps.auth.upload(ticket, new Uint8Array(file.bytes)).catch((error: unknown) => { if (!isOpen(error)) throw error; });
      keep({ finishing: true });
      try { return fileStands(await given<Finished>(deps, person, 'drive_upload_finalize', { upload_id: ticket.upload_id })); }
      catch (error) { if (error instanceof DeftSaysNo && /not been uploaded|retry shortly/i.test(error.said)) throw new DeftAway(!/not been uploaded/i.test(error.said)); throw error; }
    },
  });
}
/**
 * The person's own drive, and no other. Deft's list does not say whose a drive is: one that a colleague shared looks the same. But a page that is made without
 * naming a drive always goes to the person's own, and makes that drive when there is none yet. So one page is made, once, that says why it is there, and where it lies is remembered.
 */
async function ownDrive(deps: Deps, person: Person): Promise<string> {
  const { db, now } = deps.store, known = db.prepare('SELECT drive FROM deft_drives WHERE person = ?').pluck().get(person.id) as string | undefined;
  // It may have been handed on since.
  if (known && (await given<{ drives: { id: string; kind: string; role: string }[] }>(deps, person, 'drive_list', {})).drives.some((one) => one.id === known && one.kind === 'personal' && one.role === 'full')) return known;
  const page = async (key: string) => {
    const { document_id } = await given<{ document_id: string }>(deps, person, 'document_create', { title: 'Files from mail', markdown: 'Files that you save from Email are in this drive. You can delete this page.', idempotency_key: key });
    return given<{ drive: { id: string } | null }>(deps, person, 'document_get', { document_id });
  };
  // The key was used before and that page was deleted since: another one.
  const made = await page('email: my drive').catch((error: unknown) => { if (error instanceof DeftSaysNo && error.why === 'DOCUMENT_NOT_FOUND') return page(`email: my drive ${now()}`); throw error; });
  if (!made.drive) throw new Refusal(409, 'no-drive', 'You have no drive in Deft.', 'Ask the owner of your workspace.');
  db.prepare('INSERT INTO deft_drives VALUES (?, ?) ON CONFLICT DO UPDATE SET drive = excluded.drive').run(person.id, made.drive.id);
  return made.drive.id;
}

export function makeEvent(deps: Deps, who: Who, thread: string, { key, start, end, ...one }: Given<'makeEvent'>): Promise<DeftLink> {
  const { person } = who, title = one.title.trim(), back = linkBack(deps.config, thread);
  if (!title) throw new Refusal(400, 'no-title', 'This event has no title.', 'Write one.');
  if (end <= start) throw new Refusal(400, 'no-time', 'This event ends before it begins.', 'Change its times.');
  need(deps, person, 'events');
  return make(deps, person, thread, key, {
    kind: 'event', title, private: true, seenBy: seenBy.me, due: start, asked: { title, start, end, back },
    async ask() {
      const made = await given<{ event: EventRow }>(deps, person, 'calendar_event_create', { title, start: new Date(start).toISOString(), end: new Date(end).toISOString(), description: `Mail: ${back}`, ...(one.place.trim() ? { location: one.place.trim() } : {}), idempotency_key: key });
      return isReceipt(made) ? 'done' : eventStands(made.event);
    },
  });
}
