/**
 * What agents did: which one, what, in which thread, and when. No word of a mail stands here. It is in the table `agent_log`, whose `what` holds a short name for what was done and, behind a space, what it was done to:
 * the action that can be undone, the draft, or for a thread that was read the version it had. What was refused stands there too, as `refused`, the tool and the reason.
 */
import type { AgentDid, AgentTried } from '../../shared/api.ts';
import type { Who } from '../auth/access.ts';
import type { Answer, Deps } from '../http.ts';
import { mailboxOf } from '../store/names.ts';

type Agent = Who & { is: 'agent' };
const HOUR = 60 * 60_000;
/** So long it is kept. */
export const KEPT = 90 * 24 * HOUR;
const PAGE = 50;

/** What was done and what it left behind. */
export const wrote = ({ store }: Pick<Deps, 'store'>, who: Agent, did: AgentDid, about: { thread?: string | null; mailbox?: string | null; of?: string } = {}): void => {
  const thread = about.thread ?? null;
  store.db.prepare('INSERT INTO agent_log (agent, what, mailbox, thread, at) VALUES (?, ?, ?, ?, ?)').run(who.agent, about.of === undefined ? did : `${did} ${about.of}`, about.mailbox ?? (thread && mailboxOf(thread)), thread, store.now());
};
/** Written once for each thing and each hour by the clock, with the time of the last one. `did`: the short name, and what stands behind it is of the last one. Gives back what stood there before. */
function hourly({ store: { db, now } }: Pick<Deps, 'store'>, who: Agent, did: string, thread: string | null, whatOf: (before: string | null) => string): string | null {
  return db.transaction(() => {
    const at = now(), last = db.prepare("SELECT id, what, at FROM agent_log WHERE agent = ? AND thread IS ? AND (what = ? OR what LIKE ? || ' %') ORDER BY id DESC LIMIT 1").get(who.agent, thread, did, did) as { id: number; what: string; at: number } | undefined, what = whatOf(last?.what ?? null);
    if (last && Math.floor(last.at / HOUR) === Math.floor(at / HOUR)) db.prepare('UPDATE agent_log SET what = ?, at = ? WHERE id = ?').run(what, at, last.id);
    else db.prepare('INSERT INTO agent_log (agent, what, mailbox, thread, at) VALUES (?, ?, ?, ?, ?)').run(who.agent, what, thread && mailboxOf(thread), thread, at);
    return last?.what ?? null;
  }).immediate();
}
/** Looking. Gives back what was behind the name at the look before this one, however long ago that was: for a thread its version then. */
export const looked = (deps: Pick<Deps, 'store'>, who: Agent, did: Extract<AgentDid, 'list' | 'search' | 'read' | 'read-file' | 'replies'>, about: { thread?: string; /** What stands behind the name now. It gets what stood there. */ of?: (before: string | null) => string } = {}): string | null => {
  const behind = (what: string | null) => what?.split(' ')[1] ?? null;
  return behind(hourly(deps, who, did, about.thread ?? null, (before) => (about.of === undefined ? did : `${did} ${about.of(behind(before))}`)));
};
/** Something that was refused. Only which tool it was and why: what was asked for can be the name of something that this person may not see. */
export const tried = (deps: Pick<Deps, 'store'>, who: Agent, tool: string, why: AgentTried['why']): void => { const what = `refused ${tool} ${why}`; hourly(deps, who, what, null, () => what); };

type Row = { id: number; agent: string; what: string; thread: string | null; at: number; draft: string | null; action: string | null; undo_until: number | null; undone_at: number | null; threads: number };
/** A page of it for the person whose agents they are, the newest first. An old line gets a new time when its thing is looked at once more, so the time comes before the number. The subject is the one that the thread has now, and it is there only while they may read it. So is a draft to open and an action to take back. */
export function logOf({ store, access }: Pick<Deps, 'store' | 'access'>, who: Who, cursor: string | undefined): Answer<'agentLog'> {
  const { db, now } = store, [, before, number] = /^(\d{1,15})\.(\d{1,15})$/.exec(cursor ?? '') ?? [];
  const rows = db.prepare(`SELECT l.id, a.name AS agent, l.what, l.thread, l.at, d.id AS draft, t.id AS action, t.undo_until, t.undone_at, iif(t.id IS NULL, 0, (SELECT count(*) FROM json_each(t.answer, '$.threads') WHERE value ->> 'ok')) AS threads FROM agent_log l JOIN agents a ON a.id = l.agent
    LEFT JOIN actions t ON t.id = substr(l.what, instr(l.what, ' ') + 1) AND t.person = a.person AND t.agent = l.agent LEFT JOIN drafts d ON d.id = substr(l.what, instr(l.what, ' ') + 1) AND d.person = a.person AND d.sent_at IS NULL
    WHERE a.person = ? AND l.at >= ? AND (l.at, l.id) < (?, ?) ORDER BY l.at DESC, l.id DESC LIMIT ?`).all(who.person.id, now() - KEPT, Number(before ?? Number.MAX_SAFE_INTEGER), Number(number ?? Number.MAX_SAFE_INTEGER), PAGE + 1) as Row[];
  const page = rows.slice(0, PAGE), last = page.at(-1);
  return {
    did: page.map(({ id, agent, what, thread, at, draft, action, undo_until, undone_at, threads }) => {
      const [did = '', of = '', why] = what.split(' '), row = thread && access.may(who, 'read', { thread }) ? store.mail(mailboxOf(thread)).row(thread) : null;
      return {
        id: String(id), agent, what: did as AgentDid, thread: row ? thread : null, subject: row?.subject ?? null, at, draft: draft !== null && access.may(who, 'reply', { draft }) ? draft : null,
        action: action !== null && undo_until !== null && access.may(who, 'sort', { action }) ? { id: action, until: undo_until, undone: undone_at !== null, threads } : null, tried: did === 'refused' ? { tool: of, why: why as AgentTried['why'] } : null,
      };
    }),
    cursor: rows.length > PAGE && last ? `${last.at}.${last.id}` : null,
  };
}

/** What is older than its time goes, and with it the agents that ended so long ago. */
export function tidyLog({ store }: Pick<Deps, 'store'>): void {
  const old = store.now() - KEPT;
  store.db.transaction(() => { store.db.prepare('DELETE FROM agent_log WHERE at < ?').run(old); store.db.prepare('DELETE FROM agents WHERE ended_at < ? AND id NOT IN (SELECT agent FROM agent_log)').run(old); })();
}
