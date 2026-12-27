/**
 * A copy of each draft lies in the provider's own Drafts, so that it is there in every other mail program too. It goes there a few seconds after typing stops.
 * Ours is the true one: when the copy can not be written, nothing is lost and it is tried again. What somebody changed in the copy comes back as a revision.
 * Nobody else sees what a person is writing, so what is written in a mailbox of somebody else has no copy there.
 */
import { nameOutside } from '../../shared/outside.ts';
import type { Draft } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { looksLikeEmail } from '../content/addresses.ts';
import { QUOTE_CLASS } from '../content/html.ts';
import { buildMailApart, checkFile, messageIdFor, rawOf, readFileApart, readWholeApart, toAnswer, type ReadMail } from '../content/index.ts';
import type { Deps } from '../http.ts';
import { wayOf } from '../mailboxes/way.ts';
import { isNothingPut, SignedOut, type MailProvider } from '../providers/provider.ts';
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
export const copyNames = `
-- The draft that its head names, when that is another one. What somebody went on with after ours was over is a draft of its own, and its copy goes by the old name until ours is written there.
ALTER TABLE draft_copies ADD COLUMN name TEXT;
-- The draft that holds what lies there, while that is not ours but stands beside it: somebody changed both at once. Until ours is written over it.
ALTER TABLE draft_copies ADD COLUMN theirs TEXT;
-- A place that was written down before this can be one that was only read. So each copy is looked for once, and known by its mark.
UPDATE draft_copies SET ref = NULL, seek = 1 WHERE ref IS NOT NULL;`;
export const copyOwners = `
-- The drafts whose copy lay here before somebody went on with it, as a list. The mail of each may still wait. Until ours is written there.
ALTER TABLE draft_copies ADD COLUMN owners TEXT;`;
export const copySeen = `
-- When we last knew that nobody had sent it from there: it lay there, or nothing did yet. Sent is looked through from then on, so that a full one can still be answered for.
ALTER TABLE draft_copies ADD COLUMN seen INTEGER;`;
/** `ref` names a version whose words are here: one we wrote, or one that was taken in. One that was only read stands nowhere, so nobody takes it for ours. */
type Copy = { draft: string; mailbox: string; revision: number; ref: string | null; mark: string | null; wrote: string | null; wrote_revision: number | null; seek: number; name: string | null; theirs: string | null; owners: string | null; seen: number | null };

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

export function startCopies(deps: Deps): () => Promise<void> {
  const { store, inside, stopping } = deps, { db, now } = store, looked = new Map<string, number>(), rests = new Map<string, { until: number; tries: number }>();
  /** One thing after the other in each mailbox, and the mailboxes beside each other: a mail server that hangs holds up nobody else. */
  const running = new Map<string, Promise<void>>();
  let timer: NodeJS.Timeout | undefined, over = false;
  afterRestore(deps);

  // A mail that waits must not lie in Drafts, where somebody could send it too. In the seconds in which it can be taken back its copy stays, and while it leaves.
  const needless = db.prepare(`SELECT c.* FROM draft_copies c LEFT JOIN drafts d ON d.id = c.draft WHERE d.id IS NULL OR d.mailbox <> c.mailbox OR d.may_have_gone IS NOT NULL
    OR (d.sent_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outgoing o WHERE o.draft = d.id AND o.closed_at IS NULL AND o.state IN ('held', 'sending')))`);
  // A draft that may have gone out would lie there without its warning.
  const stale = db.prepare(`SELECT d.* FROM drafts d JOIN mailboxes m ON m.id = d.mailbox AND m.person = d.person LEFT JOIN draft_copies c ON c.draft = d.id
    WHERE d.sent_at IS NULL AND d.may_have_gone IS NULL AND d.revision > coalesce(c.revision, 0) AND coalesce(c.seek, 0) = 0 AND (c.draft IS NULL OR c.mailbox = d.mailbox)`);
  const kept = db.prepare('SELECT c.* FROM draft_copies c JOIN drafts d ON d.id = c.draft WHERE d.sent_at IS NULL AND d.may_have_gone IS NULL AND d.mailbox = c.mailbox AND (c.ref IS NOT NULL OR c.seek = 1)');
  const weight = (row: DraftRow) => bodyOf(row).files.reduce((sum, file) => sum + file.size, 0);

  /** Everything there is to do, and when. */
  const plan = () => [
    ...(needless.all() as Copy[]).map((copy) => ({ at: 0, id: copy.draft, mailbox: copy.mailbox, work: (at: At) => clear(at, copy.draft) })),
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
          console.log('REST', id, now(), (rests.get(id)?.tries ?? 0) + 1, (error as Error)?.stack?.split('\n').slice(0, 5).join(' | '));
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

/** Whether a write was begun of which nobody knows how it ended, or the place is not known any more. */
const isOpen = (copy: Copy): boolean => copy.seek === 1 || (copy.wrote !== null && (copy.ref === null || copy.wrote_revision !== copy.revision));
/** The drafts that the head of what lies there can name. Ours has its own name from the moment it is written there. */
const namesOf = (copy: Copy): string[] => (copy.name === null ? [copy.draft] : isOpen(copy) ? [copy.draft, copy.name] : [copy.name]);
/** The Message-IDs its copy can have by this name: they hold the domain of the sender, who may have been another one when it was written. */
function idsOf(deps: Deps, name: string, { draft, mailbox }: Copy): string[] {
  const box = deps.store.mailbox(mailbox), from = [name, draft].flatMap((one) => { const row = draftRow(deps, one); return row ? [bodyOf(row).from] : []; });
  return [...new Set([...from, ...(box ? [box.email, ...box.sendAs.map((one) => one.email)] : [])].filter(Boolean).map((email) => messageIdFor(name, email)))];
}

/** What lies there: its place, which names this very version, and the draft that its head names when that is another one. */
type Here = { ref: string; raw: Uint8Array; name: string | null };
/**
 * The copy as it lies there now. When its place is not known or is empty, it is looked for: most programs put a draft they have changed at a new place, and so do we ourselves. It still carries our name for it.
 * Null: it is nowhere. Nothing is written down here: only whoever has its words may say that they are here.
 */
async function there({ deps, provider, signal }: At, copy: Copy): Promise<Here | null> {
  const read = async (ref: string, name: string | null): Promise<Here | null> => { const one = await provider.readDraft!(ref, signal); return one && { ...one, name }; };
  const known = copy.ref !== null && !isOpen(copy) ? await read(copy.ref, copy.name) : null;
  if (known) return known;
  for (const name of namesOf(copy)) {
    // A draft that was taken back has its own copy again, and what was split off from it still goes by the same name. Each keeps its own.
    const others = deps.store.db.prepare('SELECT * FROM draft_copies WHERE mailbox = ? AND draft <> ? AND ? IN (draft, name)').all(copy.mailbox, copy.draft, name) as Copy[];
    if (name !== copy.draft && others.some((one) => one.draft === name && isOpen(one))) throw new Error('it is not known yet where the copy of the draft of this name lies');
    const ref = await provider.findDraft?.(name, signal, idsOf(deps, name, copy), others.flatMap((one) => one.ref ?? [])) ?? null, here = ref === null ? null : await read(ref, name === copy.draft ? null : name);
    if (!here) continue;
    // The line broke after the new one was there and before the old one went: then two lie there, and we have all that is in the old one. When it is the same draft that somebody goes on with right now, it is another version, and stays.
    if (copy.ref !== null && here.ref !== copy.ref) await provider.dropDraft?.(copy.ref, signal);
    return here;
  }
  return copy.ref === null ? null : read(copy.ref, copy.name);
}

/** The drafts whose copy this was. More than one when what lies there became a draft beside ours, or one of its own after ours was over, as often as that was: the mail of each may still wait. */
const ownersOf = ({ draft, theirs, owners }: Copy): string[] => [draft, ...(theirs === null ? [] : [theirs]), ...(owners === null ? [] : JSON.parse(owners) as string[])];
/** Whether a copy lies there or may have: also one that was begun and of which nobody heard. Where the provider said no nothing is noted. */
const wasThere = (copy: Copy): boolean => copy.ref !== null || copy.mark !== null || copy.wrote !== null || copy.seek === 1;
type Why = { text: string; ref: string | null; of: string[] };
/** Whether it was sent from there. Null: it was not, as far as Sent says. That nobody can tell is a reason only where a copy may have lain. */
async function whereItWent({ deps, provider, signal }: At, copy: Copy): Promise<Why | null> {
  let unsure = false;
  for (const draft of namesOf(copy)) {
    const sent = await provider.findSent({ draft, elsewhere: true }, copy.seen ?? draftRow(deps, copy.draft)?.started_at ?? 0, signal);
    if (sent.is === 'found') return { text: SENT_ELSEWHERE, ref: sent.ref, of: [...ownersOf(copy), draft] };
    unsure ||= sent.is === 'cannot-tell';
  }
  return unsure && wasThere(copy) ? { text: NOBODY_KNOWS, ref: null, of: [...ownersOf(copy), ...namesOf(copy)] } : null;
}
/** Whether this draft can still go out from here: it is open, or its mail waits. */
const canGo = ({ store }: Pick<Deps, 'store'>, draft: string): boolean => store.db.prepare(`SELECT 1 FROM drafts d WHERE d.id = ? AND ((d.sent_at IS NULL AND d.may_have_gone IS NULL)
  OR EXISTS (SELECT 1 FROM outgoing o WHERE o.draft = d.id AND o.closed_at IS NULL AND o.state IN ('held', 'scheduled', 'queued', 'on-hold')))`).get(draft) !== undefined;
/**
 * Nothing lies there any more. In one step the place is forgotten, and whatever stands for the drafts of this copy by now hears why it may have gone (`why`): a draft warns when it is open, and its mail is held back when it waits.
 * So a stop in between leaves no mail that goes a second time. `row`: what becomes of the row, which a draft that is open needs.
 */
function isAway(at: At, { draft }: Copy, why: Why | null, row: 'goes' | 'stays'): void {
  const { deps, mailbox } = at, tell = write(at, (db) => {
    // One that was lost with the old way in is made anew. One that a person deleted there is not, until ours changes.
    if (row === 'goes') db.prepare('DELETE FROM draft_copies WHERE draft = ? AND mailbox = ?').run(draft, mailbox);
    else db.prepare('UPDATE draft_copies SET ref = NULL, mark = NULL, wrote = NULL, wrote_revision = NULL, name = NULL, theirs = NULL, owners = NULL, seek = 0, revision = iif(seek = 1, 0, revision) WHERE draft = ?').run(draft);
    return why && isGone(at, why);
  });
  tell?.();
}
const UNKNOWN = ['The copy of this in your Drafts is gone, and nobody can say whether it was sent from there.', 'Look in Sent, then say what is true.'] as const;
const ELSEWHERE = ['The copy of this in your Drafts was sent from another mail program.', 'Look in Sent. If that is enough, say that it was sent.'] as const;
/** In a transaction: whatever stands for these drafts by now hears that they may have gone. Gives back what tells the pages of it afterwards. */
function mayHaveGone(deps: Deps, drafts: string[], warning: string, mailbox: string, ref: string | null, [text, fix]: readonly [text: string, fix: string]): () => void {
  const { db } = deps.store, of = [...new Set(drafts)], warn = db.prepare('UPDATE drafts SET may_have_gone = ? WHERE id = ? AND sent_at IS NULL AND may_have_gone IS NULL');
  const warned = of.filter((one) => warn.run(warning, one).changes > 0), held = of.flatMap((one) => holdBack(db, { draft: one, mailbox, ref, text, fix }));
  return () => { for (const id of warned) tellDraft(deps, id); for (const id of held) tellOutgoing(deps, id); };
}
const isGone = ({ deps, mailbox }: At, { of, text, ref }: Why): () => void => mayHaveGone(deps, of, text, mailbox, ref, ref === null ? UNKNOWN : ELSEWHERE);
/**
 * A mailbox is disconnected, and the copies in its Drafts are forgotten with it. Nobody can look there any more, and one may have been sent: so what goes on in another mailbox waits for the person.
 * Runs in the step that takes the mailbox away, before it. Gives back what tells the pages of it afterwards.
 */
export function leaveCopies(deps: Deps, mailbox: string): () => void {
  const { db } = deps.store, elsewhere = db.prepare('SELECT 1 FROM drafts WHERE id = ? AND mailbox <> ?'), all = (db.prepare('SELECT * FROM draft_copies WHERE mailbox = ?').all(mailbox) as Copy[]).filter(wasThere);
  const text = `A copy of this was in the Drafts of ${deps.store.mailbox(mailbox)!.email}, which is not connected any more, and nobody can say whether it was sent from there.`;
  return mayHaveGone(deps, all.flatMap((copy) => [...ownersOf(copy), ...namesOf(copy)]).filter((draft) => elsewhere.get(draft, mailbox)), `${text} Look in Sent of that mailbox before you send it.`, mailbox, null, [text, 'Look in Sent of that mailbox, then say what is true.']);
}
/**
 * The mail of this draft waits for the person from now on: it may have gone out already, by another way. It can be settled or taken back as a draft that warns, and never goes by itself. One from before a restore does so already,
 * and what lies in Sent can be that very mail (look.ts). The place in Sent (`ref`) is one in `mailbox`, and says nothing to a mail that goes from another one.
 */
function holdBack(db: Store['db'], it: { draft: string; mailbox: string; ref: string | null; text: string; fix: string }): string[] {
  return db.prepare(`UPDATE outgoing SET state = 'on-hold', hold = 'restored', text = @text, fix = @fix, next_at = NULL, copy = iif(@ref IS NOT NULL AND mailbox = @mailbox, 'filed', copy), copy_ref = iif(@ref IS NOT NULL AND mailbox = @mailbox, @ref, copy_ref)
    WHERE draft = @draft AND closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'on-hold') AND hold IS NOT 'restored' RETURNING id`).pluck().all(it) as string[];
}

/**
 * Takes the copy of a draft away whose mail waits, has gone, or that was thrown away here. Only a version whose words are here goes. One that somebody went on with stays, as the copy of a draft of its own.
 * When it has gone by itself and the draft can still go out, it is looked for in Sent.
 */
async function clear(at: At, draft: string): Promise<void> {
  const { deps, provider, signal } = at, copy = copyRow(deps, draft), forget = () => { write(at, (db) => db.prepare('DELETE FROM draft_copies WHERE draft = ? AND mailbox = ?').run(draft, at.mailbox)); };
  // Moved to another mailbox meanwhile, or taken away by somebody else.
  if (!copy || copy.mailbox !== at.mailbox) return;
  if (!isOpen(copy) && (copy.ref === null || await provider.dropDraft?.(copy.ref, signal) === 'dropped')) return forget();
  const here = await there(at, copy), away = async () => isAway(at, copy, [...ownersOf(copy), ...namesOf(copy)].some((one) => canGo(deps, one)) ? await whereItWent(at, copy) : null, 'goes');
  if (!here) return away();
  const parts = await readParts(here.raw), mark = looksLike(parts), row = draftRow(deps, draft);
  // After a restore nobody remembers what was written there. It is ours when it holds what the draft holds.
  const known = copy.mark !== null || copy.wrote !== null ? [copy.mark, copy.wrote] : row ? [looksLike(await readParts(await asMail(deps, row)))] : [];
  if (here.ref !== copy.ref && !known.includes(mark)) return bringIn(at, copyRow(deps, draft)!, here, parts, mark);
  const now = await provider.dropDraft?.(here.ref, signal);
  // Sent from there right now, or put at another place by whoever changes it.
  if (now === 'gone' && !await there(at, copy)) return away();
  if (now === 'changed' || now === 'gone') throw new Error('somebody changes the copy of a draft right now');
  return forget();
}
/** The copy lies in another mailbox than the one the mail goes from, and nobody could ask there. */
export class NotAskedThere extends Error {
  readonly email: string; readonly why: unknown;
  constructor(email: string, why: unknown) { super('the other mailbox of the copy can not be asked'); this.email = email; this.why = why; }
}
/** The address of another mailbox where a copy of this draft may still lie. */
export const copyElsewhere = ({ store }: Pick<Deps, 'store'>, draft: string, mailbox: string): string | null => { const one = (store.db.prepare(`SELECT * ${COPIES}`).all({ draft }) as Copy[]).find((copy) => copy.mailbox !== mailbox); return one ? store.mailbox(one.mailbox)?.email ?? null : null; };
/** The copies that have to do with this draft: its own, and what somebody made of it. Where nothing lies and nothing can (`wasThere`), nobody has to be asked. */
const COPIES = 'FROM draft_copies WHERE (ref IS NOT NULL OR mark IS NOT NULL OR wrote IS NOT NULL OR seek = 1) AND (@draft IN (draft, name, theirs) OR @draft IN (SELECT value FROM json_each(owners)))';
export const hasCopies = ({ store }: Pick<Deps, 'store'>, draft: string): boolean => store.db.prepare(`SELECT 1 ${COPIES}`).get({ draft }) !== undefined;
/**
 * For whoever sends: may this mail go, as far as the copy of its draft is concerned? That one is taken away first, also when it lies in another mailbox because the draft was begun there.
 * What somebody made of it can be the copy of another draft by now, and stays. It is looked at too: it may have been sent. False: the mail is held back.
 */
export async function clearToSend(deps: Deps, draft: string, from: string, signal: AbortSignal): Promise<boolean> {
  const { db } = deps.store;
  for (const copy of db.prepare(`SELECT * ${COPIES}`).all({ draft }) as Copy[]) {
    const box = deps.store.mailbox(copy.mailbox);
    if (!box) continue;
    try {
      await deps.auth.check(box.person, 'work');
      const provider = deps.providers.of(copy.mailbox), at = { deps, provider, mailbox: copy.mailbox, way: wayOf(deps.store, copy.mailbox), signal };
      if (provider.saveDraft) await alone(deps, copy.draft, () => (copy.draft === draft ? clear : takeIn)(at, copy.draft));
    } catch (error) { throw copy.mailbox === from ? error : new NotAskedThere(box.email, error); }
  }
  return !db.prepare("SELECT 1 FROM outgoing WHERE draft = ? AND closed_at IS NULL AND state = 'on-hold'").get(draft);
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
  const row = here(), old = copyRow(deps, id);
  if (!row || row.revision <= (old?.revision ?? 0)) return;
  const bytes = await asMail(deps, row), wrote = looksLike(await readParts(bytes));
  if (!here()) return;
  // A provider knows the one before by its name. One that goes by another name is taken away by us, before ours is there: as long as it is not known what became of it, its place and whose it was stay written down. When it went by itself in this moment, somebody may have sent it.
  if (old?.name && old.ref !== null) {
    const is = await provider.dropDraft?.(old.ref, signal);
    // Whoever goes on with it can have put it at another place in this moment. It is taken in first then.
    if (is === 'changed' || (is === 'gone' && await there(at, old))) throw new Error('somebody changes the copy of a draft right now');
    isAway(at, old, is === 'gone' ? await whereItWent(at, old) : null, 'stays');
    if (!here()) return;
  }
  const copy = copyRow(deps, id);
  // Noted first: when the server stops right after the copy was taken, it knows its own words again.
  write(at, (db) => db.prepare(`INSERT INTO draft_copies (draft, mailbox, revision, wrote, wrote_revision, seen) VALUES (?, ?, 0, ?, ?, ?)
    ON CONFLICT DO UPDATE SET wrote = excluded.wrote, wrote_revision = excluded.wrote_revision, seen = iif(ref IS NULL AND wrote IS NULL AND seek = 0, excluded.seen, seen)`).run(id, row.mailbox, wrote, row.revision, deps.store.now()));
  const began = deps.store.now(), ref = await provider.saveDraft!(copy?.ref ?? null, bytes, signal, row.thread && deps.store.mail(mailbox).threadRef(row.thread)).catch((error: unknown) => {
    // Surely nothing was put there, and nothing lay there before: then nobody can have sent it from there.
    if (isNothingPut(error) && (copy?.ref ?? null) === null) write(at, (db) => db.prepare('UPDATE draft_copies SET wrote = NULL, wrote_revision = NULL WHERE draft = ? AND ref IS NULL').run(id));
    throw error;
  }), keep = (mark: string | null) => { write(at, (db) => db.prepare('UPDATE draft_copies SET mailbox = ?, revision = ?, ref = ?, mark = ?, name = NULL, theirs = NULL, owners = NULL, seek = 0, seen = ? WHERE draft = ?').run(row.mailbox, row.revision, ref, mark, began, id)); };
  keep(null);
  // Some servers write a mail anew when they take it. What counts later is whether it still looks as they gave it back now. What somebody has changed by now is not that.
  const mark = await provider.readDraft!(ref, signal).then(async (now) => (now?.ref === ref ? looksLike(await readParts(now.raw)) : null)).catch(() => null);
  if (mark) keep(mark);
}

/** The draft as a mail that another program can open and send: with the signature, the older mail and the files. It may still have nobody to go to. */
async function asMail(deps: Deps, row: DraftRow): Promise<Buffer> {
  const { store } = deps, body = bodyOf(row), box = store.mailbox(row.mailbox)!, right = (all: Draft['to']) => all.filter((one) => looksLikeEmail(one.email.trim()));
  const people = { to: right(body.to), cc: right(body.cc), bcc: right(body.bcc) }, nobody = !people.to.length && !people.cc.length && !people.bcc.length;
  const from = box.sendAs.find((one) => one.email.toLowerCase() === body.from.toLowerCase()) ?? { name: box.name, email: box.email }, writer = store.db.prepare('SELECT name FROM people WHERE id = ?').pluck().get(row.person) as string, answered = row.answers ? store.mail(mailboxOf(row.answers)).message(row.answers) : null;
  const own = filesOf(deps, row.id), files = (await Promise.all(own.map(async ({ id, name, type, file }) => { const bytes = await readKept(deps, file); return bytes && { id, name, type, bytes }; }))).filter((one) => one !== null);
  const lost = new Set(own.filter((one) => !files.some((file) => file.id === one.id)).map((one) => one.id));
  // The mail it answers may have no words to show. The copy goes without them.
  const old = answered && body.mode !== 'new' ? await toAnswer(deps, answered, false) : null;
  const { copy } = await buildMailApart({
    draft: { ...body, ...people, quote: body.quote && (old?.quote ?? true), ...(nobody ? { to: [{ name: '', email: 'nobody@mail.invalid' }] } : {}), files: body.files.filter((one) => !lost.has(one.id)) }, from: { name: nameOutside(box, from.name, writer), email: from.email }, messageId: messageIdFor(row.id, from.email), operation: 'none', draftId: row.id, date: row.saved_at,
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
  const { deps } = at, before = copyRow(deps, draft);
  if (!before) return;
  const here = await there(at, before);
  // Deleted there, or sent from there. Ours stays, and warns when the mail lies in Sent, or when nobody can tell. The person may have pressed Send meanwhile: then its mail is held back.
  if (!here) return isAway(at, before, await whereItWent(at, before), 'stays');
  const parts = await readParts(here.raw), mark = looksLike(parts), copy = copyRow(deps, draft)!, row = draftRow(deps, draft), same = here.ref === copy.ref || mark === copy.mark;
  // Our own words, also those that were taken right before the server stopped or whose reading back failed.
  if (same || mark === copy.wrote) {
    write(at, (db) => db.prepare('UPDATE draft_copies SET ref = @ref, name = @name, mark = @mark, wrote = @mark, revision = iif(@same, revision, wrote_revision), wrote_revision = iif(@same, revision, wrote_revision), theirs = iif(@same, theirs, NULL), owners = iif(@same, owners, NULL), seek = 0, seen = @seen WHERE draft = @draft').run({ ref: here.ref, name: here.name, mark, same: Number(same), draft, seen: deps.store.now() }));
    return;
  }
  // Its mail waits by now, or has gone. Whoever takes the copy away then reads it once more, and takes in what somebody wrote.
  if (!row || row.sent_at !== null || row.may_have_gone !== null) return;
  await bringIn(at, copy, here, parts, mark);
}
/** Takes in what somebody wrote in the copy: as a revision of ours, or as a draft of its own when ours is over. That one has this copy for its own from then on. */
async function bringIn(at: At, copy: Copy, { ref, name }: Here, parts: Parts, mark: string): Promise<void> {
  // One that can not be read is no change: ours stays, and theirs is not written over.
  const { deps } = at, { store } = deps, { read } = parts, row = draftRow(deps, copy.draft), live = row !== undefined && row.sent_at === null && row.may_have_gone === null, owner = row?.person ?? store.mailbox(copy.mailbox)?.person, person = owner ? deps.auth.person(owner) : null;
  if (!person) throw new Error('nobody is here who could take this in');
  // Whoever had this copy before keeps it too, however often somebody goes on with it.
  const before = ownersOf(copy).filter((one) => one !== copy.draft || !live), owners = before.length ? JSON.stringify([...new Set(before)]) : null;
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
        db.prepare('INSERT INTO draft_copies (draft, mailbox, revision, ref, mark, wrote, wrote_revision, name, owners, seen) VALUES (?, ?, 1, ?, ?, ?, 1, ?, ?, ?)').run(made, copy.mailbox, ref, mark, mark, name ?? copy.draft, owners, store.now());
      }));
      return;
    }
    takeTheirs(deps, who, copy.draft, copy.mark === null ? null : copy.revision, words, ({ row: now, beside }) => write(at, (db) => {
      // The provider has exactly this, except when theirs stands beside ours: then ours is written over it, and theirs has a copy of its own.
      db.prepare('UPDATE draft_copies SET revision = @revision, ref = @ref, name = @name, theirs = @beside, owners = @owners, mark = @mark, wrote = @mark, wrote_revision = @revision, seek = 0, seen = @seen WHERE draft = @draft').run({ owners, seen: store.now(), revision: beside ? Math.min(copy.revision, now.revision - 1) : now.revision, ref, name, mark, beside, draft: copy.draft });
    }));
  } finally { letGo(); }
}
