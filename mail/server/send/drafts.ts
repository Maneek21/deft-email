/**
 * What people write. A draft belongs to the one who writes it. Each save names the revision it changes, so nothing is written over in silence.
 * The list of files is a part of the draft like its words. The bytes lie in files of their own (store/files.ts), and `draft_files` says which.
 */
import { randomUUID } from 'node:crypto';
import type { Attachment, Draft, DraftBody } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { CannotBuild, checkFile, filePart, filesToPassOn, FORM, LIMITS, ORIGINAL, originalFilesApart, rawOf, SHOWN, type View } from '../content/index.ts';
import { goneOut, notFound, readBytes, Refusal, stillMay, type Answer, type Deps } from '../http.ts';
import { newId } from '../store/cipher.ts';
import { keepFile, markOf } from '../store/files.ts';
import { mailboxOf } from '../store/names.ts';
import { tellPages } from '../sync/changes.ts';
import { wakeCopies } from './copies.ts';
import { tellOutgoing } from './outgoing.ts';
import { startOf } from './people.ts';

/** Without the mailbox, the thread and the message it answers: those have columns of their own. */
export type Body = Omit<DraftBody, 'mailbox' | 'thread' | 'answers'> & Partial<Pick<Draft, 'lacks'>> & { /** The files that an agent added. No page is told. */ byAgent?: string[] };
export type DraftRow = {
  id: string; person: string; mailbox: string; key: string; thread: string | null; answers: string | null; body: string; revision: number; saved_at: number; started_at: number;
  agent: string | null; written_by: string | null; edited: number; may_have_gone: string | null; asked_to_send: string | null; sent_at: number | null; version_of: string | null; back: number | null; restored: number | null;
};
type Needs = Pick<Deps, 'store' | 'events'>;
type FileRow = { id: string; name: string; type: string; size: number; file: string; mark: string; revision: number };

export const draftRow = ({ store }: Pick<Deps, 'store'>, id: string) => store.db.prepare('SELECT * FROM drafts WHERE id = ?').get(id) as DraftRow | undefined;
export const bodyOf = (row: Pick<DraftRow, 'body'>): Body => ({ mode: 'new', from: '', to: [], cc: [], bcc: [], subject: '', html: '', files: [], signature: true, quote: true, ...JSON.parse(row.body) as Partial<Body> });
export const filesOf = ({ store }: Pick<Deps, 'store'>, draft: string) => store.db.prepare('SELECT * FROM draft_files WHERE draft = ?').all(draft) as FileRow[];
export function draftOf(row: DraftRow): Draft {
  const { byAgent: _, ...body } = bodyOf(row);
  return {
    lacks: [], ...body, id: row.id, mailbox: row.mailbox, thread: row.thread, answers: row.answers, revision: row.revision, savedAt: row.saved_at, startedAt: row.started_at,
    writtenBy: row.written_by, edited: row.edited === 1, mayHaveGone: row.may_have_gone, askedToSend: row.asked_to_send === null ? null : JSON.parse(row.asked_to_send), versionOf: row.version_of, restored: row.restored, key: row.key,
  };
}

/** Its row in the lists, and the draft itself for its writer. */
export function tellDraft(deps: Needs, id: string, ...threads: (string | null)[]): void {
  const row = draftRow(deps, id);
  if (!row) return;
  // A draft that moved to another mailbox leaves its line in the old one.
  for (const [mailbox, some] of Map.groupBy(new Set([row.thread, ...threads].filter((one) => one !== null)), mailboxOf)) {
    const file = deps.store.mailbox(mailbox) && deps.store.mail(mailbox), named = file ? some.filter((one) => file.hasThread(one)) : [];
    if (file && named.length) tellPages(deps, mailbox, file.refresh(named));
  }
  deps.events.say(row.sent_at === null ? { is: 'draft', draft: draftOf(row) } : { is: 'draft-gone', id }, { mailbox: row.mailbox, person: row.person });
  wakeCopies(deps.store);
}

export function drafts({ store, access }: Deps, who: Who): Draft[] {
  const mine = new Set(access.mailboxes(who, 'reply'));
  return (store.db.prepare('SELECT * FROM drafts WHERE person = ? AND sent_at IS NULL ORDER BY saved_at DESC').all(who.person.id) as DraftRow[]).filter((row) => mine.has(row.mailbox)).map(draftOf);
}

// ── New ─────────────────────────────────────────────────────────
type New = Partial<DraftBody> & Pick<DraftBody, 'mode' | 'mailbox'> & { key: string; versionOf?: string };
/**
 * The same key makes one draft, however often it is asked for. What the page leaves out of an answer (its people, its subject, the files of a forwarded mail) is filled in here.
 * `by`: who has written it for this person, when that is no agent with a key. Its `before` runs in the step that writes, and nothing is written when it throws.
 */
export async function newDraft(deps: Deps, who: Who, { key, mailbox, thread = null, answers = null, versionOf, ...given }: New, by?: { name: string; before(): void }): Promise<Draft> {
  const { store, access } = deps, { db } = store;
  const known = () => {
    const row = db.prepare('SELECT * FROM drafts WHERE person = ? AND key = ?').get(who.person.id, key) as DraftRow | undefined;
    // An agent never gets to see what its person wrote, and nobody sees a mailbox that was taken from them.
    if (row && ((who.is === 'agent' && row.agent !== who.agent) || !access.may(who, 'reply', { mailbox: row.mailbox }))) throw notFound();
    if (row && row.sent_at !== null) throw goneOut();
    return row && draftOf(row);
  };
  const there = known();
  if (there) return there;
  // Whom somebody waits for is theirs to say.
  if (who.is === 'agent') delete given.remind;
  if (answers && given.mode !== 'new') alone(deps, who, store.mail(mailboxOf(answers)).message(answers)!.thread);
  const box = store.mailbox(mailbox)!, own = box.sendAs.length ? box.sendAs : [{ email: box.email }];
  const begun = answers ? await fromAnswered(deps, answers, given, own) : { from: own[0]!.email, thread: null };
  const again = known();
  if (again) return again;
  stillMay(deps, who, 'reply', { mailbox });
  const at = store.now(), id = newId('d'), { thread: found, ...start } = begun;
  const body: Body = { to: [], cc: [], bcc: [], subject: '', html: '', files: [], signature: true, quote: true, ...start, ...given };
  if (given.files) body.files = withoutTaken(deps, answers, given.files, null);
  db.transaction(() => {
    by?.before();
    const place = thread ?? found;
    // Fetching the answered mail took a moment, and the person can have begun an answer in it.
    if (place) alone(deps, who, store.mail(mailbox).nowThread(place));
    // The other version belongs to the first one, also when it was made beside a version. An agent has no two tabs.
    const other = versionOf && who.is === 'person' ? db.prepare('SELECT coalesce(version_of, id) FROM drafts WHERE id = ? AND person = ?').pluck().get(versionOf, who.person.id) as string | undefined : undefined;
    db.prepare('INSERT INTO drafts (id, person, mailbox, key, thread, answers, body, revision, saved_at, started_at, agent, written_by, version_of) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)')
      .run(id, who.person.id, mailbox, key, thread ?? found, answers, '{}', at, at, who.is === 'agent' ? who.agent : null, who.is === 'agent' ? who.name : by?.name ?? null, other ?? null);
    write(deps, who, id, body);
  }).immediate();
  tellDraft(deps, id);
  return draftOf(draftRow(deps, id)!);
}
/** One answer of an agent for each thread, and none beside that of its person: the page shows one, and another would stand in front of what they have begun. */
function alone({ store }: Pick<Deps, 'store'>, who: Who, thread: string): void {
  const there = who.is === 'agent' ? store.db.prepare('SELECT agent, edited, id FROM drafts WHERE thread = ? AND person = ? AND sent_at IS NULL').get(thread, who.person.id) as { agent: string | null; edited: number; id: string } | undefined : undefined;
  if (!there || who.is !== 'agent') return;
  // One that the person has changed is theirs.
  throw there.agent === who.agent && !there.edited ? new Refusal(409, 'own-draft', `You have a draft in this thread already: ${there.id}.`, 'Change that one.') : new Refusal(409, 'has-draft', 'There is an answer in this thread already that is not yours.', 'Leave it to the person, and tell them what you would have written.');
}
async function fromAnswered(deps: Deps, answers: string, { mode, files }: Pick<New, 'mode' | 'files'>, own: { email: string }[]) {
  const file = deps.store.mail(mailboxOf(answers)), message = file.message(answers)!, view = file.part<View>(answers, 'view');
  const start = startOf(mode, { ...message, list: view?.list ?? false }, own);
  // A forwarded mail takes its files along, and goes whole when it is too long for the text. The person sees them and can take one out. An older reader did not say how long it is.
  const theirs = mode !== 'forward' || files ? [] : message.whole && view?.form === FORM ? filesToPassOn({ files: message.files, original: view.original }) : await originalFilesApart(await rawOf(deps, message)).catch((error: unknown) => { throw error instanceof CannotBuild ? new Refusal(409, error.code, error.text, error.fix) : error; });
  return { ...start, files: theirs, thread: mode === 'new' ? null : message.thread };
}

/** Writes the body down with its list of files. A file that is named and is in another draft of the same writer comes along; one that is not named any more goes. */
function write({ store }: Pick<Deps, 'store'>, who: { person: { id: string } } & ({ is: 'person' } | { is: 'agent'; agent: string }), id: string, body: Body): void {
  const { db } = store, here = new Set(filesOf({ store }, id).map((one) => one.id)), wanted = new Set(body.files.map((one) => one.id));
  for (const one of here) if (!wanted.has(one)) db.prepare('DELETE FROM draft_files WHERE draft = ? AND id = ?').run(id, one);
  const link = db.prepare(`INSERT INTO draft_files SELECT @id, f.id, f.name, f.type, f.size, f.file, f.mark, 0 FROM draft_files f JOIN drafts d ON d.id = f.draft
    WHERE f.id = @file AND d.person = @person AND (@agent IS NULL OR d.agent = @agent) LIMIT 1`);
  for (const file of wanted) if (!here.has(file)) link.run({ id, file, person: who.person.id, agent: who.is === 'agent' ? who.agent : null });
  // What we know ourselves about a file is not taken from the page. One that is not ours belongs to the answered mail, or is gone: then sending says so.
  const known = new Map(filesOf({ store }, id).map((one) => [one.id, one])), seen = new Set<string>();
  const files = body.files.filter((one) => !seen.has(one.id) && seen.add(one.id)).map((one): Attachment => { const own = known.get(one.id); return own ? { id: own.id, name: own.name, type: own.type, size: own.size, inline: one.inline } : one; });
  db.prepare('UPDATE drafts SET body = ? WHERE id = ?').run(JSON.stringify({ ...body, files }), id);
}

/**
 * The mail that is passed on holds all of its files. So it stands in the list only as long as each of them does: what a person took out does not go along in it either.
 * Nobody can say which files a mail has that is not whole here. Then it stays only where it stood before, beside everything of that mail that stood there with it (`before`). Once it is out, it does not come back.
 */
function withoutTaken(deps: Pick<Deps, 'store'>, answers: string | null, files: Attachment[], before: { id: string; files: Attachment[] } | null): Attachment[] {
  if (!files.some((one) => one.id === ORIGINAL)) return files;
  const box = answers && deps.store.mailbox(mailboxOf(answers)) ? deps.store.mail(mailboxOf(answers)) : null, message = box?.message(answers!), ours = new Set(before && filesOf(deps, before.id).map((one) => one.id)), here = new Set(files.map((one) => one.id));
  const theirs = message?.whole ? filesToPassOn(message) : before?.files.some((one) => one.id === ORIGINAL) ? before.files.filter((one) => !ours.has(one.id)) : null;
  return theirs?.every((one) => here.has(one.id)) ? files : files.filter((one) => one.id !== ORIGINAL);
}

/**
 * A draft comes back, because its mail did not go. It has a new number: a press of Send for the one before, which is still on its way from another tab, is told that the draft changed and sends nothing. Its copy in Drafts holds the same words.
 */
export function bringBack({ store: { db } }: Pick<Deps, 'store'>, id: string): void {
  if (db.prepare('UPDATE drafts SET sent_at = NULL, revision = revision + 1, back = revision + 1 WHERE id = ? AND sent_at IS NOT NULL').run(id).changes) db.prepare('UPDATE draft_copies SET revision = revision + 1, wrote_revision = iif(wrote_revision = revision, revision + 1, wrote_revision) WHERE draft = @id AND revision = (SELECT revision - 1 FROM drafts WHERE id = @id)').run({ id });
}

// ── Save ────────────────────────────────────────────────────────
type Change = Partial<DraftBody> & { revision: number };
/** Copies a draft as it is now into one of its own. */
export function copyDraft({ store }: Pick<Deps, 'store'>, id: string, more: { id?: string; person?: string; body?: Body; sentAt?: number; /** It is the other version of the one it is copied from. All versions name the first one. */ version?: true } = {}): string {
  const { db } = store, other = more.id ?? newId('d');
  db.prepare(`INSERT INTO drafts (id, person, mailbox, key, thread, answers, body, revision, saved_at, started_at, agent, written_by, edited, may_have_gone, sent_at, version_of)
    SELECT ?, coalesce(?, person), mailbox, ?, thread, answers, coalesce(?, body), 1, saved_at, started_at, agent, written_by, edited, may_have_gone, ?, iif(?, coalesce(version_of, id), NULL) FROM drafts WHERE id = ?`).run(other, more.person ?? null, randomUUID(), more.body ? JSON.stringify(more.body) : null, more.sentAt ?? null, Number(more.version ?? false), id);
  db.prepare('INSERT INTO draft_files SELECT ?, id, name, type, size, file, mark, 0 FROM draft_files WHERE draft = ?').run(other, id);
  return other;
}

/**
 * Saves over the revision that is named. When somebody else had saved meanwhile, both are kept: this one, and theirs beside it as a draft of its own.
 */
export function saveDraft(deps: Deps, who: Who, id: string, { revision: named, mailbox, thread, answers, ...change }: Change): { draft: Draft; also: Draft | null } {
  const { store } = deps, { db } = store, before = draftRow(deps, id);
  if (who.is === 'agent') delete change.remind;
  const also = db.transaction((): string | null | 'same' => {
    const row = draftRow(deps, id);
    if (!row) throw notFound();
    if (row.sent_at !== null) throw goneOut();
    // Whoever has not heard yet that it came back has the same words. A file that was added since is no other version of them either, and this save could not know of it. It stays.
    const revision = row.back === named + 1 ? row.back : named;
    // One that an agent added is: whoever saves this has not seen it.
    const old = bodyOf(row), added = new Set(filesOf(deps, id).filter((one) => one.revision > revision && !old.byAgent?.includes(one.id)).map((one) => one.id)), two = row.revision - revision !== added.size;
    const all = change.files ? [...change.files, ...(two ? [] : old.files.filter((one) => added.has(one.id) && !change.files!.some((other) => other.id === one.id)))] : old.files;
    const place = [mailbox ?? row.mailbox, thread === undefined ? row.thread : thread, answers === undefined ? row.answers : answers] as const, files = withoutTaken(deps, place[2], all, place[2] === row.answers ? { id, files: old.files } : null), next: Body = { ...old, ...change, files };
    // The same words once more, because the answer to the first save was lost.
    if (two && JSON.stringify([next, ...place]) === JSON.stringify([old, row.mailbox, row.thread, row.answers])) return 'same';
    const other = two ? copyDraft(deps, id, { version: true }) : null;
    write(deps, who, id, next);
    db.prepare('UPDATE drafts SET mailbox = ?, thread = ?, answers = ?, revision = revision + 1, saved_at = ?, edited = ? WHERE id = ?').run(...place, store.now(), touched(row, who), id);
    otherNow(deps, who, id);
    return other;
  }).immediate();
  if (also !== 'same') tellDraft(deps, id, before?.thread ?? null);
  const kept = also === 'same' ? null : also;
  if (kept) tellDraft(deps, kept);
  return { draft: draftOf(draftRow(deps, id)!), also: kept === null ? null : draftOf(draftRow(deps, kept)!) };
}
/** From the moment a person changes what an agent wrote, it is theirs, and the agent can not change it any more. */
const touched = (row: DraftRow, who: Who): number => Number(row.edited === 1 || (row.written_by !== null && who.is === 'person'));
/** The question to send it was about the words that stood there. When the agent changes them it is over in the same step, and the agent asks anew. */
const otherNow = ({ store }: Pick<Deps, 'store'>, who: Who, id: string): void => { if (who.is === 'agent') store.db.prepare('UPDATE drafts SET asked_to_send = NULL WHERE id = ?').run(id); };

/** `seen`: one that has been changed since stays. */
export function dropDraft(deps: Deps, id: string, seen: number | null = null): void {
  const { store, events } = deps, row = draftRow(deps, id);
  // The mail that was refused is over with it: nobody wants to send it any more.
  const refused = store.db.transaction(() => (store.db.prepare('DELETE FROM drafts WHERE id = @id AND sent_at IS NULL AND (@seen IS NULL OR revision = @seen)').run({ id, seen }).changes ? store.db.prepare("UPDATE outgoing SET closed_at = ? WHERE draft = ? AND state = 'refused' AND closed_at IS NULL RETURNING id").pluck().all(store.now(), id) as string[] : null)).immediate();
  if (!row || !refused) return;
  for (const one of refused) tellOutgoing(deps, one);
  const file = store.mail(row.mailbox);
  if (row.thread && file.hasThread(row.thread)) tellPages(deps, row.mailbox, file.refresh([row.thread]));
  events.say({ is: 'draft-gone', id }, { mailbox: row.mailbox, person: row.person });
  wakeCopies(store);
}

/** An agent asks the person to send its draft. Nothing is sent by this: only the person can. */
export function askToSend(deps: Deps, who: Who & { is: 'agent' }, id: string, note: string): Draft {
  deps.access.must(who, 'reply', { draft: id });
  const { db, now } = deps.store;
  db.transaction(() => {
    db.prepare('UPDATE drafts SET asked_to_send = ? WHERE id = ? AND sent_at IS NULL').run(JSON.stringify({ by: who.name, at: now(), note: note.slice(0, 2000) }), id);
    // The question before this one is over for good: no undo brings it back.
    db.prepare("UPDATE action_messages SET before = '{}' WHERE message = ?").run(id);
  }).immediate();
  tellDraft(deps, id);
  return draftOf(draftRow(deps, id)!);
}

/** The person says no to that, for now. The draft stays, and whose it is stays too. */
export function notNow(deps: Deps, id: string): Draft {
  if (deps.store.db.prepare('UPDATE drafts SET asked_to_send = NULL WHERE id = ? AND asked_to_send IS NOT NULL').run(id).changes) tellDraft(deps, id);
  return draftOf(draftRow(deps, id)!);
}

// ── Files ───────────────────────────────────────────────────────
const nameIn = (request: Request): string => { const raw = request.headers.get('x-file-name') ?? ''; try { return decodeURIComponent(raw); } catch { return raw; } };
/** A header can only hold plain letters, so the page writes the name the way it stands in an address (`encodeURIComponent`). */
export async function addFile(deps: Deps, who: Who, id: string, request: Request): Promise<Attachment> {
  let bytes: Uint8Array;
  try { bytes = await readBytes(request, LIMITS.file); }
  catch (error) { if (error instanceof Refusal && error.code === 'too-large') throw new Refusal(413, 'file-too-big', `This file is too big. Mail can carry ${LIMITS.file / 1024 / 1024} MB.`, 'Put it somewhere online and send a link.'); throw error; }
  return putFile(deps, who, id, { name: nameIn(request), type: request.headers.get('content-type') ?? '', bytes });
}
export async function putFile(deps: Deps, who: Who, id: string, given: { name: string; type: string; bytes: Uint8Array; inline?: boolean }): Promise<Attachment> {
  const { db, now } = deps.store, mark = markOf(given.bytes);
  const row = () => { const one = draftRow(deps, id); if (!one) throw notFound(); if (one.sent_at !== null) throw goneOut(); return one; };
  const check = () => {
    const { files } = bodyOf(row()), alone = checkFile(given);
    // The same file once more, because the answer was lost. It is in the draft already and takes no more room.
    const same = filesOf(deps, id).find((file) => file.mark === mark && alone.ok && file.name === alone.name), there = same && files.find((file) => file.id === same.id);
    if (there) return there;
    const one = checkFile(given, files.reduce((sum, file) => sum + file.size, 0));
    if (!one.ok) throw new Refusal(one.code === 'file-empty' ? 400 : 413, one.code, one.text, one.fix);
    return one;
  };
  const first = check();
  if ('id' in first) return first;
  const made = await keepFile(deps, given.bytes, (file) => {
    // Writing it took a moment. Another file may have come meanwhile, or the draft has gone.
    stillMay(deps, who, 'reply', { draft: id });
    const one = check();
    if ('id' in one) return one;
    const draft = row(), body = bodyOf(draft), added: Attachment = { id: newId('f'), name: one.name, type: one.type, size: one.size, inline: given.inline ?? false };
    db.prepare('INSERT INTO draft_files VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, added.id, added.name, added.type, added.size, file, mark, draft.revision + 1);
    db.prepare('UPDATE drafts SET body = ?, revision = revision + 1, saved_at = ?, edited = ? WHERE id = ?').run(JSON.stringify({ ...body, files: [...body.files, added], ...(who.is === 'agent' ? { byAgent: [...body.byAgent ?? [], added.id] } : {}), ...(body.lacks ? { lacks: body.lacks.filter((name) => name !== added.name) } : {}) }), now(), touched(draft, who), id);
    otherNow(deps, who, id);
    return added;
  });
  tellDraft(deps, id);
  return made;
}

/** A file whose bytes lie on the disk already and that no row names yet. */
export type Brought = Attachment & { file: string; mark: string };
/**
 * Takes in what somebody wrote in another mail program, words and files in one step. `base`: the revision they began from. When ours has gone on since, or when nobody knows what they began from (null), theirs stands beside ours
 * as a draft of its own, and nothing is written over. `also` runs in the same step. Null: there is no such draft any more, or it may have gone out meanwhile.
 */
export function takeTheirs(deps: Deps, who: Who, id: string, base: number | null, { files, ...words }: Omit<Partial<Body>, 'files'> & { files: (Attachment | Brought)[] }, also: (it: { row: DraftRow; beside: string | null }) => void): string | null {
  const { store } = deps, { db } = store, taken = db.transaction(() => {
    const row = draftRow(deps, id);
    if (!row || row.sent_at !== null || row.may_have_gone !== null) return null;
    // A file that a person added here since is no other version of the words. One of an assistant is: it goes along only when the person has chosen it.
    const old = bodyOf(row), added = base === null ? [] : filesOf(deps, id).filter((one) => one.revision > base && !old.byAgent?.includes(one.id)).map((one) => one.id), beside = base === null || row.revision - base !== added.length, to = beside ? copyDraft(deps, id, { version: true }) : id;
    const put = db.prepare('INSERT INTO draft_files (draft, id, name, type, size, file, mark, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const one of files) if ('mark' in one) put.run(to, one.id, one.name, one.type, one.size, one.file, one.mark, 0);
    write(deps, who, to, { ...old, ...words, files: withoutTaken(deps, row.answers, [...files.map(({ id, name, type, size, inline }) => ({ id, name, type, size, inline })), ...(beside ? [] : old.files.filter((one) => added.includes(one.id) && !files.some((other) => other.id === one.id)))], { id, files: old.files }) });
    db.prepare('UPDATE drafts SET revision = revision + ?, saved_at = ?, edited = ? WHERE id = ?').run(Number(!beside), store.now(), touched(row, who), to);
    also({ row: draftRow(deps, id)!, beside: beside ? to : null });
    return to;
  }).immediate();
  if (taken) tellDraft(deps, taken);
  return taken;
}

/**
 * The same when ours is over: its draft was thrown away here, or its mail waits or has gone. What somebody wrote there since is a draft of its own, in the thread of ours when that one is still known. `also` runs in the same step.
 */
export function takeAlone(deps: Deps, person: string, mailbox: string, id: string, { files, ...words }: Omit<Partial<Body>, 'files'> & { files: (Attachment | Brought)[] }, also: (made: string) => void): string {
  const { store } = deps, { db } = store, made = db.transaction(() => {
    const row = draftRow(deps, id), at = store.now(), to = row ? copyDraft(deps, id) : newId('d'), old = bodyOf(row ?? { body: '{}' });
    if (!row) db.prepare("INSERT INTO drafts (id, person, mailbox, key, body, revision, saved_at, started_at) VALUES (?, ?, ?, ?, '{}', 1, ?, ?)").run(to, person, mailbox, randomUUID(), at, at);
    const put = db.prepare('INSERT INTO draft_files (draft, id, name, type, size, file, mark, revision) VALUES (?, ?, ?, ?, ?, ?, ?, 0)');
    for (const one of files) if ('mark' in one) put.run(to, one.id, one.name, one.type, one.size, one.file, one.mark);
    write(deps, { is: 'person', person: { id: person } }, to, { ...old, ...words, files: withoutTaken(deps, row?.answers ?? null, files.map(({ id, name, type, size, inline }) => ({ id, name, type, size, inline })), row ? { id, files: old.files } : null) });
    // Whoever wrote ours, these are the words of a person.
    db.prepare('UPDATE drafts SET saved_at = ?, mailbox = ?, edited = iif(written_by IS NULL, edited, 1) WHERE id = ?').run(at, mailbox, to);
    also(to);
    return to;
  }).immediate();
  tellDraft(deps, made);
  return made;
}

/** Signed addresses for one file of a draft. A file that comes from the answered mail is opened there. */
export function draftFile(deps: Deps, who: Who, id: string, file: string): Answer<'draftFile'> {
  const { auth, access } = deps, row = draftRow(deps, id)!, one = bodyOf(row).files.find((other) => other.id === file);
  const ours = filesOf(deps, id).some((other) => other.id === file), from = ours ? { draft: id } : row.answers && access.may(who, 'read', { message: row.answers }) ? { message: row.answers } : null;
  if (!one || !from) throw new Refusal(404, 'no-file', 'This file is not in the draft any more.', 'Add it again.');
  const save = auth.sign(who, { ...from, part: filePart(file, 'save') });
  return { show: SHOWN.has(one.type) ? auth.sign(who, { ...from, part: filePart(file, 'show') }).address : null, save: save.address, until: save.until };
}
