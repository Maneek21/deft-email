/** What people write. A draft belongs to the one who writes it. Each save names the revision it changes, so nothing is written over in silence. */
import { randomUUID } from 'node:crypto';
import type { Attachment, Draft, DraftBody } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { notFound, type Deps } from '../http.ts';
import { newId } from '../store/cipher.ts';
import { tellPages } from '../sync/changes.ts';

/** Without the mailbox, the thread and the message it answers: those have columns of their own. */
type Body = Omit<DraftBody, 'mailbox' | 'thread' | 'answers' | 'files'>;
export type DraftRow = {
  id: string; person: string; mailbox: string; key: string; thread: string | null; answers: string | null; body: string; revision: number; saved_at: number; started_at: number;
  agent: string | null; written_by: string | null; edited: number; may_have_gone: string | null; asked_to_send: string | null; sent_at: number | null;
};
type Needs = Pick<Deps, 'store' | 'events'>;

export const draftRow = ({ store }: Pick<Deps, 'store'>, id: string) => store.db.prepare('SELECT * FROM drafts WHERE id = ?').get(id) as DraftRow | undefined;
export function draftOf({ store }: Pick<Deps, 'store'>, row: DraftRow): Draft {
  const files = (store.db.prepare('SELECT id, name, type, size, inline FROM draft_files WHERE draft = ? ORDER BY rowid').all(row.id) as (Omit<Attachment, 'inline'> & { inline: number })[]).map((one) => ({ ...one, inline: one.inline === 1 }));
  return {
    ...JSON.parse(row.body) as Body, files, id: row.id, mailbox: row.mailbox, thread: row.thread, answers: row.answers, revision: row.revision, savedAt: row.saved_at, startedAt: row.started_at,
    writtenBy: row.written_by, edited: row.edited === 1, mayHaveGone: row.may_have_gone, askedToSend: row.asked_to_send === null ? null : JSON.parse(row.asked_to_send),
  };
}

/** Its row in the lists, and the draft itself for its writer. */
export function tellDraft(deps: Needs, id: string, ...threads: (string | null)[]): void {
  const row = draftRow(deps, id);
  if (!row) return;
  const file = deps.store.mail(row.mailbox), named = [...new Set([row.thread, ...threads])].filter((one) => one !== null && file.hasThread(one)) as string[];
  if (named.length) tellPages(deps, row.mailbox, file.refresh(named));
  deps.events.say(row.sent_at === null ? { is: 'draft', draft: draftOf(deps, row) } : { is: 'draft-gone', id }, { mailbox: row.mailbox, person: row.person });
}

export function drafts({ store, access }: Deps, who: Who): Draft[] {
  const mine = new Set(access.mailboxes(who, 'reply'));
  return (store.db.prepare('SELECT * FROM drafts WHERE person = ? AND sent_at IS NULL ORDER BY saved_at DESC').all(who.person.id) as DraftRow[]).filter((row) => mine.has(row.mailbox)).map((row) => draftOf({ store }, row));
}

/** The same key makes one draft, however often it is asked for. */
export function newDraft(deps: Deps, who: Who, { key, mailbox, thread = null, answers = null, files: _, ...given }: Partial<DraftBody> & Pick<DraftBody, 'mode' | 'mailbox'> & { key: string }): Draft {
  const { store } = deps, known = store.db.prepare('SELECT id FROM drafts WHERE person = ? AND key = ?').pluck().get(who.person.id, key) as string | undefined;
  if (known) return draftOf(deps, draftRow(deps, known)!);
  const from = store.mailbox(mailbox)!.sendAs[0]?.email ?? store.mailbox(mailbox)!.email, at = store.now(), id = newId('d');
  const body: Body = { from, to: [], cc: [], bcc: [], subject: '', html: '', signature: true, ...given };
  store.db.prepare('INSERT INTO drafts (id, person, mailbox, key, thread, answers, body, revision, saved_at, started_at, agent, written_by) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)')
    .run(id, who.person.id, mailbox, key, thread, answers, JSON.stringify(body), at, at, who.is === 'agent' ? who.agent : null, who.is === 'agent' ? who.name : null);
  tellDraft(deps, id);
  return draftOf(deps, draftRow(deps, id)!);
}

/** When somebody else had saved meanwhile, their version is kept beside this one as a draft of its own. */
export function saveDraft(deps: Deps, who: Who, id: string, { revision, mailbox, thread, answers, files: _, ...change }: Partial<DraftBody> & { revision: number }): { draft: Draft; also: Draft | null } {
  const { store } = deps, { db } = store, before = draftRow(deps, id)!;
  const also = db.transaction(() => {
    const row = draftRow(deps, id);
    if (!row || row.sent_at !== null) throw notFound();
    const other = row.revision === revision ? null : newId('d');
    if (other) {
      db.prepare(`INSERT INTO drafts (id, person, mailbox, key, thread, answers, body, revision, saved_at, started_at, agent, written_by, edited, may_have_gone)
        SELECT ?, person, mailbox, ?, thread, answers, body, 1, saved_at, started_at, agent, written_by, edited, may_have_gone FROM drafts WHERE id = ?`).run(other, randomUUID(), id);
      db.prepare('INSERT INTO draft_files (id, draft, name, type, size, inline, data) SELECT id || ?, ?, name, type, size, inline, data FROM draft_files WHERE draft = ?').run(`-${other}`, other, id);
    }
    db.prepare('UPDATE drafts SET mailbox = ?, thread = ?, answers = ?, body = ?, revision = revision + 1, saved_at = ?, edited = ? WHERE id = ?').run(
      mailbox ?? row.mailbox, thread === undefined ? row.thread : thread, answers === undefined ? row.answers : answers, JSON.stringify({ ...JSON.parse(row.body) as Body, ...change }), store.now(), Number(row.edited === 1 || (row.written_by !== null && who.is === 'person')), id);
    return other;
  }).immediate();
  tellDraft(deps, id, before.thread);
  if (also) tellDraft(deps, also);
  return { draft: draftOf(deps, draftRow(deps, id)!), also: also === null ? null : draftOf(deps, draftRow(deps, also)!) };
}

export function dropDraft(deps: Deps, id: string): void {
  const { store, events } = deps, row = draftRow(deps, id)!;
  store.db.prepare('DELETE FROM drafts WHERE id = ? AND sent_at IS NULL').run(id);
  const file = store.mail(row.mailbox);
  if (row.thread && file.hasThread(row.thread)) tellPages(deps, row.mailbox, file.refresh([row.thread]));
  events.say({ is: 'draft-gone', id }, { mailbox: row.mailbox, person: row.person });
}
