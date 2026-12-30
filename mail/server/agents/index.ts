/** The assistants that people let in: their keys, what they did, and the address they speak to (mcp.ts). What each may is decided in auth/access.ts, as for a person. docs/agents.md is for people. */
import type { z } from 'zod';
import type { Agent as Shape } from '../../shared/api.ts';
import { Refusal, type Deps, type Routes } from '../http.ts';
import { newId } from '../store/cipher.ts';
import { logOf, tidyLog } from './log.ts';

export { mcp } from './mcp.ts';

type Agent = z.infer<typeof Shape>;
type Row = { id: string; name: string; may: string; made_at: number; used_at: number | null };
const COLUMNS = 'id, name, may, made_at, used_at';
/** So many keys one person can have. */
export const AGENTS = 30;
const DAY = 24 * 60 * 60_000;

const shown = ({ store, access }: Pick<Deps, 'store' | 'access'>, person: string, row: Row): Agent => ({
  id: row.id, name: row.name, may: JSON.parse(row.may) as Agent['may'], madeAt: row.made_at, usedAt: row.used_at,
  mailboxes: (store.db.prepare('SELECT mailbox FROM agent_mailboxes WHERE agent = ?').pluck().all(row.id) as string[]).filter((mailbox) => access.right(person, mailbox) !== null),
});
const agentsOf = (deps: Pick<Deps, 'store' | 'access'>, person: string): Agent[] => (deps.store.db.prepare(`SELECT ${COLUMNS} FROM agents WHERE person = ? AND ended_at IS NULL ORDER BY made_at, id`).all(person) as Row[]).map((row) => shown(deps, person, row));

export const routes = (deps: Deps): Routes<'agents'> => {
  const { store: { db, now }, auth, config } = deps;
  return {
    agents: ({ who }) => ({ agents: agentsOf(deps, who.person.id), gmailApiAgents: config.gmailApiAgents }),
    newAgent({ who, in: { name, mailboxes, may } }) {
      const called = name.replace(/\s+/g, ' ').trim(), boxes = [...new Set(mailboxes)], rights = (['read', 'file', 'draft'] as const).filter((right) => may.includes(right));
      if (!called || called.length > 60) throw new Refusal(400, 'no-name', 'An agent needs a name of up to 60 letters.', 'Give it one that you know again.');
      if (!boxes.length) throw new Refusal(400, 'no-mailbox', 'This agent has no mailbox.', 'Choose at least one.');
      if (!rights.length) throw new Refusal(400, 'no-right', 'This agent may do nothing.', 'Choose at least one thing that it may do.');
      if (!config.gmailApiAgents && boxes.some((id) => deps.store.mailbox(id)?.kind === 'gmail')) throw new Refusal(403, 'gmail-agents-off', 'The owner of this server has switched off agents for mailboxes connected through Google.', 'Connect the mailbox with an app password, or ask the owner of the server.');
      const { key, hash } = auth.newKey(), id = newId('a');
      db.transaction(() => {
        if ((db.prepare('SELECT count(*) FROM agents WHERE person = ? AND ended_at IS NULL').pluck().get(who.person.id) as number) >= AGENTS) throw new Refusal(409, 'many-agents', `You have ${AGENTS} agents already.`, 'End one that you do not use any more.');
        db.prepare('INSERT INTO agents (id, person, name, key, may, made_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, who.person.id, called, hash, JSON.stringify(rights), now());
        for (const mailbox of boxes) db.prepare('INSERT INTO agent_mailboxes VALUES (?, ?)').run(id, mailbox);
      }).immediate();
      return { agent: agentsOf(deps, who.person.id).find((one) => one.id === id)!, key, address: `${config.url}/mcp` };
    },
    dropAgent({ params: { id } }) {
      // Nobody has to hear of it: a key is looked at with each call, and once more before an answer goes out.
      db.prepare('UPDATE agents SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(now(), id);
      return { ok: true };
    },
    agentLog: ({ who, in: { cursor } }) => logOf(deps, who, cursor),
  };
};

/** The mailboxes in a key that its person has no right to any more. */
const LOST = `NOT EXISTS (SELECT 1 FROM agents a JOIN mailboxes b ON b.id = agent_mailboxes.mailbox WHERE a.id = agent_mailboxes.agent
  AND (b.person = a.person OR (b.shared = 1 AND EXISTS (SELECT 1 FROM access x WHERE x.mailbox = b.id AND x.person = a.person))))`;
/**
 * Ends what has no ground any more. A mailbox that its person has lost is gone from the key and does not come back with them, and a key without a mailbox is over.
 * Whoever has signed out everywhere (`out`) has no key left either. That a session ran out says nothing: nobody has pressed anything.
 */
function sweep({ store: { db, now } }: Pick<Deps, 'store'>, out: string | null = null): void {
  if (out === null && !db.prepare(`SELECT 1 FROM agent_mailboxes WHERE ${LOST} UNION ALL SELECT 1 FROM agents WHERE ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM agent_mailboxes WHERE agent = agents.id) LIMIT 1`).get()) return;
  db.transaction(() => {
    db.prepare(`DELETE FROM agent_mailboxes WHERE ${LOST}`).run();
    db.prepare(`UPDATE agents SET ended_at = @at WHERE ended_at IS NULL AND (NOT EXISTS (SELECT 1 FROM agent_mailboxes WHERE agent = agents.id)
      OR (person = @out AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.person = agents.person AND s.refused = 0 AND s.until > @at)))`).run({ at: now(), out });
  })();
}

export function start(deps: Deps): () => void {
  // Who may open a mailbox is told to the pages with an event, and this hears it in the same moment.
  const { inside } = deps, out = (person: string) => sweep(deps, person), gone = () => sweep(deps), daily = () => { sweep(deps); tidyLog(deps); };
  inside.on('session-ended', out).on('mailbox-gone', gone).on('said', gone);
  daily();
  const clock = setInterval(daily, DAY);
  clock.unref();
  return () => { clearInterval(clock); inside.off('session-ended', out).off('mailbox-gone', gone).off('said', gone); };
}
