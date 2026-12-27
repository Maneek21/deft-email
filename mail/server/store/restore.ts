/**
 * Puts a backup in place of the workspace file. The server must be stopped: the lock makes sure of that.
 * A backup is a picture of an earlier moment, and nobody knows what went out after it. So nothing that was waiting goes out by itself, nobody stays signed in, and every page must begin again.
 *   npm run restore -- <file>
 * Without a file it takes the newest one in DEFT_EMAIL_BACKUPS.
 */
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CannotStart, readConfig, type Config } from '../config.ts';
import { masterKey, vault, type Vault } from './cipher.ts';
import { timeOf } from './backup.ts';
import { COPY } from './copy.ts';
import { openFile, Unreadable, type Db } from './file.ts';
import { migrations as auth } from '../auth/faces.ts';
import { migrations as deft } from '../deft/index.ts';
import { wayTables as mailboxes } from '../mailboxes/way.ts';
import { migrations as push } from '../push/index.ts';
import { migrations as replies } from '../replies/index.ts';
import { migrations as rules } from '../rules/kept.ts';
import { migrations as send } from '../send/index.ts';
import { bringFiles, copyForOwner, damagedFiles, filesFolder, namedFiles, sizesOf } from './files.ts';
import { mailboxFolder, newServer, openWorkspace, removeFile, workspaceKey, workspacePath } from './index.ts';
import { lock } from './lock.ts';
import { workspaceSteps } from './workspace.ts';

export const MAY_HAVE_GONE = 'The server was set back to an earlier copy. This may have gone out already. Look before you send it.';

/** Any file of SQLite can be opened, also an empty one. Ours has these tables and the number of a server. */
export const isOurs = (db: Db) => ['meta', 'people', 'mailboxes', 'drafts', 'outgoing'].every((table) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table)) && db.prepare("SELECT 1 FROM meta WHERE key = 'server'").get() !== undefined;

/** The parts of the server with tables of their own. The start refuses a file in which one of them is ahead of this server, and by then the file that was here would be away. */
const FORMS: Record<string, unknown[]> = { send, deft, mailboxes, auth, push, replies, rules };
export const isNewer = (db: Db) => (db.pragma('user_version', { simple: true }) as number) > workspaceSteps.length || (db.prepare("SELECT key, value FROM meta WHERE key LIKE 'form of %'").all() as { key: string; value: string }[]).some(({ key, value }) => Number(value) > (FORMS[key.slice('form of '.length)]?.length ?? 0));

/** What a restore changes in the copy, all of it or nothing. */
export function settleAfterRestore(db: Db, now: number): { waiting: number; drafts: number } {
  return db.transaction(() => {
    // `on-hold` too: a mail that waited for a word of the person in the backup may have got that word afterwards.
    const waiting = db.prepare(`UPDATE outgoing SET state = 'on-hold', hold = 'restored', next_at = NULL, text = ?, fix = ?
      WHERE closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'sending', 'on-hold')`).run('The server was set back to an earlier copy while this was waiting. It may have gone out already.', 'Look in Sent and ask the other person. Then say that it went, or take it back as a draft.').changes;
    // And nobody knows what was done with a thread since somebody answered it, so no old press archives one.
    db.exec('UPDATE outgoing SET restored = 1, archive = NULL');
    db.prepare(`UPDATE outgoing SET fix = ? WHERE closed_at IS NULL AND state = 'partly'`).run('The server was set back to an earlier copy. Look first whether you sent it to the others again since. Then leave it, or take it back as a draft.');
    // What was done with a sleeping mail since then is seen at the provider.
    db.exec('UPDATE snoozes SET restored = 1');
    const drafts = db.prepare('UPDATE drafts SET may_have_gone = ? WHERE sent_at IS NULL').run(MAY_HAVE_GONE).changes;
    db.exec('UPDATE drafts SET restored = revision');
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
    db.prepare('DELETE FROM meta WHERE key = ?').run(COPY);
    const set = db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value');
    set.run('restored from', db.prepare("SELECT value FROM meta WHERE key = 'server'").pluck().get());
    newServer(db, now);
    set.run('restored at', String(now));
    return { waiting, drafts };
  }).immediate();
}

/** Brings the files of the copy: from beside it, or from the folder of the server as it was. What can not be found is said on the drafts that had it. */
function bringBack(db: Db, keys: Vault, to: string, from: string[]): string[] {
  rmSync(to, { recursive: true, force: true });
  const files = namedFiles(db), sizes = sizesOf(db), damaged = (some: string[]) => { const bad = damagedFiles(db, keys, some, to); for (const file of bad) rmSync(join(to, file)); return bad; };
  // One that is damaged in the first place may be whole in the other.
  const missing = from.reduce((left, place) => { const none = bringFiles(left, sizes, to, place); return [...none, ...damaged(left.filter((file) => !none.includes(file)))]; }, files);
  db.transaction(() => {
    for (const file of missing) {
      const names = db.prepare('SELECT f.draft, f.name FROM draft_files f JOIN drafts d ON d.id = f.draft WHERE f.file = ? AND d.sent_at IS NULL').all(file) as { draft: string; name: string }[];
      for (const { draft, name } of names) db.prepare("UPDATE drafts SET may_have_gone = coalesce(may_have_gone || ' ', '') || ? WHERE id = ?").run(`The file ${name} is missing: take it out and add it again.`, draft);
      db.prepare('UPDATE outgoing SET mail = NULL WHERE mail = ?').run(file);
    }
  })();
  return missing;
}

/** `also`: more folders where the files of the copy may lie. `missing` hears how many are in none of them. */
export function restore(config: Pick<Config, 'data' | 'key' | 'keyFile'>, file: string, say: (line: string) => void, now = Date.now(), { also = [], missing: tell }: { also?: string[]; missing?: (count: number) => void } = {}): void {
  const from = resolve(file);
  if (!existsSync(from) || !statSync(from).isFile()) throw new CannotStart(`There is no file ${from}.`);
  // Without the key a backup is worth nothing, so none is made here.
  if (!config.key && !existsSync(config.keyFile)) throw new CannotStart(`The master key is missing: there is no file ${config.keyFile} and DEFT_EMAIL_KEY is not set. Put back the key this backup was made with.`);
  const release = lock(config.data);
  try {
    const keys = vault(masterKey(config, say));
    const path = workspacePath(config.data), next = join(config.data, 'workspace.restoring');
    removeFile(next);
    // What was written last may stand only in the file beside it, when the computer went off.
    for (const end of ['', '-wal']) if (existsSync(from + end)) copyForOwner(from + end, next + end);
    try {
      const look = openFile(next, workspaceKey(keys), { readonly: true });
      try { if (look.pragma('quick_check', { simple: true }) !== 'ok') throw new Unreadable(from); if (!isOurs(look)) throw new CannotStart(`${from} is not a backup of this server. Nothing was changed.`); if (isNewer(look)) throw new CannotStart(`${from} was written by a newer version of this server. Start that version, or take a backup from before. Nothing was changed.`); } finally { look.close(); }
    } catch (error) {
      if (error instanceof Unreadable) throw new CannotStart(`The master key does not open ${from}, or the file is damaged. Try another backup. Nothing was changed.`);
      throw error;
    }
    const db = openWorkspace(next, keys);
    const files = filesFolder(config.data), bringing = `${files}.restoring`, stamp = `before-restore-${new Date(now).toISOString().replace(/[:.]/g, '-')}`;
    const earlier = (kind: 'workspace' | 'files') => readdirSync(config.data).filter((name) => new RegExp(`^${kind}\\.before-restore-[^.]*Z$`).test(name)).sort().reverse();
    let done: { waiting: number; drafts: number }, missing: string[];
    // A try that was stopped may have put the folder aside already, so what is missing is looked for there too.
    try { done = settleAfterRestore(db, now); missing = bringBack(db, keys, bringing, [filesFolder(dirname(from)), files, ...earlier('files').map((name) => join(config.data, name)), ...also]); db.pragma('journal_mode = DELETE'); } finally { db.close(); }
    // The file that was here is kept beside the new one, never thrown away. It goes first: when this is stopped before the files beside it have
    // followed, there is no workspace file and the server does not start. The next try brings them to the one they belong to.
    const before = existsSync(path) ? `workspace.${stamp}` : earlier('workspace')[0];
    const ends = ['', '-wal', '-shm'].filter((end) => existsSync(path + end));
    if (before && ends.length) {
      const aside = join(config.data, before);
      for (const end of ends) renameSync(path + end, aside + end);
      say(`The workspace file that was here is kept as ${aside}.`);
    }
    // The folder of files too, always under a new name.
    if (existsSync(files)) renameSync(files, `${files}.${stamp}`);
    if (existsSync(bringing)) renameSync(bringing, files);
    // The fetched mail belongs to a later moment than the backup. It is fetched again.
    rmSync(mailboxFolder(config.data), { recursive: true, force: true });
    mkdirSync(mailboxFolder(config.data), { recursive: true, mode: 0o700 });
    removeFile(path);
    renameSync(next, path);
    say([`Restored from ${from}.`, done.waiting ? `Mails that were waiting to go out: ${done.waiting}. They stay here until each person has said what is true about them.` : '', done.drafts ? `Drafts that now carry a warning: ${done.drafts}.` : '',
      missing.length ? `Files that are missing: ${missing.length} (${missing.join(', ')}). They should lie in ${filesFolder(dirname(from))}. The drafts they belong to say so.` : '',
      'Everybody signs in again. Start the server now.'].filter(Boolean).join(' '));
    tell?.(missing.length);
  } finally {
    // Still there only when something went wrong.
    removeFile(join(config.data, 'workspace.restoring'));
    rmSync(`${filesFolder(config.data)}.restoring`, { recursive: true, force: true });
    release();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const say = (line: string) => console.log(line);
  try {
    const config = readConfig(process.env), { backups } = config, named = process.argv[2], newest = !named && backups && existsSync(backups) ? readdirSync(backups).filter((name) => timeOf(name) !== null).sort().at(-1) : undefined, file = named ?? (newest && join(backups!, newest));
    if (!file) throw new CannotStart(`${backups ? `There is no backup in ${backups}. ` : ''}${process.env.DEFT_EMAIL_IN_DOCKER === 'yes' ? 'In .env DEFT_EMAIL_BACKUPS names the folder where your backups lie.' : 'Say which backup: npm run restore -- <file>'}`);
    restore(config, file, say);
  } catch (error) {
    console.error(error instanceof CannotStart ? error.message : error);
    process.exitCode = 1;
  }
}
