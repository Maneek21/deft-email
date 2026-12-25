/**
 * A copy of each draft lies in the provider's own Drafts, so that it is there in every other mail program too. It goes there a few seconds after typing stops.
 * Ours is the true one: when the copy can not be written, nothing is lost and it is tried again. What somebody changed in the copy comes back as a revision.
 * Nobody else sees what a person is writing, so what is written in a mailbox of somebody else has no copy there.
 */
import type { Draft } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { looksLikeEmail } from '../content/addresses.ts';
import { QUOTE_CLASS } from '../content/html.ts';
import { buildMailApart, checkFile, messageIdFor, rawOf, readFileApart, readWholeApart, toAnswer, type ReadMail } from '../content/index.ts';
import type { Deps } from '../http.ts';
import { wayOf } from '../mailboxes/way.ts';
import { SignedOut, type MailProvider } from '../providers/provider.ts';
import { digest, newId } from '../store/cipher.ts';
import { holdFiles, keepFile, markOf, readKept } from '../store/files.ts';
import type { Store } from '../store/index.ts';
import { mailboxOf } from '../store/names.ts';
import { bodyOf, draftRow, filesOf, takeAlone, takeTheirs, tellDraft, type Brought, type DraftRow } from './drafts.ts';
import { tellOutgoing } from './outgoing.ts';

export const copyTables = `
-- The copy of a draft at the provider. The row outlives the draft until the provider was told that the copy can go.
CREATE TABLE draft_copies (
  draft TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE,
  -- The revision it holds, where it lies, and a mark of what the provider gave back for it. Without a mark nobody can tell whether it was changed there.
  revision INTEGER NOT NULL, ref TEXT, mark TEXT
) WITHOUT ROWID, STRICT;`;
export const copyWrites = `
-- A mark of what was written there last, and the revision that was: noted before it goes. After a stop in the middle it tells our own words from what somebody wrote there.
ALTER TABLE draft_copies ADD COLUMN wrote TEXT;
ALTER TABLE draft_copies ADD COLUMN wrote_revision INTEGER;`;
export const copySeeks = `
-- 1: nobody knows where it lies, because the mailbox has changed its way in. It is looked for, and made anew when it is nowhere.
ALTER TABLE draft_copies ADD COLUMN seek INTEGER NOT NULL DEFAULT 0 CHECK (seek IN (0, 1));`;
type Copy = { draft: string; mailbox: string; revision: number; ref: string | null; mark: string | null; wrote: string | null; wrote_revision: number | null; seek: number };

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;
/** How long nothing was typed before the copy goes. A heavy draft waits longer: all of it goes over the line each time. Tests make it shorter. */
export const QUIET = { ms: 4 * SECOND, bytesPerMs: 250 };
/** How often a copy is looked at for changes. One with large files is only looked at right before it is written again. */
const LOOK = 5 * MINUTE, HEAVY = 1_000_000;
export const SENT_ELSEWHERE = 'This was sent from another mail program. Look in Sent before you send it.';
export const NOBODY_KNOWS = 'The copy of this in your Drafts is gone, and nobody can say whether it was sent from there. Look in Sent before you send it.';

const wakes = new WeakMap<Store, () => void>();
/** A draft was changed or has gone. */
export const wakeCopies = (store: Store): void => wakes.get(store)?.();

/** What is done with one copy: at which provider, and by which way in. */
type At = { deps: Deps; provider: MailProvider; mailbox: string; way: number; signal: AbortSignal };
/** Writes down what came by this way in, unless the mailbox has another one by now. */
const write = <T>({ deps: { store }, mailbox, way }: At, work: (db: Store['db']) => T): T => store.db.transaction(() => { if (wayOf(store, mailbox) !== way) throw new Error('this mailbox has another way in by now'); return work(store.db); }).immediate();
const turns = new WeakMap<Store, Map<string, Promise<unknown>>>();
/** One thing after the other for each draft: whoever sends looks after its copy too. */
async function alone<T>({ store }: Pick<Deps, 'store'>, draft: string, work: () => Promise<T>): Promise<T> {
  const all = turns.get(store) ?? new Map<string, Promise<unknown>>(), before = all.get(draft), now = (async () => { await before?.catch(() => {}); return work(); })();
  turns.set(store, all.set(draft, now));
  try { return await now; } finally { if (all.get(draft) === now) all.delete(draft); }
}

/** A mail that waits. Its copy must not lie in Drafts, where somebody could send it too. In the seconds in which it can be taken back it stays. */
const WAITS = "('scheduled', 'queued', 'on-hold')";
export function startCopies(deps: Deps): () => Promise<void> {
  const { store, inside, stopping } = deps, { db, now } = store, looked = new Map<string, number>(), rests = new Map<string, { until: number; tries: number }>();
  /** One thing after the other in each mailbox, and the mailboxes beside each other: a mail server that hangs holds up nobody else. */
  const running = new Map<string, Promise<void>>();
  let timer: NodeJS.Timeout | undefined, over = false;
  afterRestore(deps);

  const aside = db.prepare(`SELECT c.* FROM draft_copies c JOIN drafts d ON d.id = c.draft WHERE d.sent_at IS NOT NULL AND EXISTS (SELECT 1 FROM outgoing o WHERE o.draft = d.id AND o.closed_at IS NULL AND o.state IN ${WAITS})`);
  const gone = db.prepare(`SELECT c.* FROM draft_copies c LEFT JOIN drafts d ON d.id = c.draft WHERE d.id IS NULL OR d.mailbox <> c.mailbox OR d.may_have_gone IS NOT NULL
    OR (d.sent_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outgoing o WHERE o.draft = d.id AND o.closed_at IS NULL AND o.state IN ('held', 'scheduled', 'queued', 'sending', 'on-hold')))`);
  // A draft that may have gone out would lie there without its warning.
  const stale = db.prepare(`SELECT d.* FROM drafts d JOIN mailboxes m ON m.id = d.mailbox AND m.person = d.person LEFT JOIN draft_copies c ON c.draft = d.id
    WHERE d.sent_at IS NULL AND d.may_have_gone IS NULL AND d.revision > coalesce(c.revision, 0) AND coalesce(c.seek, 0) = 0 AND (c.draft IS NULL OR c.mailbox = d.mailbox)`);
  const kept = db.prepare('SELECT c.* FROM draft_copies c JOIN drafts d ON d.id = c.draft WHERE d.sent_at IS NULL AND d.may_have_gone IS NULL AND d.mailbox = c.mailbox AND (c.ref IS NOT NULL OR c.seek = 1)');
  const weight = (row: DraftRow) => bodyOf(row).files.reduce((sum, file) => sum + file.size, 0);

  /** Everything there is to do, and when. */
  const plan = () => [
    ...(aside.all() as Copy[]).map((copy) => ({ at: 0, id: copy.draft, mailbox: copy.mailbox, work: async (at: At) => { const why = await clear(at, copy.draft, true); if (why !== null) holdBack(deps, copy.draft, why); } })),
    ...(gone.all() as Copy[]).map((copy) => ({ at: 0, id: copy.draft, mailbox: copy.mailbox, work: async (at: At) => { await clear(at, copy.draft, false); } })),
    ...(stale.all() as DraftRow[]).filter((row) => !empty(row) || copyRow(deps, row.id)?.ref).map((row) => ({ at: row.saved_at + QUIET.ms + weight(row) / QUIET.bytesPerMs, id: row.id, mailbox: row.mailbox, work: (at: At) => put(at, row.id) })),
    ...(kept.all() as Copy[]).filter((copy) => copy.seek === 1 || weight(draftRow(deps, copy.draft)!) < HEAVY).map((copy) => ({ at: copy.seek === 1 ? 0 : (looked.get(copy.draft) ?? 0) + LOOK, id: copy.draft, mailbox: copy.mailbox, work: async (at: At) => {
      looked.set(copy.draft, now());
      await takeIn(at, copy.draft);
    } })),
  ].map((one) => ({ ...one, at: Math.max(one.at, rests.get(one.id)?.until ?? 0) }));

  const round = async (box: string) => {
    for (;;) {
      const due = plan().filter((one) => one.mailbox === box && one.at <= now());
      if (!due.length || over) return;
      for (const { id, mailbox, work } of due) {
        if (over) return;
        const way = wayOf(store, mailbox);
        try {
          await deps.auth.check(store.mailbox(mailbox)!.person, 'work');
          const provider = deps.providers.of(mailbox);
          if (!provider.saveDraft) { rests.set(id, { until: now() + 24 * HOUR, tries: 0 }); continue; }
          await alone(deps, id, () => work({ deps, provider, mailbox, way, signal: stopping }));
          rests.delete(id);
        } catch (error) {
          if (stopping.aborted) return;
          // What came by the old way in was not written down. It is looked for by the new one, now.
          if (wayOf(store, mailbox) !== way) continue;
          // Once is nothing: after a new sign-in the line of before is closed, for instance.
          const tries = (rests.get(id)?.tries ?? 0) + 1;
          rests.set(id, { tries, until: now() + (error instanceof SignedOut ? HOUR / 2 : tries === 1 ? SECOND : Math.min(HOUR, 15 * SECOND * 2 ** (tries - 2))) });
        }
      }
    }
  };
  const look = () => {
    clearTimeout(timer);
    if (over || stopping.aborted) return;
    const all = plan().filter((one) => !running.has(one.mailbox));
    for (const mailbox of new Set(all.filter((one) => one.at <= now()).map((one) => one.mailbox))) {
      running.set(mailbox, round(mailbox).catch((error: unknown) => { deps.log(`drafts: the copies failed: ${(error as Error)?.name}`); }).finally(() => { running.delete(mailbox); look(); }));
    }
    const next = Math.min(...all.filter((one) => !running.has(one.mailbox)).map((one) => one.at));
    if (Number.isFinite(next)) timer = setTimeout(look, Math.min(MINUTE, Math.max(SECOND / 4, next - now())));
  };
  const check = (mailbox: string) => { for (const copy of kept.all() as Copy[]) if (copy.mailbox === mailbox) looked.delete(copy.draft); look(); }, fresh = () => { rests.clear(); look(); };
  inside.on('check', check).on('allowed', fresh).on('mailbox', fresh);
  wakes.set(store, look);
  look();
  return async () => { over = true; clearTimeout(timer); wakes.delete(store); inside.off('check', check).off('allowed', fresh).off('mailbox', fresh); await Promise.all(running.values()); };
}

/** The drafts that came back with a backup may have gone out, so their copies go away. The backup may not know of a copy that was made after it: each of them is looked for once. */
function afterRestore({ store }: Pick<Deps, 'store'>): void {
  const at = store.restoredAt(), known = 'copies after restore';
  if (at === null || store.meta(known) === String(at)) return;
  store.db.transaction(() => {
    store.db.prepare('INSERT OR IGNORE INTO draft_copies (draft, mailbox, revision, seek) SELECT d.id, d.mailbox, 0, 1 FROM drafts d JOIN mailboxes m ON m.id = d.mailbox AND m.person = d.person WHERE d.sent_at IS NULL AND d.may_have_gone IS NOT NULL').run();
    store.setMeta(known, String(at));
  })();
}

const copyRow = ({ store }: Pick<Deps, 'store'>, draft: string) => store.db.prepare('SELECT * FROM draft_copies WHERE draft = ?').get(draft) as Copy | undefined;
/** Somebody pressed Reply and wrote nothing yet. */
const empty = (row: DraftRow): boolean => { const { html, files, mode, subject, to } = bodyOf(row); return !html.replace(/<(?!img)[^>]*>|&nbsp;|\s/g, '') && !files.length && (mode !== 'new' || (!subject.trim() && !to.length)); };

/** The Message-IDs its copy can have: they hold the domain of the sender, who may have been another one when it was written. */
function idsOf(deps: Deps, draft: string, mailbox: string): string[] {
  const box = deps.store.mailbox(mailbox), row = draftRow(deps, draft);
  return [...new Set([row ? bodyOf(row).from : '', ...(box ? [box.email, ...box.sendAs.map((one) => one.email)] : [])].filter(Boolean).map((email) => messageIdFor(draft, email)))];
}
/** The bytes at this place, or null when nothing is there any more. */
async function read({ provider, signal }: At, ref: string): Promise<Uint8Array | null> { try { return await provider.raw(ref, signal); } catch (error) { if ((error as { code?: unknown }).code !== 'gone') throw error; return null; } }
/** Whether a write was begun of which nobody knows how it ended, or the place is not known any more. */
const isOpen = (copy: Copy): boolean => copy.seek === 1 || (copy.wrote !== null && (copy.ref === null || copy.wrote_revision !== copy.revision));

/**
 * The copy as it lies there now. When its place is not known or is empty, it is looked for: most programs put a draft they have changed at a new place, and so do we ourselves. It still carries our name for it.
 * Null: it is nowhere.
 */
async function there(at: At, copy: Copy): Promise<{ ref: string; raw: Uint8Array } | null> {
  const { deps, provider, signal } = at, known = copy.ref !== null && !isOpen(copy) ? await read(at, copy.ref) : null;
  if (known) return { ref: copy.ref!, raw: known };
  const found = await provider.findDraft?.(copy.draft, signal, idsOf(deps, copy.draft, copy.mailbox)) ?? null, ref = found ?? copy.ref, raw = ref === null ? null : await read(at, ref);
  if (!raw) return null;
  // The line broke after the new one was there and before the old one went: then two lie there. Where both names lead to the same one, nothing goes.
  if (copy.ref !== null && ref !== copy.ref) { const old = await read(at, copy.ref); if (old && !Buffer.from(old).equals(raw)) await provider.dropDraft?.(copy.ref, signal); }
  write(at, (db) => db.prepare('UPDATE draft_copies SET ref = ?, seek = 0 WHERE draft = ?').run(ref, copy.draft));
  return { ref: ref!, raw };
}
/** Whether it was sent from there. Null: it was not, as far as Sent says. */
async function whereItWent({ deps, provider, signal }: At, draft: string): Promise<{ text: string; ref: string | null } | null> {
  const sent = await provider.findSent({ draft }, (draftRow(deps, draft)?.started_at ?? 0) - 24 * HOUR, signal);
  return sent.is === 'found' ? { text: SENT_ELSEWHERE, ref: sent.ref } : sent.is === 'cannot-tell' ? { text: NOBODY_KNOWS, ref: null } : null;
}

/**
 * Takes the copy of a draft away whose mail waits, has gone, or that was thrown away here. Only the one we wrote or read last goes. One that somebody went on with stays, as the copy of a draft of its own.
 * `asks`: its mail waits. Then a copy that has gone by itself is looked for in Sent, and what comes back is a reason not to send: it lies there, or nobody can tell. Null: nothing stands in the way.
 */
async function clear(at: At, draft: string, asks: boolean): Promise<{ text: string; ref: string | null } | null> {
  const { deps, provider, signal } = at, copy = copyRow(deps, draft), forget = () => { write(at, (db) => db.prepare('DELETE FROM draft_copies WHERE draft = ? AND mailbox = ?').run(draft, at.mailbox)); };
  // Moved to another mailbox meanwhile, or taken away by somebody else.
  if (!copy || copy.mailbox !== at.mailbox) return null;
  if (copy.ref === null && !isOpen(copy)) { forget(); return null; }
  if (copy.ref !== null && !isOpen(copy) && await provider.dropDraft?.(copy.ref, signal) === 'dropped') { forget(); return null; }
  const here = await there(at, copy);
  if (!here) { const why = asks ? await whereItWent(at, draft) : null; forget(); return why; }
  const parts = await readParts(here.raw), mark = looksLike(parts), row = draftRow(deps, draft);
  // After a restore nobody remembers what was written there. It is ours when it holds what the draft holds.
  const known = copy.mark !== null || copy.wrote !== null ? [copy.mark, copy.wrote] : row ? [looksLike(await readParts(await asMail(deps, row)))] : [];
  if (!known.includes(mark)) { await bringIn(at, copyRow(deps, draft)!, here.ref, parts, mark); return null; }
  // It was read right now, so this is the one we know.
  if (await provider.dropDraft?.(here.ref, signal) === 'changed') throw new Error('the copy of a draft was changed right now');
  forget();
  return null;
}
/** For whoever sends: may this mail go, as far as the copy of its draft is concerned? That one is taken away first, also when it lies in another mailbox because the draft was begun there. */
export async function clearToSend(deps: Deps, draft: string, signal: AbortSignal): Promise<{ text: string; ref: string | null } | null> {
  const copy = copyRow(deps, draft), owner = copy && deps.store.mailbox(copy.mailbox)?.person;
  if (!copy || !owner) return null;
  await deps.auth.check(owner, 'work');
  const provider = deps.providers.of(copy.mailbox);
  return provider.saveDraft ? alone(deps, draft, () => clear({ deps, provider, mailbox: copy.mailbox, way: wayOf(deps.store, copy.mailbox), signal }, draft, true)) : null;
}
/** The mail of this draft waits for the person from now on: it may have gone out already, by another way. It can be settled or taken back as a draft that warns, and never goes by itself. One from before a restore does so already, and what lies in Sent can be that very mail (look.ts). */
export function holdBack(deps: Pick<Deps, 'store' | 'events'>, draft: string, { ref }: { ref: string | null }): void {
  const words = ref === null ? ['The copy of this in your Drafts is gone, and nobody can say whether it was sent from there.', 'Look in Sent, then say what is true.'] : ['The copy of this in your Drafts was sent from another mail program.', 'Look in Sent. If that is enough, say that it was sent.'];
  for (const id of deps.store.db.prepare(`UPDATE outgoing SET state = 'on-hold', hold = 'restored', text = ?, fix = ?, next_at = NULL, copy = iif(@ref IS NULL, copy, 'filed'), copy_ref = coalesce(@ref, copy_ref) WHERE draft = @draft AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'on-hold') AND hold IS NOT 'restored' RETURNING id`).pluck().all(...words, { ref, draft }) as string[]) tellOutgoing(deps, id);
}

/**
 * Puts the newest revision there. What lies there is read first, so that nothing somebody changed there is written over. The person may move the draft to another mailbox at any moment: then it is not for this one any more.
 */
async function put(at: At, id: string): Promise<void> {
  const { deps, provider, mailbox, signal } = at, here = (): DraftRow | null => { const row = draftRow(deps, id); return row && row.mailbox === mailbox && row.sent_at === null && row.may_have_gone === null ? row : null; };
  if (!here()) return;
  // The server may have stopped right after the copy was taken. Then it lies there, and only the provider knows where.
  const before = copyRow(deps, id);
  if (before && (before.ref !== null || isOpen(before))) await takeIn(at, id);
  const row = here(), copy = copyRow(deps, id);
  if (!row || row.revision <= (copy?.revision ?? 0)) return;
  const bytes = await asMail(deps, row), wrote = looksLike(await readParts(bytes));
  if (!here()) return;
  // Noted first: when the server stops right after the copy was taken, it knows its own words again.
  write(at, (db) => db.prepare('INSERT INTO draft_copies (draft, mailbox, revision, wrote, wrote_revision) VALUES (?, ?, 0, ?, ?) ON CONFLICT DO UPDATE SET wrote = excluded.wrote, wrote_revision = excluded.wrote_revision').run(id, row.mailbox, wrote, row.revision));
  const ref = await provider.saveDraft!(copy?.ref ?? null, bytes, signal, row.thread && deps.store.mail(mailbox).threadRef(row.thread)), keep = (mark: string | null) => { write(at, (db) => db.prepare('UPDATE draft_copies SET mailbox = ?, revision = ?, ref = ?, mark = ?, seek = 0 WHERE draft = ?').run(row.mailbox, row.revision, ref, mark, id)); };
  keep(null);
  // Some servers write a mail anew when they take it. What counts later is whether it still looks as they gave it back now.
  const mark = await provider.raw(ref, signal).then(readParts).then(looksLike).catch(() => null);
  if (mark) keep(mark);
}

/** The draft as a mail that another program can open and send: with the signature, the older mail and the files. It may still have nobody to go to. */
async function asMail(deps: Deps, row: DraftRow): Promise<Buffer> {
  const { store } = deps, body = bodyOf(row), box = store.mailbox(row.mailbox)!, right = (all: Draft['to']) => all.filter((one) => looksLikeEmail(one.email.trim()));
  const people = { to: right(body.to), cc: right(body.cc), bcc: right(body.bcc) }, nobody = !people.to.length && !people.cc.length && !people.bcc.length;
  const from = box.sendAs.find((one) => one.email.toLowerCase() === body.from.toLowerCase()) ?? { name: box.name, email: box.email }, answered = row.answers ? store.mail(mailboxOf(row.answers)).message(row.answers) : null;
  const own = filesOf(deps, row.id), files = (await Promise.all(own.map(async ({ id, name, type, file }) => { const bytes = await readKept(deps, file); return bytes && { id, name, type, bytes }; }))).filter((one) => one !== null);
  const lost = new Set(own.filter((one) => !files.some((file) => file.id === one.id)).map((one) => one.id));
  // The mail it answers may have no words to show. The copy goes without them.
  const old = answered && body.mode !== 'new' ? await toAnswer(deps, answered, false) : null;
  const { copy } = await buildMailApart({
    draft: { ...body, ...people, quote: body.quote && (old?.quote ?? true), ...(nobody ? { to: [{ name: '', email: 'nobody@mail.invalid' }] } : {}), files: body.files.filter((one) => !lost.has(one.id)) }, from, messageId: messageIdFor(row.id, from.email), operation: 'none', draftId: row.id, date: row.saved_at,
    signature: box.signature, answers: old?.raw ?? null, files,
  });
  // It is no send of ours, so it carries no mark of one.
  const at = copy.indexOf('\r\n\r\n'), head = copy.toString('latin1', 0, at + 2).replace(/^X-Deft-Mail-Operation:.*\r\n(?:[ \t].*\r\n)*/im, '').replace(nobody ? /^To:.*\r\n(?:[ \t].*\r\n)*/im : /$^/, '');
  return Buffer.concat([Buffer.from(head, 'latin1'), copy.subarray(at + 2)]);
}
/** A mail with the marks of its files: a file is the same only when its bytes are. Null in place of a file that can not be read. */
type Parts = { read: ReadMail; files: (ReadMail['files'][number] & { mark: string | null; bytes: Uint8Array | null })[] };
async function readParts(raw: Uint8Array): Promise<Parts> {
  const read = await readWholeApart(raw), files: Parts['files'] = [];
  for (const file of read.files) { const found = await readFileApart(raw, file.id).catch(() => null); files.push({ ...file, mark: found && markOf(found.bytes), bytes: found?.bytes ?? null }); }
  return { read, files };
}
function looksLike({ read: { to, cc, bcc, subject, html, quoted }, files }: Parts): string {
  // The ids of files are made of their place in the mail, and say nothing about it.
  const plain = (words: string | null) => words?.replace(/mail-file:([\w.-]+)/g, (all, id: string) => `mail-file:${files.find((one) => one.id === id)?.mark ?? all}`) ?? null;
  return digest(JSON.stringify([to, cc, bcc, subject, plain(html), plain(quoted), files.map((one) => [one.name, one.mark ?? one.size])]));
}

/** The marks of the files of our own draft, also of those that belong to the mail it answers. */
async function ownMarks(deps: Deps, row: DraftRow): Promise<(Draft['files'][number] & { mark: string | null })[]> {
  const kept = new Map(filesOf(deps, row.id).map((one) => [one.id, one.mark])), { files } = bodyOf(row), theirs = files.filter((one) => !kept.has(one.id));
  const answered = theirs.length && row.answers ? deps.store.mail(mailboxOf(row.answers)).message(row.answers) : null, raw = answered && await rawOf(deps, answered).catch(() => null);
  for (const one of raw ? theirs : []) { const found = await readFileApart(raw!, one.id).catch(() => null); if (found) kept.set(one.id, markOf(found.bytes)); }
  return files.map((one) => ({ ...one, mark: kept.get(one.id) ?? null }));
}

/**
 * Looks whether somebody changed the copy in another program, and brings that back as a revision. Everything is fetched first, and then written down in one step: what is typed here meanwhile is never written over.
 * A copy without a mark was never read back. When it does not hold what we put there, nobody can say whether somebody changed it or the server did, and both are kept.
 */
async function takeIn(at: At, draft: string): Promise<void> {
  const { deps } = at, before = copyRow(deps, draft), here = before && await there(at, before);
  if (!before) return;
  if (!here) {
    // Deleted there, or sent from there. Ours stays, and warns when the mail lies in Sent, or when nobody can tell. One that was lost with the old way in is made anew; one that a person deleted there is not, until ours changes.
    const why = await whereItWent(at, draft);
    write(at, (db) => {
      if (why) db.prepare('UPDATE drafts SET may_have_gone = ? WHERE id = ? AND sent_at IS NULL').run(why.text, draft);
      db.prepare('UPDATE draft_copies SET ref = NULL, mark = NULL, wrote = NULL, wrote_revision = NULL, seek = 0, revision = iif(seek = 1, 0, revision) WHERE draft = ?').run(draft);
    });
    if (why) tellDraft(deps, draft);
    return;
  }
  const parts = await readParts(here.raw), mark = looksLike(parts), copy = copyRow(deps, draft)!, row = draftRow(deps, draft);
  if (mark === copy.mark) { if (isOpen(copy)) write(at, (db) => db.prepare('UPDATE draft_copies SET wrote = mark, wrote_revision = revision WHERE draft = ?').run(draft)); return; }
  if (!row || row.sent_at !== null || row.may_have_gone !== null) return;
  // Our own words, which were taken right before the server stopped or whose reading back failed.
  if (mark === copy.wrote) { write(at, (db) => db.prepare('UPDATE draft_copies SET revision = wrote_revision, mark = ? WHERE draft = ?').run(mark, draft)); return; }
  await bringIn(at, copy, here.ref, parts, mark);
}
/** Takes in what somebody wrote in the copy: as a revision of ours, or as a draft of its own when ours is over. That one has this copy for its own from then on. */
async function bringIn(at: At, copy: Copy, ref: string, parts: Parts, mark: string): Promise<void> {
  // One that can not be read is no change: ours stays, and theirs is not written over.
  const { deps } = at, { store } = deps, { read } = parts, row = draftRow(deps, copy.draft), live = row !== undefined && row.sent_at === null && row.may_have_gone === null, owner = row?.person ?? store.mailbox(copy.mailbox)?.person, person = owner ? deps.auth.person(owner) : null;
  if (!person) throw new Error('nobody is here who could take this in');
  const who: Who = { is: 'person', person, session: '' }, old = bodyOf(row ?? { body: '{}' });
  // Longer than a draft may be. Then ours stays as it is, and nothing is written over theirs.
  if (read.html.length + (read.quoted?.length ?? 0) > 1_900_000) throw new Error('too long for a draft');
  const box = store.mailbox(row?.mailbox ?? copy.mailbox), from = box?.sendAs.find((one) => one.email.toLowerCase() === read.from.email.toLowerCase())?.email ?? (old.from || box?.sendAs[0]?.email || box?.email || '');
  // Files that are the same stay ours. New ones are kept like any other file, and the words that show them point to ours. One that can not be kept is named, and does not stop the rest.
  const left = row ? await ownMarks(deps, row) : [], ours = new Map<string, Draft['files'][number] | Brought>(), lacks: string[] = [], letGo = holdFiles(store);
  try {
    const room = () => [...ours.values()].reduce((sum, one) => sum + one.size, 0);
    for (const { bytes, mark: its, ...file } of parts.files) {
      const i = left.findIndex((one) => its !== null && one.mark === its && one.name === file.name), same = i < 0 ? null : left.splice(i, 1)[0]!;
      if (same) { const { mark: _, ...one } = same; ours.set(file.id, one); continue; }
      const one = bytes && checkFile({ name: file.name, type: file.type, bytes }, room());
      if (!one || !one.ok) { lacks.push(file.name); continue; }
      ours.set(file.id, { id: newId('f'), name: one.name, type: one.type, size: one.size, inline: file.inline, mark: its!, file: await keepFile(deps, bytes, (name) => name) });
    }
    const point = (html: string) => html.replace(/mail-file:([\w.-]+)/g, (all, id: string) => (ours.has(id) ? `mail-file:${ours.get(id)!.id}` : all));
    // The signature and the older mail are in its words by now.
    const html = `${point(read.html)}${(old.mode === 'new' || !old.quote) && read.quoted === null ? '' : `<div class="${QUOTE_CLASS}">${point(read.quoted ?? '')}</div>`}`;
    const words = { from, to: read.to, cc: read.cc, bcc: read.bcc, subject: read.subject, signature: false, html, files: [...ours.values()], lacks };
    if (!live) {
      takeAlone(deps, person.id, copy.mailbox, copy.draft, words, (made) => write(at, (db) => {
        db.prepare('DELETE FROM draft_copies WHERE draft = ?').run(copy.draft);
        db.prepare('INSERT INTO draft_copies (draft, mailbox, revision, ref, mark, wrote, wrote_revision) VALUES (?, ?, 1, ?, ?, ?, 1)').run(made, copy.mailbox, ref, mark, mark);
      }));
      return;
    }
    takeTheirs(deps, who, copy.draft, copy.mark === null ? null : copy.revision, words, ({ row: now, beside }) => write(at, (db) => {
      // The provider has exactly this, except when theirs stands beside ours: then ours is written over it, and theirs has a copy of its own.
      db.prepare('UPDATE draft_copies SET revision = @revision, mark = @mark, wrote = @mark, wrote_revision = @revision, seek = 0 WHERE draft = @draft').run({ revision: beside ? Math.min(copy.revision, now.revision - 1) : now.revision, mark, draft: copy.draft });
    }));
  } finally { letGo(); }
}
