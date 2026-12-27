/** All that is kept: the workspace file, one file for each mailbox, and the master key that opens them. */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Label, Mailbox, MailboxHealth, ProviderKind, May } from '../../shared/types.ts';
import { CannotStart, type Config } from '../config.ts';
import { hasData, masterKey, newId, secret, vault, type Vault } from './cipher.ts';
import { migrate, openFile, TooNew, Unreadable, type Db, type Migration } from './file.ts';
import { COPY } from './copy.ts';
import { lock } from './lock.ts';
import { MailFile, mailboxSteps, total } from './mailbox.ts';
import { usersOf } from './owners.ts';
import { workspaceSteps } from './workspace.ts';

export type MailboxRow = {
  id: string; workspace: string; person: string; kind: ProviderKind; name: string; email: string; sendAs: Mailbox['sendAs']; signature: string; shared: boolean;
  can: Mailbox['can']; health: MailboxHealth; madeAt: number; cannotSend: Mailbox['cannotSend']; names: 'address' | 'mailbox' | 'writer'; largest: number | null; /** When `largest` was learned from a no to a mail. Null: the server names it itself. */ largestAt: number | null;
};
export type Store = {
  /** The workspace file. A part reads and writes its own tables here, see workspace.ts. */
  db: Db; vault: Vault; now(): number;
  /** The number of this server for `X-Email-Server`. New after a restore. */
  server(): string; restoredAt(): number | null;
  meta(key: string): string | null; setMeta(key: string, value: string | null): void;

  /** The file of one mailbox, opened when it is first asked for. */
  mail(mailbox: string): MailFile;
  mailbox(id: string): MailboxRow | null;
  /** The mailboxes one person connected. */
  mailboxesOf(person: string): MailboxRow[];
  addMailbox(one: { person: string; kind: ProviderKind; name: string; email: string; signIn: unknown; sendAs?: Mailbox['sendAs']; can?: Mailbox['can'] }): string;
  changeMailbox(id: string, change: Partial<Pick<MailboxRow, 'name' | 'email' | 'sendAs' | 'signature' | 'shared' | 'can' | 'health' | 'person' | 'cannotSend' | 'largest' | 'largestAt' | 'names'>>): void;
  /** What the provider's folder needs to get in. It is sealed in the file and is never shown to anyone. */
  signIn(mailbox: string): unknown; keepSignIn(mailbox: string, signIn: unknown): void;
  /** As the page knows it. `mine` and `may` depend on who asks. */
  mailboxFor(person: string, id: string): Mailbox | null;
  /** The fields that are different for each person. */
  standsTo(person: string, id: string): Pick<Mailbox, 'mine' | 'may' | 'people'>;
  labels(mailbox: string): Label[];
  /** Throws the fetched mail away. Everything a person did stays, and the next sync fills the file again. */
  emptyMailbox(id: string): void;
  /** Forgets the mailbox and all that belongs to it. */
  removeMailbox(id: string): void;
  close(): void;
};
export type StoreOptions = { now?: () => number; say?: (line: string) => void; parts?: Record<string, Migration[]> };

const DAY = 24 * 60 * 60_000;
const files = (path: string) => [path, `${path}-wal`, `${path}-shm`];
export const workspacePath = (data: string) => join(data, 'workspace.db');
export const mailboxFolder = (data: string) => join(data, 'mailboxes');
export const workspaceKey = (keys: Vault) => keys.key('workspace file 1');
export const removeFile = (path: string) => { for (const file of files(path)) rmSync(file, { force: true }); };

/** Opens the workspace file and says in plain words when it cannot. */
export function openWorkspace(path: string, keys: Vault, options: { parts?: Record<string, Migration[]> } = {}): Db {
  let db: Db;
  try { db = openFile(path, workspaceKey(keys), { full: true }); }
  catch (error) {
    if (error instanceof Unreadable) throw new CannotStart(`The master key does not open ${path}. Start with the key this data was made with. If you are sure of the key, the file is damaged: put back a backup with "npm run restore -- <file>".`);
    throw error;
  }
  try {
    migrate(db, workspaceSteps);
    // A part numbers its own tables for itself.
    for (const [part, steps] of Object.entries(options.parts ?? {})) {
      const key = `form of ${part}`;
      migrate(db, steps, {
        read: () => Number((db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? 0),
        write: (number) => { db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').run(key, String(number)); },
      });
    }
  } catch (error) {
    db.close();
    if (error instanceof TooNew) throw new CannotStart(`${path} was written by a newer version of this server. Start that version, or put back a backup from before.`);
    throw error;
  }
  return db;
}

/** Event numbers start at the clock, so they are higher than any number given out before the file was lost. */
export function newServer(db: Db, now: number): void {
  const set = db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value');
  set.run('server', secret().slice(0, 16));
  db.prepare('DELETE FROM events').run();
  db.prepare("DELETE FROM sqlite_sequence WHERE name = 'events'").run();
  db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('events', ?)").run(now);
}

export function openStore(config: Pick<Config, 'data' | 'key' | 'keyFile'>, options: StoreOptions = {}): Store {
  const now = options.now ?? Date.now, say = options.say ?? (() => {});
  const release = lock(config.data);
  let db: Db | undefined;
  try {
    const path = workspacePath(config.data);
    const keys = vault(masterKey(config, say));
    if (!existsSync(path) && hasData(config.data)) throw new CannotStart(`${path} is missing, but there is other data in ${config.data}. Put back a backup with "npm run restore -- <file>". To begin with nothing, choose an empty folder.`);
    mkdirSync(mailboxFolder(config.data), { recursive: true, mode: 0o700 });
    db = openWorkspace(path, keys, { parts: options.parts });
    if (db.prepare('SELECT 1 FROM meta WHERE key = ?').get(COPY)) throw new CannotStart(`${path} is a backup that was put here by hand. What was waiting in it may have gone out since, and nobody has looked after that. Put it back with "npm run restore -- <file>", then start again.`);
    if (!db.prepare("SELECT 1 FROM meta WHERE key = 'server'").get()) db.transaction(() => newServer(db!, now()))();
    return storeOver(db, keys, config.data, now, say, release);
  } catch (error) {
    db?.close();
    release();
    throw error;
  }
}

function storeOver(db: Db, keys: Vault, data: string, now: () => number, say: (line: string) => void, release: () => void): Store {
  const open = new Map<string, MailFile>();
  const pathOf = (mailbox: string) => join(mailboxFolder(data), `${mailbox}.db`);
  const metaGet = db.prepare<[string], { value: string }>('SELECT value FROM meta WHERE key = ?');
  const metaSet = db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value');
  const mailboxGet = db.prepare('SELECT id, workspace, person, kind, name, email, send_as, signature, shared, can, health, made_at, cannot_send, largest, largest_at, names FROM mailboxes WHERE id = ?');
  const mayGet = db.prepare<[string, string], { may: May }>('SELECT may FROM access WHERE mailbox = ? AND person = ?');
  const secretsGet = db.prepare<[string], { sign_in: Buffer; file_key: Buffer }>('SELECT sign_in, file_key FROM mailboxes WHERE id = ?');

  // Files of mailboxes that are no longer known can not be opened by anyone.
  const known = new Set((db.prepare('SELECT id FROM mailboxes').all() as { id: string }[]).map((row) => row.id));
  for (const file of readdirSync(mailboxFolder(data))) if (/\.db(-wal|-shm)?$/.test(file) && !known.has(file.replace(/\.db(-wal|-shm)?$/, ''))) rmSync(join(mailboxFolder(data), file), { force: true });
  // After a crash a row of a thread can be older than what a person did with it. These mailboxes still need their rows brought up to date, each when it is first opened.
  const behind = metaGet.get('closed well') === undefined ? new Set(known) : new Set<string>();
  db.prepare("DELETE FROM meta WHERE key = 'closed well'").run();

  const mail = (mailbox: string): MailFile => {
    const there = open.get(mailbox);
    if (there) return there;
    const row = secretsGet.get(mailbox);
    if (!row) throw new Error('no such mailbox');
    const key = Buffer.from(keys.open<string>(row.file_key, `file ${mailbox}`), 'base64');
    const path = pathOf(mailbox);
    let file: Db;
    try { file = openFile(path, key); migrate(file, mailboxSteps); }
    catch (error) {
      if (!(error instanceof Unreadable || error instanceof TooNew)) throw error;
      // It holds nothing that cannot be fetched again.
      say('The file of one mailbox could not be read. It was thrown away and will be filled again.');
      file! && file!.open && file!.close();
      removeFile(path);
      file = openFile(path, key);
      migrate(file, mailboxSteps);
    }
    file.pragma('cache_size = -8000');
    const made = new MailFile(mailbox, file, db, now);
    open.set(mailbox, made);
    if (behind.has(mailbox)) {
      // A thread that has nothing any more stands in `pins`: its row may not know yet that the last thing was taken away.
      const ours = db.prepare(['pins', 'snoozes', 'groups', 'owners', 'notes', 'links', 'drafts', 'outgoing', 'reminders', 'mutes'].map((table) => `SELECT thread FROM ${table} WHERE mailbox = @mailbox AND thread IS NOT NULL`).join(' UNION ')).all({ mailbox }) as { thread: string }[];
      made.refresh(ours.map((one) => one.thread));
      behind.delete(mailbox);
    }
    return made;
  };
  const close = (mailbox: string) => { open.get(mailbox)?.db.close(); open.delete(mailbox); };
  const read = (row: Record<string, unknown> | undefined): MailboxRow | null => row ? {
    id: row.id as string, workspace: row.workspace as string, person: row.person as string, kind: row.kind as ProviderKind, name: row.name as string, email: row.email as string,
    sendAs: JSON.parse(row.send_as as string), signature: row.signature as string, shared: row.shared === 1, can: JSON.parse(row.can as string), health: JSON.parse(row.health as string), madeAt: row.made_at as number,
    names: (row.names as MailboxRow['names'] | null) ?? 'address',
    cannotSend: row.cannot_send === null ? null : JSON.parse(row.cannot_send as string), // A no to one mail counts for a day.
    ...(row.largest_at === null || now() - (row.largest_at as number) < DAY ? { largest: row.largest as number | null, largestAt: row.largest_at as number | null } : { largest: null, largestAt: null }),
  } : null;

  const store: Store = {
    db, vault: keys, now, mail,
    server: () => metaGet.get('server')!.value,
    restoredAt: () => { const at = metaGet.get('restored at'); return at ? Number(at.value) : null; },
    meta: (key) => metaGet.get(key)?.value ?? null,
    setMeta: (key, value) => { if (value === null) db.prepare('DELETE FROM meta WHERE key = ?').run(key); else metaSet.run(key, value); },
    mailbox: (id) => read(mailboxGet.get(id) as Record<string, unknown> | undefined),
    mailboxesOf: (person) => (db.prepare('SELECT id FROM mailboxes WHERE person = ? ORDER BY made_at, rowid').all(person) as { id: string }[]).map((row) => store.mailbox(row.id)!),
    addMailbox({ person, kind, name, email, signIn, sendAs, can }) {
      const id = newId('mb');
      const { workspace } = db.prepare('SELECT workspace FROM people WHERE id = ?').get(person) as { workspace: string };
      db.prepare('INSERT INTO mailboxes (id, workspace, person, kind, name, email, send_as, can, health, sign_in, file_key, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, workspace, person, kind, name, email, JSON.stringify(sendAs ?? [{ name, email, from: 'provider' }]), JSON.stringify(can ?? { labels: false, searchAll: false }),
        JSON.stringify({ state: 'filling', done: 0, total: null } satisfies MailboxHealth), keys.seal(signIn, `sign-in ${id}`), keys.seal(randomBytes(32).toString('base64'), `file ${id}`), now());
      return id;
    },
    changeMailbox(id, change) {
      const columns: Record<string, unknown> = {
        name: change.name, email: change.email, person: change.person, signature: change.signature, shared: change.shared === undefined ? undefined : Number(change.shared),
        send_as: change.sendAs && JSON.stringify(change.sendAs), can: change.can && JSON.stringify(change.can), health: change.health && JSON.stringify(change.health),
        cannot_send: change.cannotSend && JSON.stringify(change.cannotSend), names: change.names, largest: change.largest, largest_at: change.largest === undefined ? undefined : change.largestAt ?? null,
      };
      const set = Object.entries(columns).filter(([, value]) => value !== undefined);
      if (set.length) db.prepare(`UPDATE mailboxes SET ${set.map(([name]) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...set.map(([, value]) => value), id);
    },
    signIn(mailbox) { const row = secretsGet.get(mailbox); if (!row) throw new Error('no such mailbox'); return keys.open(row.sign_in, `sign-in ${mailbox}`); },
    keepSignIn(mailbox, signIn) { db.prepare('UPDATE mailboxes SET sign_in = ? WHERE id = ?').run(keys.seal(signIn, `sign-in ${mailbox}`), mailbox); },
    mailboxFor(person, id) {
      const row = store.mailbox(id);
      if (!row) return null;
      const { workspace: _, person: __, madeAt: ___, largestAt: ____, ...shown } = row;
      const away = mail(id).state<NonNullable<Mailbox['away']>>('away');
      return { ...shown, ...store.standsTo(person, id), unread: total(mail(id).counts('inbox')).unread, ...(away ? { away } : {}) };
    },
    standsTo(person, id) { const mine = store.mailbox(id)?.person === person; return { mine, may: mine ? 'manage' : mayGet.get(id, person)?.may ?? 'read', people: usersOf(db, id, person) }; },
    labels: (mailbox) => mail(mailbox).labels(),
    emptyMailbox(id) { close(id); removeFile(pathOf(id)); },
    removeMailbox(id) { db.prepare('DELETE FROM mailboxes WHERE id = ?').run(id); close(id); removeFile(pathOf(id)); behind.delete(id); },
    close() {
      for (const mailbox of [...open.keys()]) close(mailbox);
      // A mailbox nobody opened, or a start that failed, still needs what the last stop has left undone.
      if (behind.size === 0) metaSet.run('closed well', '1');
      db.close();
      release();
    },
  };
  return store;
}
