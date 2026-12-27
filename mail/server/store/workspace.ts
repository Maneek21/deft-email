/**
 * The workspace file: everything that cannot be fetched again. It is the only file that is backed up.
 * Rows that belong to mail name it by its stable name (names.ts), never by a row number, so a mailbox file can be thrown away and filled again.
 * A part of the server that needs a table of its own brings it along (`migrations` in its index.ts) and does not change this file.
 */
import type { Migration } from './file.ts';

export const workspaceSteps: Migration[] = [`
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID, STRICT;

-- Everyone we know of in the workspaces of the one Deft. A colleague who was never here is 'known'.
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  deft TEXT NOT NULL, workspace TEXT NOT NULL, person TEXT NOT NULL,
  name TEXT NOT NULL, email TEXT NOT NULL, picture TEXT, role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'guest')),
  workspace_name TEXT NOT NULL,
  -- 'in': signed in and let in. 'signed-out': must sign in at Deft again. 'refused': Deft does not let this person in.
  standing TEXT NOT NULL DEFAULT 'known' CHECK (standing IN ('known', 'in', 'signed-out', 'refused')),
  -- When Deft last said yes. Null: ask before anything else.
  checked_at INTEGER, profile_at INTEGER,
  -- When they last stood in Deft's list of members. Null: no longer there.
  listed_at INTEGER,
  settings TEXT NOT NULL DEFAULT '{}',
  UNIQUE (deft, workspace, person)
) STRICT;

CREATE TABLE grants (
  person TEXT NOT NULL REFERENCES people ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('basic', 'files', 'events')),
  id TEXT NOT NULL, sealed BLOB NOT NULL,
  -- 'refreshing' is written down before a refresh token is used: it works once, so after a crash in between the person must sign in again.
  state TEXT NOT NULL CHECK (state IN ('good', 'refreshing')),
  PRIMARY KEY (person, kind)
) STRICT;

-- Only the hash of the secret. Nobody can sign in with what is in this file.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE,
  made_at INTEGER NOT NULL, seen_at INTEGER NOT NULL, until INTEGER NOT NULL,
  -- Deft refused the person. The row stays so that a page that comes back later learns why.
  refused INTEGER NOT NULL DEFAULT 0 CHECK (refused IN (0, 1))
) STRICT;
CREATE INDEX sessions_of ON sessions (person);

-- A sign-in that is under way, at Deft or at a mail provider: used once, only by the browser that began it.
CREATE TABLE begun (
  state TEXT PRIMARY KEY, purpose TEXT NOT NULL, browser TEXT NOT NULL, person TEXT REFERENCES people ON DELETE CASCADE, sealed BLOB NOT NULL, until INTEGER NOT NULL
) STRICT;

CREATE TABLE mailboxes (
  id TEXT PRIMARY KEY, workspace TEXT NOT NULL,
  -- Who connected it. The server works for this person when it syncs and sends.
  person TEXT NOT NULL REFERENCES people,
  kind TEXT NOT NULL CHECK (kind IN ('imap', 'gmail', 'graph', 'fake')), name TEXT NOT NULL, email TEXT NOT NULL,
  send_as TEXT NOT NULL DEFAULT '[]', signature TEXT NOT NULL DEFAULT '', shared INTEGER NOT NULL DEFAULT 0 CHECK (shared IN (0, 1)),
  can TEXT NOT NULL DEFAULT '{"labels":false,"searchAll":false}', health TEXT NOT NULL,
  sign_in BLOB NOT NULL, file_key BLOB NOT NULL, made_at INTEGER NOT NULL
) STRICT;
CREATE INDEX mailboxes_of ON mailboxes (person);
CREATE TABLE access (
  mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE,
  may TEXT NOT NULL CHECK (may IN ('read', 'reply', 'manage')), PRIMARY KEY (mailbox, person)
) WITHOUT ROWID, STRICT;
CREATE INDEX access_of ON access (person);

-- The names our rows rest on. When a mailbox file is filled again, these messages go back to the same thread.
CREATE TABLE pins (
  mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, message TEXT NOT NULL, thread TEXT NOT NULL, body TEXT, PRIMARY KEY (message)
) WITHOUT ROWID, STRICT;
CREATE INDEX pins_of ON pins (thread);

CREATE TABLE agents (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, name TEXT NOT NULL,
  key TEXT NOT NULL UNIQUE, may TEXT NOT NULL, made_at INTEGER NOT NULL, used_at INTEGER, ended_at INTEGER
) STRICT;
CREATE TABLE agent_mailboxes (
  agent TEXT NOT NULL REFERENCES agents ON DELETE CASCADE, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, PRIMARY KEY (agent, mailbox)
) WITHOUT ROWID, STRICT;
CREATE TABLE agent_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL REFERENCES agents ON DELETE CASCADE, what TEXT NOT NULL, mailbox TEXT REFERENCES mailboxes ON DELETE CASCADE, thread TEXT, at INTEGER NOT NULL
) STRICT;
CREATE INDEX agent_log_of ON agent_log (agent, id);

CREATE TABLE drafts (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE,
  -- The page makes the key: the same one twice makes one draft.
  key TEXT NOT NULL, thread TEXT, answers TEXT,
  -- Everything a person writes, as DraftBody in shared/types.ts, without the thread, the message and the mailbox above.
  body TEXT NOT NULL, revision INTEGER NOT NULL, saved_at INTEGER NOT NULL, started_at INTEGER NOT NULL,
  agent TEXT REFERENCES agents ON DELETE SET NULL, written_by TEXT, edited INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1)),
  may_have_gone TEXT, asked_to_send TEXT,
  -- Where the provider keeps its copy.
  remote TEXT,
  -- When the person pressed Send. From then on the outgoing row speaks for it and it is shown nowhere. Null again when that mail was taken back or refused.
  sent_at INTEGER,
  UNIQUE (person, key)
) STRICT;
CREATE INDEX drafts_in ON drafts (thread);
CREATE INDEX drafts_of ON drafts (mailbox);
CREATE TABLE draft_files (
  id TEXT PRIMARY KEY, draft TEXT NOT NULL REFERENCES drafts ON DELETE CASCADE,
  name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, inline INTEGER NOT NULL DEFAULT 0 CHECK (inline IN (0, 1)), data BLOB NOT NULL
) STRICT;
CREATE INDEX draft_files_of ON draft_files (draft);

CREATE TABLE outgoing (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE,
  -- The same key twice sends once. A row is never deleted before its key is old, also when the person takes the mail back.
  key TEXT NOT NULL, draft TEXT NOT NULL, revision INTEGER NOT NULL, thread TEXT, answers TEXT,
  -- Set when this is a new try for the people an earlier one was refused for.
  again_of TEXT REFERENCES outgoing ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mail', 'invite-answer', 'unsubscribe')),
  state TEXT NOT NULL CHECK (state IN ('held', 'scheduled', 'queued', 'sending', 'accepted', 'partly', 'refused', 'unsure', 'on-hold')),
  hold TEXT CHECK (hold IN ('restored', 'late', 'newer-mail')), subject TEXT NOT NULL,
  goes_at INTEGER NOT NULL, made_at INTEGER NOT NULL, started_at INTEGER, settled_at INTEGER,
  -- The person took it back or said what is true. It can do nothing any more.
  closed_at INTEGER,
  message_id TEXT NOT NULL, sender TEXT NOT NULL,
  -- The mail as it goes over the line and as it is filed, frozen when the person pressed Send.
  wire BLOB, filed BLOB,
  copy TEXT NOT NULL DEFAULT 'waiting' CHECK (copy IN ('waiting', 'filed', 'failed')), copy_ref TEXT,
  tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER, text TEXT, fix TEXT,
  UNIQUE (person, key), CHECK ((state = 'on-hold') = (hold IS NOT NULL))
) STRICT;
CREATE INDEX outgoing_by_time ON outgoing (state, goes_at) WHERE closed_at IS NULL;
CREATE INDEX outgoing_in ON outgoing (thread);
CREATE INDEX outgoing_of ON outgoing (mailbox);
-- What can still go out, by itself or by one word of the person: at most one for each draft.
CREATE UNIQUE INDEX outgoing_one_live ON outgoing (draft) WHERE closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'sending', 'on-hold');
CREATE TRIGGER outgoing_not_over_unsure BEFORE INSERT ON outgoing
  WHEN NEW.again_of IS NULL AND EXISTS (SELECT 1 FROM outgoing WHERE draft = NEW.draft AND state = 'unsure' AND closed_at IS NULL)
  BEGIN SELECT RAISE(ABORT, 'this draft may have gone out: the person must settle that first'); END;
-- What was answered is never sent again, what was closed stays closed, and what came out of a backup is never let go.
CREATE TRIGGER outgoing_never_again BEFORE UPDATE OF state, hold, closed_at ON outgoing
  WHEN (NEW.state IN ('held', 'scheduled', 'queued', 'sending') AND (OLD.hold = 'restored' OR OLD.closed_at IS NOT NULL))
    OR (NEW.state IN ('held', 'scheduled', 'queued', 'sending', 'on-hold') AND OLD.state IN ('accepted', 'partly', 'refused', 'unsure'))
    OR (NEW.state = 'on-hold' AND OLD.hold = 'restored' AND NEW.hold IS NOT 'restored')
    OR (OLD.closed_at IS NOT NULL AND NEW.closed_at IS NULL)
  BEGIN SELECT RAISE(ABORT, 'this mail can not be sent any more'); END;
CREATE TABLE outgoing_people (
  outgoing TEXT NOT NULL REFERENCES outgoing ON DELETE CASCADE, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', field TEXT NOT NULL CHECK (field IN ('to', 'cc', 'bcc')),
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'accepted', 'refused', 'unsure')), text TEXT, PRIMARY KEY (outgoing, email)
) WITHOUT ROWID, STRICT;

-- One thing a person did. The page makes the id: the same one twice does nothing twice.
CREATE TABLE actions (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, agent TEXT REFERENCES agents ON DELETE SET NULL,
  what TEXT NOT NULL, answer TEXT NOT NULL, at INTEGER NOT NULL, undo_until INTEGER, undone_at INTEGER
) STRICT;
CREATE TABLE action_messages (
  action TEXT NOT NULL REFERENCES actions ON DELETE CASCADE, message TEXT NOT NULL, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, thread TEXT NOT NULL,
  -- How the message stood before: what undo puts back.
  before TEXT NOT NULL, PRIMARY KEY (action, message)
) WITHOUT ROWID, STRICT;
-- What the provider has not been told yet. It outlives a mailbox file that is thrown away.
CREATE TABLE wishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, message TEXT NOT NULL,
  change TEXT NOT NULL, action TEXT, at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL
) STRICT;
CREATE INDEX wishes_of ON wishes (mailbox, message);

CREATE TABLE snoozes (
  message TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, thread TEXT NOT NULL,
  person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, until INTEGER NOT NULL,
  -- When it came back to the inbox. The thread then stands at that time in the list.
  back_at INTEGER
) STRICT;
CREATE INDEX snoozes_in ON snoozes (thread);
CREATE INDEX snoozes_by_time ON snoozes (until) WHERE back_at IS NULL;
CREATE TABLE groups (
  thread TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, grp TEXT NOT NULL CHECK (grp IN ('needs', 'waiting', 'rest')),
  why TEXT, due INTEGER, person TEXT REFERENCES people ON DELETE SET NULL, at INTEGER NOT NULL
) STRICT;
CREATE TABLE owners (
  thread TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, at INTEGER NOT NULL
) STRICT;
CREATE TABLE notes (
  id TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, thread TEXT NOT NULL, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE,
  key TEXT NOT NULL, text TEXT NOT NULL, mentions TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL, UNIQUE (person, key)
) STRICT;
CREATE INDEX notes_in ON notes (thread);
CREATE TABLE links (
  id TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, thread TEXT NOT NULL, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE,
  key TEXT NOT NULL,
  -- 'asked' is written down before Deft is asked: an answer that was lost is asked for again with the same key.
  state TEXT NOT NULL DEFAULT 'asked' CHECK (state IN ('asked', 'made')),
  kind TEXT NOT NULL CHECK (kind IN ('task', 'page', 'file', 'event')), ref TEXT, title TEXT NOT NULL, url TEXT, status TEXT, seen_by TEXT NOT NULL DEFAULT '',
  who TEXT, due INTEGER, at INTEGER NOT NULL, UNIQUE (person, key)
) STRICT;
CREATE INDEX links_in ON links (thread);
CREATE TABLE blocked (
  mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, email TEXT NOT NULL, person TEXT REFERENCES people ON DELETE SET NULL, at INTEGER NOT NULL, PRIMARY KEY (mailbox, email)
) WITHOUT ROWID, STRICT;
-- Colours a person gave to labels or folders of a provider that has none.
CREATE TABLE label_colors (
  label TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, color TEXT NOT NULL
) WITHOUT ROWID, STRICT;

CREATE TABLE events (
  n INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL,
  -- Only for people who may read this mailbox, or only for this person. Checked when it is sent.
  mailbox TEXT, person TEXT, at INTEGER NOT NULL, event TEXT NOT NULL
) STRICT;
`, `
-- When Deft refused this person. Thirty days later what is kept for them is thrown away. Null: they were let in again, or it was thrown away already.
ALTER TABLE people ADD refused_at INTEGER;
UPDATE people SET refused_at = unixepoch() * 1000 WHERE standing = 'refused';

-- Of two copies of our own mail, one lies in Sent and the other elsewhere. 1: the provider has the one this pin is for in Sent.
ALTER TABLE pins ADD sent INTEGER NOT NULL DEFAULT 0;
-- What can still be undone, and what was done to one mail: asked for each time mail changes.
CREATE INDEX actions_undo ON actions (undo_until) WHERE undo_until IS NOT NULL AND undone_at IS NULL;
CREATE INDEX action_messages_of ON action_messages (message);

-- A draft that has reached anybody goes out no more, whatever was written in it since. Only for people who were refused there is a new try.
CREATE TRIGGER outgoing_reached BEFORE INSERT ON outgoing
  WHEN NEW.kind = 'mail' AND CASE WHEN NEW.again_of IS NULL THEN EXISTS (SELECT 1 FROM outgoing WHERE draft = NEW.draft AND state IN ('accepted', 'partly'))
    ELSE EXISTS (SELECT 1 FROM outgoing WHERE id = NEW.again_of AND state = 'accepted') END
  BEGIN SELECT RAISE(ABORT, 'this draft has reached somebody: it can not be sent again'); END;
CREATE TRIGGER outgoing_again BEFORE INSERT ON outgoing
  WHEN NEW.again_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outgoing WHERE id = NEW.again_of AND kind = 'mail' AND state IN ('accepted', 'partly', 'unsure'))
  BEGIN SELECT RAISE(ABORT, 'this new try is for no mail that went to some of its people'); END;
`, `
-- What is too big for a row lies beside this file, each sealed with its own key (files.ts). This file only names it, so its copy every five minutes stays small.
CREATE TABLE files (name TEXT PRIMARY KEY, key BLOB NOT NULL, size INTEGER NOT NULL) WITHOUT ROWID, STRICT;
-- Nothing could add a file to a draft before this step, so nothing is lost here.
DROP TABLE draft_files;
CREATE TABLE draft_files (
  draft TEXT NOT NULL REFERENCES drafts ON DELETE CASCADE, id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
  -- Two versions of one draft can name the same file. The mark tells whether the same bytes came twice.
  file TEXT NOT NULL REFERENCES files, mark TEXT NOT NULL,
  -- The revision of the draft it came with.
  revision INTEGER NOT NULL, PRIMARY KEY (draft, id)
) WITHOUT ROWID, STRICT;
CREATE INDEX draft_files_file ON draft_files (file);
-- The finished bytes were in the rows. What had not begun to go out is a draft again.
UPDATE drafts SET sent_at = NULL WHERE id IN (SELECT draft FROM outgoing WHERE closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'on-hold') AND hold IS NOT 'restored');
UPDATE outgoing SET closed_at = made_at WHERE closed_at IS NULL AND state IN ('held', 'scheduled', 'queued', 'on-hold') AND hold IS NOT 'restored';
UPDATE outgoing SET copy = 'failed' WHERE copy = 'waiting' AND state IN ('accepted', 'partly');
ALTER TABLE outgoing DROP COLUMN wire;
ALTER TABLE outgoing DROP COLUMN filed;
ALTER TABLE outgoing ADD COLUMN mail TEXT REFERENCES files;
-- Where in it the bytes begin that go over the line. Before them stands the line with the Bcc people, for our own Sent only.
ALTER TABLE outgoing ADD COLUMN wire_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX outgoing_mail ON outgoing (mail) WHERE mail IS NOT NULL;
`, `
-- Why the server that sends refuses the sign-in, while the one for reading takes it. The largest finished mail the provider takes, as far as it is known.
ALTER TABLE mailboxes ADD COLUMN cannot_send TEXT;
ALTER TABLE mailboxes ADD COLUMN largest INTEGER;
-- Two threads turned out to be one. A page that still names the old one is led to the one that stayed.
CREATE TABLE joined_threads (old TEXT PRIMARY KEY, now TEXT NOT NULL, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE) WITHOUT ROWID, STRICT;
CREATE INDEX joined_threads_now ON joined_threads (now);
-- The place of the provider's copy stands in \`draft_copies\`.
ALTER TABLE drafts DROP COLUMN remote;
-- The draft that this one is the other version of.
ALTER TABLE drafts ADD COLUMN version_of TEXT;
-- The words of a mail that stands in no thread yet, so that it can be read before it goes.
ALTER TABLE outgoing ADD COLUMN words TEXT;
`, `
-- Whom Deft shows a thing that somebody else made out of a mail, asked with the sign-in of each person. Without a row nobody has asked yet, and they are told nothing of it.
CREATE TABLE link_seen (
  link TEXT NOT NULL REFERENCES links ON DELETE CASCADE, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, may INTEGER NOT NULL CHECK (may IN (0, 1)), at INTEGER NOT NULL, PRIMARY KEY (link, person)
) WITHOUT ROWID, STRICT;
-- 1: written while the mailbox was one person's alone. Only its writer sees it, also after the mailbox was shared.
ALTER TABLE notes ADD own INTEGER NOT NULL DEFAULT 0 CHECK (own IN (0, 1));
UPDATE notes SET own = 1 WHERE mailbox IN (SELECT id FROM mailboxes WHERE shared = 0);
-- The rows of threads count links and notes for each person now: they are brought up to date, and pages read their lists again.
DELETE FROM events;
DELETE FROM meta WHERE key = 'closed well';
-- 'sort' stands between reading and sending.
CREATE TABLE access_now (
  mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE,
  may TEXT NOT NULL CHECK (may IN ('read', 'sort', 'reply', 'manage')), PRIMARY KEY (mailbox, person)
) WITHOUT ROWID, STRICT;
INSERT INTO access_now SELECT mailbox, person, may FROM access;
DROP TABLE access;
ALTER TABLE access_now RENAME TO access;
CREATE INDEX access_of ON access (person);
`,
// This step and the one with `cannot_send` once had the same number. A file that had this one first gets the other one here.
(db) => db.exec(db.prepare("SELECT 1 FROM pragma_table_info('outgoing') WHERE name = 'restored'").get() ? workspaceSteps[3] as string : `
-- 1: it was written down before the server was set back to a backup. Nobody knows what was done with it since.
ALTER TABLE outgoing ADD COLUMN restored INTEGER NOT NULL DEFAULT 0 CHECK (restored IN (0, 1));
ALTER TABLE snoozes ADD COLUMN restored INTEGER NOT NULL DEFAULT 0 CHECK (restored IN (0, 1));
-- What a person chose is over since then, by this mail of the other side. The row stays, so that the rules read only what came after the choice.
ALTER TABLE groups ADD COLUMN ended_at INTEGER;
ALTER TABLE groups ADD COLUMN ended_by TEXT;
-- When next_at was written down: when the clock is set back, it is counted from another one.
ALTER TABLE outgoing ADD COLUMN waits_since INTEGER;
-- A press that got a mail of another press as its answer. It keeps that answer and never makes a mail of its own.
CREATE TABLE presses (
  person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, key TEXT NOT NULL, outgoing TEXT NOT NULL REFERENCES outgoing ON DELETE CASCADE, PRIMARY KEY (person, key)
) WITHOUT ROWID, STRICT;
CREATE INDEX presses_of ON presses (outgoing);
-- Threads can turn out to be one, or two, and then everything that names them moves.
CREATE INDEX action_messages_in ON action_messages (thread);
CREATE INDEX agent_log_in ON agent_log (thread) WHERE thread IS NOT NULL;
`), `
-- When a mail server called a mail too big, and \`largest\` was learned from that. It counts for a day. Null: the server says itself what it takes.
ALTER TABLE mailboxes ADD COLUMN largest_at INTEGER;
`, `
-- The revision a draft got when it came back because its mail did not go. Its words are the ones of the revision before.
ALTER TABLE drafts ADD COLUMN back INTEGER;
`, `
-- A new try is for the people a mail was refused for, so it can only name a mail that somebody refused.
DROP TRIGGER outgoing_again;
CREATE TRIGGER outgoing_again BEFORE INSERT ON outgoing
  WHEN NEW.again_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM outgoing o JOIN outgoing_people p ON p.outgoing = o.id AND p.state = 'refused' WHERE o.id = NEW.again_of AND o.kind = 'mail' AND o.state IN ('accepted', 'partly', 'unsure'))
  BEGIN SELECT RAISE(ABORT, 'this new try is for no mail that somebody refused'); END;
`, `
-- The revision a draft had in the backup that the server was set back to. A page that saved a later one before that has words that are not here.
ALTER TABLE drafts ADD COLUMN restored INTEGER;
`, `
-- Whose name others see on mail out of a shared mailbox. Null: the one beside the address, as long as nobody has chosen.
ALTER TABLE mailboxes ADD COLUMN names TEXT CHECK (names IN ('address', 'mailbox', 'writer'));
-- A person waits for an answer to a mail of theirs (threads/remind.ts). It is theirs alone, also in a shared mailbox.
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE,
  -- The mail it hangs on, when that went from here. A new mail has no thread before its copy lies in Sent.
  outgoing TEXT REFERENCES outgoing ON DELETE CASCADE, thread TEXT,
  -- What was chosen while writing. It says when, once the mail has gone.
  wish TEXT,
  -- When that mail went, and when the person is told that nobody has answered. Null while it has not gone.
  since INTEGER, until INTEGER,
  -- When they were told. The thread then stands at that time in their inbox. 1: an automatic answer is all that came.
  back_at INTEGER, automatic INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0, 1)),
  CHECK ((since IS NULL) = (until IS NULL)), CHECK (since IS NOT NULL OR (outgoing IS NOT NULL AND wish IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX reminders_one ON reminders (thread, person) WHERE since IS NOT NULL AND thread IS NOT NULL;
CREATE UNIQUE INDEX reminders_hang ON reminders (outgoing, person);
CREATE INDEX reminders_in ON reminders (thread);
CREATE INDEX reminders_by_time ON reminders (mailbox, until) WHERE back_at IS NULL AND until IS NOT NULL;
CREATE INDEX reminders_of ON reminders (person);
-- A mail of ours says to the team who sent it. Pages read their threads again.
DELETE FROM events;
DELETE FROM meta WHERE key = 'closed well';
`, `
-- One more permission of Deft: to ask Defty.
CREATE TABLE grants_now (
  person TEXT NOT NULL REFERENCES people ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('basic', 'files', 'events', 'defty')),
  id TEXT NOT NULL, sealed BLOB NOT NULL, state TEXT NOT NULL CHECK (state IN ('good', 'refreshing')),
  PRIMARY KEY (person, kind)
) STRICT;
INSERT INTO grants_now SELECT person, kind, id, sealed, state FROM grants;
DROP TABLE grants;
ALTER TABLE grants_now RENAME TO grants;
`, `
-- New mail in this thread stays out of the inbox, for everybody who reads the mailbox (threads/mute.ts).
CREATE TABLE mutes (
  thread TEXT PRIMARY KEY, mailbox TEXT NOT NULL REFERENCES mailboxes ON DELETE CASCADE, person TEXT REFERENCES people ON DELETE SET NULL, at INTEGER NOT NULL
) STRICT;
-- When this mail has gone its thread is archived: as much of it as somebody saw when they pressed Send, by the version it had then. Null: nobody wants that, or it is done.
ALTER TABLE outgoing ADD COLUMN archive INTEGER;
`, `
-- Whom somebody gave a thread to last stands first where they choose the next time.
CREATE INDEX actions_own ON actions (person, at) WHERE what ->> 'do' = 'own';
-- What somebody has stands in lists of its own. The rows of threads are brought up to date, and pages read their lists again.
DELETE FROM events;
DELETE FROM meta WHERE key = 'closed well';
`];
