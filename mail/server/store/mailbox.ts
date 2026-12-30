/**
 * One mailbox, one encrypted file: what was fetched from the provider, put together into threads and lists that are quick to read.
 * The file can be thrown away at any time and filled again. What a person did here (snoozes, notes, links, drafts, owners, groups) lies in the workspace file.
 * `refresh` copies the short form of it into the rows here. Call it after every change to such a row.
 */
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import type { Address, Attachment, Group, Label, Place, SendState, ThreadRow } from '../../shared/types.ts';
import type { RemoteMessage } from '../providers/provider.ts';
import { answers, goesTo, goesWith, isAnswer, NEAR, topicOf, type Paired } from '../threads/hang.ts';
import type { Db, Migration, Statement } from './file.ts';
import { isHeadless, labelName, marksOf, messageName, numbered, threadName, type Marks } from './names.ts';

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
`, `
-- How much somebody has written to us, and since when, however much it is.
CREATE INDEX messages_from ON messages (lower(head ->> '$.from.email'), at) WHERE mine = 0;
`,
// This step and the one with `messages_from` once had the same number. A file that had this one first gets the other one here.
(db) => db.exec(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'names'").get() ? mailboxSteps[1] as string : `
-- Without thread ids of the provider a mail hangs on one other mail, and what hangs together is a thread (threads/hang.ts). Which mails a mail names, the nearest first (near 0). One that is named may not be here yet.
CREATE TABLE names (message INTEGER NOT NULL REFERENCES messages ON DELETE CASCADE, near INTEGER NOT NULL, id TEXT NOT NULL, PRIMARY KEY (message, near)) WITHOUT ROWID, STRICT;
CREATE INDEX names_of ON names (id);
-- The mail it hangs on, and by which of its names that was found (see NEARS).
ALTER TABLE messages ADD COLUMN hangs INTEGER;
ALTER TABLE messages ADD COLUMN near INTEGER;
-- The first mail it names: while that one is not here, the thread is called after it.
ALTER TABLE messages ADD COLUMN first TEXT;
-- Its bare subject. \`loose\`: an answer that names no mail and is put to its thread by that alone. \`keyed\`: the provider says which thread it belongs to.
ALTER TABLE messages ADD COLUMN topic TEXT;
ALTER TABLE messages ADD COLUMN loose INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN keyed INTEGER NOT NULL DEFAULT 0;
CREATE INDEX messages_hang ON messages (hangs) WHERE hangs IS NOT NULL;
CREATE INDEX messages_topic ON messages (topic, at) WHERE topic IS NOT NULL;
-- What was fetched before does not say what it names. It is fetched again.
DELETE FROM threads; DELETE FROM messages; DELETE FROM thread_keys; DELETE FROM addresses; DELETE FROM counts; DELETE FROM labels; DELETE FROM state;
INSERT INTO words (words) VALUES ('delete-all');
`), `
-- What the mails of a thread add up to, so that its row is made without reading them all. \`what\` is a list the thread stands in because of them, or '.mails', '.theirs', '.files', '.label:<id>' and '.from:<address>'. The triggers keep it.
CREATE TABLE sums (thread TEXT NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL, unread INTEGER NOT NULL, PRIMARY KEY (thread, what)) WITHOUT ROWID, STRICT;
CREATE VIEW adds AS
  SELECT id, thread, '.mails' AS what, 1 AS n, unread FROM messages WHERE thread <> ''
  UNION ALL SELECT id, thread, '.from:' || lower(head ->> '$.from.email'), 1, 0 FROM messages WHERE thread <> ''
  UNION ALL SELECT id, thread, '.theirs', 1, 0 FROM messages WHERE thread <> '' AND mine = 0
  UNION ALL SELECT id, thread, '.files', (SELECT count(*) FROM json_each(head, '$.files') f WHERE NOT f.value ->> '$.inline'), 0 FROM messages WHERE thread <> '' AND json_array_length(head, '$.files') > 0
  UNION ALL SELECT id, thread, place, 1, unread FROM messages WHERE thread <> ''
  UNION ALL SELECT id, thread, 'all', 1, unread FROM messages WHERE thread <> '' AND place NOT IN ('spam', 'bin')
  UNION ALL SELECT id, thread, 'starred', 1, unread FROM messages WHERE thread <> '' AND starred = 1
  UNION ALL SELECT m.id, m.thread, '.label:' || l.value, 1, 0 FROM messages m, json_each(m.labels) l WHERE m.thread <> ''
  UNION ALL SELECT m.id, m.thread, 'label:' || l.value, 1, m.unread FROM messages m, json_each(m.labels) l WHERE m.thread <> '' AND m.place NOT IN ('spam', 'bin');
CREATE TRIGGER sums_in AFTER INSERT ON messages BEGIN
  INSERT INTO sums SELECT thread, what, n, unread FROM adds WHERE id = NEW.id ON CONFLICT DO UPDATE SET n = n + excluded.n, unread = unread + excluded.unread;
END;
CREATE TRIGGER sums_out BEFORE DELETE ON messages BEGIN
  UPDATE sums SET n = sums.n - a.n, unread = sums.unread - a.unread FROM adds a WHERE a.id = OLD.id AND sums.thread = a.thread AND sums.what = a.what;
END;
CREATE TRIGGER sums_from BEFORE UPDATE OF thread, place, unread, starred, labels, mine, head ON messages BEGIN
  UPDATE sums SET n = sums.n - a.n, unread = sums.unread - a.unread FROM adds a WHERE a.id = OLD.id AND sums.thread = a.thread AND sums.what = a.what;
END;
CREATE TRIGGER sums_to AFTER UPDATE OF thread, place, unread, starred, labels, mine, head ON messages BEGIN
  INSERT INTO sums SELECT thread, what, n, unread FROM adds WHERE id = NEW.id ON CONFLICT DO UPDATE SET n = n + excluded.n, unread = unread + excluded.unread;
END;
INSERT INTO sums SELECT thread, what, sum(n), sum(unread) FROM adds GROUP BY thread, what;
-- 1: its pin says all there is to say about it.
ALTER TABLE messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER pinned_no_more AFTER UPDATE OF name, thread, body_mark ON messages WHEN NEW.pinned = 1 BEGIN UPDATE messages SET pinned = 0 WHERE id = NEW.id; END;
CREATE INDEX messages_unpinned ON messages (thread) WHERE pinned = 0;
-- Mail that stands for a person somewhere else than the provider has it.
CREATE INDEX messages_aside ON messages (thread) WHERE place <> remote_place;
CREATE INDEX messages_roots ON messages (thread) WHERE hangs IS NULL;
CREATE INDEX messages_by ON messages (thread, lower(head ->> '$.from.email'), at);
CREATE INDEX messages_loose ON messages (topic, at) WHERE loose = 1;
`, `
-- Since when it is in this file. What a person did since then they did to this very mail, whatever it was called.
ALTER TABLE messages ADD COLUMN came INTEGER NOT NULL DEFAULT 0;
`, `
-- Order search and deepening without full table scans.
CREATE INDEX IF NOT EXISTS messages_by_at ON messages (at DESC, id);
CREATE INDEX IF NOT EXISTS messages_partial_at ON messages (at DESC) WHERE whole = 0;
-- Skip rebuilding sums when updated columns hold the same values.
DROP TRIGGER sums_from;
DROP TRIGGER sums_to;
CREATE TRIGGER sums_from BEFORE UPDATE OF thread, place, unread, starred, labels, mine, head ON messages
  WHEN OLD.thread IS NOT NEW.thread OR OLD.place IS NOT NEW.place OR OLD.unread IS NOT NEW.unread
    OR OLD.starred IS NOT NEW.starred OR OLD.labels IS NOT NEW.labels OR OLD.mine IS NOT NEW.mine OR OLD.head IS NOT NEW.head
  BEGIN
  UPDATE sums SET n = sums.n - a.n, unread = sums.unread - a.unread FROM adds a WHERE a.id = OLD.id AND sums.thread = a.thread AND sums.what = a.what;
END;
CREATE TRIGGER sums_to AFTER UPDATE OF thread, place, unread, starred, labels, mine, head ON messages
  WHEN OLD.thread IS NOT NEW.thread OR OLD.place IS NOT NEW.place OR OLD.unread IS NOT NEW.unread
    OR OLD.starred IS NOT NEW.starred OR OLD.labels IS NOT NEW.labels OR OLD.mine IS NOT NEW.mine OR OLD.head IS NOT NEW.head
  BEGIN
  INSERT INTO sums SELECT thread, what, n, unread FROM adds WHERE id = NEW.id ON CONFLICT DO UPDATE SET n = n + excluded.n, unread = unread + excluded.unread;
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
/** `filling`: it is fetched for the first time and is not new to the person. `quiet`: it is new, and nobody is told that it arrived. */
export type NewMail = { remote: RemoteMessage; read: ReadMail; filling?: boolean; quiet?: boolean };
export type Head = Omit<ReadMail, 'text' | 'parts'>;
export type StoredMessage = Head & {
  id: string; thread: string; ref: string; messageId: string | null; at: number; place: Place; remotePlace: Place; unread: boolean; starred: boolean; labels: string[];
  since: number; mine: boolean; whole: boolean; size: number;
};
/** A row as it is kept: the same for everybody who may see it. `rowFor` in lists.ts makes the one for a person out of it. */
export type StoredRow = Omit<ThreadRow, 'draft' | 'people' | 'links' | 'notes' | 'waits' | 'asks'> & { drafts: { id: string; person: string }[]; people: (Address & { me: boolean })[]; links: ForEach; notes: ForEach; /** Who waits for an answer here, by our own id of the person. */ waits?: Record<string, Waiting>; /** Whom an agent of theirs asks to send a draft that lies here. */ asks?: Record<string, Asked> };
/** What an agent said when it asked, and when that was. */
export type Asked = { by: string; at: number; note: string };
/** `back`: when the person was told that nobody has answered. */
export type Waiting = { since: number; until: number; back: number | null; automatic: boolean };
/** Whoever was told that nobody has answered finds the thread in their inbox, wherever its mail lies, but not when it was thrown away. */
export const isBack = (one: Waiting | undefined, places: Place[]): one is Waiting & { back: number } => one !== undefined && one.back !== null && isHere(places);
/** Whether a thread lies anywhere but where things are thrown away. */
export const isHere = (places: Place[]): boolean => places.some((place) => place !== 'spam' && place !== 'bin');
/** A number for each person, by our own id. Under '' stands what everybody who may read the mailbox can see. */
export type ForEach = Record<string, number>;
export type Guess = { group: Group; why: string | null; due: number | null };
export type RemoteState = { place: Place; labels: string[]; unread: boolean; starred: boolean };
export type Changed = { threads: string[]; gone: string[]; arrived: string[] };
export type ListQuery = { list: string; group?: Group; after?: { at: number; id: string } | null; limit: number; /** Without the threads that stand in this list. */ not?: string };

type Row = {
  id: number; name: string; plain: string; thread: string; ref: string; message_id: string | null; at: number; remote_place: Place; place: Place; unread: number; starred: number;
  labels: string; since: number; mine: number; whole: number; body_mark: string | null; size: number; head: string;
  hangs: number | null; near: number | null; first: string | null; topic: string | null; loose: number; keyed: number; came: number;
};
/** What is needed of a mail to say which thread it is in. */
type Light = Pick<Row, 'id' | 'name' | 'plain' | 'thread' | 'message_id' | 'at' | 'remote_place' | 'body_mark' | 'hangs' | 'first'>;
/** A thread that hangs together as it stands, put somewhere else as one. `root`: the mail in it that hangs on nothing. `on`: what its root of before hangs on now. */
type Whole = { whole: string; root: Light | undefined; oldest: Light; size: number; on: number | null };
const isWhole = (one: Light | Whole): one is Whole => 'whole' in one;
/** The oldest first. Two of the same moment stand by their names. */
const older = (a: Pick<Row, 'at' | 'name'>, b: Pick<Row, 'at' | 'name'>): number => a.at - b.at || (a.name < b.name ? -1 : 1);
/** Mails that hang together. `able`: the names their thread can have, the best first. `pins`: the threads that some of them are pinned to. */
type Together = { rows: Light[]; wholes: Whole[]; size: number; root: Light; able: string[]; pins: string[] };
/** How a mail found the one it hangs on: by the name with this number, as another copy of the same mail, or by its subject. A lower number is a better reason. */
const NEARS = { names: 50, copy: 1000, topic: 2000 };
/** Of several copies of one mail the first in this order stands for all: the one in Sent, then the oldest. */
const RANK = "(m.remote_place <> 'sent'), m.at, m.name";
const paired = (row: Row): Paired => ({ ...JSON.parse(row.head) as Head, sent: row.remote_place === 'sent', mine: row.mine === 1 });

/** So many of the newest mails say who we wrote to, when nobody has answered. */
const WENT = 50;
const PLACES: Place[] = ['inbox', 'snoozed', 'archive', 'sent', 'spam', 'bin'];

/** What people did with a thread, as the workspace file has it. */
type Ours = {
  snoozes: Map<string, { until: number; back_at: number | null }>; chosen: Guess | undefined; owner: string | null; drafts: { id: string; person: string }[];
  sending: SendState | null; /** One of its mails waits for its hour. */ scheduled: boolean; links: ForEach; notes: ForEach; waits: Record<string, Waiting>; asks: Record<string, Asked>;
};
/** What a name rests on in the workspace file: the thread it belongs to, a mark of the text, and whether the provider has this copy in Sent. */
type Pin = { message: string; thread: string; body: string | null; sent: number };
/** What is known of a mail to tell it from others with the same headers. */
type Looks = { body: string | null; sent: boolean };
/** How well a pin fits a mail. 0: it is for another mail. The text says more than the place, because mail can be moved. A text that is not here yet says nothing. */
const fits = (pin: Pin, mail: Looks): number => {
  const text = pin.body === null || mail.body === null ? 2 : pin.body === mail.body ? 4 : 0;
  return text && text + Number((pin.sent === 1) === mail.sent);
};
const looks = (row: Row): Looks => ({ body: row.body_mark, sent: row.remote_place === 'sent' });
const NOTHING: Ours = { snoozes: new Map(), chosen: undefined, owner: null, drafts: [], sending: null, scheduled: false, links: {}, notes: {}, waits: {}, asks: {} };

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
   * Puts mail in, or brings what is here up to date. `filling` is for mail that is fetched for the first time and is not new to the person. Each thread is built once, however many of them belong to it.
   * Give at most some hundred at once: the server does nothing else meanwhile.
   */
  put(mails: NewMail[], options: { filling?: boolean; /** Somebody opened a mail that is here already, so only its text is taken. How it stood when it was fetched can be older than what is known here. */ text?: boolean } = {}): Changed {
    return this.#write(() => {
      const own = this.#ownAddresses(), touched = new Set<string>(), arrived = new Set<string>(), fresh: { id: number; arrives: boolean }[] = [];
      for (const { remote, read, filling = options.filling ?? false, quiet = false } of mails) {
        const known = this.#here('SELECT * FROM messages WHERE ref = ?').get(remote.ref) as Row | undefined;
        // Only its marks were known, and now its head is here too: it comes in once more under its own name. When something rests on the name it had, it keeps that one.
        const headCame = known !== undefined && !known.whole && isHeadless(known.plain) && Boolean(remote.raw ?? remote.headers?.length), anew = headCame && !this.#rests(known.name);
        if (anew) for (const thread of this.#remove(known)) touched.add(thread);
        if (known && !anew) {
          if (!options.text) this.#setState(known, remote);
          touched.add(known.thread);
          if (headCame) { if (!remote.raw) this.#keep(known.id, read, null, false); this.#meet(known.id, remote.at, read); if (!known.keyed) this.#says(known.id, marksOf(remote), read.subject); }
          // Only the headers were here, now the whole mail is.
          if (!known.whole && remote.raw) for (const thread of this.#fill(known, read, { body: marksOf(remote).body, sent: remote.place === 'sent' })) touched.add(thread);
          continue;
        }
        const marks = marksOf(remote);
        const plain = messageName(this.mailbox, marks);
        const { name, pinned, moved } = this.#nameFor(plain, { body: marks.body, sent: remote.place === 'sent' });
        for (const one of moved) touched.add(one);
        // Without a thread id of the provider its place is found below, when all of these mails are here.
        const keyed = remote.threadRef !== null, thread = keyed ? this.#threadFor(`r:${remote.threadRef}`, pinned) : '';
        const mine = remote.place === 'sent' || own.has(low(read.from.email)), since = anew ? known.since : Math.min(remote.at, this.#now());
        const { text: _, parts: __, ...head } = read;
        const id = Number(this.#here(`INSERT INTO messages (name, plain, thread, ref, message_id, at, remote_place, place, unread, starred, labels, since, mine, whole, body_mark, size, head, keyed, came)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?)`).run(name, plain, thread, remote.ref, marks.messageId, remote.at, remote.place, remote.place, Number(remote.unread),
          Number(remote.starred), JSON.stringify(remote.labels.map((ref) => labelName(this.mailbox, ref))), since, Number(mine), remote.size, JSON.stringify(head), Number(keyed), anew ? known.came : this.#now()).lastInsertRowid);
        if (anew && options.text) this.#here('UPDATE messages SET remote_place = ?, place = ?, unread = ?, starred = ?, labels = ? WHERE id = ?').run(known.remote_place, known.place, known.unread, known.starred, known.labels, id);
        this.#keep(id, read, marks.body, remote.raw !== null);
        this.#meet(id, remote.at, read);
        if (!keyed) this.#says(id, marks, read.subject);
        touched.add(thread);
        if (!filling && !anew) fresh.push({ id, arrives: !quiet && !mine && remote.unread && remote.place === 'inbox' });
      }
      for (const thread of this.#hang()) touched.add(thread);
      const versions = new Map<string, number>();
      for (const { id, arrives } of fresh) {
        const { thread } = this.#here('SELECT thread FROM messages WHERE id = ?').get(id) as { thread: string };
        if (!versions.has(thread)) versions.set(thread, this.#nextVersion(thread));
        this.#here('UPDATE messages SET since = ? WHERE id = ?').run(versions.get(thread), id);
        if (arrives) arrived.add(thread);
      }
      return this.#refresh([...touched].filter(Boolean), arrived);
    });
  }

  /** A mail that is here whole was read once more, by a newer reader: its head, its words, its people and its parts are written anew. Its name, its place and what was done with it stay. */
  renew(id: string, read: ReadMail): Changed {
    return this.#write(() => {
      const row = this.#here('SELECT * FROM messages WHERE name = ?').get(id) as Row | undefined;
      if (!row) return { threads: [], gone: [], arrived: [] };
      this.#keep(row.id, read, row.body_mark, true);
      this.#meetAgain(row, read);
      return this.#refresh([row.thread]);
    });
  }

  /** What the provider says about messages that are here already, or what a person just did to them. What is left out stays as it is. A ref that is not here is passed over. */
  change(changes: ({ ref: string } & Partial<RemoteState>)[]): Changed {
    return this.#write(() => {
      const touched = new Set<string>();
      for (const change of changes) {
        const row = this.#here('SELECT * FROM messages WHERE ref = ?').get(change.ref) as Row | undefined;
        if (row && this.#setState(row, change)) touched.add(row.thread);
      }
      return this.#refresh([...touched]);
    });
  }

  /** The provider moved a message and gave it a new ref. It stays the same message. Rows change only when a second copy is taken away. */
  moved(refs: { ref: string; newRef: string }[]): Changed {
    return this.#write(() => {
      const touched = new Set<string>();
      for (const { ref, newRef } of refs) {
        if (ref === newRef) continue;
        // The provider may have told us about the new place already, as if it were another copy.
        const double = this.#here('SELECT * FROM messages WHERE ref = ?').get(newRef) as Row | undefined;
        if (double && this.#here('SELECT 1 FROM messages WHERE ref = ?').get(ref)) for (const thread of this.#remove(double)) touched.add(thread);
        this.#here('UPDATE messages SET ref = ? WHERE ref = ?').run(newRef, ref);
      }
      return this.#refresh([...touched]);
    });
  }

  drop(refs: string[]): Changed {
    return this.#write(() => {
      const touched = new Set<string>();
      for (const ref of refs) {
        const row = this.#here('SELECT * FROM messages WHERE ref = ?').get(ref) as Row | undefined;
        if (row) for (const thread of this.#remove(row)) touched.add(thread);
      }
      return this.#refresh([...touched]);
    });
  }

  /** Brings the rows of these threads up to date after something about them changed in the workspace file. */
  refresh(threads: string[]): Changed { return this.#write(() => this.#refresh(threads)); }

  /** The group the server thinks a thread belongs to. What a person chose (`groups` in the workspace file) always wins. */
  guess(thread: string, guess: Guess | null): Changed {
    this.#here('UPDATE threads SET guess = ? WHERE id = ?').run(guess && JSON.stringify(guess), thread);
    return this.refresh([thread]);
  }

  /**
   * Whether this mail is surely the one that the name was given to, also while the mailbox is filled and another mail with the same headers may still come: its text is here and is the one its pin remembers, and nothing else
   * that is known has the same text and the same place in Sent or out of it.
   */
  surely(id: string): boolean {
    const row = this.#here('SELECT * FROM messages WHERE name = ?').get(id) as Row | undefined, pins = row ? this.#pins(row.plain) : [], pin = pins.find((one) => one.message === id);
    if (!row || !pin || row.body_mark === null || pin.body !== row.body_mark || (pin.sent === 1) !== (row.remote_place === 'sent')) return false;
    return !pins.some((one) => one !== pin && one.sent === pin.sent && (one.body === null || one.body === pin.body)) && this.#here("SELECT 1 FROM messages WHERE plain = ? AND id <> ? AND (body_mark IS NULL OR body_mark = ?) AND (remote_place = 'sent') = ?").get(row.plain, row.id, row.body_mark, pin.sent) === undefined;
  }

  /**
   * The mails whose text must be read before anybody can say whether what was done to this name at this time was meant for the mail that has it now. None: it is that one, or no text can tell more.
   * What was done since the mail is here was done to it. Before that, another mail with the same headers can have had the name, and only the text that its pin remembers tells the two apart.
   * `missed`: the provider has mail that is not here because it can not give it now. That can be the other one.
   */
  unproved(id: string, at: number, missed = false): string[] {
    const row = this.#here('SELECT * FROM messages WHERE name = ?').get(id) as Row | undefined, pins = row && row.came > at && row.body_mark === null ? this.#pins(row.plain) : [], pin = pins.find((one) => one.message === id);
    if (!row || !pin || pin.body === null) return [];
    const others = this.#here('SELECT * FROM messages WHERE plain = ? AND id <> ?').all(row.plain, row.id) as Row[];
    const able = missed || others.some((one) => one.body_mark === null) || pins.some((one) => one !== pin && fits(one, looks(row)) > 0 && !others.some((other) => other.body_mark === one.body));
    return able ? [row, ...others].filter((one) => one.body_mark === null).map((one) => one.ref) : [];
  }

  // ── Reading ───────────────────────────────────────────────────
  hasThread(id: string): boolean { return this.#here('SELECT 1 FROM threads WHERE id = ?').get(id) !== undefined; }
  hasMessage(id: string): boolean { return this.#here('SELECT 1 FROM messages WHERE name = ?').get(id) !== undefined; }
  hasLabel(id: string): boolean { return this.#here('SELECT 1 FROM labels WHERE id = ?').get(id) !== undefined; }

  /** The thread that is meant by this id: itself, or the one it was joined with since. */
  nowThread(id: string): string {
    if (this.hasThread(id)) return id;
    return (this.#there('SELECT now FROM joined_threads WHERE old = ?').get(id) as { now: string } | undefined)?.now ?? id;
  }

  row(thread: string): StoredRow | null {
    const found = this.#here('SELECT row FROM threads WHERE id = ?').get(thread) as { row: string } | undefined;
    return found ? JSON.parse(found.row) : null;
  }
  message(id: string): StoredMessage | null {
    const row = this.#here('SELECT * FROM messages WHERE name = ?').get(id) as Row | undefined;
    return row ? stored(row) : null;
  }
  messageById(id: number): StoredMessage | null {
    const row = this.#here('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
    return row ? stored(row) : null;
  }
  byRef(ref: string): StoredMessage | null {
    const row = this.#here('SELECT * FROM messages WHERE ref = ?').get(ref) as Row | undefined;
    return row ? stored(row) : null;
  }
  /** Mails with this Message-ID, true copies too. */
  byMessageId(messageId: string): StoredMessage[] { return (this.#here('SELECT * FROM messages WHERE message_id = ? ORDER BY name').all(messageId) as Row[]).map(stored); }
  /** How many true copies of this mail lie in its thread, itself among them. While its text is not here nobody can say, and then it counts alone. */
  copies(id: string): number {
    return Math.max(1, (this.#here('SELECT count(*) AS n FROM messages a JOIN messages b INDEXED BY messages_plain ON b.plain = a.plain AND b.thread = a.thread AND b.body_mark = a.body_mark WHERE a.name = ?').get(id) as { n: number }).n);
  }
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
  list({ list, group, after, limit, not }: ListQuery): StoredRow[] {
    const at = after?.at ?? Number.MAX_SAFE_INTEGER, id = after?.id ?? '', but = not === undefined ? '' : ' AND NOT EXISTS (SELECT 1 FROM lists o WHERE o.thread = l.thread AND o.list = ?)', more = not === undefined ? [] : [not];
    const rows = group
      ? this.#here(`SELECT t.row FROM lists l JOIN threads t ON t.id = l.thread WHERE l.list = ? AND l.grp = ? AND l.at <= ? AND NOT (l.at = ? AND l.thread <= ?)${but} ORDER BY l.at DESC, l.thread LIMIT ?`).all(list, group, at, at, id, ...more, limit)
      : this.#here(`SELECT t.row FROM lists l JOIN threads t ON t.id = l.thread WHERE l.list = ? AND l.at <= ? AND NOT (l.at = ? AND l.thread <= ?)${but} ORDER BY l.at DESC, l.thread LIMIT ?`).all(list, at, at, id, ...more, limit);
    return (rows as { row: string }[]).map((one) => JSON.parse(one.row));
  }
  /** `inside`: only of the threads that stand in this list too. */
  counts(list: string, inside?: string): Record<Group, { count: number; unread: number }> {
    const found = { needs: { count: 0, unread: 0 }, waiting: { count: 0, unread: 0 }, rest: { count: 0, unread: 0 } };
    for (const row of (inside === undefined ? this.#here('SELECT grp, count, unread FROM counts WHERE list = ?').all(list) : this.#here('SELECT l.grp, count(*) AS count, sum(l.unread) AS unread FROM lists o JOIN lists l ON l.thread = o.thread AND l.list = ? WHERE o.list = ? GROUP BY l.grp').all(list, inside)) as { grp: Group; count: number; unread: number }[]) found[row.grp] = { count: row.count, unread: row.unread };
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
    const rows = this.#here('SELECT id, kind, name, color FROM labels ORDER BY name COLLATE NOCASE').all() as Pick<Label, 'id' | 'kind' | 'name' | 'color'>[];
    if (!rows.length) return [];
    const colors = new Map((this.#there('SELECT label, color FROM label_colors WHERE mailbox = ?').all(this.mailbox) as { label: string; color: string }[]).map((one) => [one.label, one.color]));
    const unread = new Map((this.#here("SELECT list, sum(unread) AS unread FROM counts WHERE list LIKE 'label:%' GROUP BY list").all() as { list: string; unread: number }[]).map((one) => [one.list, one.unread]));
    return rows.map((label) => ({ ...label, mailbox: this.mailbox, color: colors.get(label.id) ?? label.color, unread: unread.get(`label:${label.id}`) ?? 0 }));
  }
  labelRef(id: string): string | null { return (this.#here('SELECT ref FROM labels WHERE id = ?').get(id) as { ref: string } | undefined)?.ref ?? null; }
  /** Where the sync stands: small values under names the sync chooses. */
  state<T>(key: string): T | null { const row = this.#here('SELECT value FROM state WHERE key = ?').get(key) as { value: string } | undefined; return row ? JSON.parse(row.value) : null; }
  setState(key: string, value: unknown): void { this.#here('INSERT INTO state VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value)); }
  /** All refs that are here, to find what the provider no longer has. */
  refs(): string[] { return (this.#here('SELECT ref FROM messages').all() as { ref: string }[]).map((row) => row.ref); }

  // ── Inside ────────────────────────────────────────────────────
  /**
   * One step for both files. What goes into the workspace file (threads that are joined, pins) is one transaction there, inside the one of this file, so when something fails both stay as they were.
   * A stop between the two commits leaves the workspace file ahead. That heals when the same mail comes again, and it does: the sync writes down how far it is only after this.
   * As a part of a larger step it opens nothing of its own: what fails here ends that whole step (`whole` in sync/file.ts), and in a step within a step SQLite goes through all it has noted there after each statement.
   */
  #write<T>(work: () => T): T {
    try { return this.db.inTransaction && this.workspace.inTransaction ? work() : this.db.transaction(() => this.workspace.transaction(work)()).immediate(); }
    finally { this.#joined.clear(); this.#open.clear(); this.#called.clear(); }
  }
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
    // What was in spam went with nothing. Now it is judged like any mail that comes.
    if (row.remote_place === 'spam' && place !== 'spam' && !row.keyed) { this.#open.add(row.id); this.#wake(row.id); }
    // Its pin follows it into Sent or out of it. While that is only a wish, the provider still has it where it was.
    if ((place === 'sent') !== (row.remote_place === 'sent') && !this.#there(`SELECT 1 FROM wishes WHERE mailbox = ? AND message = ? AND change ->> 'place' IS NOT NULL`).get(this.mailbox, row.name)) this.#lies(row.name, place);
    return true;
  }
  /** The text of a mail has come. Now it can be told from others with the same headers, so its name is looked at once more. Gives back the threads that changed. */
  #fill(row: Row, read: ReadMail, mail: Looks): string[] {
    this.#keep(row.id, read, mail.body, true);
    this.#meetAgain(row, read);
    if (this.#pins(row.plain).length === 0) return [];
    // Out of the way while it is decided who is called what.
    this.#here('UPDATE messages SET name = ? WHERE id = ?').run(`!${row.id}`, row.id);
    const { name, moved } = this.#nameFor(row.plain, mail, row.name);
    return [...moved, ...this.#rename(row, name)];
  }
  #keep(id: number, read: ReadMail, bodyMark: string | null, whole: boolean): void {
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
  #unmeet(id: number): void { this.#here('UPDATE addresses SET count = count - 1 WHERE email IN (SELECT email FROM message_people WHERE message = ?)').run(id); }
  /** A mail that is here was read once more, maybe by a newer reader, and that one can know better who is in it. */
  #meetAgain(row: Row, read: ReadMail): void {
    const was = JSON.parse(row.head) as Head, all = ({ from, to, cc, bcc }: Pick<ReadMail, 'from' | 'to' | 'cc' | 'bcc'>) => [from, ...to, ...cc, ...bcc].map((one) => `${low(one.email)} ${one.name}`).join('\n');
    if (all(was) === all(read)) return;
    this.#unmeet(row.id);
    this.#here('DELETE FROM message_people WHERE message = ?').run(row.id);
    // While nobody is in it: with each person goes what is counted for them, and that depends on who wrote it (`core_people` in sync/file.ts).
    if (low(was.from.email) !== low(read.from.email)) this.#here('UPDATE messages SET mine = ? WHERE id = ?').run(Number(row.remote_place === 'sent' || this.#ownAddresses().has(low(read.from.email))), row.id);
    this.#meet(row.id, row.at, read);
  }
  /** The names of this kind that something in the workspace file rests on, the lowest number first. */
  #pins(plain: string): Pin[] { return this.#there('SELECT message, thread, body, sent FROM pins WHERE message >= ? AND message < ? ORDER BY length(message), message').all(plain, `${plain}\u007f`) as Pin[]; }
  /**
   * What a mail is called. The pin that fits it best says so, whoever came first: a mail that has this name and fits it worse makes room. Without a pin it is the lowest number that is free
   * and that no pin holds for another mail. `now`: the name it has. `pinned`: the thread of its pin, or null when only its text can tell which of several pins is its own.
   */
  #nameFor(plain: string, mail: Looks, now: string | null = null, not: Set<string> = new Set()): { name: string; pinned: string | null; moved: string[] } {
    const taken = new Map((this.#here('SELECT * FROM messages WHERE plain = ?').all(plain) as Row[]).map((row) => [row.name, row]));
    const pins = this.#pins(plain), able = pins.flatMap((pin) => { const fit = fits(pin, mail); return fit > 0 && !not.has(pin.message) ? [{ pin, fit }] : []; });
    able.sort((a, b) => b.fit - a.fit || Number(b.pin.message === now) - Number(a.pin.message === now));
    for (const { pin, fit } of able) {
      const holder = taken.get(pin.message);
      if (holder && fits(pin, looks(holder)) >= fit) continue;
      let moved: string[] = [];
      if (holder) {
        this.#here('UPDATE messages SET name = ? WHERE id = ?').run(`!${holder.id}`, holder.id);
        const other = this.#nameFor(plain, looks(holder), null, new Set([...not, pin.message]));
        moved = [...other.moved, ...this.#rename(holder, other.name)];
      }
      const sure = mail.body !== null || able.every((one) => one.pin.thread === pin.thread);
      return { name: pin.message, pinned: sure ? pin.thread : null, moved };
    }
    const held = new Set(pins.map((pin) => pin.message));
    for (let count = 0; ; count++) {
      const name = count === 0 ? now : numbered(plain, count);
      if (name !== null && !taken.has(name) && !held.has(name) && !not.has(name)) return { name, pinned: null, moved: [] };
    }
  }
  /** Gives a mail another name, and brings it to the thread that goes with it. Gives back the threads that changed. */
  #rename(row: Row, name: string): string[] {
    this.#here('UPDATE messages SET name = ? WHERE id = ?').run(name, row.id);
    if (name !== row.name) this.#takeAlong(row, name);
    const thread = (this.#there('SELECT thread FROM pins WHERE message = ?').get(name) as { thread: string } | undefined)?.thread ?? row.thread;
    if (!row.keyed) { this.#open.add(row.id); if (name !== row.name || thread !== row.thread) this.#called.add(row.id); return row.thread ? [row.thread] : []; }
    if (thread !== row.thread) this.#join(row.thread, thread);
    return [row.thread, thread];
  }
  /**
   * What a person did to this mail goes with it to its new name. That is only what they did since it is here: the rest was done to the mail that the name was kept for, and waits for that one.
   * It was shown on this one for as long, so how this one stands is asked for once more, with everything.
   */
  #takeAlong(row: Row, name: string): void {
    const given = { from: row.name, to: name, since: row.came };
    this.#there(`UPDATE OR IGNORE snoozes SET message = @to WHERE message = @from AND EXISTS (SELECT 1 FROM action_messages m JOIN actions a ON a.id = m.action WHERE m.message = @from AND a.at >= @since AND a.what ->> 'do' = 'snooze')`).run(given);
    this.#there('UPDATE OR IGNORE action_messages SET message = @to WHERE message = @from AND action IN (SELECT id FROM actions WHERE at >= @since)').run(given);
    this.#there('UPDATE wishes SET message = @to WHERE message = @from AND at >= @since').run(given);
    this.#there('UPDATE groups SET ended_by = @to WHERE ended_by = @from AND ended_at >= @since').run(given);
    if (this.#there('SELECT 1 FROM wishes WHERE message = ?').get(row.name)) this.setState('compare', (this.state<number>('compare') ?? 0) + 1);
  }
  /** Whether something a person did rests on this name. A pin only remembers a name, so it does not count. */
  #rests(name: string): boolean {
    return this.#there(`SELECT 1 FROM snoozes WHERE message = @name UNION ALL SELECT 1 FROM wishes WHERE mailbox = @mailbox AND message = @name UNION ALL SELECT 1 FROM action_messages WHERE message = @name
      UNION ALL SELECT 1 FROM drafts WHERE mailbox = @mailbox AND answers = @name UNION ALL SELECT 1 FROM outgoing WHERE mailbox = @mailbox AND answers = @name LIMIT 1`).get({ name, mailbox: this.mailbox }) !== undefined;
  }
  /** The thread that the provider's own id stands for. A pin says more: it is where people did something. */
  #threadFor(key: string, pinned: string | null): string {
    const known = (this.#here('SELECT thread FROM thread_keys WHERE key = ?').get(key) as { thread: string } | undefined)?.thread, thread = pinned ?? known ?? threadName(this.mailbox, key);
    if (known && known !== thread) this.#join(known, thread);
    this.#here(`INSERT OR IGNORE INTO threads (id, version, row) VALUES (?, 0, '')`).run(thread);
    this.#here('INSERT OR IGNORE INTO thread_keys VALUES (?, ?)').run(key, thread);
    return thread;
  }

  // ── What hangs together ───────────────────────────────────────
  /** Mails of which it must be looked at anew what they hang on, before this step ends. */
  readonly #open = new Set<number>();
  /** The ones among them that have another name now, and with it perhaps another pin. */
  readonly #called = new Set<number>();
  #mail(id: number): Row | undefined { return this.#here('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined; }
  /** The head of a mail is here: what it is called, what it names and what it is about say where it belongs. */
  #says(id: number, { messageId, answers, names }: Marks, subject: string): void {
    this.#here('UPDATE messages SET message_id = ?, first = ?, topic = ?, loose = ? WHERE id = ?').run(messageId, answers[0] ?? null, topicOf(subject), Number(!answers.length && isAnswer(subject)), id);
    names.slice(0, NEARS.names).forEach((named, near) => this.#here('INSERT INTO names VALUES (?, ?, ?)').run(id, near, named));
    this.#open.add(id);
    this.#wake(id);
  }
  /** A mail has come, or has left spam: these may hang on it now. They name it, are copies of it, or are answers without a name that have its subject. */
  #wake(id: number): void {
    const { message_id, topic, at, remote_place } = this.#mail(id)!;
    if (remote_place === 'spam') return;
    if (message_id !== null) {
      for (const one of this.#here(`SELECT n.message FROM names n JOIN messages m ON m.id = n.message WHERE n.id = ? AND n.near <= coalesce(m.near, ${NEARS.names}) AND m.remote_place <> 'spam'`).pluck().all(message_id) as number[]) this.#open.add(one);
      for (const one of this.#here(`SELECT id FROM messages WHERE message_id = ? AND id <> ? AND coalesce(near, ${NEARS.copy}) >= ${NEARS.copy} AND keyed = 0`).pluck().all(message_id, id) as number[]) this.#open.add(one);
    }
    if (topic !== null) for (const one of this.#here(`SELECT id FROM messages INDEXED BY messages_loose WHERE topic = ? AND at BETWEEN ? AND ? AND loose = 1 AND id <> ? ORDER BY at LIMIT 50`).pluck().all(topic, at, at + NEAR, id) as number[]) this.#open.add(one);
  }
  /** The one mail that this one hangs on. It depends on nothing but on what is here, so the order in which mail comes makes no difference. */
  #hangsOn(row: Row): { id: number; near: number } | null {
    // Spam goes with nothing. What was put there later stays where it was.
    if (row.remote_place === 'spam') return row.hangs !== null && this.#mail(row.hangs) ? { id: row.hangs, near: row.near! } : null;
    const seen = new Map<number, Paired>([[row.id, paired(row)]]);
    const pairOf = (id: number) => { let it = seen.get(id); if (!it) { it = paired(this.#mail(id)!); seen.set(id, it); } return it; };
    const one = pairOf(row.id), fits = (id: number, judge: typeof goesWith) => judge(one, pairOf(id));
    const named = this.#here(`SELECT m.id, n.near FROM names n JOIN messages m ON m.message_id = n.id WHERE n.message = ? AND m.id <> n.message AND m.remote_place <> 'spam' AND m.keyed = 0 ORDER BY n.near, ${RANK}`).all(row.id) as { id: number; near: number }[];
    for (const some of Map.groupBy(named, (it) => it.near).values()) { const able = some.filter(({ id }) => fits(id, goesWith)); if (able.length) return able.find(({ id }) => fits(id, goesTo)) ?? able[0]!; }
    if (row.message_id !== null) {
      const copies = this.#here(`SELECT m.id, m.plain FROM messages m WHERE m.message_id = ? AND m.remote_place <> 'spam' AND m.keyed = 0 ORDER BY ${RANK}`).all(row.message_id) as { id: number; plain: string }[];
      const copy = copies.slice(0, copies.findIndex((other) => other.id === row.id)).find((other) => other.plain === row.plain || fits(other.id, (one, other) => goesWith(one, other) && goesWith(other, one)));
      if (copy) return { id: copy.id, near: NEARS.copy };
    }
    if (!row.loose || row.topic === null) return null;
    const before = this.#here(`SELECT id FROM messages WHERE topic = @topic AND at BETWEEN @at - ${NEAR} AND @at AND (at < @at OR name < @name) AND remote_place <> 'spam' AND id <> @id ORDER BY at DESC, name DESC LIMIT 50`).pluck().all({ topic: row.topic, at: row.at, name: row.name, id: row.id }) as number[];
    const same = before.find((id) => fits(id, answers));
    return same === undefined ? null : { id: same, near: NEARS.topic };
  }
  /**
   * Puts every mail that is open into the thread it belongs to, and gives back the threads that changed. What hangs together is one thread. It is called after its first mail; while that one is not here, after the name of it.
   * What people did with a thread rests on pins, and those stay: mails that are pinned to one thread are in it. The wait for a mail gives nobody a right to its name: when it comes and they do not go with it, they are called after themselves.
   */
  #hang(): string[] {
    const changed = new Set<string>(), threads = new Set<string>(), fresh: number[] = [], apart = new Set<string>(), led = new Map<string, number[]>();
    for (const id of this.#open) {
      const row = this.#mail(id);
      if (!row) continue;
      const to = this.#hangsOn(row), stays = (to?.id ?? null) === row.hangs;
      if (!stays || (to?.near ?? null) !== row.near) this.#here('UPDATE messages SET hangs = ?, near = ? WHERE id = ?').run(to?.id ?? null, to?.near ?? null, id);
      if (row.thread) {
        threads.add(row.thread);
        // What hung on one mail and hangs on another one now, or has another name, may leave its thread. A thread whose first mail hangs on something now moves as one.
        if (this.#called.has(id) || (!stays && row.hangs !== null)) apart.add(row.thread);
        else if (!stays) led.set(row.thread, [...led.get(row.thread) ?? [], to!.id]);
      } else fresh.push(id);
      const on = to && this.#mail(to.id)!.thread;
      if (on) threads.add(on);
    }
    this.#open.clear(); this.#called.clear();
    if (!threads.size && !fresh.length) return [];

    const light = 'id, name, plain, thread, message_id, at, remote_place, body_mark, hangs, first';
    /** Only a thread that has one first mail, and had one before, hangs together by itself. */
    const wholeOf = (thread: string): Whole | null => {
      if (apart.has(thread)) return null;
      const roots = this.#here(`SELECT ${light} FROM messages INDEXED BY messages_roots WHERE thread = ? AND hangs IS NULL LIMIT 2`).all(thread) as Light[], on = led.get(thread) ?? [];
      if (roots.length + on.length !== 1) return null;
      const oldest = this.#here(`SELECT ${light} FROM messages WHERE thread = ? ORDER BY at, name LIMIT 1`).get(thread) as Light;
      return { whole: thread, root: roots[0], oldest, on: on[0] ?? null, size: (this.#here("SELECT n FROM sums WHERE thread = ? AND what = '.mails'").get(thread) as { n: number }).n };
    };
    // One thread can lead to another one that is called the same, so it is looked at until all of them are here.
    let groups: Together[], rows: Light[];
    for (;;) {
      const all = [...threads].map((thread) => wholeOf(thread) ?? thread);
      rows = all.flatMap((one) => (typeof one === 'string' ? this.#here(`SELECT ${light} FROM messages WHERE thread = ?`).all(one) as Light[] : [])).concat(fresh.map((id) => this.#here(`SELECT ${light} FROM messages WHERE id = ?`).get(id) as Light));
      groups = this.#groups(rows, all.filter((one) => typeof one !== 'string'));
      const more = groups.flatMap((one) => one.able).filter((id) => !threads.has(id) && this.hasThread(id));
      if (!more.length) break;
      for (const id of more) threads.add(id);
    }

    // Who has a pin comes first. Among the others the longest talk has the first choice, then the oldest.
    const taken = new Set<string>(), target = new Map<Light | Whole, string>(), moves = new Map<string, string>();
    const give = (group: Together, id: string) => { taken.add(id); for (const one of [...group.rows, ...group.wholes]) target.set(one, id); };
    const away = (from: string, to: string) => { if (from !== to && !moves.has(from)) moves.set(from, to); };
    groups.sort((a, b) => Number(b.pins.length > 0) - Number(a.pins.length > 0) || b.size - a.size || older(a.root, b.root));
    // A mail that was missing between two threads makes them one, for all the mails that are pinned to either.
    const one = (id: string): string => { const to = moves.get(id); return to === undefined ? id : one(to); }, rest = new Map(groups.map((group) => [group, group.pins.filter((id) => !this.#waitedFor(group.root, id))]));
    for (const pins of rest.values()) { const ids = [...new Set(pins.map(one))].sort(); for (const id of ids.slice(1)) away(id, ids[0]!); }
    // Each leads straight to its end: the name in between can go to others below.
    for (const from of moves.keys()) moves.set(from, one(from));
    for (const group of groups) {
      const { pins, able, root } = group, [pinned] = rest.get(group)!;
      if (pinned !== undefined) { give(group, one(pinned)); continue; }
      const names = new Set(group.rows.map((row) => row.name)), here = (name: string) => names.has(name) || group.wholes.some(({ whole }) => (this.#here('SELECT thread FROM messages WHERE name = ?').get(name) as { thread: string } | undefined)?.thread === whole);
      const free = (id: string) => !taken.has(id) && (pins.includes(id) || (this.#there('SELECT message FROM pins WHERE thread = ?').pluck().all(id) as string[]).every((name) => here(name) || moves.has(id)));
      const id = able.find((name) => !pins.includes(name) && free(name)) ?? threadName(this.mailbox, root.name);
      give(group, id);
      for (const pin of pins) away(pin, id);
    }
    // What people did with a thread goes with its pins, and otherwise with its oldest mail.
    for (const thread of threads) if (!taken.has(thread) && !moves.has(thread)) { const [first] = [...target].flatMap(([it, to]) => ((isWhole(it) ? it.whole : it.thread) === thread ? [{ to, row: isWhole(it) ? it.oldest : it }] : [])).sort((a, b) => older(a.row, b.row)); if (first) away(thread, first.to); }
    // Two threads can change their names with each other, so all of them step aside first.
    const aside = [...moves].some(([, to]) => moves.has(to));
    /** Where this one ends: the thread it goes to can have gone to another one in the same step. */
    const end = (to: string): string => { let id = to; while (!taken.has(id) && moves.has(id)) id = moves.get(id)!; return id; };
    if (aside) for (const from of moves.keys()) moveThread(this.workspace, from, `${from}!`);
    for (const [from, to] of moves) moveThread(this.workspace, aside ? `${from}!` : from, end(to));
    for (const [from, to] of moves) if (!taken.has(from)) this.#joins(from, end(to));
    for (const id of taken) this.#here(`INSERT OR IGNORE INTO threads (id, version, row) VALUES (?, 0, '')`).run(id);
    // Threads that go as one come first: what lies under their name now is theirs.
    const go = [...target].flatMap(([it, to]) => (isWhole(it) && it.whole !== to ? [{ from: it.whole, to }] : [])), step = go.some(({ to }) => go.some(({ from }) => from === to)), put = (from: string, to: string) => { this.#here('UPDATE messages SET thread = ? WHERE thread = ?').run(to, from); };
    if (step) for (const { from } of go) put(from, `${from}!`);
    for (const { from, to } of go) { put(step ? `${from}!` : from, to); this.#here('DELETE FROM sums WHERE thread = ?').run(`${from}!`); changed.add(from).add(to); }
    for (const [row, id] of target) if (!isWhole(row) && row.thread !== id) { this.#here('UPDATE messages SET thread = ? WHERE id = ?').run(id, row.id); changed.add(id); if (row.thread) changed.add(row.thread); }
    return [...changed];
  }
  /** The mails that hang together, each group with the names its thread can have, the best first. */
  #groups(rows: Light[], wholes: Whole[]): Together[] {
    type Part = Light | Whole;
    const byId = new Map<number, Part>(rows.map((row) => [row.id, row])), byThread = new Map<string, Part>(wholes.map((one) => [one.whole, one])), lead = new Map<Part, Part>(), top = (part: Part): Part => { let one = part; while (lead.has(one)) one = lead.get(one)!; if (one !== part) lead.set(part, one); return one; };
    /** What a mail with this number is in. */
    const partOf = (id: number | null): Part | undefined => (id === null ? undefined : byId.get(id) ?? byThread.get((this.#here('SELECT thread FROM messages WHERE id = ?').get(id) as { thread: string } | undefined)?.thread ?? ''));
    for (const part of [...rows, ...wholes]) { const on = partOf(isWhole(part) ? part.on : part.hangs), [a, b] = [top(part), on ? top(on) : top(part)]; if (a !== b) lead.set(a, b); }
    const pins = this.#pinned(rows);
    return [...Map.groupBy([...rows, ...wholes], top).values()].map((some) => {
      const mails = some.filter((one): one is Light => !isWhole(one)), whole = some.filter(isWhole);
      const root = mails.find((row) => row.hangs === null || !partOf(row.hangs)) ?? whole.find((it) => it.root)?.root ?? [...mails, ...whole.map((it) => it.oldest)].sort(older)[0]!, own = threadName(this.mailbox, root.message_id ?? root.name);
      const able = root.remote_place === 'spam' ? (root.thread ? [root.thread] : []) : root.first !== null && !this.#namesOneHere(root) ? [threadName(this.mailbox, root.first), own] : [own];
      const held = whole.filter((it) => this.#there('SELECT 1 FROM pins WHERE thread = ? LIMIT 1').get(it.whole)).map((it) => it.whole);
      return { rows: mails, wholes: whole, size: mails.length + whole.reduce((sum, it) => sum + it.size, 0), root, able, pins: [...new Set([...mails.flatMap((row) => pins.get(row.name) ?? []), ...held])].sort() };
    });
  }
  /** One of the mails that it names is here. When it does not hang on that one, it did not go with it. */
  #namesOneHere(row: Light): boolean { return this.#here("SELECT 1 FROM names n JOIN messages m ON m.message_id = n.id WHERE n.message = ? AND m.id <> n.message AND m.remote_place <> 'spam' LIMIT 1").get(row.id) !== undefined; }
  /** This thread is called after a mail that this one was waiting for. That mail is here now, for the first time, and they do not go together. When it is pinned to the thread too, the two were in it before. */
  #waitedFor(root: Light, thread: string): boolean {
    return root.hangs === null && root.first !== null && threadName(this.mailbox, root.first) === thread && (this.#here("SELECT name FROM messages WHERE message_id = ? AND remote_place <> 'spam' AND keyed = 0 AND id <> ?").pluck().all(root.first, root.id) as string[]).some((name, _, all) => all.length > 0 && !this.#there('SELECT 1 FROM pins WHERE message = ? AND thread = ?').get(name, thread));
  }
  /** The threads that these mails are pinned to. Of several mails with the same headers only the text says which pin is whose. */
  #pinned(rows: Light[]): Map<string, string> {
    const found = new Map((this.#there('SELECT p.message, p.thread FROM json_each(?) j JOIN pins p ON p.message = j.value').all(JSON.stringify(rows.map((row) => row.name))) as Pick<Pin, 'message' | 'thread'>[]).map((pin) => [pin.message, pin.thread]));
    for (const row of rows) if (row.body_mark === null && found.has(row.name) && this.#pins(row.plain).some((pin) => pin.thread !== found.get(row.name))) found.delete(row.name);
    return found;
  }
  readonly #joined = new Map<string, string>();
  #join(from: string, to: string): void {
    this.#here(`INSERT OR IGNORE INTO threads (id, version, row) VALUES (?, 0, '')`).run(to);
    this.#here('UPDATE messages SET thread = ? WHERE thread = ?').run(to, from);
    this.#here('UPDATE thread_keys SET thread = ? WHERE thread = ?').run(to, from);
    moveThread(this.workspace, from, to);
    this.#joins(from, to);
  }
  /** This thread is a part of that one from now on. A page that still names it is led there. */
  #joins(from: string, to: string): void {
    this.#joined.set(from, to);
    this.#there('UPDATE joined_threads SET now = ? WHERE now = ?').run(to, from);
    this.#there('INSERT INTO joined_threads VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET now = excluded.now').run(from, to, this.mailbox);
  }
  #standing(thread: string): string { let id = thread; while (this.#joined.has(id) && !this.hasThread(id)) id = this.#joined.get(id)!; return id; }
  /** Takes a mail away. Gives back the threads that changed. */
  #remove(row: Row): string[] {
    this.#unmeet(row.id);
    this.#here('DELETE FROM words WHERE rowid = ?').run(row.id);
    this.#here('DELETE FROM messages WHERE id = ?').run(row.id);
    const copies = this.#here('SELECT * FROM messages WHERE plain = ? ORDER BY id DESC').all(row.plain) as Row[];
    /** What hung on it looks for another one. */
    const left = () => { for (const id of this.#here('SELECT id FROM messages WHERE hangs = ?').pluck().all(row.id) as number[]) this.#open.add(id); return [row.thread]; };
    if (copies.length === 0) return left();
    // One of several true copies is gone. Mostly it was moved in another program, and the one that has just come is the same mail. So it takes the name, with all that rests on it.
    const rests = this.#rests(row.name), inSent = (one: Row) => (one.remote_place === 'sent') === (row.remote_place === 'sent');
    // While nobody has read the text of either, their heads and their size must say that they are the same.
    const same = (one: Row) => one.body_mark === row.body_mark && (one.body_mark !== null || (one.size === row.size && one.head === row.head));
    const heir = copies.filter((one) => same(one) && !this.#rests(one.name)
      // The copy in Sent of a mail that was elsewhere is a mail of its own, as when we write to ourselves.
      && (one.remote_place !== 'sent' || row.remote_place === 'sent')
      // Without anything that rests on the name this only keeps the numbers low.
      && (rests || one.name.length > row.name.length || (one.name.length === row.name.length && one.name > row.name))
      && (one.thread === row.thread || (!row.keyed && !one.keyed && !this.#here('SELECT 1 FROM messages WHERE thread = ? AND id <> ?').get(one.thread, one.id) && !this.#anything(one.thread))))
      .sort((a, b) => Number(inSent(b)) - Number(inSent(a)))[0];
    if (!heir) return left();
    // It is that mail from now on, also for what was done to it before.
    this.#here('UPDATE messages SET name = ?, came = min(came, ?) WHERE id = ?').run(row.name, row.came, heir.id);
    this.#there('DELETE FROM pins WHERE message = ?').run(heir.name);
    this.#lies(row.name, heir.remote_place);
    // It stands where the other one stood, also in its thread.
    if (!row.keyed) {
      if (heir.thread !== row.thread || heir.hangs === row.id) this.#here('UPDATE messages SET thread = ?, hangs = ?, near = ? WHERE id = ?').run(row.thread, row.hangs === heir.id ? null : row.hangs, row.hangs === heir.id ? null : row.near, heir.id);
      this.#here('UPDATE messages SET hangs = ? WHERE hangs = ?').run(heir.id, row.id);
    }
    return [row.thread, heir.thread];
  }

  #refresh(asked: string[], arrived: Iterable<string> = []): Changed {
    const changed: Changed = { threads: [], gone: [], arrived: [] }, moved = this.#hang();
    if (moved.length) asked = [...asked, ...moved];
    const own = this.#ownAddresses(), waiting = this.#waiting(), unsaid = Map.groupBy(waiting.size ? this.#here('SELECT m.* FROM json_each(?) j JOIN messages m ON m.name = j.value WHERE m.pinned = 0').all(JSON.stringify([...waiting.keys()])) as Row[] : [], (row) => row.thread);
    for (const thread of new Set([...asked, ...asked.map((id) => this.#standing(id)), ...this.#joined.keys()])) {
      if (!this.hasThread(thread)) { if (asked.includes(thread)) changed.gone.push(thread); continue; }
      if (!this.#here('SELECT 1 FROM messages WHERE thread = ? LIMIT 1').get(thread)) {
        this.#here('DELETE FROM lists WHERE thread = ?').run(thread);
        this.#here('DELETE FROM thread_keys WHERE thread = ?').run(thread);
        this.#here('DELETE FROM sums WHERE thread = ?').run(thread);
        this.#here('DELETE FROM threads WHERE id = ?').run(thread);
        changed.gone.push(thread);
        continue;
      }
      const row = this.#build(thread, own, waiting, unsaid.get(thread) ?? []);
      this.#here('UPDATE threads SET version = ?, row = ? WHERE id = ?').run(row.version, JSON.stringify(row), thread);
      changed.threads.push(thread);
    }
    changed.arrived = [...new Set([...arrived].map((thread) => this.#standing(thread)))].filter((thread) => changed.threads.includes(thread));
    return changed;
  }

  /** Mail with a wish the provider has not heard, or with an action that can still be undone. For a mail that is on its way to another place it says where the provider still has it. */
  #waiting(): Map<string, Place | null> {
    const waiting = new Map((this.#there('SELECT m.message FROM actions a JOIN action_messages m ON m.action = a.id WHERE a.undo_until > ? AND a.undone_at IS NULL AND m.mailbox = ?').pluck().all(this.#now(), this.mailbox) as string[]).map((name): [string, Place | null] => [name, null]));
    // The oldest wish comes last here: until it is told, the mail lies where it was before.
    const wishes = this.#there(`SELECT w.message, w.change ->> 'place' AS place, m.before ->> 'place' AS was FROM wishes w LEFT JOIN action_messages m ON m.action = w.action AND m.message = w.message WHERE w.mailbox = ? ORDER BY w.id DESC`).all(this.mailbox) as { message: string; place: Place | null; was: Place | null }[];
    for (const { message, place, was } of wishes) waiting.set(message, place === null ? waiting.get(message) ?? null : was);
    return waiting;
  }
  /** Whether anything in the workspace file is about this thread. Most threads have nothing there, and one question shows that. */
  #anything(thread: string): boolean {
    return this.#there(`SELECT 1 FROM snoozes WHERE thread = @thread UNION ALL SELECT 1 FROM groups WHERE thread = @thread UNION ALL SELECT 1 FROM owners WHERE thread = @thread
      UNION ALL SELECT 1 FROM drafts WHERE thread = @thread UNION ALL SELECT 1 FROM outgoing WHERE thread = @thread UNION ALL SELECT 1 FROM links WHERE thread = @thread
      UNION ALL SELECT 1 FROM notes WHERE thread = @thread UNION ALL SELECT 1 FROM reminders WHERE thread = @thread LIMIT 1`).get({ thread }) !== undefined;
  }
  /** The row of a thread. It is made out of what its mails add up to and of a few of them, so that a mail that comes costs the same in a thread of two and in one of two thousand. */
  #build(thread: string, own: Set<string>, waiting: Map<string, Place | null>, unsaid: Row[]): StoredRow {
    const ours = this.#anything(thread) ? this.#ours(thread) : NOTHING;
    this.#pin(thread, ours !== NOTHING ? this.#here('SELECT * FROM messages INDEXED BY messages_unpinned WHERE thread = ? AND pinned = 0').all(thread) as Row[] : unsaid, waiting);
    const { snoozes, chosen, owner, drafts, sending, scheduled, links, notes, waits, asks } = ours;

    const first = this.#here('SELECT * FROM messages WHERE thread = ? ORDER BY at, name LIMIT 1').get(thread) as Row, last = this.#here('SELECT * FROM messages WHERE thread = ? ORDER BY at DESC, name DESC LIMIT 1').get(thread) as Row;
    let at = last.at, snoozedUntil: number | null = null;
    // Where a mail stands for a person: asleep, or where the provider has it.
    const stands = (id: number, place: Place) => { this.#here('UPDATE messages SET place = ? WHERE id = ?').run(place, id); };
    for (const { id, name, remote_place } of this.#here('SELECT * FROM messages INDEXED BY messages_aside WHERE thread = ? AND place <> remote_place').all(thread) as Row[]) if (snoozes.get(name)?.back_at !== null) stands(id, remote_place);
    for (const [name, { until, back_at }] of snoozes) {
      const mail = this.#here('SELECT * FROM messages WHERE name = ?').get(name) as Row | undefined;
      if (mail?.thread !== thread) continue;
      if (back_at !== null) { at = Math.max(at, back_at); continue; }
      if (mail.place !== 'snoozed') stands(mail.id, 'snoozed');
      snoozedUntil = Math.min(snoozedUntil ?? Infinity, until);
    }

    const sums = new Map((this.#here('SELECT what, n, unread FROM sums WHERE thread = ? AND n > 0').all(thread) as { what: string; n: number; unread: number }[]).map((one) => [one.what, one])), under = (kind: string) => [...sums.keys()].flatMap((what) => (what.startsWith(kind) ? [what.slice(kind.length)] : []));
    const lists = new Map([...sums.values()].flatMap(({ what, unread }): [string, number][] => (what.startsWith('.') ? [] : [[what, Number(unread > 0)]]))), stand = (list: string, unread: number) => lists.set(list, Math.max(lists.get(list) ?? 0, unread));
    const people = this.#people(thread, own, under('.from:'), !sums.has('.theirs')), places = PLACES.filter((place) => sums.has(place)), labels = under('.label:');
    for (const draft of drafts) stand(`drafts:${draft.person}`, 0);
    if (scheduled) stand('scheduled', 0);
    // What came back for one person alone lies over the inbox in a list of their own (`listPage`), at the top of what needs them.
    const back = new Map(Object.entries(waits).flatMap(([person, one]): [string, number][] => (isBack(one, places) ? [[`back:${person}`, Math.max(at, one.back)]] : [])));
    if (isHere(places)) for (const [person, one] of Object.entries(asks)) back.set(`back:${person}`, Math.max(back.get(`back:${person}`) ?? at, one.at));
    for (const list of back.keys()) stand(list, Number(sums.get('.mails')!.unread > 0));
    for (const [person, one] of Object.entries(waits)) if (one.back === null) stand(`waits:${person}`, 0);
    const guess = JSON.parse((this.#here('SELECT guess FROM threads WHERE id = ?').get(thread) as { guess: string | null }).guess ?? 'null') as Guess | null;
    const { group, why, due } = chosen ?? guess ?? { group: 'rest' as const, why: null, due: null };

    const before = new Map((this.#here('SELECT list, grp, at, unread FROM lists WHERE thread = ?').all(thread) as { list: string; grp: string; at: number; unread: number }[]).map((one) => [one.list, one]));
    for (const [list, unread] of lists) {
      const old = before.get(list), top = back.get(list), grp = top === undefined ? group : 'needs', when = top ?? at;
      before.delete(list);
      if (!old) this.#here('INSERT INTO lists (list, thread, grp, at, unread) VALUES (?, ?, ?, ?, ?)').run(list, thread, grp, when, unread);
      else if (old.grp !== grp || old.unread !== unread || old.at !== when) this.#here('UPDATE lists SET grp = ?, at = ?, unread = ? WHERE thread = ? AND list = ?').run(grp, when, unread, thread, list);
    }
    for (const list of before.keys()) this.#here('DELETE FROM lists WHERE thread = ? AND list = ?').run(thread, list);

    const mails = sums.get('.mails')!;
    return {
      id: thread, mailbox: this.mailbox, subject: (JSON.parse(first.head) as Head).subject, snippet: (JSON.parse(last.head) as Head).snippet, at, people, count: mails.n,
      unread: mails.unread > 0, starred: sums.has('starred'), files: sums.get('.files')?.n ?? 0, places, labels,
      group, why, due, snoozedUntil, owner, drafts, sending, links, notes, ...(Object.keys(waits).length ? { waits } : {}), ...(Object.keys(asks).length ? { asks } : {}), version: this.#nextVersion(thread),
    };
  }
  /** Who is in a thread, the latest writer last. Only we have written: then it says who that went to, from the newest mails. */
  #people(thread: string, own: Set<string>, writers: string[], alone: boolean): StoredRow['people'] {
    const people = new Map<string, Address & { me: boolean }>(), there = (one: Address) => { const email = low(one.email); people.delete(email); people.set(email, { ...one, me: own.has(email) }); };
    const wrote = writers.map((email) => this.#here("SELECT at, name, head FROM messages WHERE thread = ? AND lower(head ->> '$.from.email') = ? ORDER BY at DESC, name DESC LIMIT 1").get(thread, email) as Pick<Row, 'at' | 'name' | 'head'>);
    const went = alone ? this.#here(`SELECT at, name, head FROM messages WHERE thread = ? ORDER BY at DESC, name DESC LIMIT ${WENT}`).all(thread) as typeof wrote : [];
    for (const { head: text } of [...new Map([...wrote, ...went].map((row) => [row.name, row])).values()].sort(older)) {
      const head = JSON.parse(text) as Head;
      there(head.from);
      if (alone) (head.to.length ? head.to : head.cc).filter((one) => !own.has(low(one.email))).slice(0, 20).forEach(there);
    }
    return [...people.values()];
  }
  #ours(thread: string): Ours {
    const each = (sql: string): ForEach => Object.fromEntries((this.#there(sql).all({ thread }) as { person: string; n: number }[]).map((one) => [one.person, one.n]));
    return {
      snoozes: new Map((this.#there('SELECT message, until, back_at FROM snoozes WHERE thread = ?').all(thread) as { message: string; until: number; back_at: number | null }[]).map((one) => [one.message, one])),
      chosen: this.#there('SELECT grp AS "group", why, due FROM groups WHERE thread = ? AND ended_at IS NULL').get(thread) as Guess | undefined,
      owner: (this.#there('SELECT p.person FROM owners o JOIN people p ON p.id = o.person WHERE o.thread = ?').get(thread) as { person: string } | undefined)?.person ?? null,
      drafts: this.#there('SELECT id, person FROM drafts WHERE thread = ? AND sent_at IS NULL ORDER BY saved_at DESC').all(thread) as { id: string; person: string }[],
      sending: (this.#there("SELECT state FROM outgoing WHERE thread = ? AND closed_at IS NULL AND state <> 'accepted' ORDER BY made_at DESC LIMIT 1").get(thread) as { state: SendState } | undefined)?.state ?? null,
      scheduled: this.#there("SELECT 1 FROM outgoing WHERE thread = ? AND closed_at IS NULL AND state = 'scheduled' LIMIT 1").get(thread) !== undefined,
      // What others made counts for somebody only when Deft has shown it to them.
      links: each("SELECT person, count(*) AS n FROM (SELECT person FROM links WHERE thread = @thread AND state = 'made' UNION ALL SELECT s.person FROM links l JOIN link_seen s ON s.link = l.id AND s.may = 1 AND s.person <> l.person WHERE l.thread = @thread AND l.state = 'made') GROUP BY person"),
      notes: each("SELECT iif(own = 1, person, '') AS person, count(*) AS n FROM notes WHERE thread = @thread GROUP BY 1"),
      waits: Object.fromEntries((this.#there('SELECT person, since, until, back_at AS back, automatic FROM reminders WHERE thread = ? AND since IS NOT NULL').all(thread) as (Omit<Waiting, 'automatic'> & { person: string; automatic: number })[]).map(({ person, automatic, ...one }) => [person, { ...one, automatic: automatic === 1 }])),
      // Of several questions in one thread the last one stands.
      asks: Object.fromEntries((this.#there('SELECT person, asked_to_send AS asked FROM drafts WHERE thread = ? AND sent_at IS NULL AND asked_to_send IS NOT NULL ORDER BY asked_to_send ->> \'at\'').all(thread) as { person: string; asked: string }[]).map(({ person, asked }) => [person, JSON.parse(asked) as Asked])),
    };
  }
  #lies(name: string, place: Place): void { this.#there('UPDATE pins SET sent = ? WHERE message = ?').run(Number(place === 'sent'), name); }
  /** While a mailbox fills, a mail can have the name for a while that belongs to another one. So a pin learns only from a mail that is surely its own, and what it says about Sent stays. */
  #pin(thread: string, rows: Row[], waiting: Map<string, Place | null>): void {
    for (const row of rows) {
      this.#there('INSERT INTO pins (mailbox, message, thread, body, sent) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET thread = excluded.thread, body = coalesce(excluded.body, body) WHERE body IS NULL OR (thread <> excluded.thread AND body = excluded.body)')
        .run(this.mailbox, row.name, thread, row.body_mark, Number((waiting.get(row.name) ?? row.remote_place) === 'sent'));
      this.#here('UPDATE messages SET pinned = 1 WHERE id = ?').run(row.id);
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
    // The answers that are kept for a press name it too.
    workspace.prepare('UPDATE actions SET answer = replace(answer, ?, ?) WHERE id IN (SELECT action FROM action_messages WHERE thread = ?)').run(JSON.stringify(from), JSON.stringify(to), from);
    for (const table of ['pins', 'snoozes', 'notes', 'links', 'drafts', 'outgoing', 'action_messages', 'agent_log']) workspace.prepare(`UPDATE ${table} SET thread = ? WHERE thread = ?`).run(to, from);
    // Of two that one person has now, the later mail counts.
    workspace.prepare('DELETE FROM reminders WHERE since IS NOT NULL AND thread IN (@from, @to) AND EXISTS (SELECT 1 FROM reminders r WHERE r.since IS NOT NULL AND r.thread IN (@from, @to) AND r.person = reminders.person AND (r.since, r.id) > (reminders.since, reminders.id))').run({ from, to });
    workspace.prepare('UPDATE reminders SET thread = ? WHERE thread = ?').run(to, from);
    for (const table of ['groups', 'owners']) {
      workspace.prepare(`UPDATE OR IGNORE ${table} SET thread = ? WHERE thread = ?`).run(to, from);
      workspace.prepare(`DELETE FROM ${table} WHERE thread = ?`).run(from);
    }
  })();
}
