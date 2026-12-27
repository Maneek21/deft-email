/**
 * What happens, told to every open page. Each event has a number and is written to the workspace file, so a page that was away gets the rest.
 * A stream keeps no queue: it reads the next events only when the page has taken the last ones. So a slow page costs nothing, and when it is too far behind it starts again.
 */
import type { Event, Numbered } from '../../shared/events.ts';
import { Refusal, type Deps, type Routes } from '../http.ts';
import { calledTo, rowFor, teamOf, type Team } from '../store/lists.ts';
import type { StoredRow } from '../store/mailbox.ts';
import type { Who } from '../auth/access.ts';

/** Rows go in as they are kept. The one for each reader is made when it is sent. */
export type Said = Exclude<Event, { is: 'threads' | 'start-again' | 'signed-out' }> | (Omit<Extract<Event, { is: 'threads' }>, 'rows'> & { rows: StoredRow[] });
export type Events = {
  /** Tells everybody who may read this mailbox. With `person` only them, for example about their draft. One of the two must be there. */
  say(event: Said, to: { mailbox: string; person?: string } | { person: string }): void;
  /** The number of the newest event. */
  newest(): number;
  /** Whether a page of one of these sessions is open and hears what is said. */
  hears(sessions: string[]): boolean;
};
/** The open streams of each session. */
const open = new WeakMap<object, Map<string, number>>();
const openIn = (store: Deps['store']) => { let all = open.get(store); if (!all) open.set(store, all = new Map()); return all; };

const BATCH = 100;
/** A line without an event, so that nobody between the page and the server thinks the stream is dead. */
export const HEARTBEAT = { ms: 20_000 };
/** How much is kept for pages that were away. */
export const KEPT = { events: 20_000, ms: 2 * 24 * 60 * 60_000, bytes: 50_000_000 };
type Row = { n: number; mailbox: string | null; person: string | null; event: string };

export function createEvents({ store, inside }: Pick<Deps, 'store' | 'inside'>): Events {
  const { db, now } = store;
  const insert = db.prepare('INSERT INTO events (workspace, mailbox, person, at, event) VALUES (?, ?, ?, ?, ?)');
  const newest = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'events'");
  let said = 0;
  const tidy = () => {
    const size = db.prepare('SELECT count(*) AS n, coalesce(sum(length(event)), 0) AS bytes FROM events').get() as { n: number; bytes: number };
    db.prepare('DELETE FROM events WHERE at < ? OR n <= (SELECT n FROM events ORDER BY n DESC LIMIT 1 OFFSET ?)').run(now() - KEPT.ms, KEPT.events);
    if (size.bytes > KEPT.bytes) db.prepare('DELETE FROM events WHERE n <= (SELECT n FROM events ORDER BY n LIMIT 1 OFFSET ?)').run(Math.floor(size.n / 2));
  };
  return {
    say(event, to) {
      const mailbox = 'mailbox' in to ? to.mailbox : null;
      const home = (mailbox ? db.prepare('SELECT workspace FROM mailboxes WHERE id = ?').get(mailbox) : db.prepare('SELECT workspace FROM people WHERE id = ?').get(to.person)) as { workspace: string } | undefined;
      if (!home) return;
      insert.run(home.workspace, mailbox, to.person ?? null, now(), JSON.stringify(event));
      if (++said % 200 === 0) tidy();
      inside.emit('said');
    },
    newest: () => (newest.get() as { seq: number }).seq,
    hears: (sessions) => sessions.some((one) => openIn(store).has(one)),
  };
}

export const routes = (deps: Deps): Routes<'events'> => ({
  events({ in: { after }, who, request }) {
    const encoder = new TextEncoder();
    const stop = AbortSignal.any([request.signal, deps.stopping]);
    const talk = heardBy(deps, who, conversation(deps, who, after, stop));
    return new Response(new ReadableStream<Uint8Array>({
      // Asked for only when the page has taken what it was given.
      async pull(controller) {
        const { value, done } = await talk.next();
        if (done || stop.aborted) { controller.close(); return; }
        controller.enqueue(encoder.encode(value));
      },
      async cancel() { await talk.return(); },
    }, { highWaterMark: 1 }), { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
  },
});

const line = (one: Numbered) => `id: ${one.n}\ndata: ${JSON.stringify(one)}\n\n`;

async function* heardBy(deps: Deps, who: Who, talk: ReturnType<typeof conversation>): ReturnType<typeof conversation> {
  const all = openIn(deps.store), one = who.is === 'person' ? who.session : who.agent;
  all.set(one, (all.get(one) ?? 0) + 1);
  try { yield* talk; } finally { const now = all.get(one)! - 1; if (now) all.set(one, now); else all.delete(one); }
}
async function* conversation(deps: Deps, who: Who, after: number, stop: AbortSignal): AsyncGenerator<string, void, void> {
  const { store, auth, events, inside } = deps;
  const next = store.db.prepare<[string, number], Row>(`SELECT n, mailbox, person, event FROM events WHERE workspace = ? AND n > ? ORDER BY n LIMIT ${BATCH}`);
  // Numbers are given out in one row for all workspaces, so only the lowest that is still here says whether something is missing.
  const lowest = store.db.prepare<[], { n: number | null }>('SELECT min(n) AS n FROM events');
  let at = after;
  // The page sees at once that the line is open.
  yield ': hello\n\n';
  while (!stop.aborted) {
    // The check comes before each batch, so nothing is sent on an old yes. It takes time, so the session is looked at before and after it.
    try { if (!auth.alive(who)) throw new Refusal(401, 'sign-in', '', null); await auth.check(who.person.id, 'read'); who = auth.still(who); }
    catch (error) {
      const code = error instanceof Refusal ? error.code : '';
      const refused = code === 'refused' || auth.standing(who.person.id) === 'refused';
      if (refused || code.startsWith('sign-in')) yield line({ n: at, event: { is: 'signed-out', why: refused ? 'refused' : 'ended' } });
      return;
    }
    const top = events.newest(), floor = lowest.get()?.n ?? top + 1;
    if (at > top || at + 1 < floor) { at = top; yield line({ n: at, event: { is: 'start-again' } }); continue; }
    const rows = next.all(who.person.workspace, at);
    if (rows.length === 0) {
      at = Math.max(at, top);
      if (!await something(inside, who.person.id, stop)) yield ': still here\n\n';
      continue;
    }
    const team = teamOf(store, who.person);
    let text = '';
    for (const row of rows) {
      at = row.n;
      const event = read(row, who, deps, team);
      if (event) text += line({ n: row.n, event });
    }
    if (text) yield text;
  }
}

function read(row: Row, who: Who, { access, store }: Deps, team: Team): Event | null {
  if (row.person && row.person !== who.person.id) return null;
  if (row.mailbox && !access.may(who, 'read', { mailbox: row.mailbox })) return null;
  const said = JSON.parse(row.event) as Said;
  if (said.is === 'threads') return { ...said, rows: said.rows.map((one) => rowFor(one, who.person.id, team)) };
  // Whose a mailbox is and who may do what in it is different for each reader.
  if (said.is === 'mailbox') return { ...said, mailbox: { ...said.mailbox, ...store.standsTo(who.person.id, said.mailbox.id) } };
  if (said.is === 'given') return { ...said, by: calledTo(team.shown, said.by) };
  return said;
}

/** Waits until something was said, or something changed about this person. False when it was only quiet for a while. */
function something(inside: Deps['inside'], person: string, stop: AbortSignal): Promise<boolean> {
  return new Promise((done) => {
    const end = (news: boolean) => {
      clearTimeout(timer);
      inside.off('said', heard); inside.off('stopped', about); inside.off('session-ended', about); stop.removeEventListener('abort', heard);
      done(news);
    };
    const heard = () => end(true), about = (one: string) => { if (one === person) end(true); };
    const timer = setTimeout(() => end(false), HEARTBEAT.ms);
    inside.on('said', heard); inside.on('stopped', about); inside.on('session-ended', about); stop.addEventListener('abort', heard);
  });
}
