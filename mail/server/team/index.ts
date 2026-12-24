/** What colleagues share over a mailbox: private notes, who may do what in it, and who is writing right now. */
import type { Note } from '../../shared/types.ts';
import { Refusal, type Deps, type Routes } from '../http.ts';
import { newId } from '../store/cipher.ts';
import { mailboxOf } from '../store/names.ts';
import { tellPages } from '../sync/changes.ts';

type NoteRow = { id: string; thread: string; who: string; at: number; text: string; mentions: string };
const noteOf = (row: NoteRow): Note => ({ ...row, mentions: JSON.parse(row.mentions) as string[] });
const NOTES = 'SELECT n.id, n.thread, p.person AS who, n.at, n.text, n.mentions FROM notes n JOIN people p ON p.id = n.person';

/** Somebody who says nothing for this long is not writing any more. The page says it again every few seconds. */
export const WRITING = { ms: 12_000 };
type Writer = { thread: string; who: string; clock: ReturnType<typeof setTimeout> };
const writers = new WeakMap<object, Map<string, Writer>>();
const writersIn = (deps: Deps) => { let all = writers.get(deps.store); if (!all) writers.set(deps.store, all = new Map()); return all; };
function quiet(deps: Deps, key: string): void {
  const all = writersIn(deps), one = all.get(key);
  if (!one) return;
  clearTimeout(one.clock);
  all.delete(key);
  deps.events.say({ is: 'writing', thread: one.thread, who: one.who, on: false }, { mailbox: mailboxOf(one.thread) });
}

export const routes = (deps: Deps): Routes<'team'> => {
  const { store, auth, events } = deps, { db, now } = store;
  return {
    notes: ({ params }) => ({ notes: (db.prepare(`${NOTES} WHERE n.thread = ? ORDER BY n.at, n.id`).all(params.id) as NoteRow[]).map(noteOf) }),
    /** A note lies in the workspace file, beside the mail and never in it. Nothing that builds, quotes, sends or finds mail reads this table. */
    addNote({ who, params, in: { key, text, mentions } }) {
      const known = () => db.prepare(`${NOTES} WHERE n.person = ? AND n.key = ?`).get(who.person.id, key) as NoteRow | undefined, before = known();
      if (before) return noteOf(before);
      const mailbox = mailboxOf(params.id), words = text.trim();
      if (!words) throw new Refusal(400, 'no-text', 'This note is empty.', 'Write something first.');
      // Only somebody who can read the note can be named in it.
      const readers = new Set(people(deps, mailbox).map((one) => one.id));
      db.prepare('INSERT INTO notes (id, mailbox, thread, person, key, text, mentions, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(newId('n'), mailbox, params.id, who.person.id, key, words, JSON.stringify([...new Set(mentions)].filter((one) => readers.has(one))), now());
      const note = noteOf(known()!);
      tellPages(deps, mailbox, store.mail(mailbox).refresh([params.id]));
      events.say({ is: 'note', note }, { mailbox });
      return note;
    },

    access: ({ params }) => ({ people: people(deps, params.id) }),
    /** The whole list, as it shall be from now on. The one who connected the mailbox always manages it and can not be taken out. */
    setAccess({ who, params: { id }, in: given }) {
      const { person: owner } = store.mailbox(id)!, wanted = new Map<string, 'read' | 'reply' | 'manage'>();
      for (const one of given.people) {
        const colleague = auth.colleague(who.person, one.id) ?? here(deps, id, one.id);
        if (!colleague) throw new Refusal(409, 'not-a-colleague', 'One of these people is not in your workspace.', 'Look at the list again, then save it.');
        if (colleague.id !== owner) wanted.set(colleague.id, one.may);
      }
      const gone = db.transaction(() => {
        const before = db.prepare('SELECT person FROM access WHERE mailbox = ?').pluck().all(id) as string[];
        db.prepare('DELETE FROM access WHERE mailbox = ?').run(id);
        for (const [person, may] of wanted) db.prepare('INSERT INTO access VALUES (?, ?, ?)').run(id, person, may);
        store.changeMailbox(id, { shared: wanted.size > 0 });
        return before.filter((person) => !wanted.has(person));
      }).immediate();
      for (const person of gone) events.say({ is: 'mailbox-gone', id }, { person });
      events.say({ is: 'mailbox', mailbox: store.mailboxFor(owner, id)! }, { mailbox: id });
      return { ok: true };
    },
    writing({ who, params, in: { on } }) {
      const mailbox = mailboxOf(params.id), me = auth.person(who.person.id)!.deftPerson, all = writersIn(deps), key = `${me} ${params.id}`, there = all.get(key);
      if (!on) { quiet(deps, key); return { ok: true }; }
      // Nobody else can see a mailbox that is not shared.
      if (!store.mailbox(mailbox)!.shared) return { ok: true };
      if (there) clearTimeout(there.clock); else events.say({ is: 'writing', thread: params.id, who: me, on: true }, { mailbox });
      all.set(key, { thread: params.id, who: me, clock: setTimeout(() => quiet(deps, key), WRITING.ms) });
      return { ok: true };
    },
  };
};

type Row = { id: string; name: string; email: string; picture: string | null; may: 'read' | 'reply' | 'manage' };
/** Everybody who may read a mailbox, the one who connected it first. */
const people = ({ store }: Pick<Deps, 'store'>, mailbox: string): Row[] => store.db.prepare(`SELECT p.person AS id, p.name, p.email, p.picture, CASE WHEN p.id = m.person THEN 'manage' ELSE a.may END AS may
  FROM mailboxes m JOIN people p LEFT JOIN access a ON a.mailbox = m.id AND a.person = p.id AND m.shared = 1 WHERE m.id = ? AND (p.id = m.person OR a.may IS NOT NULL) ORDER BY p.id <> m.person, p.name COLLATE NOCASE`).all(mailbox) as Row[];
/** Somebody in the list who has left the workspace may stay in it, so that saving the list again does not fail. */
const here = ({ store }: Pick<Deps, 'store'>, mailbox: string, deftPerson: string): { id: string } | null =>
  (store.db.prepare('SELECT p.id FROM people p JOIN access a ON a.person = p.id WHERE a.mailbox = ? AND p.person = ?').get(mailbox, deftPerson) as { id: string } | undefined) ?? null;

export function start(deps: Deps): () => void {
  // The server ended in the middle of somebody's writing: pages that come back must not see them write for ever.
  const last = new Map<string, { mailbox: string; event: { is: 'writing'; thread: string; who: string; on: boolean } }>();
  for (const { mailbox, event } of deps.store.db.prepare(`SELECT mailbox, event FROM events WHERE event LIKE '{"is":"writing"%' ORDER BY n`).all() as { mailbox: string; event: string }[]) { const one = JSON.parse(event) as { is: 'writing'; thread: string; who: string; on: boolean }; last.set(`${one.who} ${one.thread}`, { mailbox, event: one }); }
  for (const { mailbox, event } of last.values()) if (event.on) deps.events.say({ ...event, on: false }, { mailbox });
  return () => { for (const key of [...writersIn(deps).keys()]) quiet(deps, key); };
}
