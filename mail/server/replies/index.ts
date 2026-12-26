/** Saved replies: short texts a person keeps and calls while writing, and those that somebody keeps for everybody who sends from a mailbox. Nothing here sends anything, and nothing here knows of a draft. */
import type { Reply } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { CannotBuild, cleanReplyApart } from '../content/index.ts';
import { notFound, Refusal, stillMay, type Deps, type Routes } from '../http.ts';
import { newId } from '../store/cipher.ts';
import type { Migration } from '../store/file.ts';

export const migrations: Migration[] = [`
CREATE TABLE replies (
  id TEXT PRIMARY KEY,
  -- Who wrote it. Without a mailbox it is theirs alone, with one it is for everybody who sends from there.
  person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, mailbox TEXT REFERENCES mailboxes ON DELETE CASCADE,
  key TEXT NOT NULL, name TEXT NOT NULL, html TEXT NOT NULL, place INTEGER NOT NULL, at INTEGER NOT NULL, UNIQUE (person, key)
) STRICT;
CREATE INDEX replies_of ON replies (mailbox, person, place);`];

type Row = { id: string; person: string; mailbox: string | null; name: string; html: string };
export const routes = (deps: Deps): Routes<'replies'> => {
  const { store, access, events } = deps, { db } = store;
  const get = (id: string) => db.prepare('SELECT id, person, mailbox, name, html FROM replies WHERE id = ?').get(id) as Row | undefined;
  /** The ones that stand in one list: a person's own, or those of a mailbox. */
  const beside = ({ person, mailbox }: Pick<Row, 'person' | 'mailbox'>) => (mailbox === null ? db.prepare('SELECT id, person, mailbox, name, html FROM replies WHERE mailbox IS NULL AND person = ? ORDER BY place, id').all(person) : db.prepare('SELECT id, person, mailbox, name, html FROM replies WHERE mailbox = ? ORDER BY place, id').all(mailbox)) as Row[];
  const shown = (who: Who, { id, name, html, mailbox }: Row): Reply => ({ id, name, html, mailbox, mayChange: access.may(who, 'manage', { reply: id }) });
  const tell = ({ person, mailbox }: Pick<Row, 'person' | 'mailbox'>) => events.say({ is: 'replies' }, mailbox === null ? { person } : { mailbox });
  /** Puts it in front of another one of its list, or behind all of them. */
  const put = (row: Pick<Row, 'id' | 'person' | 'mailbox'>, before: string | null) => {
    const ids = beside(row).map((one) => one.id).filter((id) => id !== row.id), at = before === null ? -1 : ids.indexOf(before);
    ids.splice(at === -1 ? ids.length : at, 0, row.id);
    ids.forEach((id, i) => db.prepare('UPDATE replies SET place = ? WHERE id = ? AND place <> ?').run(i, id, i));
  };
  const clean = async (html: string) => {
    const words = await cleanReplyApart(html).catch((error: unknown) => { throw error instanceof CannotBuild ? new Refusal(400, error.code, error.text, error.fix) : error; });
    if (!words) throw new Refusal(400, 'no-text', 'This reply is empty.', 'Write something first.');
    return words;
  };
  return {
    replies: ({ who }) => ({ replies: [beside({ person: who.person.id, mailbox: null }), ...access.mailboxes(who, 'reply').map((mailbox) => beside({ person: '', mailbox }))].flat().map((row) => shown(who, row)) }),
    async newReply({ who, in: { key, name, html, mailbox, before } }) {
      const known = () => { const row = db.prepare('SELECT id, person, mailbox, name, html FROM replies WHERE person = ? AND key = ?').get(who.person.id, key) as Row | undefined; return row && shown(who, row); }, there = known();
      if (there) return there;
      const words = await clean(html);
      if (mailbox) { stillMay(deps, who, 'manage', { mailbox }); if (!store.mailbox(mailbox)!.shared) throw new Refusal(409, 'not-shared', 'Nobody else uses this mailbox.', 'Keep the reply for yourself.'); } else deps.auth.still(who);
      return db.transaction(() => {
        const first = known();
        if (first) return first;
        const row: Row = { id: newId('w'), person: who.person.id, mailbox, name, html: words };
        db.prepare('INSERT INTO replies (id, person, mailbox, key, name, html, place, at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)').run(row.id, row.person, mailbox, key, name, words, store.now());
        put(row, before ?? null); tell(row);
        return shown(who, row);
      }).immediate();
    },
    async changeReply({ who, params: { id }, in: { name, html, before } }) {
      const words = html === undefined ? undefined : await clean(html);
      if (words !== undefined) stillMay(deps, who, 'manage', { reply: id });
      return db.transaction(() => {
        const row = get(id);
        if (!row) throw notFound();
        db.prepare('UPDATE replies SET name = coalesce(?, name), html = coalesce(?, html) WHERE id = ?').run(name ?? null, words ?? null, id);
        if (before !== undefined) put(row, before);
        tell(row);
        return shown(who, get(id)!);
      }).immediate();
    },
    dropReply({ params: { id } }) { const row = get(id); if (row) db.transaction(() => { db.prepare('DELETE FROM replies WHERE id = ?').run(id); tell(row); }).immediate(); return { ok: true }; },
  };
};
