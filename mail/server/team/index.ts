/** What colleagues share over a mailbox: private notes, who may do what in it, and who is writing right now. */
import { namesFor } from '../../shared/outside.ts';
import type { May, Note } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { notAllowed, Refusal, type Deps, type Routes } from '../http.ts';
import { rulesOf } from '../rules/kept.ts';
import { digest, newId } from '../store/cipher.ts';
import { calledTo, shownTo } from '../store/lists.ts';
import { mailboxOf } from '../store/names.ts';
import { letGo } from '../store/owners.ts';
import { tellPages } from '../sync/changes.ts';
import { unmute } from '../threads/mute.ts';

type NoteRow = { id: string; thread: string; who: string; at: number; text: string; mentions: string; own: number; key: string; /** Our own id of its writer. */ writer: string };
const NOTES = 'SELECT n.id, n.thread, p.person AS who, n.at, n.text, n.mentions, n.own, n.key, n.person AS writer FROM notes n JOIN people p ON p.id = n.person';
/** A note as one person gets it: with the names of those they know of, and no others. */
const noteFor = (deps: Pick<Deps, 'store'>, person: Parameters<typeof shownTo>[1]) => {
  const shown = shownTo(deps, person);
  return ({ writer, ...row }: NoteRow): Note => ({ ...row, own: row.own === 1, key: writer === person.id ? row.key : null, who: calledTo(shown, row.who), mentions: (JSON.parse(row.mentions) as string[]).filter((one) => !shown || shown.has(one)) });
};

/** Somebody who says nothing for this long is not writing any more. The page says it again every few seconds. */
export const WRITING = { ms: 12_000 };
type Writer = { thread: string; who: string; person: string; clock: ReturnType<typeof setTimeout> };
const writers = new WeakMap<object, Map<string, Writer>>();
/** Those that are ending. Nobody begins to write there any more: a clock would ring after the store is closed. */
const ending = new WeakSet<object>();
const writersIn = (deps: Pick<Deps, 'store'>) => { let all = writers.get(deps.store); if (!all) writers.set(deps.store, all = new Map()); return all; };
/** Whether somebody has an answer to this thread open right now. */
export const isWriting = (deps: Pick<Deps, 'store'>, thread: string): boolean => [...writersIn(deps).values()].some((one) => one.thread === thread);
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
    /** What somebody wrote while the mailbox was theirs alone stays their own. */
    notes: ({ who, params }) => ({ notes: (db.prepare(`${NOTES} WHERE n.thread = ? AND (n.own = 0 OR n.person = ?) ORDER BY n.at, n.id`).all(params.id, who.person.id) as NoteRow[]).map(noteFor(deps, who.person)) }),
    /**
     * A note lies in the workspace file, beside the mail and never in it. Nothing that builds, quotes, sends or finds mail reads this table.
     * It can come long after it was written. It is for others only when they could read here in that moment and can now.
     */
    addNote({ who, params, in: { key, text, mentions, shared } }) {
      const mine = noteFor(deps, who.person), known = () => db.prepare(`${NOTES} WHERE n.person = ? AND n.key = ?`).get(who.person.id, key) as NoteRow | undefined, before = known();
      if (before && before.thread !== params.id) throw new Refusal(409, 'other-press', 'This press belongs to something else.', 'Load the page again, then save it.');
      if (before) return mine(before);
      const mailbox = mailboxOf(params.id), words = text.trim(), own = !shared || !store.mailbox(mailbox)!.shared;
      if (!words) throw new Refusal(400, 'no-text', 'This note is empty.', 'Write something first.');
      // Only somebody who can read the note can be named in it, and only by somebody who knows of them.
      const readers = people(deps, mailbox).filter((one) => !own || one.mine === who.person.id), shown = shownTo(deps, who.person), ids = new Set(readers.map((one) => one.id).filter((one) => !shown || shown.has(one)));
      const named = [...new Set(mentions)].filter((one) => ids.has(one));
      db.prepare('INSERT INTO notes (id, mailbox, thread, person, key, text, mentions, at, own) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(newId('n'), mailbox, params.id, who.person.id, key, words, JSON.stringify(named), now(), Number(own));
      // Whoever is named has something to do with it, so what comes next is for them to see.
      if (named.length) unmute(deps, params.id);
      const note = known()!;
      tellPages(deps, mailbox, store.mail(mailbox).refresh([params.id]));
      for (const { mine: reader, role } of readers) events.say({ is: 'note', note: noteFor(deps, { id: reader, role })(note) }, { mailbox, person: reader });
      return mine(note);
    },

    /** A guest is told of nobody else. */
    access: ({ who, params }) => ({ people: people(deps, params.id).filter((one) => who.person.role !== 'guest' || one.mine === who.person.id).map(({ mine: _, role: __, ...one }) => ({ ...one, picture: deps.auth.face(who, one.picture) })), list: listOf(deps, params.id), notes: db.prepare('SELECT count(*) FROM notes WHERE mailbox = ? AND own = 0').pluck().get(params.id) as number }),
    /** The whole list, as it shall be from now on. The one who connected the mailbox always manages it and can not be taken out. */
    setAccess({ who, params: { id }, in: given }) {
      // They would take out everybody they are not told of.
      if (who.person.role === 'guest') throw notAllowed('Guests can not change who sees a mailbox.', 'Ask whoever connected it.');
      const { person: owner, ...box } = store.mailbox(id)!, wanted = new Map<string, May>();
      for (const one of given.people) {
        const colleague = auth.colleague(who.person, one.id) ?? here(deps, id, one.id);
        if (!colleague) throw new Refusal(409, 'not-a-colleague', 'One of these people is not in your workspace.', 'Look at the list again, then save it.');
        if (colleague.id !== owner) wanted.set(colleague.id, one.may);
      }
      const { gone, counted } = db.transaction(() => {
        // Somebody else may have taken a person out of it a moment ago. They do not come back with an older list.
        if (listOf(deps, id) !== given.from) throw new Refusal(409, 'list-changed', 'Somebody else has changed this list meanwhile, so nothing was saved.', 'Look at it as it is now, then make your change again.');
        const before = db.prepare('SELECT person FROM access WHERE mailbox = ?').pluck().all(id) as string[];
        db.prepare('DELETE FROM access WHERE mailbox = ?').run(id);
        for (const [person, may] of wanted) db.prepare('INSERT INTO access VALUES (?, ?, ?)').run(id, person, may);
        // One that is shared from now on has a name for all, or that of each writer. For one that was shared before nothing changes until somebody chooses.
        store.changeMailbox(id, { shared: wanted.size > 0, ...(!box.shared && wanted.size && box.names === 'address' ? { names: namesFor(box) } : {}) });
        const gone = before.filter((person) => !wanted.has(person)), ids = JSON.stringify(gone);
        // Whoever comes back later is shown what Deft shows them then.
        const counted = db.prepare('SELECT DISTINCT l.thread FROM link_seen s JOIN links l ON l.id = s.link WHERE l.mailbox = ? AND s.may = 1 AND s.person IN (SELECT value FROM json_each(?))').pluck().all(id, ids) as string[];
        db.prepare('DELETE FROM link_seen WHERE person IN (SELECT value FROM json_each(?)) AND link IN (SELECT id FROM links WHERE mailbox = ?)').run(ids, id);
        // Whoever may not read here any more waits for nothing here.
        counted.push(...letGo(db, id).map((one) => one.thread));
        counted.push(...db.prepare('DELETE FROM reminders WHERE mailbox = ? AND person IN (SELECT value FROM json_each(?)) RETURNING thread').pluck().all(id, ids).filter((thread) => thread !== null) as string[]);
        return { gone, counted };
      }).immediate();
      if (counted.length) tellPages(deps, id, store.mail(id).refresh([...new Set(counted)]));
      for (const person of gone) { for (const [key, one] of writersIn(deps)) if (one.person === person && mailboxOf(one.thread) === id) quiet(deps, key); events.say({ is: 'mailbox-gone', id }, { person }); }
      events.say({ is: 'mailbox', mailbox: store.mailboxFor(owner, id)! }, { mailbox: id });
      // One that gives threads to somebody can do so again now, or not any more.
      if (rulesOf(deps, id).some((one) => one.then.give !== undefined)) events.say({ is: 'rules', mailbox: id }, { mailbox: id });
      return { ok: true };
    },
    writing({ who, params, in: { on } }) {
      const mailbox = mailboxOf(params.id), me = auth.person(who.person.id)!.deftPerson, all = writersIn(deps), key = `${me} ${params.id}`, there = all.get(key);
      if (!on) { quiet(deps, key); return { ok: true }; }
      // Nobody else can see a mailbox that is not shared.
      if (!store.mailbox(mailbox)!.shared || ending.has(store)) return { ok: true };
      if (there) clearTimeout(there.clock); else events.say({ is: 'writing', thread: params.id, who: me, on: true }, { mailbox });
      all.set(key, { thread: params.id, who: me, person: who.person.id, clock: setTimeout(() => quiet(deps, key), WRITING.ms) });
      return { ok: true };
    },
  };
};

type Row = { id: string; name: string; email: string; picture: string | null; may: May; /** Our own id. */ mine: string; role: Who['person']['role'] };
/** Everybody who may read a mailbox, the one who connected it first. */
const people = ({ store }: Pick<Deps, 'store'>, mailbox: string): Row[] => store.db.prepare(`SELECT p.person AS id, p.name, p.email, p.picture, CASE WHEN p.id = m.person THEN 'manage' ELSE a.may END AS may, p.id AS mine, p.role
  FROM mailboxes m JOIN people p LEFT JOIN access a ON a.mailbox = m.id AND a.person = p.id AND m.shared = 1 WHERE m.id = ? AND (p.id = m.person OR a.may IS NOT NULL) ORDER BY p.id <> m.person, p.name COLLATE NOCASE`).all(mailbox) as Row[];
/** The name of a list: another list has another one. */
export const listOf = ({ store }: Pick<Deps, 'store'>, mailbox: string): string => digest(...(store.db.prepare('SELECT person, may FROM access WHERE mailbox = ? ORDER BY person').all(mailbox) as { person: string; may: string }[]).flatMap((one) => [one.person, one.may]));
/** Somebody in the list who has left the workspace may stay in it, so that saving the list again does not fail. */
const here = ({ store }: Pick<Deps, 'store'>, mailbox: string, deftPerson: string): { id: string } | null =>
  (store.db.prepare('SELECT p.id FROM people p JOIN access a ON a.person = p.id WHERE a.mailbox = ? AND p.person = ?').get(mailbox, deftPerson) as { id: string } | undefined) ?? null;

export function start(deps: Deps): () => void {
  // Whoever leaves the workspace has no thread any more. After a restore that is known as soon as Deft has said who is in it, before the first page is shown.
  const left = () => { for (const [mailbox, some] of Map.groupBy(letGo(deps.store.db), (one) => one.mailbox)) tellPages(deps, mailbox, deps.store.mail(mailbox).refresh(some.map((one) => one.thread))); };
  left();
  deps.inside.on('listed', left).on('stopped', left);
  // The server ended in the middle of somebody's writing: pages that come back must not see them write for ever.
  const last = new Map<string, { mailbox: string; event: { is: 'writing'; thread: string; who: string; on: boolean } }>();
  for (const { mailbox, event } of deps.store.db.prepare(`SELECT mailbox, event FROM events WHERE event LIKE '{"is":"writing"%' ORDER BY n`).all() as { mailbox: string; event: string }[]) { const one = JSON.parse(event) as { is: 'writing'; thread: string; who: string; on: boolean }; last.set(`${one.who} ${one.thread}`, { mailbox, event: one }); }
  for (const { mailbox, event } of last.values()) if (event.on) deps.events.say({ ...event, on: false }, { mailbox });
  ending.delete(deps.store);
  return () => { ending.add(deps.store); deps.inside.off('listed', left).off('stopped', left); for (const key of [...writersIn(deps).keys()]) quiet(deps, key); };
}
