/**
 * Puts a backup in place of the workspace file. The server must be stopped: the lock makes sure of that.
 * A backup is a picture of an earlier moment, and nobody knows what went out after it. So nothing that was waiting goes out by itself, nobody stays signed in, and every page must begin again.
 *   npm run restore -- <file>
 */
import { copyFileSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CannotStart, readConfig, type Config } from '../config.ts';
import { masterKey, vault } from './cipher.ts';
import { openFile, Unreadable, type Db } from './file.ts';
import { mailboxFolder, newServer, openWorkspace, removeFile, workspaceKey, workspacePath } from './index.ts';
import { lock } from './lock.ts';

export const MAY_HAVE_GONE = 'The server was set back to an earlier copy. This may have gone out already. Look before you send it.';

/** What a restore changes in the copy, all of it or nothing. */
export function settleAfterRestore(db: Db, now: number): { waiting: number; drafts: number } {
  return db.transaction(() => {
    // `on-hold` too: a mail that waited for a word of the person in the backup may have got that word afterwards.
    const waiting = db.prepare(`UPDATE outgoing SET state = 'on-hold', hold = 'restored', next_at = NULL, text = ?, fix = ?
      WHERE closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'sending', 'on-hold')`).run('The server was set back to an earlier copy while this was waiting. It may have gone out already.', 'Look in Sent and ask the other person. Then say that it went, or take it back as a draft.').changes;
    db.prepare(`UPDATE outgoing SET fix = ? WHERE closed_at IS NULL AND state = 'partly'`).run('The server was set back to an earlier copy. Look first whether you sent it to the others again since.');
    const drafts = db.prepare('UPDATE drafts SET may_have_gone = ? WHERE sent_at IS NULL').run(MAY_HAVE_GONE).changes;
    // What the provider was still to be told is old by now. The mailbox is read again as it is.
    db.exec('DELETE FROM wishes');
    db.exec('UPDATE actions SET undo_until = NULL');
    db.exec('DELETE FROM sessions');
    db.exec('DELETE FROM begun');
    db.prepare('UPDATE agents SET ended_at = ? WHERE ended_at IS NULL').run(now);
    // Nobody is believed on an old yes: Deft is asked before anything is done for them.
    db.exec('UPDATE people SET checked_at = NULL, profile_at = NULL');
    // Somebody who was refused then may have been let in again since: their thirty days begin again.
    db.prepare('UPDATE people SET refused_at = ? WHERE refused_at IS NOT NULL').run(now);
    newServer(db, now);
    db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').run('restored at', String(now));
    return { waiting, drafts };
  }).immediate();
}

export function restore(config: Pick<Config, 'data' | 'key' | 'keyFile'>, file: string, say: (line: string) => void, now = Date.now()): void {
  const from = resolve(file);
  if (!existsSync(from) || !statSync(from).isFile()) throw new CannotStart(`There is no file ${from}.`);
  // Without the key a backup is worth nothing, so none is made here.
  if (!config.key && !existsSync(config.keyFile)) throw new CannotStart(`The master key is missing: there is no file ${config.keyFile} and DEFT_EMAIL_KEY is not set. Put back the key this backup was made with.`);
  const release = lock(config.data);
  try {
    const keys = vault(masterKey(config, say));
    const path = workspacePath(config.data), next = join(config.data, 'workspace.restoring');
    removeFile(next);
    try {
      const look = openFile(from, workspaceKey(keys), { readonly: true });
      try { if (look.pragma('quick_check', { simple: true }) !== 'ok') throw new Unreadable(from); } finally { look.close(); }
    } catch (error) {
      if (error instanceof Unreadable) throw new CannotStart(`The master key does not open ${from}, or the file is damaged. Try another backup. Nothing was changed.`);
      throw error;
    }
    copyFileSync(from, next);
    const db = openWorkspace(next, keys);
    let done: { waiting: number; drafts: number };
    try { done = settleAfterRestore(db, now); db.pragma('journal_mode = DELETE'); } finally { db.close(); }
    // The file that was here is kept beside the new one, never thrown away.
    if (existsSync(path)) {
      const aside = join(config.data, `workspace.before-restore-${new Date(now).toISOString().replace(/[:.]/g, '-')}`);
      for (const end of ['-wal', '-shm', '']) if (existsSync(path + end)) renameSync(path + end, aside + end);
      say(`The workspace file that was here is kept as ${aside}.`);
    }
    // The fetched mail belongs to a later moment than the backup. It is fetched again.
    rmSync(mailboxFolder(config.data), { recursive: true, force: true });
    mkdirSync(mailboxFolder(config.data), { recursive: true, mode: 0o700 });
    removeFile(path);
    renameSync(next, path);
    say([`Restored from ${from}.`, done.waiting ? `Mails that were waiting to go out: ${done.waiting}. They stay here until each person has said what is true about them.` : '', done.drafts ? `Drafts that now carry a warning: ${done.drafts}.` : '',
      'Everybody signs in again. Start the server now.'].filter(Boolean).join(' '));
  } finally { release(); }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const say = (line: string) => console.log(line);
  try {
    if (!process.argv[2]) throw new CannotStart('Say which backup: npm run restore -- <file>');
    restore(readConfig(process.env), process.argv[2], say);
  } catch (error) {
    console.error(error instanceof CannotStart ? error.message : error);
    process.exitCode = 1;
  }
}
