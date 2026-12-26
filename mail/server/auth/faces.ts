/**
 * The pictures of people. Deft names an address for one in what it says about the members of a team. This server fetches it from its own Deft, keeps it and gives it out itself, so that no page ever asks another address for a face.
 * Whoever has none that is small and really a picture is shown with a letter.
 */
import type { Deps } from '../http.ts';
import { pictureSize, realType } from '../content/files.ts';
import { digest } from '../store/cipher.ts';
import type { Migration } from '../store/file.ts';

/** The steps of this folder: a restore counts them here too. A picture is named by what Deft said about it: another picture has another name. */
export const migrations: Migration[] = ['CREATE TABLE faces (name TEXT PRIMARY KEY, type TEXT NOT NULL, bytes BLOB NOT NULL) STRICT;', `
-- One more permission of Deft gives the browser a new session. It names the one that all of them came from by signing in, and a sign-out ends them together. Null: it is that one itself.
ALTER TABLE sessions ADD COLUMN root TEXT;
`];

/** What Deft says about somebody. Without the word it says nothing about a picture, and with null there is none. */
export type Named = { id: string; avatar_url?: string | null };
type Ask = (tool: 'team_list' | 'team_get', args: Record<string, unknown>) => Promise<unknown>;

const LARGEST = 512_000, SIDE = 4096, TEAMS = 20, DAY = 24 * 60 * 60_000, PATIENCE = 10_000;
const KINDS = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/** `goesBy`: the address that the API of our Deft has for everybody. On one's own computer it is another one than that of the pages. */
export function createFaces({ config, store }: Pick<Deps, 'config' | 'store'>, goesBy: () => Promise<string>) {
  const { db, now } = store;
  const there = db.prepare('SELECT 1 FROM faces WHERE name = ?'), add = db.prepare('INSERT OR IGNORE INTO faces VALUES (?, ?, ?)');
  const give = db.prepare('UPDATE people SET picture = ? WHERE deft = ? AND workspace = ? AND person = ? AND picture IS NOT ?');

  /** The bytes at an address of our own Deft, or those that stand in the address itself. Null: nothing that may be shown is there. It throws when nobody could be asked. */
  const read = async (said: string): Promise<Uint8Array | null> => {
    if (said.length > LARGEST * 1.4) return null;
    const inside = /^data:image\/[a-z+]+;base64,/i.exec(said)?.[0];
    if (inside) return Buffer.from(said.slice(inside.length), 'base64');
    const at = URL.parse(said, config.deft.url);
    if (!at || (at.origin !== config.deft.url && at.origin !== await goesBy())) return null;
    const answer = await fetch(at, { redirect: 'error', signal: AbortSignal.timeout(PATIENCE) }), parts: Uint8Array[] = [];
    if (answer.status >= 500 || answer.status === 429) { await answer.body?.cancel(); throw new Error('no answer'); }
    let size = 0;
    if (answer.ok && answer.body) for await (const part of answer.body) { size += part.byteLength; if (size > LARGEST) return null; parts.push(part); }
    return answer.ok ? Buffer.concat(parts) : null;
  };
  const picture = async (said: string): Promise<{ type: string; bytes: Uint8Array } | null> => {
    const bytes = await read(said), type = bytes && bytes.length <= LARGEST ? realType(bytes) : null;
    if (!bytes || !type || !KINDS.has(type)) return null;
    const size = pictureSize(bytes);
    return size && size.width <= SIDE && size.height <= SIDE ? { type, bytes } : null;
  };

  const keep = async (workspace: string, told: Named[]): Promise<void> => {
    for (const [said, all] of Map.groupBy(told.filter((one) => one.avatar_url !== undefined), (one) => one.avatar_url || null)) {
      const name = said && digest(said);
      let found: Awaited<ReturnType<typeof picture>> = null;
      // Nobody could be asked: what is here stays, and the next look tries again.
      if (name && !there.get(name)) try { found = await picture(said); } catch { continue; }
      db.transaction(() => {
        if (found) add.run(name, found.type, found.bytes);
        const is = name && there.get(name) ? name : null;
        for (const { id } of all) give.run(is, config.deft.url, workspace, id, is);
      })();
    }
    db.prepare('DELETE FROM faces WHERE name NOT IN (SELECT picture FROM people WHERE picture IS NOT NULL)').run();
  };

  let last: number | null = null;
  return {
    /** Once a day, and with the eyes of somebody who sees everybody. Of a list of members the pictures are taken when Deft names them there, and otherwise from its teams. */
    async look(workspace: string, members: Named[], ask: Ask): Promise<void> {
      if (last !== null && last <= now() && now() - last < DAY) return;
      last = now();
      try {
        const told = new Map(members.filter((one) => one.avatar_url !== undefined).map((one) => [one.id, one]));
        if (!told.size) {
          const { teams = [] } = await ask('team_list', { limit: TEAMS }) as { teams?: { id: string }[] };
          for (const { id: team_id } of teams.slice(0, TEAMS)) for (const one of (await ask('team_get', { team_id }) as { members?: { user_id: string; avatar_url?: string | null }[] }).members ?? []) told.set(one.user_id, { id: one.user_id, avatar_url: one.avatar_url });
        }
        await keep(workspace, [...told.values()]);
      } catch (error) { last = null; throw error; }
    },
  };
}
