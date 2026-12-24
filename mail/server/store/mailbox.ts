/**
 * One mailbox, one encrypted file: what was fetched from the provider, put together into threads and lists that are quick to read.
 * The file can be thrown away at any time and filled again. What a person did here (snoozes, notes, links, drafts, owners, groups) lies in the workspace file.
 * `refresh` copies the short form of it into the rows here. Call it after every change to such a row.
 */
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import type { Address, Attachment, Group, Label, Place, SendState, ThreadRow } from '../../shared/types.ts';
import type { RemoteMessage } from '../providers/provider.ts';
import type { Db, Migration, Statement } from './file.ts';
import { labelName, marksOf, messageName, numbered, threadName } from './names.ts';

export const mailboxSteps: Migration[] = [`
CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID, STRICT;
CREATE TABLE labels (id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, name TEXT NOT NULL, color TEXT) WITHOUT ROWID, STRICT;
CREATE TABLE threads (id TEXT PRIMARY KEY, version INTEGER NOT NULL, row TEXT NOT NULL, guess TEXT) STRICT;
-- What holds a thread together: the thread id of the provider, or every Message-ID that a mail in it has or answers.
CREATE TABLE thread_keys (key TEXT PRIMARY KEY, thread TEXT NOT NULL) WITHOUT ROWID, STRICT;
CREATE INDEX thread_keys_of ON thread_keys (thread);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, plain TEXT NOT NULL, thread TEXT NOT NULL, ref TEXT NOT NULL UNIQUE,
  message_id TEXT, at INTEGER NOT NULL,
  -- Where the provider has it, and where it stands for a person: 'snoozed' exists only here.
  remote_place TEXT NOT NULL, place TEXT NOT NULL, unread INTEGER NOT NULL, starred INTEGER NOT NULL, labels TEXT NOT NULL,
  -- The version of the thread when it came. An action works on what the person could see.
  since INTEGER NOT NULL,
  mine INTEGER NOT NULL, whole INTEGER NOT NULL, body_mark TEXT, size INTEGER NOT NULL, head TEXT NOT NULL
) STRICT;
CREATE INDEX messages_in ON messages (thread, at);
CREATE INDEX messages_plain ON messages (plain);
CREATE INDEX messages_by_id ON messages (message_id) WHERE message_id IS NOT NULL;
CREATE TABLE bodies (message INTEGER NOT NULL REFERENCES messages ON DELETE CASCADE, part TEXT NOT NULL, data BLOB NOT NULL, UNIQUE (message, part)) STRICT;
CREATE TABLE message_people (email TEXT NOT NULL, at INTEGER NOT NULL, message INTEGER NOT NULL REFERENCES messages ON DELETE CASCADE, PRIMARY KEY (email, at, message)) WITHOUT ROWID, STRICT;
CREATE INDEX message_people_of ON message_people (message);
CREATE TABLE addresses (email TEXT PRIMARY KEY, name TEXT NOT NULL, count INTEGER NOT NULL, last_at INTEGER NOT NULL) WITHOUT ROWID, STRICT;
CREATE VIRTUAL TABLE words USING fts5(subject, people, files, text, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');

-- One row for each list a thread stands in: a place, 'starred', 'all', 'scheduled', 'drafts:<person>', 'label:<id>'.
CREATE TABLE lists (
  list TEXT NOT NULL, thread TEXT NOT NULL REFERENCES threads ON DELETE CASCADE, grp TEXT NOT NULL, at INTEGER NOT NULL, unread INTEGER NOT NULL, PRIMARY KEY (thread, list)
) WITHOUT ROWID, STRICT;
CREATE INDEX lists_by_time ON lists (list, at DESC, thread);
CREATE INDEX lists_by_group ON lists (list, grp, at DESC, thread);
CREATE TABLE counts (list TEXT NOT NULL, grp TEXT NOT NULL, count INTEGER NOT NULL, unread INTEGER NOT NULL, PRIMARY KEY (list, grp)) WITHOUT ROWID, STRICT;
CREATE TRIGGER lists_in AFTER INSERT ON lists BEGIN
  INSERT INTO counts VALUES (NEW.list, NEW.grp, 1, NEW.unread) ON CONFLICT DO UPDATE SET count = count + 1, unread = unread + NEW.unread;
END;
CREATE TRIGGER lists_out AFTER DELETE ON lists BEGIN
  UPDATE counts SET count = count - 1, unread = unread - OLD.unread WHERE list = OLD.list AND grp = OLD.grp;
END;
CREATE TRIGGER lists_change AFTER UPDATE OF grp, unread ON lists BEGIN
  UPDATE counts SET count = count - 1, unread = unread - OLD.unread WHERE list = OLD.list AND grp = OLD.grp;
  INSERT INTO counts VALUES (NEW.list, NEW.grp, 1, NEW.unread) ON CONFLICT DO UPDATE SET count = count + 1, unread = unread + NEW.unread;
END;
`];

/** What the reader of mail made of one message. The store keeps it and does not look into `parts`. */
export type ReadMail = {
  from: Address; to: Address[]; cc: Address[]; bcc: Address[]; replyTo: Address[]; subject: string; snippet: string; files: Attachment[];
  /** The plain text, for search only. */
  text: string;
  /** Kept packed under these names, for the part that reads messages. Bytes stay bytes, everything else is kept as JSON. */
  parts: Record<string, unknown>;
};
export type NewMail = { remote: RemoteMessage; read: ReadMail };
export type Head = Omit<ReadMail, 'text' | 'parts'>;
export type StoredMessage = Head & {
  id: string; thread: string; ref: string; messageId: string | null; at: number; place: Place; remotePlace: Place; unread: boolean; starred: boolean; labels: string[];
  since: number; mine: boolean; whole: boolean; size: number;
};
/** A row as it is kept: the same for everybody who may see it. `rowFor` in lists.ts makes the one for a person out of it. */
export type StoredRow = Omit<ThreadRow, 'draft' | 'people'> & { drafts: { id: string; person: string }[]; people: (Address & { me: boolean })[] };
export type Guess = { group: Group; why: string | null; due: number | null };
export type RemoteState = { place: Place; labels: string[]; unread: boolean; starred: boolean };
export type Changed = { threads: string[]; gone: string[]; arrived: string[] };
export type ListQuery = { list: string; group?: Group; after?: { at: number; id: string } | null; limit: number };

type Row = {
  id: number; name: string; plain: string; thread: string; ref: string; message_id: string | null; at: number; remote_place: Place; place: Place; unread: number; starred: number;
  labels: string; since: number; mine: number; whole: number; body_mark: string | null; size: number; head: string;
};

/** What people did with a thread, as the workspace file has it. */
type Ours = {
  snoozes: Map<string, { until: number; back_at: number | null }>; chosen: Guess | undefined; owner: string | null; drafts: { id: string; person: string }[];
  sending: SendState | null; links: number; notes: number;
};
const NOTHING: Ours = { snoozes: new Map(), chosen: undefined, owner: null, drafts: [], sending: null, links: 0, notes: 0 };

const pack = (value: unknown): Buffer => {
  const bytes = value instanceof Uint8Array;
  const packed = brotliCompressSync(bytes ? value : JSON.stringify(value), { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
  return Buffer.concat([Buffer.of(bytes ? 0 : 1), packed]);
};
const unpack = (data: Buffer): unknown => {
  const whole = brotliDecompressSync(data.subarray(1));
  return data[0] === 1 ? JSON.parse(whole.toString('utf8')) : new Uint8Array(whole);
};
const low = (email: string) => email.trim().toLowerCase();

export class MailFile {
  readonly #sql = new Map<string, Statement>();
  readonly mailbox: string; readonly db: Db; readonly workspace: Db;
  readonly #now: () => number;

  constructor(mailbox: string, db: Db, workspace: Db, now: () => number) { this.mailbox = mailbox; this.db = db; this.workspace = workspace; this.#now = now; }

  #here(sql: string): Statement { let one = this.#sql.get(sql); if (!one) this.#sql.set(sql, one = this.db.prepare(sql)); return one; }
  #there(sql: string): Statement { let one = this.#sql.get(`w ${sql}`); if (!one) this.#sql.set(`w ${sql}`, one = this.workspace.prepare(sql)); return one; }

  // ── Mail comes in, changes and goes ───────────────────────────
  /**
   * Puts mail in, or brings what is here up to date. `filling` is for mail that is fetched for the first time and is not new to the person.
   * Give at most some hundred at once: the server does nothing else meanwhile.
   */
  put(mails: NewMail[], options: { filling?: boolean } = {}): Changed {
    const own = this.#ownAddresses();
    const touched = new Set<string>(), arrived = new Set<string>();
    const run = this.db.transaction(() => {
      for (const { remote, read } of mails) {
        const known = this.#here('SELECT * FROM messages WHERE ref = ?').get(remote.ref) as Row | undefined;
        if (known) {
          this.#setState(known, remote);
          // Only the headers were here, now the whole mail is.
          if (!known.whole && remote.raw) this.#fill(known.id, read, marksOf(remote).body);
          touched.add(known.thread);
          continue;
        }
        const marks = marksOf(remote);
        const plain = messageName(this.mailbox, marks);
        const name = this.#freeName(plain, marks.body);
        const pinned = (this.#there('SELECT thread FROM pins WHERE message = ?').get(name) as { thread: string } | undefined)?.thread ?? null;
        const keys = remote.threadRef ? [`r:${remote.threadRef}`] : [marks.messageId, ...marks.answers].filter((id) => id !== null).map((id) => `m:${id}`);
        const root = remote.threadRef ? keys[0]! : marks.answers[0] ?? marks.messageId ?? name;
        const thread = this.#threadFor(keys, pinned, root);
        const mine = remote.place === 'sent' || own.has(low(read.from.email));
        const since = options.filling ? Math.min(remote.at, this.#now()) : this.#nextVersion(thread);
        const { text: _, parts: __, ...head } = read;
        const id = Number(this.#here(`INSERT INTO messages (name, plain, thread, ref, message_id, at, remote_place, place, unread, starred, labels, since, mine, whole, body_mark, size, head)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`).run(name, plain, thread, remote.ref, marks.messageId, remote.at, remote.place, remote.place, Number(remote.unread),
          Number(remote.starred), JSON.stringify(remote.labels.map((ref) => labelName(this.mailbox, ref))), since, Number(mine), remote.size, JSON.stringify(head)).lastInsertRowid);
        this.#fill(id, read, marks.body, remote.raw !== null);
        this.#meet(id, remote.at, read);
        touched.add(thread);
        if (!options.filling && !mine && remote.unread && remote.place === 'inbox') arrived.add(thread);
      }
      return this.#refresh([...touched]);
    });
    const changed = run.immediate();
    return { ...changed, arrived: [...arrived].map((thread) => this.#standing(thread)).filter((thread) => changed.threads.includes(thread)) };
  }

  /** What the provider says about messages that are here already, or what a person just did to them. What is left out stays as it is. A ref that is not here is passed over. */
  change(changes: ({ ref: string } & Partial<RemoteState>)[]): Changed {
    return this.db.transaction(() => {
      const touched = new Set<string>();
      for (const change of changes) {
        const row = this.#here('SELECT * FROM messages WHERE ref = ?').get(change.ref) as Row | undefined;
        if (row && this.#setState(row, change)) touched.add(row.thread);
      }
      return this.#refresh([...touched]);
    }).immediate();
  }

  /** The provider moved a message and gave it a new ref. It stays the same message. */
  moved(refs: { ref: string; newRef: string }[]): void {
    this.db.transaction(() => {
      for (const { ref, newRef } of refs) {
        if (ref === newRef) continue;
        // The provider may have told us about the new place already, as if it were another copy.
        const double = this.#here('SELECT * FROM messages WHERE ref = ?').get(newRef) as Row | undefined;
        if (double && this.#here('SELECT 1 FROM messages WHERE ref = ?').get(ref)) this.#remove(double);
        this.#here('UPDATE messages SET ref = ? WHERE ref = ?').run(newRef, ref);
      }
    }).immediate();
  }

  drop(refs: string[]): Changed {
    return this.db.transaction(() => {
      const touched = new Set<string>();
      for (const ref of refs) {
        const row = this.#here('SELECT * FROM messages WHERE ref = ?').get(ref) as Row | undefined;
        if (row) { this.#remove(row); touched.add(row.thread); }
      }
      return this.#refresh([...touched]);
    }).immediate();
  }

  /** Brings the rows of these threads up to date after something about them changed in the workspace file. */
  refresh(threads: string[]): Changed { return this.db.transaction(() => this.#refresh(threads)).immediate(); }

  /** The group the server thinks a thread belongs to. What a person chose (`groups` in the workspace file) always wins. */
  guess(thread: string, guess: Guess | null): Changed {
    this.#here('UPDATE threads SET guess = ? WHERE id = ?').run(guess && JSON.stringify(guess), thread);
    return this.refresh([thread]);
  }

  // ── Reading ───────────────────────────────────────────────────
  hasThread(id: string): boolean { return this.#here('SELECT 1 FROM threads WHERE id = ?').get(id) !== undefined; }
  hasMessage(id: string): boolean { return this.#here('SELECT 1 FROM messages WHERE name = ?').get(id) !== undefined; }
  hasLabel(id: string): boolean { return this.#here('SELECT 1 FROM labels WHERE id = ?').get(id) !== undefined; }

  row(thread: string): StoredRow | null {
    const found = this.#here('SELECT row FROM threads WHERE id = ?').get(thread) as { row: string } | undefined;
    return found ? JSON.parse(found.row) : null;
  }
  message(id: string): StoredMessage | null {
    const row = this.#here('SELECT * FROM messages WHERE name = ?').get(id) as Row | undefined;
    return row ? stored(row) : null;
  }
  byRef(ref: string): StoredMessage | null {
    const row = this.#here('SELECT * FROM messages WHERE ref = ?').get(ref) as Row | undefined;
    return row ? stored(row) : null;
  }
  /** Mails with this Message-ID, true copies too. */
  byMessageId(messageId: string): StoredMessage[] { return (this.#here('SELECT * FROM messages WHERE message_id = ? ORDER BY name').all(messageId) as Row[]).map(stored); }
  /** The messages of a thread, the oldest first. */
  messages(thread: string): StoredMessage[] { return (this.#here('SELECT * FROM messages WHERE thread = ? ORDER BY at, name').all(thread) as Row[]).map(stored); }
  /** The provider's own id of a thread, when it has one. An answer is sent with it. */
  threadRef(thread: string): string | null { return (this.#here("SELECT substr(key, 3) AS ref FROM thread_keys WHERE thread = ? AND key LIKE 'r:%' LIMIT 1").get(thread) as { ref: string } | undefined)?.ref ?? null; }
  /** One kept part of a message, unpacked. */
  part<T>(message: string, part: string): T | null {
    const row = this.#here('SELECT b.data FROM bodies b JOIN messages m ON m.id = b.message WHERE m.name = ? AND b.part = ?').get(message, part) as { data: Buffer } | undefined;
    return row ? unpack(row.data) as T : null;
  }
  setPart(message: string, part: string, value: unknown): void {
    this.#here('INSERT INTO bodies (message, part, data) SELECT id, ?, ? FROM messages WHERE name = ? ON CONFLICT DO UPDATE SET data = excluded.data').run(part, pack(value), message);
  }
  list({ list, group, after, limit }: ListQuery): StoredRow[] {
    const at = after?.at ?? Number.MAX_SAFE_INTEGER, id = after?.id ?? '';
    const rows = group
      ? this.#here('SELECT t.row FROM lists l JOIN threads t ON t.id = l.thread WHERE l.list = ? AND l.grp = ? AND l.at <= ? AND NOT (l.at = ? AND l.thread <= ?) ORDER BY l.at DESC, l.thread LIMIT ?').all(list, group, at, at, id, limit)
      : this.#here('SELECT t.row FROM lists l JOIN threads t ON t.id = l.thread WHERE l.list = ? AND l.at <= ? AND NOT (l.at = ? AND l.thread <= ?) ORDER BY l.at DESC, l.thread LIMIT ?').all(list, at, at, id, limit);
    return (rows as { row: string }[]).map((one) => JSON.parse(one.row));
  }
  counts(list: string): Record<Group, { count: number; unread: number }> {
    const found = { needs: { count: 0, unread: 0 }, waiting: { count: 0, unread: 0 }, rest: { count: 0, unread: 0 } };
    for (const row of this.#here('SELECT grp, count, unread FROM counts WHERE list = ?').all(list) as { grp: Group; count: number; unread: number }[]) found[row.grp] = { count: row.count, unread: row.unread };
    return found;
  }
  /** Messages that fit an FTS5 query over subject, people, files and text, the newest first. */
  find(match: string, options: { before?: number; limit: number }): StoredMessage[] {
    return (this.#here('SELECT m.* FROM words w JOIN messages m ON m.id = w.rowid WHERE words MATCH ? AND m.at < ? ORDER BY m.at DESC LIMIT ?').all(match, options.before ?? Number.MAX_SAFE_INTEGER, options.limit) as Row[]).map(stored);
  }
  /** Every mail from or to an address, the newest first. */
  withPerson(email: string, limit: number): StoredMessage[] {
    return (this.#here('SELECT m.* FROM message_people p JOIN messages m ON m.id = p.message WHERE p.email = ? ORDER BY p.at DESC LIMIT ?').all(low(email), limit) as Row[]).map(stored);
  }
  /** How often somebody was written with, for the field where a person types a name. */
  addresses(text: string, limit: number): { name: string; email: string; count: number; lastAt: number }[] {
    const like = `%${low(text).replace(/[\\%_]/g, '\\$&')}%`;
    return this.#here(`SELECT name, email, count, last_at AS lastAt FROM addresses WHERE count > 0 AND (email LIKE ? ESCAPE '\\' OR lower(name) LIKE ? ESCAPE '\\') ORDER BY count DESC, last_at DESC LIMIT ?`).all(like, like, limit) as { name: string; email: string; count: number; lastAt: number }[];
  }

  // ── Labels and the state of the sync ──────────────────────────
  setLabels(labels: { ref: string; name: string; color: string | null }[], kind: Label['kind']): void {
    this.db.transaction(() => {
      this.#here('DELETE FROM labels').run();
      for (const label of labels) this.#here('INSERT INTO labels (id, ref, kind, name, color) VALUES (?, ?, ?, ?, ?)').run(labelName(this.mailbox, label.ref), label.ref, kind, label.name, label.color);
    }).immediate();
  }
  labels(): Label[] {
    return (this.#here('SELECT id, kind, name, color FROM labels ORDER BY name COLLATE NOCASE').all() as Pick<Label, 'id' | 'kind' | 'name' | 'color'>[]).map((label) => {
      const color = this.#there('SELECT color FROM label_colors WHERE label = ?').get(label.id) as { color: string } | undefined;
      return { ...label, mailbox: this.mailbox, color: color?.color ?? label.color, unread: total(this.counts(`label:${label.id}`)).unread };
    });
  }
  labelRef(id: string): string | null { return (this.#here('SELECT ref FROM labels WHERE id = ?').get(id) as { ref: string } | undefined)?.ref ?? null; }
  /** Where the sync stands: small values under names the sync chooses. */
  state<T>(key: string): T | null { const row = this.#here('SELECT value FROM state WHERE key = ?').get(key) as { value: string } | undefined; return row ? JSON.parse(row.value) : null; }
  setState(key: string, value: unknown): void { this.#here('INSERT INTO state VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value)); }
  /** All refs that are here, to find what the provider no longer has. */
  refs(): string[] { return (this.#here('SELECT ref FROM messages').all() as { ref: string }[]).map((row) => row.ref); }

  // ── Inside ────────────────────────────────────────────────────
  #ownAddresses(): Set<string> {
    const row = this.#there('SELECT email, send_as FROM mailboxes WHERE id = ?').get(this.mailbox) as { email: string; send_as: string } | undefined;
    return new Set(row ? [low(row.email), ...(JSON.parse(row.send_as) as Address[]).map((one) => low(one.email))] : []);
  }
  /** Goes up with every change, and also when the file was filled again: it is never lower than the clock. */
  #nextVersion(thread: string): number {
    return Math.max(((this.#here('SELECT version FROM threads WHERE id = ?').get(thread) as { version: number } | undefined)?.version ?? 0) + 1, this.#now());
  }
  #setState(row: Row, state: Partial<RemoteState>): boolean {
    const labels = state.labels ? JSON.stringify(state.labels.map((ref) => labelName(this.mailbox, ref))) : row.labels, place = state.place ?? row.remote_place, unread = Number(state.unread ?? row.unread), starred = Number(state.starred ?? row.starred);
    if (row.remote_place === place && row.unread === unread && row.starred === starred && row.labels === labels) return false;
    this.#here('UPDATE messages SET remote_place = ?, unread = ?, starred = ?, labels = ? WHERE id = ?').run(place, unread, starred, labels, row.id);
    return true;
  }
  #fill(id: number, read: ReadMail, bodyMark: string | null, whole = true): void {
    const { text, parts, ...head } = read;
    this.#here('UPDATE messages SET whole = ?, body_mark = ?, head = ? WHERE id = ?').run(Number(whole), bodyMark, JSON.stringify(head), id);
    for (const [part, value] of Object.entries(parts)) this.#here('INSERT INTO bodies VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data').run(id, part, pack(value));
    this.#here('DELETE FROM words WHERE rowid = ?').run(id);
    const people = [read.from, ...read.to, ...read.cc, ...read.bcc].map((one) => `${one.name} ${one.email}`).join(' ');
    this.#here('INSERT INTO words (rowid, subject, people, files, text) VALUES (?, ?, ?, ?, ?)').run(id, read.subject, people, read.files.map((file) => file.name).join(' '), text.slice(0, 200_000));
  }
  #meet(id: number, at: number, read: ReadMail): void {
    const people = new Map([...read.bcc, ...read.cc, ...read.to, read.from].filter((one) => one.email).map((one) => [low(one.email), one.name]));
    for (const [email, name] of people) {
      this.#here('INSERT OR IGNORE INTO message_people VALUES (?, ?, ?)').run(email, at, id);
      this.#here(`INSERT INTO addresses VALUES (?, ?, 1, ?) ON CONFLICT DO UPDATE SET count = count + 1, last_at = max(last_at, excluded.last_at),
        name = CASE WHEN excluded.name <> '' AND (name = '' OR excluded.last_at >= last_at) THEN excluded.name ELSE name END`).run(email, name, at);
    }
  }
  /** The lowest free number for a name. A number that one of our rows holds for a mail with another text stays free for that mail. */
  #freeName(plain: string, body: string | null): string {
    const taken = new Set((this.#here('SELECT name FROM messages WHERE plain = ?').all(plain) as { name: string }[]).map((row) => row.name));
    const held = this.#there('SELECT message, body FROM pins WHERE message >= ? AND message < ? ORDER BY length(message), message').all(plain, `${plain}\u007f`) as { message: string; body: string | null }[];
    const own = held.find((pin) => body !== null && pin.body === body && !taken.has(pin.message));
    if (own) return own.message;
    const others = new Set(held.filter((pin) => body !== null && pin.body !== null && pin.body !== body).map((pin) => pin.message));
    for (let count = 1; ; count++) { const name = numbered(plain, count); if (!taken.has(name) && !others.has(name)) return name; }
  }
  #threadFor(keys: string[], pinned: string | null, root: string): string {
    const found = new Set(pinned ? [pinned] : []);
    for (const key of keys) { const row = this.#here('SELECT thread FROM thread_keys WHERE key = ?').get(key) as { thread: string } | undefined; if (row) found.add(row.thread); }
    let thread = [...found][0] ?? threadName(this.mailbox, root);
    if (found.size > 1) {
      // This mail shows that what looked like several threads is one. The one our own rows point at keeps its name.
      const ours = [...found].sort().filter((id) => this.#there('SELECT 1 FROM pins WHERE thread = ?').get(id));
      thread = pinned ?? ours[0] ?? [...found].sort()[0]!;
      for (const other of found) if (other !== thread) this.#join(other, thread);
    }
    this.#here(`INSERT OR IGNORE INTO threads (id, version, row) VALUES (?, 0, '')`).run(thread);
    for (const key of keys) this.#here('INSERT OR IGNORE INTO thread_keys VALUES (?, ?)').run(key, thread);
    return thread;
  }
  readonly #joined = new Map<string, string>();
  #join(from: string, to: string): void {
    this.#here(`INSERT OR IGNORE INTO threads (id, version, row) VALUES (?, 0, '')`).run(to);
    this.#here('UPDATE messages SET thread = ? WHERE thread = ?').run(to, from);
    this.#here('UPDATE thread_keys SET thread = ? WHERE thread = ?').run(to, from);
    moveThread(this.workspace, from, to);
    this.#joined.set(from, to);
  }
  #standing(thread: string): string { let id = thread; while (this.#joined.has(id) && !this.hasThread(id)) id = this.#joined.get(id)!; return id; }
  #remove(row: Row): void {
    for (const { email } of this.#here('SELECT email FROM message_people WHERE message = ?').all(row.id) as { email: string }[]) this.#here('UPDATE addresses SET count = count - 1 WHERE email = ?').run(email);
    this.#here('DELETE FROM words WHERE rowid = ?').run(row.id);
    this.#here('DELETE FROM messages WHERE id = ?').run(row.id);
    // One of several true copies is gone. The names stay without a gap, so the last copy takes the free one: it is the same mail.
    const last = this.#here('SELECT name, body_mark FROM messages WHERE plain = ? ORDER BY length(name) DESC, name DESC LIMIT 1').get(row.plain) as { name: string; body_mark: string | null } | undefined;
    if (last && last.body_mark === row.body_mark && (last.name.length > row.name.length || (last.name.length === row.name.length && last.name > row.name))) this.#here('UPDATE messages SET name = ? WHERE name = ?').run(row.name, last.name);
  }

  #refresh(asked: string[]): Changed {
    const changed: Changed = { threads: [], gone: [], arrived: [] };
    const own = this.#ownAddresses();
    for (const thread of new Set([...asked, ...asked.map((id) => this.#standing(id)), ...this.#joined.keys()])) {
      if (!this.hasThread(thread)) { if (asked.includes(thread)) changed.gone.push(thread); continue; }
      const rows = this.#here('SELECT * FROM messages WHERE thread = ? ORDER BY at, name').all(thread) as Row[];
      if (rows.length === 0) {
        this.#here('DELETE FROM lists WHERE thread = ?').run(thread);
        this.#here('DELETE FROM thread_keys WHERE thread = ?').run(thread);
        this.#here('DELETE FROM threads WHERE id = ?').run(thread);
        changed.gone.push(thread);
        continue;
      }
      const row = this.#build(thread, rows, own);
      this.#here('UPDATE threads SET version = ?, row = ? WHERE id = ?').run(row.version, JSON.stringify(row), thread);
      changed.threads.push(thread);
    }
    this.#joined.clear();
    return changed;
  }

  #build(thread: string, rows: Row[], own: Set<string>): StoredRow {
    // What people did with it, from the workspace file. Most threads have nothing there, and one question shows that.
    const ours = this.#there(`SELECT 1 FROM snoozes WHERE thread = @thread UNION ALL SELECT 1 FROM groups WHERE thread = @thread UNION ALL SELECT 1 FROM owners WHERE thread = @thread
      UNION ALL SELECT 1 FROM drafts WHERE thread = @thread UNION ALL SELECT 1 FROM outgoing WHERE thread = @thread UNION ALL SELECT 1 FROM links WHERE thread = @thread
      UNION ALL SELECT 1 FROM notes WHERE thread = @thread LIMIT 1`).get({ thread }) ? this.#ours(thread) : NOTHING;
    if (ours !== NOTHING) this.#pin(thread, rows);
    const { snoozes, chosen, owner, drafts, sending, links, notes } = ours;

    const lists = new Map<string, number>();
    const stand = (list: string, unread: number) => lists.set(list, Math.max(lists.get(list) ?? 0, unread));
    const people = new Map<string, Address & { me: boolean }>();
    const places = new Set<Place>(), labels = new Set<string>();
    let at = 0, snoozedUntil: number | null = null, files = 0;
    for (const row of rows) {
      const snooze = snoozes.get(row.name);
      const place: Place = snooze && snooze.back_at === null ? 'snoozed' : row.remote_place;
      if (place !== row.place) this.#here('UPDATE messages SET place = ? WHERE id = ?').run(place, row.id);
      const head = JSON.parse(row.head) as Head;
      at = Math.max(at, row.at, snooze?.back_at ?? 0);
      if (place === 'snoozed') snoozedUntil = Math.min(snoozedUntil ?? Infinity, snooze!.until);
      files += head.files.filter((file) => !file.inline).length;
      const email = low(head.from.email);
      people.delete(email);
      people.set(email, { ...head.from, me: own.has(email) });
      places.add(place);
      stand(place, row.unread);
      if (place !== 'spam' && place !== 'bin') stand('all', row.unread);
      if (row.starred) stand('starred', row.unread);
      for (const label of JSON.parse(row.labels) as string[]) { labels.add(label); if (place !== 'spam' && place !== 'bin') stand(`label:${label}`, row.unread); }
    }
    for (const draft of drafts) stand(`drafts:${draft.person}`, 0);
    if (sending === 'scheduled') stand('scheduled', 0);
    const guess = JSON.parse((this.#here('SELECT guess FROM threads WHERE id = ?').get(thread) as { guess: string | null }).guess ?? 'null') as Guess | null;
    const { group, why, due } = chosen ?? guess ?? { group: 'rest' as const, why: null, due: null };

    const before = new Map((this.#here('SELECT list, grp, at, unread FROM lists WHERE thread = ?').all(thread) as { list: string; grp: string; at: number; unread: number }[]).map((one) => [one.list, one]));
    for (const [list, unread] of lists) {
      const old = before.get(list);
      before.delete(list);
      if (!old) this.#here('INSERT INTO lists (list, thread, grp, at, unread) VALUES (?, ?, ?, ?, ?)').run(list, thread, group, at, unread);
      else if (old.grp !== group || old.unread !== unread || old.at !== at) this.#here('UPDATE lists SET grp = ?, at = ?, unread = ? WHERE thread = ? AND list = ?').run(group, at, unread, thread, list);
    }
    for (const list of before.keys()) this.#here('DELETE FROM lists WHERE thread = ? AND list = ?').run(thread, list);

    const first = JSON.parse(rows[0]!.head) as Head, last = JSON.parse(rows.at(-1)!.head) as Head;
    return {
      id: thread, mailbox: this.mailbox, subject: first.subject, snippet: last.snippet, at, people: [...people.values()], count: rows.length,
      unread: rows.some((row) => row.unread === 1), starred: rows.some((row) => row.starred === 1), files, places: [...places], labels: [...labels],
      group, why, due, snoozedUntil, owner, drafts, sending, links, notes, version: this.#nextVersion(thread),
    };
  }
  #ours(thread: string): Ours {
    const count = (table: string, also = '') => (this.#there(`SELECT count(*) AS n FROM ${table} WHERE thread = ? ${also}`).get(thread) as { n: number }).n;
    return {
      snoozes: new Map((this.#there('SELECT message, until, back_at FROM snoozes WHERE thread = ?').all(thread) as { message: string; until: number; back_at: number | null }[]).map((one) => [one.message, one])),
      chosen: this.#there('SELECT grp AS "group", why, due FROM groups WHERE thread = ?').get(thread) as Guess | undefined,
      owner: (this.#there('SELECT p.person FROM owners o JOIN people p ON p.id = o.person WHERE o.thread = ?').get(thread) as { person: string } | undefined)?.person ?? null,
      drafts: this.#there('SELECT id, person FROM drafts WHERE thread = ? AND sent_at IS NULL ORDER BY saved_at DESC').all(thread) as { id: string; person: string }[],
      sending: (this.#there("SELECT state FROM outgoing WHERE thread = ? AND closed_at IS NULL AND state <> 'accepted' ORDER BY made_at DESC LIMIT 1").get(thread) as { state: SendState } | undefined)?.state ?? null,
      links: count('links', "AND state = 'made'"), notes: count('notes'),
    };
  }
  #pin(thread: string, rows: Row[]): void {
    for (const row of rows) {
      this.#there('INSERT INTO pins (mailbox, message, thread, body) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET thread = excluded.thread, body = coalesce(excluded.body, body) WHERE thread <> excluded.thread OR body IS NULL')
        .run(this.mailbox, row.name, thread, row.body_mark);
    }
  }
}

const stored = (row: Row): StoredMessage => ({
  ...JSON.parse(row.head) as Head, id: row.name, thread: row.thread, ref: row.ref, messageId: row.message_id, at: row.at, place: row.place, remotePlace: row.remote_place,
  unread: row.unread === 1, starred: row.starred === 1, labels: JSON.parse(row.labels), since: row.since, mine: row.mine === 1, whole: row.whole === 1, size: row.size,
});

export const total = (counts: Record<Group, { count: number; unread: number }>) =>
  Object.values(counts).reduce((sum, one) => ({ count: sum.count + one.count, unread: sum.unread + one.unread }), { count: 0, unread: 0 });

/** Two threads turned out to be one: everything our rows say about the first now belongs to the second. */
export function moveThread(workspace: Db, from: string, to: string): void {
  workspace.transaction(() => {
    for (const table of ['pins', 'snoozes', 'notes', 'links', 'drafts', 'outgoing', 'action_messages', 'agent_log']) workspace.prepare(`UPDATE ${table} SET thread = ? WHERE thread = ?`).run(to, from);
    for (const table of ['groups', 'owners']) {
      workspace.prepare(`UPDATE OR IGNORE ${table} SET thread = ? WHERE thread = ?`).run(to, from);
      workspace.prepare(`DELETE FROM ${table} WHERE thread = ?`).run(from);
    }
  })();
}
