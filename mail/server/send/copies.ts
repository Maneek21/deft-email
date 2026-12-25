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
import { SignedOut, type MailProvider } from '../providers/provider.ts';
import { digest, newId } from '../store/cipher.ts';
import { holdFiles, keepFile, markOf, readKept } from '../store/files.ts';
import type { Store } from '../store/index.ts';
import { mailboxOf } from '../store/names.ts';
import { bodyOf, draftRow, filesOf, takeTheirs, tellDraft, type Brought, type DraftRow } from './drafts.ts';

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
type Copy = { draft: string; mailbox: string; revision: number; ref: string | null; mark: string | null; wrote: string | null; wrote_revision: number | null };

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;
/** How long nothing was typed before the copy goes. A heavy draft waits longer: all of it goes over the line each time. Tests make it shorter. */
export const QUIET = { ms: 4 * SECOND, bytesPerMs: 250 };
/** How often a copy is looked at for changes. One with large files is only looked at right before it is written again. */
const LOOK = 5 * MINUTE, HEAVY = 1_000_000;
export const SENT_ELSEWHERE = 'This was sent from another mail program. Look in Sent before you send it.';

const wakes = new WeakMap<Store, () => void>();
/** A draft was changed or has gone. */
export const wakeCopies = (store: Store): void => wakes.get(store)?.();

export function startCopies(deps: Deps): () => Promise<void> {
  const { store, inside, stopping } = deps, { db, now } = store, looked = new Map<string, number>(), rests = new Map<string, { until: number; tries: number }>();
  /** One thing after the other in each mailbox, and the mailboxes beside each other: a mail server that hangs holds up nobody else. */
  const running = new Map<string, Promise<void>>();
  let timer: NodeJS.Timeout | undefined, over = false;
  afterRestore(deps);

  const gone = db.prepare(`SELECT c.*, d.may_have_gone IS NOT NULL AS warned FROM draft_copies c LEFT JOIN drafts d ON d.id = c.draft WHERE d.id IS NULL OR d.mailbox <> c.mailbox OR d.may_have_gone IS NOT NULL
    OR (d.sent_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outgoing o WHERE o.draft = d.id AND o.closed_at IS NULL AND o.state IN ('held', 'scheduled', 'queued', 'sending', 'on-hold')))`);
  // A draft that may have gone out would lie there without its warning.
  const stale = db.prepare(`SELECT d.* FROM drafts d JOIN mailboxes m ON m.id = d.mailbox AND m.person = d.person LEFT JOIN draft_copies c ON c.draft = d.id
    WHERE d.sent_at IS NULL AND d.may_have_gone IS NULL AND d.revision > coalesce(c.revision, 0) AND (c.draft IS NULL OR c.mailbox = d.mailbox)`);
  const kept = db.prepare('SELECT c.* FROM draft_copies c JOIN drafts d ON d.id = c.draft WHERE d.sent_at IS NULL AND d.may_have_gone IS NULL AND d.mailbox = c.mailbox AND c.ref IS NOT NULL');
  const weight = (row: DraftRow) => bodyOf(row).files.reduce((sum, file) => sum + file.size, 0);

  /** Everything there is to do, and when. */
  const plan = () => [
    ...(gone.all() as (Copy & { warned: number })[]).map((copy) => ({ at: 0, id: copy.draft, mailbox: copy.mailbox, work: async (provider: MailProvider) => {
      if (copy.ref) await provider.dropDraft?.(copy.ref, stopping);
      // After a restore it can lie at a place that this server never heard of.
      const other = copy.warned ? await provider.findDraft?.(copy.draft, stopping) : null;
      if (other) await provider.dropDraft?.(other, stopping);
      db.prepare('DELETE FROM draft_copies WHERE draft = ?').run(copy.draft);
    } })),
    ...(stale.all() as DraftRow[]).filter((row) => !empty(row) || copyRow(deps, row.id)?.ref).map((row) => ({ at: row.saved_at + QUIET.ms + weight(row) / QUIET.bytesPerMs, id: row.id, mailbox: row.mailbox, work: (provider: MailProvider) => put(deps, provider, row.id, row.mailbox) })),
    ...(kept.all() as Copy[]).filter((copy) => weight(draftRow(deps, copy.draft)!) < HEAVY).map((copy) => ({ at: (looked.get(copy.draft) ?? 0) + LOOK, id: copy.draft, mailbox: copy.mailbox, work: async (provider: MailProvider) => {
      looked.set(copy.draft, now());
      await takeIn(deps, provider, copy);
    } })),
  ].map((one) => ({ ...one, at: Math.max(one.at, rests.get(one.id)?.until ?? 0) }));

  const round = async (box: string) => {
    for (;;) {
      const due = plan().filter((one) => one.mailbox === box && one.at <= now());
      if (!due.length || over) return;
      for (const { id, mailbox, work } of due) {
        if (over) return;
        try {
          await deps.auth.check(store.mailbox(mailbox)!.person, 'work');
          const provider = deps.providers.of(mailbox);
          if (!provider.saveDraft) { rests.set(id, { until: now() + 24 * HOUR, tries: 0 }); continue; }
          await work(provider);
          rests.delete(id);
        } catch (error) {
          if (stopping.aborted) return;
          const tries = (rests.get(id)?.tries ?? 0) + 1;
          rests.set(id, { tries, until: now() + (error instanceof SignedOut ? HOUR / 2 : Math.min(HOUR, 15 * SECOND * 2 ** (tries - 1))) });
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
    store.db.prepare('INSERT OR IGNORE INTO draft_copies (draft, mailbox, revision) SELECT d.id, d.mailbox, 0 FROM drafts d JOIN mailboxes m ON m.id = d.mailbox AND m.person = d.person WHERE d.sent_at IS NULL AND d.may_have_gone IS NOT NULL').run();
    store.setMeta(known, String(at));
  })();
}

const copyRow = ({ store }: Pick<Deps, 'store'>, draft: string) => store.db.prepare('SELECT * FROM draft_copies WHERE draft = ?').get(draft) as Copy | undefined;
/** Somebody pressed Reply and wrote nothing yet. */
const empty = (row: DraftRow): boolean => { const { html, files, mode, subject, to } = bodyOf(row); return !html.replace(/<(?!img)[^>]*>|&nbsp;|\s/g, '') && !files.length && (mode !== 'new' || (!subject.trim() && !to.length)); };

/**
 * Puts the newest revision there. What lies there is read first, so that nothing somebody changed there is written over. The person may move the draft to another mailbox at any moment: then it is not for this one any more.
 */
async function put(deps: Deps, provider: MailProvider, id: string, mailbox: string): Promise<void> {
  const { db } = deps.store, here = (): DraftRow | null => { const row = draftRow(deps, id); return row && row.mailbox === mailbox && row.sent_at === null && row.may_have_gone === null ? row : null; };
  if (!here()) return;
  let before = copyRow(deps, id);
  // The server may have stopped right after the copy was taken. Then it lies there, and only the provider knows where.
  if (before?.wrote && !before.ref) {
    const found = await provider.findDraft?.(id, deps.stopping);
    if (found) { db.prepare('UPDATE draft_copies SET ref = ? WHERE draft = ? AND ref IS NULL').run(found, id); before = copyRow(deps, id); }
  }
  if (before?.ref) await takeIn(deps, provider, before);
  const row = here(), copy = copyRow(deps, id);
  if (!row || row.revision <= (copy?.revision ?? 0)) return;
  const bytes = await asMail(deps, row), wrote = looksLike(await readParts(bytes));
  if (!here()) return;
  // Noted first: when the server stops right after the copy was taken, it knows its own words again.
  db.prepare('INSERT INTO draft_copies (draft, mailbox, revision, wrote, wrote_revision) VALUES (?, ?, 0, ?, ?) ON CONFLICT DO UPDATE SET wrote = excluded.wrote, wrote_revision = excluded.wrote_revision').run(id, row.mailbox, wrote, row.revision);
  const ref = await provider.saveDraft!(copy?.ref ?? null, bytes, deps.stopping), keep = db.prepare('UPDATE draft_copies SET mailbox = ?, revision = ?, ref = ?, mark = ? WHERE draft = ?');
  keep.run(row.mailbox, row.revision, ref, null, id);
  // Some servers write a mail anew when they take it. What counts later is whether it still looks as they gave it back now.
  const mark = await provider.raw(ref, deps.stopping).then(readParts).then(looksLike).catch(() => null);
  if (mark) keep.run(row.mailbox, row.revision, ref, mark, id);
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
async function takeIn(deps: Deps, provider: MailProvider, copy: Copy): Promise<void> {
  const { store, stopping } = deps, { db } = store;
  const at = async (ref: string) => { try { return await provider.raw(ref, stopping); } catch (error) { if ((error as { code?: unknown }).code !== 'gone') throw error; return null; } };
  let raw: Uint8Array | null = await at(copy.ref!), ref = copy.ref!;
  if (!raw) {
    // Most programs put a draft they have changed at a new place, and so do we ourselves. It still carries our name for it.
    const found = await provider.findDraft?.(copy.draft, stopping) ?? null;
    raw = found === null ? null : await at(found);
    if (raw) { ref = found!; db.prepare('UPDATE draft_copies SET ref = ? WHERE draft = ? AND ref = ?').run(found, copy.draft, copy.ref); }
  }
  if (!raw) {
    // Deleted there, or sent from there. Ours stays, and warns when the mail lies in Sent.
    const sent = await provider.findSent({ draft: copy.draft }, (draftRow(deps, copy.draft)?.started_at ?? 0) - 24 * HOUR, stopping);
    if (sent.is === 'found') { db.prepare('UPDATE drafts SET may_have_gone = ? WHERE id = ? AND sent_at IS NULL').run(SENT_ELSEWHERE, copy.draft); tellDraft(deps, copy.draft); }
    db.prepare('UPDATE draft_copies SET ref = NULL, mark = NULL WHERE draft = ? AND ref = ?').run(copy.draft, copy.ref);
    return;
  }
  // One that can not be read is no change: ours stays, and theirs is not written over.
  const parts = await readParts(raw), { read } = parts, mark = looksLike(parts), row = draftRow(deps, copy.draft), person = row && deps.auth.person(row.person);
  if (mark === copy.mark || !row || row.sent_at !== null || row.may_have_gone !== null || !person) return;
  // Our own words, which were taken right before the server stopped or whose reading back failed.
  if (mark === copy.wrote) { db.prepare('UPDATE draft_copies SET revision = wrote_revision, mark = ? WHERE draft = ? AND ref = ?').run(mark, copy.draft, ref); return; }
  const who: Who = { is: 'person', person, session: '' }, old = bodyOf(row);
  // Longer than a draft may be. Then ours stays as it is, and nothing is written over theirs.
  if (read.html.length + (read.quoted?.length ?? 0) > 1_900_000) throw new Error('too long for a draft');
  const from = store.mailbox(row.mailbox)?.sendAs.find((one) => one.email.toLowerCase() === read.from.email.toLowerCase())?.email ?? old.from;
  // Files that are the same stay ours. New ones are kept like any other file, and the words that show them point to ours. One that can not be kept is named, and does not stop the rest.
  const left = await ownMarks(deps, row), ours = new Map<string, Draft['files'][number] | Brought>(), lacks: string[] = [], letGo = holdFiles(store);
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
    takeTheirs(deps, who, copy.draft, copy.mark === null ? null : copy.revision, { from, to: read.to, cc: read.cc, bcc: read.bcc, subject: read.subject, signature: false, html, files: [...ours.values()], lacks }, ({ row: now, beside }) => {
      // The provider has exactly this, except when theirs stands beside ours: then ours is written over it, and theirs has a copy of its own.
      db.prepare('UPDATE draft_copies SET revision = ?, mark = ? WHERE draft = ?').run(beside ? Math.min(copy.revision, now.revision - 1) : now.revision, mark, copy.draft);
    });
  } finally { letGo(); }
}
