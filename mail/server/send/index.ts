/** Drafts and everything that goes out. README.md in this folder says how it works. */
import type { Deps, Routes } from '../http.ts';
import type { Migration } from '../store/file.ts';
import { answerInvite, answerTables, unsubscribe } from './answers.ts';
import { copyNames, copyOwners, copySeeks, copySeen, copyTables, copyWrites, startCopies } from './copies.ts';
import * as dispatch from './dispatch.ts';
import { addFile, draftFile, drafts, dropDraft, newDraft, notNow, saveDraft } from './drafts.ts';
import { outgoing, outgoingTables, send, setHour, settle, takeBack } from './outgoing.ts';

export { askToSend } from './drafts.ts';
export { onTheirWay } from './outgoing.ts';

export const migrations: Migration[] = [copyTables + outgoingTables + answerTables, `
-- The largest mail a mailbox takes stands with the mailbox. What stood in an invitation before it was answered stands in the mail itself.
DROP TABLE too_big;
ALTER TABLE invite_answers DROP COLUMN before;`,
// This step and the one before once had the same number. A file that had this one first gets the other one here.
(db) => db.exec(db.prepare("SELECT 1 FROM pragma_table_info('draft_copies') WHERE name = 'wrote'").get() ? migrations[1] as string : copyWrites), copySeeks, copyNames, copyOwners, copySeen];
export function start(deps: Deps): () => Promise<void> {
  const ends = [dispatch.start(deps), startCopies(deps)];
  return async () => { await Promise.all(ends.map((end) => end())); };
}

export const routes = (deps: Deps): Routes<'send'> => ({
  drafts: ({ who }) => ({ drafts: drafts(deps, who), server: deps.store.server() }),
  newDraft: ({ who, in: given }) => newDraft(deps, who, given),
  saveDraft: ({ who, params, in: given }) => saveDraft(deps, who, params.id, given),
  dropDraft({ params, in: { seen } }) { dropDraft(deps, params.id, seen); return { ok: true }; },
  notNow: ({ params }) => notNow(deps, params.id),
  addFile: ({ who, params, request }) => addFile(deps, who, params.id, request),
  draftFile: ({ who, params }) => draftFile(deps, who, params.id, params.file),
  send: ({ who, params, in: pressed }) => send(deps, who, params.id, pressed),
  outgoing: ({ who }) => ({ outgoing: outgoing(deps, who) }),
  takeBack: ({ who, params }) => takeBack(deps, who, params.id),
  hour: ({ who, params, in: { at } }) => setHour(deps, who, params.id, at),
  settle: ({ who, params, in: given }) => settle(deps, who, params.id, given),
  unsubscribe: ({ who, params, in: given }) => unsubscribe(deps, who, params.id, given),
  answerInvite: ({ who, params, in: given }) => answerInvite(deps, who, params.id, given),
});
