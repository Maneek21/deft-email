/**
 * The browsers that are told of new mail. Each belongs to one person and to the sign-in it was switched on with, and goes when either is over: then its address is thrown away.
 * The address and the keys of a browser are sealed, and nothing here gives them to anybody.
 */
import type { Device, Notices } from '../../shared/api.ts';
import type { Who } from '../auth/access.ts';
import type { Deps } from '../http.ts';
import { newId, sha256 } from '../store/cipher.ts';
import type { Migration } from '../store/file.ts';
import { makeKeys, type BrowserKeys, type OwnKeys } from './seal.ts';

export const migrations: Migration[] = [`
CREATE TABLE push_devices (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE,
  -- The sign-in it was switched on with: its first session, as \`sessions.root\` names it.
  root TEXT NOT NULL,
  -- A mark of the address, to know a browser again, and what is needed to reach it.
  mark TEXT NOT NULL UNIQUE, sealed BLOB NOT NULL,
  name TEXT NOT NULL, says TEXT NOT NULL CHECK (says IN ('that', 'who')), which TEXT NOT NULL CHECK (which IN ('needs', 'all')), quiet TEXT,
  -- 1: a push may take a notice away without showing another one. \`cleared\`: when that was done lately.
  clears INTEGER NOT NULL CHECK (clears IN (0, 1)), cleared TEXT NOT NULL DEFAULT '[]',
  made_at INTEGER NOT NULL, said_at INTEGER,
  -- Its push service did not take the last one: when it is tried again, how often that was so, and how often in a row it said no.
  next_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, refusals INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX push_devices_of ON push_devices (person);
-- Mail that has come, for each device that may hear of it, and for each mailbox it has come into. The row stays for some days, so that the same mail never makes a second notice.
CREATE TABLE push_mail (
  device TEXT NOT NULL REFERENCES push_devices ON DELETE CASCADE,
  -- The same for every copy of a mail, in whichever mailbox it lies. \`mail\` is its plain name in this one.
  -- When its mailbox goes, the row stays: the same mail can still come into another one.
  same TEXT NOT NULL, mail TEXT NOT NULL, mailbox TEXT REFERENCES mailboxes ON DELETE SET NULL, at INTEGER NOT NULL,
  -- 'going' is written down before anything leaves. 'over': read, moved, or nothing this device wants to hear of.
  state TEXT NOT NULL DEFAULT 'waits' CHECK (state IN ('waits', 'going', 'told', 'over')),
  -- The notice it stands in, or stood in, by the name the browser knows it by. A mail of which one copy has this was told.
  notice TEXT, PRIMARY KEY (device, mail)
) WITHOUT ROWID, STRICT;
CREATE INDEX push_mail_open ON push_mail (state, device) WHERE state <> 'over';
CREATE INDEX push_mail_same ON push_mail (device, same);
CREATE INDEX push_mail_in ON push_mail (mailbox);
-- Browsers that a person has ended, by the mark of their address. One whose address has changed since does not come back by itself.
CREATE TABLE push_ended (mark TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, at INTEGER NOT NULL) WITHOUT ROWID, STRICT;
`, `
-- A thread that came back by itself, because its snooze was over ('snooze') or because nobody has answered ('nobody'). \`same\` is then a mark of that moment, and \`mail\` the one it is about, with the moment behind it. Null: mail that has come.
ALTER TABLE push_mail ADD COLUMN back TEXT CHECK (back IN ('snooze', 'nobody'));
`, `
-- Who has given the thread to the person of this device. \`same\` is then a mark of that moment, and \`mail\` the last one in it, with the moment behind it.
ALTER TABLE push_mail ADD COLUMN given TEXT REFERENCES people ON DELETE CASCADE;
`];

/** So many devices one person can have. */
export const DEVICES = 10;
export type DeviceRow = Omit<Device, 'here' | 'madeAt' | 'saidAt' | 'quiet'> & { person: string; root: string; sealed: Buffer; quiet: string | null; clears: number; cleared: string; made_at: number; said_at: number | null; next_at: number | null; tries: number; refusals: number };
export type Way = { endpoint: string; keys: BrowserKeys };

const KEYS = 'push keys';
/** The pair of keys of this server. Made when it is first needed; the half that signs is sealed and never leaves this file. */
export function ownKeys({ store }: Pick<Deps, 'store'>): OwnKeys {
  const kept = store.meta(KEYS);
  if (kept) return store.vault.open<OwnKeys>(Buffer.from(kept, 'base64'), KEYS);
  const made = makeKeys();
  store.setMeta(KEYS, store.vault.seal(made, KEYS).toString('base64'));
  return made;
}

export const markOf = (endpoint: string): string => sha256(endpoint).toString('hex');
export const rootOf = ({ store }: Pick<Deps, 'store'>, who: Who): string => (who.is === 'person' && store.db.prepare('SELECT coalesce(root, id) FROM sessions WHERE id = ?').pluck().get(who.session) as string | undefined) || '';
export const deviceFor = ({ id, name, says, which, quiet, root, made_at, said_at }: DeviceRow, here: string): Device => ({ id, name, says, which, quiet: quiet === null ? null : JSON.parse(quiet) as Notices['quiet'], here: root === here, madeAt: made_at, saidAt: said_at });

export const devicesOf = ({ store }: Pick<Deps, 'store'>, person?: string): DeviceRow[] => (person === undefined ? store.db.prepare('SELECT * FROM push_devices ORDER BY made_at, rowid').all() : store.db.prepare('SELECT * FROM push_devices WHERE person = ? ORDER BY made_at, rowid').all(person)) as DeviceRow[];
export const deviceBy = ({ store }: Pick<Deps, 'store'>, id: string): DeviceRow | null => store.db.prepare('SELECT * FROM push_devices WHERE id = ?').get(id) as DeviceRow | undefined ?? null;
export const wayTo = ({ store }: Pick<Deps, 'store'>, one: DeviceRow): Way => store.vault.open<Way>(one.sealed, `device ${one.id}`);
export const drop = ({ store }: Pick<Deps, 'store'>, id: string): void => { store.db.prepare('DELETE FROM push_devices WHERE id = ?').run(id); };

/** The person ends it. That is remembered for longer than a browser stays away. */
export function end({ store }: Pick<Deps, 'store'>, id: string): void {
  const { db, now } = store;
  db.transaction(() => {
    db.prepare('DELETE FROM push_ended WHERE at < ?').run(now() - 400 * 86_400_000);
    db.prepare('INSERT OR REPLACE INTO push_ended (mark, person, at) SELECT mark, person, ? FROM push_devices WHERE id = ?').run(now(), id);
    drop({ store }, id);
  }).immediate();
}
export const wasEnded = ({ store }: Pick<Deps, 'store'>, person: string, endpoint: string): boolean => store.db.prepare('SELECT 1 FROM push_ended WHERE mark = ? AND person = ?').get(markOf(endpoint), person) !== undefined;

/** Null when this person has as many as they can have. A browser that is known already, by its address or by its sign-in, stays the same device: so no mail is told to it twice. */
export function add({ store }: Pick<Deps, 'store'>, person: string, root: string, way: Way, { name, says, which, quiet, clears }: Pick<DeviceRow, 'name' | 'says' | 'which'> & { quiet: Notices['quiet']; clears: boolean }, /** The address it had. */ before = way.endpoint): DeviceRow | null {
  const { db, now, vault } = store, mark = markOf(way.endpoint);
  return db.transaction(() => {
    // Somebody else was signed in here before. A browser speaks to one person.
    db.prepare('DELETE FROM push_devices WHERE mark = ? AND person <> ?').run(mark, person);
    db.prepare('DELETE FROM push_ended WHERE mark = ?').run(mark);
    const known = db.prepare('SELECT id FROM push_devices WHERE person = ? AND (mark IN (?, ?) OR root = ?) ORDER BY mark <> ?').pluck().all(person, mark, markOf(before), root, mark) as string[], id = known[0] ?? newId('dv');
    for (const other of known.slice(1)) drop({ store }, other);
    if (!known.length && devicesOf({ store }, person).length >= DEVICES) return null;
    db.prepare(`INSERT INTO push_devices (id, person, root, mark, sealed, name, says, which, quiet, clears, made_at) VALUES (@id, @person, @root, @mark, @sealed, @name, @says, @which, @quiet, @clears, @at)
      ON CONFLICT (id) DO UPDATE SET root = @root, mark = @mark, sealed = @sealed, name = @name, says = @says, which = @which, quiet = @quiet, clears = @clears, next_at = NULL, tries = 0, refusals = 0`)
      .run({ id, person, root, mark, sealed: vault.seal(way, `device ${id}`), name, says, which, quiet: quiet && JSON.stringify(quiet), clears: Number(clears), at: now() });
    return deviceBy({ store }, id)!;
  }).immediate();
}
export function change({ store }: Pick<Deps, 'store'>, id: string, { says, which, quiet }: Partial<Notices>): void {
  const set = Object.entries({ says, which, quiet: quiet === undefined ? undefined : quiet && JSON.stringify(quiet) }).filter(([, value]) => value !== undefined);
  if (set.length) store.db.prepare(`UPDATE push_devices SET ${set.map(([name]) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...set.map(([, value]) => value), id);
}

/** The person behind a device, through a session of its sign-in that is still good. Null when there is none. Nobody uses the session by this, so it does not last longer for it. */
export function personOf({ store, auth }: Pick<Deps, 'store' | 'auth'>, one: Pick<DeviceRow, 'person' | 'root'>): Who | null {
  const session = store.db.prepare('SELECT id FROM sessions WHERE coalesce(root, id) = ? AND person = ? AND refused = 0 ORDER BY until DESC LIMIT 1').pluck().get(one.root, one.person) as string | undefined;
  const person = session === undefined ? null : auth.person(one.person), who: Who | null = person && { is: 'person', person, session: session! };
  return who && auth.standing(one.person) === 'in' && auth.alive(who) ? who : null;
}
/** Throws away the addresses of those whose sign-in is over, who are not let in any more, or who have no mailbox left that they may read. */
export function sweep(deps: Pick<Deps, 'store' | 'auth' | 'access'>): void {
  for (const one of devicesOf(deps)) { const who = personOf(deps, one); if (!who || !deps.access.mailboxes(who).length) drop(deps, one.id); }
}
